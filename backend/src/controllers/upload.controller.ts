import { Request, Response } from 'express'
import { Prisma } from '@prisma/client'
import { v4 as uuidv4 } from 'uuid'
import fs from 'fs/promises'
import path from 'path'
import prisma from '../lib/prisma'
import { orderPhotoDirectory as UPLOAD_DIR, storeOrderPhoto } from '../services/order-photo-storage'

// Use Railway persistent volume for production, local directory for development
// Railway volume should be mounted at /app/storage

interface PendingPhoto {
  url: string
  path: string
  filename: string
  isFoaieDeZahar?: boolean
  isOtherProducts?: boolean
}

const PENDING_UPLOAD_TTL_DAYS = Number(process.env.PENDING_UPLOAD_TTL_DAYS || 7)
const MAX_CAKE_PHOTOS = 3
const MAX_OTHER_PRODUCT_PHOTOS = 2

async function cakeKeyForSession(db: Pick<Prisma.TransactionClient, 'orderCake'>, sessionId: string, orderId: string) {
  const cake = await db.orderCake.findFirst({ where: { photoKey: sessionId, orderId }, select: { photoKey: true } })
  return cake?.photoKey ?? null
}

async function countSessionPhotos(
  sessionId: string,
  isOtherProducts: boolean,
  orderId: string | null,
): Promise<number> {
  const pendingCount = await prisma.uploadPhoto.count({
    where: {
      uploadSessionId: sessionId,
      linkedAt: null,
      isFoaieDeZahar: false,
      isOtherProducts,
    },
  })

  if (!orderId) return pendingCount

  const orderCount = await prisma.photo.count({
    where: {
      orderId,
      cakeKey: isOtherProducts ? null : await cakeKeyForSession(prisma, sessionId, orderId),
      isFoaieDeZahar: false,
      isOtherProducts,
    },
  })

  return pendingCount + orderCount
}

async function ensureUploadSession(sessionId: string) {
  return prisma.uploadSession.upsert({
    where: { id: sessionId },
    create: { id: sessionId },
    update: {},
    select: { id: true, orderId: true },
  })
}

async function saveSessionPhoto(sessionId: string, photo: PendingPhoto) {
  await prisma.$transaction(async tx => {
    // Serialize linking and uploads so an upload finishing during submission still lands on its cake.
    const { orderId } = await tx.uploadSession.update({
      where: { id: sessionId }, data: { updatedAt: new Date() }, select: { orderId: true },
    })
    const isFoaieDeZahar = photo.isFoaieDeZahar ?? false
    const isOtherProducts = photo.isOtherProducts ?? false
    if (orderId) {
      const cakeKey = isOtherProducts ? null : await cakeKeyForSession(tx, sessionId, orderId)
      await tx.photo.create({ data: { orderId, url: photo.url, path: photo.path, cakeKey, isFoaieDeZahar, isOtherProducts } })
      return
    }
    await tx.uploadPhoto.create({ data: {
      uploadSessionId: sessionId, url: photo.url, path: photo.path, filename: photo.filename, isFoaieDeZahar, isOtherProducts,
    } })
  })
}

async function cleanupOldPendingUploads(): Promise<void> {
  const cutoff = new Date(Date.now() - PENDING_UPLOAD_TTL_DAYS * 24 * 60 * 60 * 1000)
  try {
    await prisma.uploadPhoto.deleteMany({
      where: {
        linkedAt: null,
        createdAt: { lt: cutoff },
      },
    })
  } catch (err) {
    console.warn('[cleanupOldPendingUploads] failed:', err instanceof Error ? err.message : err)
  }
}

