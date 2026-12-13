import { Router } from 'express'
import { uploadPhoto, uploadFoaieDeZahar, getPhotosBySessionId, markPhotosAsSent, removePendingPhoto } from '../controllers/upload.controller'
import { uploadAny } from '../middleware/upload.middleware'

const router = Router()

// Accept both single and multiple files, and tolerate any field name
router.post('/:sessionId', uploadAny, uploadPhoto)

// Endpoint for foaie de zahar upload (single file, no compression)
router.post('/:sessionId/foaie-de-zahar', uploadAny, uploadFoaieDeZahar)

// Endpoint to get photos by session ID
router.get('/:sessionId/photos', getPhotosBySessionId)
router.delete('/:sessionId/photo', removePendingPhoto)

// Endpoint to mark photos as sent (ready to be displayed in main app)
router.post('/:sessionId/send', markPhotosAsSent)

export default router
