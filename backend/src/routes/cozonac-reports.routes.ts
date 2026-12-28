import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Prisma } from '@prisma/client'
import { Router, type Response } from 'express'
import PDFDocument from 'pdfkit'
import prisma from '../lib/prisma'
import { requireLaboratory, requireOperationsView } from '../middleware/order-edit-session'
import { COZONAC_LAB, CozonacInputError, parseCozonacItems, reportDestination, type CozonacItem as Item } from '../utils/cozonacOrders'
import { pendingFreeShipments } from '../utils/cozonacBootstrap'
import { loadSentReport, periodSummary } from '../services/cozonacSentReport'

type Pdf = InstanceType<typeof PDFDocument>
type ReportPdf = { doc: Pdf; regular: string; bold: string; text: (value: string) => string }
type ReportOrder = {
  number: number; pickupDay: string; pickupTime: string; method: string; locationName?: string
  clientName?: string; address?: string | null; phone?: string; items: Item[]; replenishesFreeStock?: boolean
}
type ShipmentOrder = ReportOrder & { id: string }
type ShipmentSnapshot = { orders: ShipmentOrder[]; freeItems: Item[]; type: 'shipment' }
type DeliverySheetSnapshot = {
  type: 'delivery-sheet'; freeOnly?: boolean; requestedOrderIds: string[]; orders: Array<ShipmentOrder & { dispatchId: string }>
  freeItems: Item[]; freeShipmentIds: string[]
}
type DeliveryDocument = { id: string; locationId: string; locationName: string; createdAt: Date }
type HourReportOrder = ReportOrder & {
  id: string; locationId: string; locationName: string; sentAt: string; sentFrom: string | null; deliveredAt: string | null
  dispatchId: string | null; notes: string | null; cakeOrderNumber: number | null; protocol: boolean
}
type HourReportSnapshot = {
  type: 'hour-report'; pickupDay: string; hour: number | null; requestedOrderIds: string[]; orders: HourReportOrder[]; freeItems: Item[]
}

const router = Router()
const MAX_SELECTED_ORDERS = 5_000
const TIME_ZONE = 'Europe/Bucharest'
const ink = '#202238'
const printable = (message: string) => message.normalize('NFD').replace(/\p{M}/gu, '').replace(/•/g, '|')
const formatItems = (items: Item[]) => items.map(item => `${item.quantity} x ${item.name}`).join(', ')
const countItems = (items: Item[]) => items.reduce((sum, item) => sum + item.quantity, 0)
const reportHour = (time: string) => time ? Number(time.slice(0, 2)) : null
const reportTime = (time: string) => time || 'Fără oră'
const hourInterval = (hour: number) => `${String(hour).padStart(2, '0')}:00 - ${String((hour + 1) % 24).padStart(2, '0')}:00`
const niceTimestamp = new Intl.DateTimeFormat('ro-RO', { timeZone: TIME_ZONE, dateStyle: 'long', timeStyle: 'short' })
const inventoryFileTimestamp = new Intl.DateTimeFormat('sv-SE', { timeZone: TIME_ZONE, dateStyle: 'short', timeStyle: 'medium' })
const longDate = new Intl.DateTimeFormat('ro-RO', { timeZone: TIME_ZONE, day: 'numeric', month: 'long', year: 'numeric' })
const dayKey = new Intl.DateTimeFormat('sv-SE', { timeZone: TIME_ZONE, day: '2-digit', month: '2-digit', year: 'numeric' })
const clockHour = new Intl.DateTimeFormat('ro-RO', { timeZone: TIME_ZONE, hour: '2-digit', hourCycle: 'h23' })

const isReportId = (id: unknown): id is string =>
  typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id && !id.includes('\0')

function isReportDay(day: unknown): day is string {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const date = new Date(day)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day
}

function nearbyUtcDay(day: string, offset: number) {
  const date = new Date(day)
  date.setUTCDate(date.getUTCDate() + offset)
  return date
}

function displayDay(day: string) {
  const date = new Date(day)
  return Number.isNaN(date.getTime()) ? day : longDate.format(date)
}

function reportFonts(doc: Pdf): ReportPdf {
  const storage = process.env.STORAGE_BASE || process.env.RAILWAY_VOLUME_MOUNT_PATH || process.cwd()
  const cached = process.env.FONTS_DIR || join(storage, 'fonts')
  const candidates = [
    [join(cached, 'Roboto-Regular.ttf'), join(cached, 'Roboto-Bold.ttf')],
    ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'],
    ['/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf', '/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf'],
  ]
  if (process.env.WINDIR) candidates.push([join(process.env.WINDIR, 'Fonts', 'arial.ttf'), join(process.env.WINDIR, 'Fonts', 'arialbd.ttf')])
  for (const [regular, bold] of candidates) {
    if (!existsSync(regular) || !existsSync(bold)) continue
    try {
      doc.registerFont('Report-Regular', regular).registerFont('Report-Bold', bold)
      doc.font('Report-Bold').font('Report-Regular')
      return { doc, regular: 'Report-Regular', bold: 'Report-Bold', text: value => value }
    } catch { /* Continue if a cached font is incomplete. */ }
  }
  return { doc, regular: 'Helvetica', bold: 'Helvetica-Bold', text: printable }
}