export const uploadPhoto = async (req: Request, res: Response) => {
  try {
    const files = (req.files as Express.Multer.File[]) || (req.file ? [req.file] : [])

    if (!files || files.length === 0) {
      return res.status(400).json({ error: 'No file provided' })
    }

    const { sessionId } = req.params
    const isOtherProducts =
      req.query.otherProducts === 'true' ||
      req.body?.otherProducts === true ||
      req.body?.otherProducts === 'true'

    const maxPhotos = isOtherProducts ? MAX_OTHER_PRODUCT_PHOTOS : MAX_CAKE_PHOTOS
    const uploadSession = await ensureUploadSession(sessionId)
    const existingCount = await countSessionPhotos(sessionId, isOtherProducts, uploadSession.orderId)

    if (existingCount >= maxPhotos) {
      return res.status(400).json({
        error: isOtherProducts
          ? 'Poți încărca maximum 2 poze pentru alte produse.'
          : 'Poți încărca maximum 3 poze.',
      })
    }

    const allowedFiles = files.slice(0, maxPhotos - existingCount)
    if (allowedFiles.length === 0) {
      return res.status(400).json({ error: 'Limita de poze a fost atinsă.' })
    }

    // Ensure upload directory exists
    await fs.mkdir(UPLOAD_DIR, { recursive: true })
    // Best-effort cleanup to avoid unbounded growth
    await cleanupOldPendingUploads()

    const results: PendingPhoto[] = []

    // Process files SEQUENTIALLY to prevent memory spikes
    // This is critical for Railway's limited memory environment
    for (const file of allowedFiles) {
      try {
        console.log(`Processing file ${file.originalname} (${(file.size / 1024 / 1024).toFixed(2)}MB)`)
        
        const stored = await storeOrderPhoto(file)
        file.buffer = Buffer.alloc(0)
        await saveSessionPhoto(sessionId, { ...stored, isOtherProducts })
        results.push(stored)
      } catch (fileErr) {
        console.error('File processing failed', {
          filename: file.originalname,
          mimetype: file.mimetype,
          size: file.size,
          error: fileErr,
        })
        // Continue processing the remaining files.
      }
    }

    if (results.length === 0) {
      return res.status(500).json({
        error: 'Failed to process any images',
        message: 'All file uploads failed',
      })
    }

    // Keep backwards compatibility: return first url plus full list
    const first = results[0]
    res.json({ url: first?.url, filename: first?.filename, photos: results.map((r) => ({ url: r.url, filename: r.filename })) })
  } catch (error) {
    console.error('Error uploading photo:', {
      error,
      filesMeta: Array.isArray(req.files)
        ? (req.files as Express.Multer.File[]).map((f) => ({
            originalname: f.originalname,
            mimetype: f.mimetype,
            size: f.size,
          }))
        : undefined,
      uploadDir: UPLOAD_DIR,
      sessionId: req.params.sessionId,
    })
    res.status(500).json({
      error: 'Failed to upload photo',
      message: error instanceof Error ? error.message : 'Unknown error',
    })
  }
}

export async function sessionHasOtherProductPhotos(sessionId: string | null | undefined): Promise<boolean> {
  if (!sessionId || String(sessionId).trim() === '') return false
  const count = await prisma.uploadPhoto.count({
    where: {
      uploadSessionId: String(sessionId).trim(),
      isOtherProducts: true,
    },
  })
  return count > 0
}

export class PhotoSessionConflict extends Error {}

export async function linkSessionToOrder(tx: Prisma.TransactionClient, sessionId: string, orderId: string) {
  // Lock the upload session in the same transaction that creates the order.
  await tx.uploadSession.createMany({ data: { id: sessionId }, skipDuplicates: true })
  const result = await tx.uploadSession.updateMany({
    where: { id: sessionId, OR: [{ orderId: null }, { orderId }] },
    data: { orderId },
  })
  if (!result.count) throw new PhotoSessionConflict('Sesiunea foto aparține deja altei comenzi. Verifică pozele înainte de a trimite din nou.')

  const cakeKey = await cakeKeyForSession(tx, sessionId, orderId)
  const pending = await tx.uploadPhoto.findMany({
    where: { uploadSessionId: sessionId, linkedAt: null },
    orderBy: { createdAt: 'asc' },
  })

  for (const photo of pending) {
    const linked = await tx.photo.create({
      data: {
        orderId,
        url: photo.url,
        path: photo.path,
        isFoaieDeZahar: photo.isFoaieDeZahar,
        isOtherProducts: photo.isOtherProducts,
        cakeKey: photo.isOtherProducts ? null : cakeKey,
      },
      select: { id: true },
    })
    await tx.uploadPhoto.update({
      where: { id: photo.id },
      data: { linkedAt: new Date(), linkedPhotoId: linked.id },
    })
  }
}

