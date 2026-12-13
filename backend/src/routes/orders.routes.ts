import { Request, Response, Router } from 'express'
import { createOrder, getOrder, listOrders, getNextOrderNumber, getUserOrders, getMyStaffNames, updateMyStaffNames, getDeliveryLocations } from '../controllers/orders.controller'
import { generatePDF } from '../services/pdf.service'
import { sendOrderEmail, getDevCcEmail } from '../services/email.service'
import prisma from '../lib/prisma'
import fs from 'fs'
import { authenticate } from '../middleware/auth.middleware'
import { authenticateOrderEditor, requireOrderAdmin, requireOwnOrder } from '../middleware/order-edit-session'
import { getOrderDetails, updateOwnOrder } from '../controllers/admin.controller'
import { uploadOrderPhotos } from '../middleware/upload.middleware'

const router = Router()

router.post('/', createOrder)
router.get('/next-number', getNextOrderNumber)
router.get('/delivery-locations', authenticate, getDeliveryLocations)
router.get('/my-orders', authenticate, getUserOrders)
router.get('/staff-names', authenticate, getMyStaffNames)
router.put('/staff-names', authenticate, updateMyStaffNames)
router.get('/:id/editable', authenticateOrderEditor, requireOwnOrder, getOrderDetails)
router.put('/:id', authenticateOrderEditor, requireOwnOrder, uploadOrderPhotos, updateOwnOrder)
router.get('/:id/print', authenticateOrderEditor, requireOwnOrder, (req, res) => serveOrderPDF(req, res, false))
router.get('/:id', getOrder)
router.get('/', authenticateOrderEditor, requireOrderAdmin, listOrders)

const FALLBACK_EMAIL = 'abucur@gmail.com'

async function getConfiguredRecipientEmail(): Promise<string> {
  try {
    const config = await prisma.globalConfig.findUnique({
      where: { category_key: { category: 'pdfSettings', key: 'settings' } },
    })
    if (config && config.value && typeof config.value === 'object') {
      const val = config.value as Record<string, unknown>
      if (typeof val.recipientEmail === 'string' && val.recipientEmail) {
        return val.recipientEmail
      }
    }
  } catch (err) {
    console.error('[Email] Eroare la citirea recipientEmail din config:', err)
  }
  return FALLBACK_EMAIL
}

function getEmailErrorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'response' in err) {
    const res = (err as { response?: { data?: { error?: string; error_description?: string; message?: string } } }).response
    const data = res?.data
    if (data?.error_description) return data.error_description
    if (data?.error) return data.error
    if (data?.message) return data.message
  }
  if (err instanceof Error) return err.message
  return String(err)
}

router.post('/:id/generate-pdf', async (req, res) => {
  try {
    const { id } = req.params
    const { sendEmail: shouldSendEmail, recipientEmail } = req.body || {}
    const { filepath: pdfPath, orderNumber, splitDelivery } = await generatePDF(id)

    // Look up hasPastry to decide whether to send the email twice
    const order = await prisma.order.findUnique({
      where: { id },
      select: { hasPastry: true },
    })

    const targetEmail = recipientEmail || await getConfiguredRecipientEmail()
    const willSendEmail = shouldSendEmail !== false && !!targetEmail

    let emailSent = false
    let emailError: string | undefined

    if (willSendEmail) {
      try {
        const ccEmail = await getDevCcEmail().catch(() => null)
        await sendOrderEmail(orderNumber, targetEmail, pdfPath, ccEmail ?? undefined)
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
        console.log(
          `[Email] Trimis cu succes comanda #${orderNumber} către ${targetEmail}${
            order?.hasPastry ? ' (x2 cu patiserie)' : ''
          }${ccEmail ? ` (CC: ${ccEmail})` : ''}`,
        )
      } catch (err) {
        emailError = getEmailErrorMessage(err)
        console.error(`[Email] Eroare comanda #${orderNumber}:`, emailError, err)
      }
    }

    res.json({
      success: true,
      pdfPath,
      emailQueued: willSendEmail,
      emailSent: willSendEmail ? emailSent : undefined,
      emailError: emailError ?? undefined,
    })
  } catch (error) {
    console.error('Error generating PDF:', error)
    console.error('Error stack:', error instanceof Error ? error.stack : 'No stack trace')
    res.status(500).json({ 
      error: 'Failed to generate PDF',
      message: error instanceof Error ? error.message : 'Unknown error',
      details: process.env.NODE_ENV === 'development' ? (error instanceof Error ? error.stack : String(error)) : undefined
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

router.get('/:id/pdf', (req, res) => serveOrderPDF(req, res, true))

export default router