function renderPdf(res: Response, filename: string, render: (pdf: ReportPdf) => void) {
  const doc = new PDFDocument({ size: 'A4', margin: 42 })
  const pdf = reportFonts(doc)
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${filename}"`, 'Cache-Control': 'private, no-store' })
  doc.on('error', (error: Error) => res.destroy(error))
  doc.pipe(res)
  render(pdf)
  doc.end()
}

function title({ doc, bold, regular, text }: ReportPdf, heading: string, subtitle: string) {
  doc.fillColor(ink).font(bold).fontSize(25).text(text(heading))
  doc.fillColor('#52576F').font(regular).fontSize(12).text(text(subtitle)).moveDown(0.8).fillColor(ink)
}

function line(pdf: ReportPdf, value: string, bold = false, size = 13) {
  pdf.doc.font(bold ? pdf.bold : pdf.regular).fontSize(size).text(pdf.text(value)).moveDown(0.35)
}

type BoxStyle = { fill: string; stroke: string; heading: string; size?: number }
const summaryStyle = { fill: '#EDF2FF', stroke: '#C4D0FC', heading: '#203971', size: 17 }
const dateStyle = { fill: '#263F78', stroke: '#263F78', heading: '#FFFFFF', size: 14 }
const groupStyle = { fill: '#F0F3FA', stroke: '#D5DDED', heading: '#263F78', size: 12 }
const flagStyle = (sent: boolean): BoxStyle => sent
  ? { fill: '#ECF8F1', stroke: '#C6E9D1', heading: '#165C37' }
  : { fill: '#FFF2F2', stroke: '#F1CED1', heading: '#922A36' }

function box(pdf: ReportPdf, label: string, style: BoxStyle, details = '', keepWithNext = 0) {
  const { doc, bold, regular, text } = pdf
  const { margins, width: pageWidth, height: pageHeight } = doc.page
  const padding = 9
  const width = pageWidth - margins.left - margins.right
  const options = { width: width - padding * 2, lineGap: 1 }
  const header = text(label)
  const body = text(details)
  const headingSize = style.size ?? 11
  const titleHeight = doc.font(bold).fontSize(headingSize).heightOfString(header, options)
  const detailHeight = details ? doc.font(regular).fontSize(11).heightOfString(body, options) + 3 : 0
  const height = titleHeight + detailHeight + padding * 2
  if (height > pageHeight - margins.top - margins.bottom && details) {
    box(pdf, label, style, '', 16)
    line(pdf, details, false, 11)
    return
  }
  if (doc.y + height + keepWithNext > pageHeight - margins.bottom) doc.addPage()
  const y = doc.y
  doc.roundedRect(margins.left, y, width, height, 5).fillAndStroke(style.fill, style.stroke)
  doc.fillColor(style.heading).font(bold).fontSize(headingSize).text(header, margins.left + padding, y + padding, options)
  if (details) doc.fillColor(ink).font(regular).fontSize(11).text(body, margins.left + padding, y + padding + titleHeight + 3, options)
  doc.fillColor(ink)
  doc.x = margins.left
  doc.y = y + height + 6
}

function sizeTotals(items: Item[]) {
  return `${countItems(items.filter(item => item.size === 'large'))} mari / ${countItems(items.filter(item => item.size === 'small'))} mici`
}

function totals(items: Item[]) {
  const sums = new Map<string, Item>()
  for (const item of items) {
    const current = sums.get(item.key)
    sums.set(item.key, { ...item, quantity: (current?.quantity ?? 0) + item.quantity })
  }
  return [...sums.values()].sort((a, b) => a.name.localeCompare(b.name, 'ro'))
}

router.use('/reports', requireOperationsView)

router.get('/reports/archive', async (req, res, next) => {
  try {
    const { type, after } = req.query
    if ((type !== 'shipment' && type !== 'delivery-sheet' && type !== 'hour-report')
      || (after !== undefined && !isReportId(after))) {
      return res.status(400).json({ error: 'Selecția din arhivă este invalidă.' })
    }
    const where = { snapshot: { path: ['type'], equals: type } }
    if (after && !await prisma.cozonacDispatch.findFirst({ where: { ...where, id: after }, select: { id: true } })) {
      return res.status(400).json({ error: 'Pagina din arhivă nu este disponibilă.' })
    }
    const rows = await prisma.cozonacDispatch.findMany({
      where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 21,
      select: { id: true, locationName: true, createdAt: true, snapshot: type === 'hour-report' },
      ...(after && { cursor: { id: after }, skip: 1 }),
    })
    const reports = rows.slice(0, 20).map(({ id, locationName, createdAt, snapshot }) => {
      const report = snapshot as unknown as HourReportSnapshot | undefined
      return { id, locationName, createdAt, pickupDay: report?.pickupDay, hour: report?.hour }
    })
    res.set('Cache-Control', 'private, no-store').json({ reports, next: rows.length > 20 ? reports.at(-1)?.id : null })
  } catch (error) { next(error) }
})

