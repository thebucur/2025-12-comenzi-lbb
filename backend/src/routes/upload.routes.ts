import { Router, type RequestHandler } from 'express'
import {
  cancelUploadSession, getPhotosBySessionId, issueUploadQr, markPhotosAsSent, removePendingPhoto,
  uploadFoaieDeZahar, uploadPhoto,
} from '../controllers/upload.controller'
import { uploadAny } from '../middleware/upload.middleware'
import { authenticateOrderEditor, requireOperator } from '../middleware/order-edit-session'
import { validUploadToken } from '../services/photo-upload-session'

const router = Router()

// Validate the QR grant before buffering a file. It cannot grant access to
// listing, deleting, issuing another grant, or submitting the order.
function authorizeUpload(sugar = false): RequestHandler {
  return (req, res, next) => {
    const kind = sugar ? 'sugar' : req.query.otherProducts === 'true' ? 'other' : 'model'
    if (validUploadToken(req.headers.authorization, req.params.sessionId, kind)) return next()
    if (req.headers.authorization?.startsWith('Upload ')) {
      return res.status(401).json({ error: 'Codul QR a expirat sau nu corespunde produsului. Scanează un cod nou.' })
    }
    return authenticateOrderEditor(req, res, error => error ? next(error) : requireOperator(req, res, next))
  }
}

router.post('/:sessionId/qr', authenticateOrderEditor, requireOperator, issueUploadQr)
router.post('/:sessionId', authorizeUpload(), uploadAny, uploadPhoto)
router.post('/:sessionId/foaie-de-zahar', authorizeUpload(true), uploadAny, uploadFoaieDeZahar)
router.post('/:sessionId/send', authorizeUpload(), markPhotosAsSent)
router.get('/:sessionId/photos', authenticateOrderEditor, requireOperator, getPhotosBySessionId)
router.delete('/:sessionId/photo', authenticateOrderEditor, requireOperator, removePendingPhoto)
router.delete('/:sessionId', authenticateOrderEditor, requireOperator, cancelUploadSession)

export default router
