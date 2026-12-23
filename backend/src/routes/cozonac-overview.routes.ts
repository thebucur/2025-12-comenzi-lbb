import { createHash, randomUUID } from 'node:crypto'
import { Router, type Response } from 'express'
import prisma from '../lib/prisma'
import { isLaboratory, isOrderAdmin, requireLaboratory, requireOperationsView } from '../middleware/order-edit-session'
import { CozonacInputError } from '../utils/cozonacOrders'
import { loadOverview, overviewQuery, type OverviewQuery } from '../services/cozonacOverview'
import { dispatchSummaryPdf, orderPdf, overviewPdf } from '../services/cozonacPrint'
import { loadDispatchSummary } from '../services/cozonacDispatchSummary'
import { getConfiguredRecipientEmail, getDevCcEmail, sendPrintEmail } from '../services/email.service'

const router = Router()
const overview = (query: OverviewQuery) => prisma.$transaction(tx => loadOverview(tx, query), { isolationLevel: 'RepeatableRead' })

// Wake open dashboards after a committed order or stock change. The timeout also
// reconciles writes from other instances. Never hold a database connection while waiting.
let cursor = randomUUID()
const waiting = new Set<() => void>()
function waitForChange(res: Response) {
  return new Promise<void>(resolve => {
    const done = () => {
      clearTimeout(timer)
      waiting.delete(done)
      res.off('close', done)
      resolve()
    }
    const timer = setTimeout(done, 15_000)
    waiting.add(done)
    res.once('close', done)
  })
}

router.use((req, res, next) => {
  if (req.method !== 'GET' && req.path !== '/print') {
    res.once('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        cursor = randomUUID()
        for (const done of waiting) done()
      }
    })
  }
  next()
})

router.get('/overview', requireOperationsView, async (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  try {
    const query = overviewQuery(req.query)
    if (req.query.cursor === cursor) await waitForChange(res)
    if (res.destroyed) return
    const observed = cursor
    const { report } = await overview(query)
    if (req.query.version === report.version) return res.json({ cursor: observed, version: report.version })
    res.json({ ...report, cursor: observed })
  } catch (error) {
    if (error instanceof CozonacInputError) return res.status(error.status).json({ error: error.message })
    next(error)
  }
})

async function dispatchDocument(input: Record<string, unknown>) {
  const report = await loadDispatchSummary(prisma, input)
  const pdf = await dispatchSummaryPdf(report)
  const version = createHash('sha256').update(pdf).digest('hex')
  return { pdf, version, subject: report.subject, filename: report.filename, orderIds: report.orderIds }
}

router.get('/dispatch-summary', requireLaboratory, async (req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  try {
    const { pdf, filename, version } = await dispatchDocument(req.query)
    res.set({
      'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${filename}"`,
      'Access-Control-Expose-Headers': 'X-Report-Version', 'X-Report-Version': version,
    }).send(pdf)
  } catch (error) {
    if (error instanceof CozonacInputError) return res.status(error.status).json({ error: error.message })
    next(error)
  }
})

router.post('/print', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const user = req.user!
  const central = isLaboratory(user) || isOrderAdmin(user)
  let pdf: Buffer
  let subject: string
  let filename: string
  let orderIds: string[]
  try {
    if (req.body?.kind === 'order') {
      const id = req.body.id
      if (typeof id !== 'string' || !id || id.length > 128) throw new CozonacInputError('Comandă invalidă.')
      const order = await prisma.cozonacOrder.findUnique({ where: { id } })
      const storeAccess = user.role === 'STORE' && order &&
        (order.createdById === user.id || order.locationId === user.locationId)
      if (!order || !(central || storeAccess)) throw new CozonacInputError('Comanda nu este disponibilă.', 404)
      subject = 'Comandă cozonaci #' + order.number + 'C'
      filename = 'comanda-' + order.number + 'C.pdf'
      pdf = await orderPdf(order)
      orderIds = [order.id]
    } else if (req.body?.kind === 'dispatch-summary') {
      if (!isLaboratory(user)) throw new CozonacInputError('Operațiune rezervată laboratorului.', 403)
      const document = await dispatchDocument(req.body)
      if (req.body.version !== undefined && req.body.version !== document.version) {
        throw new CozonacInputError('Centralizarea s-a schimbat. Deschide din nou PDF-ul înainte de a printa.', 409)
      }
      pdf = document.pdf
      subject = document.subject
      filename = document.filename
      orderIds = document.orderIds
    } else {
      if (!central) throw new CozonacInputError('Nu ai acces la acest raport.', 403)
      const { report, sources } = await overview(overviewQuery(req.body ?? {}))
      if (req.body.version !== report.version) {
        throw new CozonacInputError('Cifrele s-au schimbat. Verifică raportul actualizat și confirmă din nou.', 409)
      }
      const daily = report.kind === 'daily'
      const day = req.body.printDay
      if (day !== undefined) {
        const index = report.days.indexOf(day)
        if (!daily || index < 0) throw new CozonacInputError('Alege o zi din selecția afișată.')
        report.groups = [report.groups[index]]
        report.from = report.to = day
        report.days = [day]
      }
      subject = daily ? 'Cozonaci · Situație pe zile' : 'Cozonaci · Necesar de producție'
      filename = (daily ? 'situatie-' : 'necesar-') + report.from + '-' + report.to + '.pdf'
      pdf = await overviewPdf(report)
      orderIds = sources.filter(row => day === undefined || row.pickupDay === day).map(row => row.id)
    }
  } catch (error) {
    if (error instanceof CozonacInputError) return res.status(error.status).json({ error: error.message })
    console.error('Cozonaci PDF', error)
    return res.status(500).json({ error: 'PDF-ul nu a putut fi generat. Nu s-a trimis niciun e-mail.' })
  }

  const recipient = await getConfiguredRecipientEmail()
  if (!recipient) return res.status(422).json({ error: 'Adresa de print nu este configurată corect.' })
  let messageId: string
  try {
    const cc = await getDevCcEmail()
    messageId = await sendPrintEmail(recipient, pdf, filename, subject, 'PDF în atașament.', cc ?? undefined) || randomUUID()
  } catch {
    return res.status(502).json({ error: 'Trimiterea la print nu a fost confirmată. Verifică e-mailul înainte de a retrimite.' })
  }
  if (orderIds.length) {
    const kind = req.body.kind
    try {
      await prisma.cozonacPrintReceipt.createMany({
        data: orderIds.map(orderId => ({ messageId, kind, orderId })), skipDuplicates: true,
      })
    } catch (error) {
      // Preserve the exact selection for reconciliation. Never resend an accepted email.
      console.error('Cozonac print receipt failed', { messageId, kind, orderIds }, error)
      return res.json({ emailSent: true, receiptSaved: false })
    }
  }
  res.json({ emailSent: true })
})

export default router