router.get('/reports/inventory/:id', async (req, res, next) => {
  try {
    const movement = await prisma.cozonacMovement.findFirst({
      where: { id: req.params.id, kind: { in: ['set', 'produce'] } },
    })
    if (!movement) return res.status(404).json({ error: 'Documentul de inventar nu a fost găsit.' })
    const site = await prisma.location.findUnique({ where: { id: movement.locationId }, select: { name: true } })
    const location = site?.name ?? 'Locație arhivată'
    const operation = movement.kind === 'set' ? 'Stoc fizic înregistrat' : 'Producție adăugată'
    const timeLabel = inventoryFileTimestamp.format(movement.createdAt).replace(' ', '_').replace(/:/g, '-')
    renderPdf(res, `istoric_${timeLabel}.pdf`, pdf => {
      pdf.doc.info.Title = `Istoric inventar – ${niceTimestamp.format(movement.createdAt)}`
      title(pdf, 'Istoric inventar', niceTimestamp.format(movement.createdAt))
      box(pdf, location, summaryStyle, operation, 45)
      const items = (movement.items as unknown as Item[]).slice().sort((a, b) => a.name.localeCompare(b.name, 'ro'))
      for (const item of items) {
        box(pdf, `${item.name} · ${item.quantity} buc.`, groupStyle)
      }
    })
  } catch (error) { next(error) }
})

function renderDeliveryDocument(res: Response, batch: DeliveryDocument, snapshot: ShipmentSnapshot | DeliverySheetSnapshot) {
  const { orders, freeItems } = snapshot
  renderPdf(res, `fisa-livrare-${batch.id.slice(0, 8)}.pdf`, pdf => {
    const courier = batch.locationId === 'lab'
    const destination = courier ? 'Livrare la adresă' : batch.locationName
    pdf.doc.info.Title = `Fișă de livrare – ${destination}`
    title(pdf, 'Fișă de livrare • Cozonaci',
      `${snapshot.type === 'shipment' ? 'Lot' : 'Fișă'} ${batch.id.slice(0, 8)} / ${niceTimestamp.format(batch.createdAt)}`)
    box(pdf, destination, { ...summaryStyle, size: 24 }, courier ? '' : 'Cofetăria destinatară', 60)
    const reservedOrders = orders.filter(order => !order.replenishesFreeStock)
    const replenishedOrders = orders.filter(order => order.replenishesFreeStock)
    const reserved = totals(reservedOrders.flatMap(order => order.items))
    const available = totals([...freeItems, ...replenishedOrders.flatMap(order => order.items)])
    const reservedCount = countItems(reserved)
    const quantity = reservedCount + countItems(available)
    line(pdf, `TOTAL EXPEDIAT: ${quantity} ${quantity === 1 ? 'cozonac' : 'cozonaci'}`, true, 19)
    line(pdf, sizeTotals([...reserved, ...available]))
    line(pdf, `${reservedOrders.length} ${reservedOrders.length === 1 ? 'comandă' : 'comenzi'} / ${reservedCount} ${reservedCount === 1 ? 'cozonac rezervat' : 'cozonaci rezervați'}`, true)
    if (reserved.length) line(pdf, formatItems(reserved))
    for (const order of reservedOrders) {
      line(pdf, `#${order.number}C (${reportTime(order.pickupTime)}, ${displayDay(order.pickupDay)}) - ${countItems(order.items)} buc. · ${formatItems(order.items)}`, true)
      const contact = [order.clientName, order.phone, order.address].filter(Boolean).join(' / ')
      if (courier && contact) line(pdf, contact)
    }
    pdf.doc.moveDown(0.5).fillColor('#6940a0')
    line(pdf, `LA LIBER / ${countItems(available)} cozonaci`, true, 17)
    pdf.doc.fillColor(ink)
    if (available.length) line(pdf, formatItems(available))
    for (const order of replenishedOrders) {
      line(pdf, `#${order.number}C (${reportTime(order.pickupTime)}, ${displayDay(order.pickupDay)}) - deja predată · ${formatItems(order.items)}`)
    }
  })
}

router.get('/reports/dispatch/:id', async (req, res, next) => {
  try {
    const batch = await prisma.cozonacDispatch.findUnique({ where: { id: req.params.id } })
    if (!batch) return res.status(404).json({ error: 'Raportul acestui lot nu a fost găsit.' })
    const snapshot = batch.snapshot as unknown as ShipmentSnapshot
    if (snapshot.type !== 'shipment') return res.status(400).json({ error: 'Alocarea locală nu este un transport fizic.' })
    renderDeliveryDocument(res, batch, snapshot)
  } catch (error) { next(error) }
})

function renderFreeSheet(res: Response, location: string, items: Item[], date: Date, id?: string) {
  renderPdf(res, id ? 'fisa-livrare-' + id.slice(0, 8) + '.pdf' : 'ciorna-livrare.pdf', pdf => {
    const { doc, text, bold } = pdf
    const { margins, width, height } = doc.page
    const right = width - margins.right
    const labelWidth = right - margins.left - 100
    let page = 0
    function header() {
      title(pdf, 'Fișă de livrare • Marfă la liber',
        [id ? 'Fișă ' + id.slice(0, 8) : 'CIORNĂ', niceTimestamp.format(date), 'Pagina ' + ++page].join(' / '))
      box(pdf, location, { ...summaryStyle, size: 23 })
      line(pdf, 'Total: ' + countItems(items) + ' buc.  •  ' + sizeTotals(items), true, 16)
      doc.moveDown(0.35)
    }
    header()
    for (const item of items) {
      const label = text(item.name + (item.size === 'small' ? ' · mic' : ' · mare'))
      const rowHeight = doc.font(bold).fontSize(17).heightOfString(label, { width: labelWidth }) + 18
      if (doc.y + rowHeight > height - margins.bottom) {
        doc.addPage()
        header()
      }
      const top = doc.y
      doc.font(bold).fontSize(17).text(label, margins.left, top + 8, { width: labelWidth })
      doc.text(String(item.quantity), right - 90, top + 8, { width: 90, align: 'right' })
      doc.y = top + rowHeight
      doc.x = margins.left
      doc.moveTo(margins.left, doc.y).lineTo(right, doc.y).stroke('#D5DDED')
    }
  })
}