export const getPhotosBySession = (sessionId: string): PendingPhoto[] => {
  // Kept for backward-compat in code paths; session photos are persisted in DB now.
  // Prefer `getPhotosBySessionId` endpoint.
  return []
}

export const removePendingPhoto = async (req: Request, res: Response) => {
  const { url } = req.body ?? {}
  if (typeof url !== 'string' || !url.startsWith('/uploads/')) return res.sendStatus(400)
  try {
    const result = await prisma.uploadPhoto.deleteMany({ where: {
      uploadSessionId: req.params.sessionId, url, linkedAt: null,
    } })
    if (!result.count) return res.sendStatus(404)
    return res.sendStatus(204)
  } catch (error) {
    console.error('Error removing pending photo:', error)
    return res.sendStatus(500)
  }
}

export const getPhotosBySessionId = async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params
    await ensureUploadSession(sessionId)
    const pendingPhotos = await prisma.uploadPhoto.findMany({
      where: { uploadSessionId: sessionId, linkedAt: null, isFoaieDeZahar: false, isOtherProducts: false },
      select: { id: true, url: true, path: true, filename: true },
      orderBy: { createdAt: 'asc' },
    })

    const pendingOtherProductPhotos = await prisma.uploadPhoto.findMany({
      where: { uploadSessionId: sessionId, linkedAt: null, isFoaieDeZahar: false, isOtherProducts: true },
      select: { id: true, url: true, path: true, filename: true },
      orderBy: { createdAt: 'asc' },
    })
    
    // Verify files exist before returning URLs (important for Railway's ephemeral filesystem)
    const verifiedPhotos = []
    for (const photo of pendingPhotos) {
      try {
        // Check if file exists on disk
        const fileExists = photo.path ? await fs.access(photo.path).then(() => true).catch(() => false) : false
        if (fileExists) {
          verifiedPhotos.push({
            url: photo.url,
            filename: photo.filename,
          })
        } else {
          console.warn(`Photo file not found on disk, skipping: ${photo.path} (URL: ${photo.url})`)
          await prisma.uploadPhoto.delete({ where: { id: photo.id } })
        }
      } catch (error) {
        console.error(`Error verifying photo file ${photo.path}:`, error)
      }
    }
    
    const verifiedOtherProductPhotos = []
    for (const photo of pendingOtherProductPhotos) {
      try {
        const fileExists = photo.path ? await fs.access(photo.path).then(() => true).catch(() => false) : false
        if (fileExists) {
          verifiedOtherProductPhotos.push({
            url: photo.url,
            filename: photo.filename,
          })
        } else {
          console.warn(`Other product photo file not found on disk, skipping: ${photo.path} (URL: ${photo.url})`)
          await prisma.uploadPhoto.delete({ where: { id: photo.id } })
        }
      } catch (error) {
        console.error(`Error verifying other product photo file ${photo.path}:`, error)
      }
    }
    
    // Also check for foaie de zahar and verify it exists
    const pendingFoaieDeZahar = await prisma.uploadPhoto.findFirst({
      where: { uploadSessionId: sessionId, linkedAt: null, isFoaieDeZahar: true },
      select: { id: true, url: true, path: true, filename: true },
      orderBy: { createdAt: 'desc' },
    })
    let foaieDeZahar = null
    
    if (pendingFoaieDeZahar) {
      try {
        const fileExists = pendingFoaieDeZahar.path
          ? await fs.access(pendingFoaieDeZahar.path).then(() => true).catch(() => false)
          : false
        if (fileExists) {
          foaieDeZahar = {
            url: pendingFoaieDeZahar.url,
            filename: pendingFoaieDeZahar.filename,
          }
        } else {
          console.warn(`Foaie de zahar file not found on disk, skipping: ${pendingFoaieDeZahar.path} (URL: ${pendingFoaieDeZahar.url})`)
          await prisma.uploadPhoto.delete({ where: { id: pendingFoaieDeZahar.id } })
        }
      } catch (error) {
        console.error(`Error verifying foaie de zahar file ${pendingFoaieDeZahar.path}:`, error)
        await prisma.uploadPhoto.delete({ where: { id: pendingFoaieDeZahar.id } }).catch(() => {})
      }
    }
    
    console.log(`Getting photos for session ${sessionId}:`, {
      pendingCount: pendingPhotos.length,
      verifiedCount: verifiedPhotos.length,
      otherProductPendingCount: pendingOtherProductPhotos.length,
      otherProductVerifiedCount: verifiedOtherProductPhotos.length,
      hasFoaieDeZahar: !!foaieDeZahar,
      foaieDeZaharUrl: foaieDeZahar?.url,
      removedCount: pendingPhotos.length - verifiedPhotos.length,
    })
    
    res.json({ 
      photos: verifiedPhotos, 
      otherProductPhotos: verifiedOtherProductPhotos,
      count: verifiedPhotos.length,
      foaieDeZahar 
    })
  } catch (error) {
    console.error('Error getting photos by session:', error)
    res.status(500).json({ error: 'Failed to get photos' })
  }
}

