import multer from 'multer'
import { Request, type RequestHandler } from 'express'

// Use memory storage for Railway (files will be uploaded to cloud storage)
const storage = multer.memoryStorage()

const fileFilter = (req: Request, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  if (file.mimetype.startsWith('image/')) {
    cb(null, true)
  } else {
    cb(new Error('Only image files are allowed'))
  }
}

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024, // Reduced to 5MB per file to prevent memory issues
    files: 3, // Limit to 3 files per request to prevent memory overload
    fields: 1,
    fieldSize: 1024,
  },
})

// Accept common field names we use in clients
// Reduced maxCount from 10 to 3 to prevent memory exhaustion on Railway
export const uploadPhotos = upload.fields([
  { name: 'photo', maxCount: 3 },
  { name: 'photos', maxCount: 3 },
  { name: 'file', maxCount: 3 },
])

const orderPhotoUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 5 * 1024 * 1024, files: 12, fields: 1, fieldSize: 1024 * 1024 },
}).any()

function validatePhotos(parse: RequestHandler, limit: number): RequestHandler {
  return (req, res, next) => {
    parse(req, res, (error?: unknown) => {
      if (!error) return next()
      const isFileSize = error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE'
      const isFileCount = error instanceof multer.MulterError && error.code === 'LIMIT_FILE_COUNT'
      return res.status(isFileSize ? 413 : 400).json({
        error: isFileSize ? 'Fiecare imagine poate avea maximum 5 MB.' : isFileCount
          ? `Poți adăuga cel mult ${limit} imagini la o salvare.` : 'Încarcă doar fișiere imagine valide.',
      })
    })
  }
}

export const uploadAny = validatePhotos(upload.any(), 3)
export const uploadOrderPhotos = validatePhotos(orderPhotoUpload, 12)

const audioFilter = (req: Request, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  if (file.mimetype.startsWith('audio/') || file.mimetype === 'application/ogg') {
    cb(null, true)
  } else {
    cb(new Error('Only audio files are allowed'))
  }
}

const audioUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: audioFilter,
  limits: {
    fileSize: 25 * 1024 * 1024, // 25MB - Whisper API limit
    files: 1,
  },
})

export const uploadAudio = audioUpload.single('audio')

export default upload