function sheetInput(body: Record<string, unknown>) {
  const { locationId, ids, freeShipmentIds, freeItems } = body
  if (!isReportId(locationId) || locationId === COZONAC_LAB.id ||
    (ids !== undefined && (!Array.isArray(ids) || ids.length)) ||
    !Array.isArray(freeShipmentIds) || !freeShipmentIds.every(isReportId) ||
    new Set(freeShipmentIds).size !== freeShipmentIds.length) {
    throw new CozonacInputError('Alege o cofetărie și include doar marfă la liber.')
  }
  return { locationId, freeShipmentIds: [...freeShipmentIds].sort(), items: parseCozonacItems(freeItems) }
}

async function sheetLocation(tx: Prisma.TransactionClient, input: ReturnType<typeof sheetInput>) {
  const site = await tx.location.findFirst({
    where: { id: input.locationId, isDeliveryLocation: true }, select: { name: true },
  })
  if (!site) throw new CozonacInputError('Locația selectată nu a fost găsită.', 404)
  const pending = await pendingFreeShipments(tx, input.locationId)
  if (JSON.stringify(pending.map(lot => lot.id).sort()) !== JSON.stringify(input.freeShipmentIds)) {
    throw new CozonacInputError('Loturile la liber s-au schimbat. Verifică produsele înainte de generare.', 409)
  }
  return site.name
}

router.post('/reports/delivery/preview', requireLaboratory, async (req, res, next) => {
  try {
    const input = sheetInput(req.body ?? {})
    const name = await sheetLocation(prisma, input)
    renderFreeSheet(res, name, input.items, new Date())
  } catch (error) {
    if (error instanceof CozonacInputError) return res.status(error.status).json({ error: error.message })
    next(error)
  }
})