export const markPhotosAsSent = async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params
    // Photos are already stored, just confirm they're ready
    const pendingPhotosCount = await prisma.uploadPhoto.count({
      where: { uploadSessionId: sessionId, linkedAt: null, isFoaieDeZahar: false },
    })
    res.json({ 
      success: true, 
      message: 'Pozele au fost trimise',
      count: pendingPhotosCount,
    })
  } catch (error) {
    console.error('Error marking photos as sent:', error)
    res.status(500).json({ error: 'Failed to mark photos as sent' })
  }
}

export const uploadFoaieDeZahar = async (req: Request, res: Response) => {
  try {
    const file = req.file || (req.files && Array.isArray(req.files) ? req.files[0] : null)

    if (!file) {
      return res.status(400).json({ error: 'No file provided' })
    }

    const { sessionId } = req.params
    await ensureUploadSession(sessionId)

    // Ensure upload directory exists
    await fs.mkdir(UPLOAD_DIR, { recursive: true })
    await cleanupOldPendingUploads()

    try {
      // Save file WITHOUT compression - original size
      const originalExtension = path.extname(file.originalname) || '.jpg'
      const filename = `foaie-de-zahar-${uuidv4()}${originalExtension}`
      const filepath = path.join(UPLOAD_DIR, filename)

      // Save original file buffer directly (no compression)
      await fs.writeFile(filepath, file.buffer)

      // Return URL (in production, this would be a cloud storage URL)
      const url = `/uploads/${filename}`

      const photoData: PendingPhoto = { url, path: filepath, filename, isFoaieDeZahar: true }

      await saveSessionPhoto(sessionId, photoData)

      res.json({ url, filename })
    } catch (fileErr) {
      console.error('File processing failed', {
        filename: file.originalname,
        mimetype: file.mimetype,
        size: file.size,
        error: fileErr,
      })
      return res.status(500).json({
        error: 'Failed to process image',
        message: fileErr instanceof Error ? fileErr.message : 'Unknown error',
      })
    }
  } catch (error) {
    console.error('Error uploading foaie de zahar photo:', {
      error,
      fileMeta: req.file
        ? {
            originalname: req.file.originalname,
            mimetype: req.file.mimetype,
            size: req.file.size,
          }
        : undefined,
      uploadDir: UPLOAD_DIR,
      sessionId: req.params.sessionId,
    })
    res.status(500).json({
      error: 'Failed to upload foaie de zahar photo',
      message: error instanceof Error ? error.message : 'Unknown error',
    })
  }
}

