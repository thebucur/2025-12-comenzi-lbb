import { Request, Response, Router } from 'express'
import { createOrder, getOrder, listOrders, getNextOrderNumber, getUserOrders, getMyStaffNames, updateMyStaffNames, getDeliveryLocations } from '../controllers/orders.controller'
import { generatePDF } from '../services/pdf.service'
import { sendOrderEmail, getDevCcEmail } from '../services/email.service'
import prisma from '../lib/prisma'
import fs from 'fs'
import { authenticateOrderEditor, requireOperator, requireOrderAdmin, requireOwnOrder, requireOrderAccess } from '../middleware/order-edit-session'
import { getOrderDetails, updateOwnOrder } from '../controllers/admin.controller'
import { uploadOrderPhotos } from '../middleware/upload.middleware'

const router = Router()
router.use(authenticateOrderEditor)

router.post('/', requireOperator, createOrder)
router.get('/next-number', requireOperator, getNextOrderNumber)
router.get('/delivery-locations', getDeliveryLocations)
router.get('/my-orders', requireOperator, getUserOrders)
router.get('/staff-names', requireOperator, getMyStaffNames)
router.put('/staff-names', requireOperator, updateMyStaffNames)
router.get('/:id/editable', requireOperator, requireOwnOrder, getOrderDetails)
router.put('/:id', requireOperator, requireOwnOrder, uploadOrderPhotos, updateOwnOrder)
router.get('/:id/print', requireOperator, requireOwnOrder, (req, res) => serveOrderPDF(req, res, false))
router.get('/:id', requireOrderAccess, getOrder)
router.get('/', requireOrderAdmin, listOrders)

const FALLBACK_EMAIL = process.env.ORDER_RECIPIENT_EMAIL || ''

async function getConfiguredRecipientEmail(): Promise<string> {
  try {
    const config = await prisma.globalConfig.findUnique({
      where: { category_key: { category: 'pdfSettings', key: 'settings' } },
    })
    if (config && config.value && typeof config.value === 'object') {
      const val = config.value as Record<string, unknown>
      if (typeof val.recipientEmail === 'string' && val.recipientEmail) {
        return val.recipientEmail.trim()
      }
    }
  } catch (err) {
    console.error('[Email] Eroare la citirea recipientEmail din config:', err)
  }
  return FALLBACK_EMAIL
}

router.post('/:id/generate-pdf', requireOrderAccess, async (req, res) => {
  let temporaryPdf: string | undefined
  try {
    const { id } = req.params
    const { sendEmail: shouldSendEmail } = req.body || {}
    const reprint = req.body?.reprint === true && shouldSendEmail === true
    const { filepath: pdfPath, orderNumber, splitDelivery } = await generatePDF(id, { persistPath: !reprint })
    if (reprint) temporaryPdf = pdfPath

    // Look up hasPastry to decide whether to send the email twice
    const order = await prisma.order.findUnique({
      where: { id },
      select: { hasPastry: true },
    })

    const targetEmail = await getConfiguredRecipientEmail()
    const willSendEmail = shouldSendEmail === true && !!targetEmail && /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(targetEmail)

    let emailSent = false
    let emailError: string | undefined

    if (willSendEmail) {
      let firstSent = false
      try {
        const ccEmail = await getDevCcEmail().catch(() => null)
        await sendOrderEmail(orderNumber, targetEmail, pdfPath, ccEmail ?? undefined)
        firstSent = true
        // If the order also contains pastry, send a second print email so the
        // print shop produces an extra sheet specifically for patiserie.
        if (order?.hasPastry) {
          const pastryPdf = splitDelivery ? await generatePDF(id, { persistPath: false, pastryOnly: true }) : null
          try {
            await sendOrderEmail(orderNumber, targetEmail, pastryPdf?.filepath ?? pdfPath, ccEmail ?? undefined, {
              subjectSuffix: ' - PATISERIE',
              bodyPrefix: 'Foaie suplimentară pentru patiserie. ',
            })
          } finally {
            if (pastryPdf) fs.unlink(pastryPdf.filepath, (error) => {
              if (error) console.error('Error removing temporary pastry PDF:', error)
            })
          }
        }
        emailSent = true
      } catch {
        emailError = firstSent
          ? 'Comanda a fost trimisă, dar foaia pentru patiserie nu a fost confirmată. Verifică înainte de a retrimite.'
          : 'Trimiterea e-mailului a eșuat. Verifică setările sau contactează administratorul.'
      }
    } else if (shouldSendEmail === true) {
      emailError = 'Adresa destinatarului nu este configurată corect.'
    }

    res.json({
      success: true,
      emailQueued: willSendEmail,
      emailSent: shouldSendEmail === true ? emailSent : undefined,
      emailError: emailError ?? undefined,
    })
  } catch (error) {
    console.error('Error generating PDF:', error)
    res.status(500).json({ error: 'Failed to generate PDF' })
  } finally {
    if (temporaryPdf) fs.unlink(temporaryPdf, error => {
      if (error) console.error('Error removing temporary reprint:', error)
    })
  }
})

async function serveOrderPDF(req: Request, res: Response, persistPath: boolean) {
  try {
    const { id } = req.params
    const { filepath: pdfPath, orderNumber } = await generatePDF(id, { persistPath })

    res.setHeader('Cache-Control', 'no-store')
    res.download(pdfPath, `comanda-${orderNumber}.pdf`, (error) => {
      if (!persistPath) fs.unlink(pdfPath, (cleanupError) => {
        if (cleanupError) console.error('Error removing temporary reprint:', cleanupError)
      })
      if (error && !res.headersSent) res.status(500).end()
      else if (error) res.destroy(error)
    })
  } catch (error) {
    console.error('Error serving PDF:', error)
    res.status(500).json({ error: 'Failed to serve PDF' })
  }
}

router.get('/:id/pdf', requireOrderAccess, (req, res) => serveOrderPDF(req, res, false))

export default router