router.post('/reports/delivery', requireLaboratory, async (req, res, next) => {
  try {
    const input = sheetInput(req.body ?? {})
    const { locationId, freeShipmentIds, items } = input
    const { requestId } = req.body
    if (typeof requestId !== 'string' || !/^[\w-]{1,128}$/.test(requestId)) {
      throw new CozonacInputError('Identificatorul fișei este invalid.')
    }
    const createdById = req.user!.id
    const result = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(29384617)`
      const previous = await tx.cozonacDispatch.findUnique({ where: { requestId } })
      if (previous) {
        const saved = previous.snapshot as unknown as DeliverySheetSnapshot
        if (previous.createdById !== createdById || previous.locationId !== locationId ||
          saved.type !== 'delivery-sheet' || !saved.freeOnly ||
          JSON.stringify(saved.freeShipmentIds) !== JSON.stringify(freeShipmentIds) ||
          JSON.stringify(parseCozonacItems(saved.freeItems)) !== JSON.stringify(items)) {
          throw new CozonacInputError('Identificatorul a fost folosit pentru o altă fișă.', 409)
        }
        return { status: 200, id: previous.id }
      }

      // The sheet records the operator's final list. Only dispatch operations move stock.
      const locationName = await sheetLocation(tx, input)
      const snapshot: DeliverySheetSnapshot = {
        type: 'delivery-sheet', freeOnly: true, orders: [], requestedOrderIds: [], freeItems: items, freeShipmentIds,
      }
      const report = await tx.cozonacDispatch.create({
        data: { requestId, locationId, locationName, createdById, snapshot }, select: { id: true },
      })
      if (freeShipmentIds.length) {
        const assigned = await tx.cozonacDispatch.updateMany({
          where: { id: { in: freeShipmentIds }, locationId, freeSheetId: null, freeCancelledAt: null },
          data: { freeSheetId: report.id },
        })
        if (assigned.count !== freeShipmentIds.length) {
          throw new CozonacInputError('Loturile la liber s-au modificat în timpul salvării.', 409)
        }
      }
      return { status: 201, id: report.id }
    }, { isolationLevel: 'ReadCommitted', maxWait: 5_000, timeout: 15_000 })
    res.set('Cache-Control', 'no-store').status(result.status).json({ id: result.id })
  } catch (error) {
    if (error instanceof CozonacInputError) return res.status(error.status).json({ error: error.message })
    next(error)
  }
})

router.get('/reports/delivery/:id', async (req, res, next) => {
  try {
    if (!isReportId(req.params.id)) return res.status(404).json({ error: 'Fișa de livrare nu a fost găsită.' })
    const report = await prisma.cozonacDispatch.findUnique({ where: { id: req.params.id } })
    const snapshot = report?.snapshot as unknown as DeliverySheetSnapshot | undefined
    if (!report || snapshot?.type !== 'delivery-sheet') return res.status(404).json({ error: 'Fișa de livrare nu a fost găsită.' })
    if (snapshot.freeOnly) return renderFreeSheet(res, report.locationName, snapshot.freeItems, report.createdAt, report.id)
    renderDeliveryDocument(res, report, snapshot)
  } catch (error) { next(error) }
})

router.post('/reports/hour', requireLaboratory, async (req, res, next) => {
  try {
    const { ids, requestId } = req.body ?? {}
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_SELECTED_ORDERS || new Set(ids).size !== ids.length
      || !ids.every(id => typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id && !id.includes('\0'))
      || typeof requestId !== 'string' || !/^[\w-]{1,128}$/.test(requestId)) {
      return res.status(400).json({ error: 'Selecția pentru raportul orar este invalidă.' })
    }
    const requestedOrderIds: string[] = [...ids].sort()
    const adminId = req.user!.id
    const result = await prisma.$transaction(async tx => {
      // Share the lock with fulfillment and reversal so no report can seal a partial state change.
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(29384617)`
      const previous = await tx.cozonacDispatch.findUnique({ where: { requestId } })
      if (previous) {
        const snapshot = previous.snapshot as unknown as Partial<HourReportSnapshot>
        if (previous.createdById !== adminId || snapshot.type !== 'hour-report'
          || JSON.stringify(snapshot.requestedOrderIds) !== JSON.stringify(requestedOrderIds)) {
          return { status: 409, error: 'Identificatorul a fost folosit pentru o altă operațiune.' }
        }
        return { status: 200, id: previous.id }
      }

      const selected = await tx.cozonacOrder.findMany({ where: { id: { in: requestedOrderIds } },
        orderBy: [{ locationName: 'asc' }, { pickupTime: 'asc' }, { number: 'asc' }],
      })
      if (selected.length !== requestedOrderIds.length) return { status: 404, error: 'Cel puțin o comandă selectată nu a fost găsită.' }
      const { pickupDay, pickupTime } = selected[0]
      const hour = reportHour(pickupTime)
      if ((hour !== null && (!Number.isInteger(hour) || hour < 0 || hour > 23))
        || selected.some(order => order.pickupDay !== pickupDay || reportHour(order.pickupTime) !== hour)) {
        return { status: 400, error: 'Selectează comenzi din aceeași zi și același interval orar.' }
      }

      const eligible = selected.filter(order => order.sentAt && !order.printedAt)
      if (!eligible.length) return { status: 409, error: 'Nu mai există comenzi trimise sau alocate care să aștepte tipărirea în această selecție.' }

      const dispatchIds = [...new Set(eligible.flatMap(order => order.dispatchId ? [order.dispatchId] : []))]
      const sources = await tx.cozonacDispatch.findMany({ where: { id: { in: dispatchIds } }, select: { id: true, snapshot: true } })
      const replenishedByDispatch = new Map(sources.map(source => {
        const snapshot = source.snapshot as unknown as { type: string; orders: Array<{ id: string; replenishesFreeStock?: boolean }> }
        const ids = snapshot.type === 'shipment' ? snapshot.orders.filter(order => order.replenishesFreeStock).map(order => order.id) : []
        return [source.id, new Set(ids)] as const
      }))

      const orders: HourReportOrder[] = eligible.map(order => {
        const { id, number, pickupDay, pickupTime, method, locationName, locationId, clientName, address, phone, notes, cakeOrderNumber, protocol, sentFrom, dispatchId } = order
        return { id, number, pickupDay, pickupTime, method, locationName, locationId, clientName, address, phone, notes, cakeOrderNumber, protocol,
          sentFrom, dispatchId, sentAt: order.sentAt!.toISOString(), deliveredAt: order.deliveredAt?.toISOString() ?? null, items: order.items as unknown as Item[],
          replenishesFreeStock: Boolean(order.deliveredAt && order.deliveredAt <= order.sentAt!
            && dispatchId && replenishedByDispatch.get(dispatchId)?.has(id)),
        }
      })
      const printedAt = new Date()
      const snapshot: HourReportSnapshot = { type: 'hour-report', pickupDay, hour, requestedOrderIds, orders, freeItems: [] }
      const report = await tx.cozonacDispatch.create({ data: {
        requestId, locationId: 'hour-report', locationName: 'Raport orar', createdById: adminId, createdAt: printedAt, snapshot,
      }, select: { id: true } })
      const marked = await tx.cozonacOrder.updateMany({
        where: { id: { in: orders.map(order => order.id) }, printedAt: null, sentAt: { not: null } }, data: { printedAt },
      })
      if (marked.count !== orders.length) throw new Error('Selecția din raportul orar s-a modificat în timpul salvării.')
      return { status: 201, id: report.id }
    }, { maxWait: 5_000, timeout: 15_000 })
    res.set('Cache-Control', 'private, no-store')
    return res.status(result.status).json(result.id ? { id: result.id } : { error: result.error })
  } catch (error) { next(error) }
})

router.get('/reports/hour/:id', async (req, res, next) => {
  try {
    const report = await prisma.cozonacDispatch.findUnique({ where: { id: req.params.id } })
    const snapshot = report?.snapshot as unknown as HourReportSnapshot | undefined
    if (!report || snapshot?.type !== 'hour-report') return res.status(404).json({ error: 'Raportul orar nu a fost găsit.' })
    const groups = new Map<string, HourReportOrder[]>()
    for (const order of snapshot.orders) {
      const rows = groups.get(order.locationId) ?? []
      rows.push(order)
      groups.set(order.locationId, rows)
    }
    const interval = snapshot.hour === null ? 'Fără oră' : hourInterval(snapshot.hour)
    const hourSlug = snapshot.hour === null ? 'fara-ora' : String(snapshot.hour).padStart(2, '0')
    renderPdf(res, `cozonaci-ora-${snapshot.pickupDay}-${hourSlug}-${report.id.slice(0, 8)}.pdf`, pdf => {
      title(pdf, 'Raport orar • Cozonaci', `${displayDay(snapshot.pickupDay)} / ${interval} / Raport ${report.id.slice(0, 8)}`)
      const all = totals(snapshot.orders.flatMap(order => order.items))
      box(pdf, `Total general  •  ${countItems(all)} buc.  •  ${snapshot.orders.length} ${snapshot.orders.length === 1 ? 'comandă' : 'comenzi'}`,
        summaryStyle, `${sizeTotals(all)}\nÎntocmit la ${niceTimestamp.format(report.createdAt)}`)

      for (const rows of groups.values()) {
        const { locationName, method } = rows[0]
        const reserved = totals(rows.filter(order => !order.replenishesFreeStock).flatMap(order => order.items))
        const replenished = totals(rows.filter(order => order.replenishesFreeStock).flatMap(order => order.items))
        const details = [
          reserved.length ? `Comenzi: ${countItems(reserved)} buc.  •  ${formatItems(reserved)}` : '',
          replenished.length ? `Reaprovizionare stoc liber: ${countItems(replenished)} buc.  •  ${formatItems(replenished)}` : '',
        ].filter(Boolean).join('\n')
        pdf.doc.moveDown(0.35)
        box(pdf, method === 'delivery' ? `${locationName} / Curier` : locationName, groupStyle, details, 45)
        for (const order of rows) {
          const route = order.sentFrom === 'local' ? 'Alocată local' : 'Expediată'
          const state = order.replenishesFreeStock ? 'Deja predată / reaprovizionare' : order.deliveredAt ? `Predată / ${route.toLowerCase()}` : route
          const label = `#${order.number}C  •  ${reportTime(order.pickupTime)}  •  ${state}`
          const contact = [order.clientName, ...(order.method === 'delivery' ? [order.phone, order.address] : [])].filter(Boolean).join(' / ')
          const linked = [order.protocol ? 'Protocol' : '', order.cakeOrderNumber !== null ? `Comandă tort #${order.cakeOrderNumber}` : ''].filter(Boolean).join(' / ')
          const body = [contact, linked, formatItems(order.items), order.notes].filter(Boolean).join('\n')
          box(pdf, label, flagStyle(true), body)
        }
      }
    })
  } catch (error) { next(error) }
})

type SummaryRow = { name: string; total: number; protocol: number; free?: number }

function renderAssortments(pdf: ReportPdf, groups: (SummaryRow & { rows: SummaryRow[] })[], startPage: () => void, separateFree: boolean) {
  const { doc, text, bold } = pdf
  const { margins, width, height } = doc.page
  const left = margins.left
  const right = width - margins.right
  const freeX = right - (separateFree ? 76 : 0)
  const protocolX = freeX - 135
  const totalX = protocolX - (separateFree ? 82 : 115)
  const nameWidth = totalX - left - 18
  function rowHeight(name: string, size: number) {
    return doc.font(bold).fontSize(size).heightOfString(text(name), { width: nameWidth }) + 18
  }
  function row(item?: SummaryRow, subtotal = false) {
    const header = !item
    const name = item?.name ?? 'Sortiment'
    const label = text(name)
    const h = rowHeight(name, header ? 12 : 14)
    const y = doc.y
    doc.rect(left, y, right - left, h).fill(header ? '#263F78' : subtotal ? '#E6EDFF' : '#FFFFFF')
    doc.rect(protocolX, y, freeX - protocolX, h).fill(header ? '#803B08' : subtotal ? '#FFE09B' : '#FFF6E0')
    doc.fillColor(header ? '#FFFFFF' : ink).text(label, left + 9, y + 9, { width: nameWidth })
    const total = separateFree ? 'Comenzi' : 'Total trimis'
    doc.text(item ? String(item.total) : total, totalX, y + 9, { width: protocolX - totalX - 10, align: 'right' })
    if (separateFree) doc.text(item ? String(item.free) : 'La liber', freeX, y + 9, { width: right - freeX - 10, align: 'right' })
    doc.fillColor(header ? '#FFFFFF' : '#713208').text(item ? String(item.protocol) : 'Din care Protocol', protocolX, y + 9,
      { width: freeX - protocolX - 10, align: 'right' })
    doc.moveTo(left, y + h).lineTo(right, y + h).lineWidth(0.5).stroke('#D5DDED')
    doc.x = left
    doc.y = y + h
  }
  startPage()
  for (const group of groups) {
    const headingHeight = rowHeight('Sortiment', 12) + rowHeight(group.name, 14)
    const heading = () => {
      row()
      row(group, true)
    }
    if (doc.y + headingHeight + rowHeight(group.rows[0]?.name ?? '', 14) > height - margins.bottom) {
      doc.addPage()
      startPage()
    }
    heading()
    for (const item of group.rows) {
      if (doc.y + rowHeight(item.name, 14) > height - margins.bottom) {
        doc.addPage()
        startPage()
        heading()
      }
      row(item)
    }
    doc.y += 14
  }
}

function reportPeriod(from?: string, to?: string) {
  if (!from && !to) return 'Toată perioada'
  if (!from) return 'Până la ' + displayDay(to!)
  if (!to) return 'De la ' + displayDay(from)
  return from === to ? displayDay(from) : displayDay(from) + ' – ' + displayDay(to)
}

router.post('/reports/sent-summary', async (req, res, next) => {
  try {
    const { from, to, locationIds = [], format = 'json', version } = req.body ?? {}
    if (!isReportDay(from) || !isReportDay(to) || from > to || !['json', 'pdf'].includes(format) ||
      !Array.isArray(locationIds) || locationIds.length > 200 || !locationIds.every(isReportId)) {
      return res.status(400).json({ error: 'Verifică perioada, locațiile și formatul raportului.' })
    }
    const ids = [...new Set<string>(locationIds)].sort()
    const report = await prisma.$transaction(tx => loadSentReport(tx, from, to, ids), { isolationLevel: 'RepeatableRead' })
    res.set('Cache-Control', 'private, no-store')
    if (format === 'json') return res.json(report)
    if (version !== undefined && version !== report.version) {
      return res.status(409).json({ error: 'Cantitățile s-au schimbat. Actualizează raportul.' })
    }
    const groups = report.locations.length === 1 ? report.locations : [{ ...report, name: 'Total general' }, ...report.locations]
    renderPdf(res, `cozonaci-trimisi-${from}-${to}.pdf`, pdf => renderAssortments(pdf, groups, () => {
      title(pdf, 'Cozonaci trimiși', reportPeriod(from, to) + '  ·  Data expedierii din laborator')
      line(pdf, 'Include marfa la liber. Cantitățile sunt exprimate în bucăți.', false, 11)
    }, false))
  } catch (error) { next(error) }
})

router.post('/reports/summary', async (req, res, next) => {
  try {
    const { orderIds, from, to, locationIds = [], hours = [] } = req.body ?? {}
    const { includeOrders: ordersFlag, includeTotals: totalsFlag } = req.body ?? {}
    const defaults = ordersFlag === undefined && totalsFlag === undefined
    const includeOrders = defaults || ordersFlag === true
    const includeTotals = defaults || totalsFlag === true
    if ((!includeOrders && !includeTotals) || (ordersFlag !== undefined && typeof ordersFlag !== 'boolean')
      || (totalsFlag !== undefined && typeof totalsFlag !== 'boolean')) {
      return res.status(400).json({ error: 'Alege ce conține raportul.' })
    }

    const selected = orderIds !== undefined
    let where: Prisma.CozonacOrderWhereInput
    if (selected) {
      if (!Array.isArray(orderIds) || orderIds.length < 1 || orderIds.length > MAX_SELECTED_ORDERS
        || !orderIds.every(id => typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id && !id.includes('\0'))
        || new Set(orderIds).size !== orderIds.length) {
        return res.status(400).json({ error: 'Selectează între 1 și 5000 de comenzi distincte pentru raport.' })
      }
      where = { id: { in: orderIds } }
    } else {
      if ((from && !isReportDay(from)) || (to && !isReportDay(to)) ||
        (from && to && from > to) || !Array.isArray(locationIds) || locationIds.length > 200 ||
        !locationIds.every(id => typeof id === 'string') || !Array.isArray(hours) || hours.length > 25 ||
        !hours.every(hour => hour === null || (Number.isInteger(hour) && hour >= 0 && hour <= 23))) {
        return res.status(400).json({ error: 'Verifică filtrele raportului.' })
      }
      where = {
        ...(from || to ? { pickupDay: { ...(from && { gte: from }), ...(to && { lte: to }) } } : {}),
        ...(locationIds.length ? { locationId: { in: locationIds } } : {}),
      }
    }

    const rows = await prisma.cozonacOrder.findMany({ where: { ...where, cancelledAt: null } })
    if (selected && rows.length !== orderIds.length) {
      return res.status(404).json({ error: 'Cel puțin o comandă selectată nu a fost găsită.' })
    }
    const orders = rows.filter(order => selected || !hours.length || hours.includes(reportHour(order.pickupTime)))
    const shipmentIds = [...new Set(orders.flatMap(order => order.dispatchId ? [order.dispatchId] : []))]
    const shipments = selected && !shipmentIds.length ? [] : await prisma.cozonacDispatch.findMany({
      where: {
        snapshot: { path: ['type'], equals: 'shipment' },
        ...(selected ? { id: { in: shipmentIds } } : {
          ...(locationIds.length && { locationId: { in: locationIds } }),
          ...((from || to) && { createdAt: {
            ...(from && { gte: nearbyUtcDay(from, -1) }),
            ...(to && { lt: nearbyUtcDay(to, 2) }),
          } }),
        }),
      },
      select: { id: true, locationId: true, locationName: true, createdAt: true, snapshot: true, freeCancelledAt: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
    const freeShipments = shipments.flatMap(shipment => {
      const shippedDay = dayKey.format(shipment.createdAt)
      const shippedHour = Number(clockHour.format(shipment.createdAt))
      if (!selected && ((from && shippedDay < from) || (to && shippedDay > to) || (hours.length && !hours.includes(shippedHour)))) return []
      const snapshot = shipment.snapshot as unknown as ShipmentSnapshot
      const replenished = snapshot.orders.filter(order => order.replenishesFreeStock).flatMap(order => order.items)
      const items = totals([...(shipment.freeCancelledAt ? [] : snapshot.freeItems), ...replenished])
      return items.length ? [{ ...shipment, items, replenished: countItems(replenished) }] : []
    })
    if (!selected) {
      const summary = periodSummary(orders, freeShipments)
      const period = reportPeriod(from, to)
      const count = orders.length + (orders.length === 1 ? ' comandă' : ' comenzi')
      return renderPdf(res, 'sumar-cozonaci.pdf', pdf => {
        renderAssortments(pdf, summary.groups, () => {
          title(pdf, 'Sumar cozonaci', period + '  ·  ' + count)
          box(pdf, 'Total comenzi  •  ' + summary.total + (summary.total === 1 ? ' cozonac' : ' cozonaci'), summaryStyle,
            summary.large + ' mari / ' + (summary.total - summary.large) + ' mici')
          box(pdf, 'Din care Protocol  •  ' + summary.protocol + ' buc.',
            { fill: '#FFF6E0', stroke: '#F6D48C', heading: '#713208', size: 16 })
          box(pdf, 'Trimise la liber  •  ' + summary.free + ' buc.', summaryStyle)
          pdf.doc.y += 6
        }, true)
        if (!summary.groups.length) line(pdf, 'Nu există comenzi sau expedieri pentru filtrele alese.')
      })
    }

    // Only explicit order selections use the individual order layout.
    const now = new Date()
    const today = dayKey.format(now)
    const rank = (value: string) => value === today ? 0 : value > today ? 1 : 2
    const byDay = (a: string, b: string) => rank(a) - rank(b) || (a < today ? b.localeCompare(a) : a.localeCompare(b))
    orders.sort((a, b) => byDay(a.pickupDay, b.pickupDay)
        || (reportHour(a.pickupTime) ?? 24) - (reportHour(b.pickupTime) ?? 24)
        || a.locationName.localeCompare(b.locationName, 'ro')
        || a.pickupTime.localeCompare(b.pickupTime) || a.number - b.number)
    const groups = new Map<string, { day: string; label: string; orders: typeof orders }>()
    for (const order of orders) {
      const hour = reportHour(order.pickupTime)
      const interval = hour === null ? 'Fără oră' : hourInterval(hour)
      const key = JSON.stringify([order.pickupDay, hour, order.locationId, order.method])
      const group = groups.get(key) ?? { day: order.pickupDay, label: `${interval}  •  ${reportDestination(order)}`, orders: [] }
      group.orders.push(order)
      groups.set(key, group)
    }
    renderPdf(res, 'sumar-cozonaci.pdf', pdf => {
      title(pdf, 'Sumar cozonaci', `${orders.length} ${orders.length === 1 ? 'comandă' : 'comenzi'} / ${niceTimestamp.format(now)}`)
      const all = totals(orders.flatMap(order => order.items as unknown as Item[]))
      const quantity = countItems(all)
      box(pdf, `Total comenzi  •  ${quantity} ${quantity === 1 ? 'cozonac' : 'cozonaci'}`, summaryStyle, sizeTotals(all))
      if (freeShipments.length) {
        const freeTotals = totals(freeShipments.flatMap(shipment => shipment.items))
        box(pdf, `Trimise la liber  •  ${countItems(freeTotals)} buc.`, summaryStyle, formatItems(freeTotals))
      }
      if (!orders.length) line(pdf, 'Nu există comenzi pentru filtrele alese.')
      if (includeTotals) {
        for (const [size, label] of [['large', 'Cozonaci mari'], ['small', 'Cozonaci mici']]) {
          const items = all.filter(item => item.size === size)
          if (items.length) line(pdf, `${label} (${countItems(items)})  •  ${formatItems(items)}`, true, 11)
        }
      }
      let previousDay: string | undefined
      for (const group of groups.values()) {
        const items = totals(group.orders.flatMap(order => order.items as unknown as Item[]))
        pdf.doc.moveDown(0.35)
        if (previousDay !== group.day) {
          box(pdf, `${displayDay(group.day)}${group.day === today ? '  •  Astăzi' : ''}`, dateStyle, '', includeOrders ? 95 : 65)
          previousDay = group.day
        }
        const groupTotals = includeTotals ? [`${countItems(items)} buc.  •  ${sizeTotals(items)}`, formatItems(items)].filter(Boolean).join('\n') : ''
        box(pdf, group.label, groupStyle, groupTotals, includeOrders ? 45 : 0)
        if (includeOrders) for (const order of group.orders) {
          const status = order.deliveredAt ? 'Predat' : order.sentAt ? 'Trimis' : order.preparedAt ? 'Pregătit' : 'Nepregătit'
          const contents = formatItems(order.items as unknown as Item[])
          box(pdf, `#${order.number}C  •  ${reportTime(order.pickupTime)}  •  ${status}`, flagStyle(!!order.sentAt || !!order.deliveredAt),
            [order.clientName, contents].filter(Boolean).join('  •  '))
        }
      }
      if (freeShipments.length) {
        pdf.doc.moveDown(0.6)
        box(pdf, 'Loturi trimise la liber', summaryStyle, 'În ordinea datei și orei de expediere.', 45)
        for (const shipment of freeShipments) {
          const replenishment = shipment.replenished ? `\nDin comenzi deja predate: ${shipment.replenished} buc.` : ''
          box(pdf, `${shipment.locationName}  •  ${niceTimestamp.format(shipment.createdAt)}`, groupStyle,
            `${formatItems(shipment.items)}${replenishment}`)
        }
      }
    })
  } catch (error) { next(error) }
})

export default router
