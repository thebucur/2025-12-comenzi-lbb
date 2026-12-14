import type { Request, Response } from 'express'
import type { Prisma } from '@prisma/client'
import fs from 'node:fs/promises'
import prisma from '../lib/prisma'
import {
  checkPhotoLimit, InvalidOrderPhoto, removeUnreferencedPhotos, storeOrderPhoto, type PhotoKind,
} from '../services/order-photo-storage'
import {
  issueUploadToken, lockUploadSession, PhotoSessionConflict, validSessionId, validUploadToken,
} from '../services/photo-upload-session'

export { linkSessionToOrder, PhotoSessionConflict } from '../services/photo-upload-session'

const pendingDays = Number(process.env.PENDING_UPLOAD_TTL_DAYS || 7)
const pendingLifetime = (Number.isFinite(pendingDays) && pendingDays > 0 ? pendingDays : 7) * 86_400_000
let nextCleanup = 0

function handleError(res: Response, error: unknown) {
  if (error instanceof InvalidOrderPhoto) return res.status(400).json({ error: error.message })
  if (error instanceof PhotoSessionConflict) return res.status(409).json({ error: error.message })
  console.error('Eroare la procesarea pozelor:', error)
  return res.status(500).json({ error: 'Pozele nu au putut fi procesate.' })
}

function invalidQr(res: Response) {
  return res.status(401).json({ error: 'Codul QR a expirat sau nu corespunde produsului. Scanează un cod nou.' })
}

async function deletePending(tx: Prisma.TransactionClient, uploadSessionId: string, url?: string) {
  const where = { uploadSessionId, linkedAt: null, url }
  const removed = await tx.uploadPhoto.findMany({ where, select: { url: true, path: true } })
  if (removed.length) await tx.uploadPhoto.deleteMany({ where })
  return removed
}

// Bound maintenance work per request. A concurrent submission takes the same
// session lock and prevents cleanup from removing files from a saved order.
async function cleanupOldPendingUploads() {
  const now = Date.now()
  if (now < nextCleanup) return
  nextCleanup = now + 60 * 1000
  try {
    const where = { orderId: null, closedAt: null, updatedAt: { lt: new Date(now - pendingLifetime) } }
    const expired = await prisma.uploadSession.findMany({ where, select: { id: true }, take: 20 })
    for (const { id } of expired) {
      const removed = await prisma.$transaction(async tx => {
        const closed = await tx.uploadSession.updateMany({ where: { ...where, id }, data: { closedAt: new Date() } })
        return closed.count ? deletePending(tx, id) : []
      })
      await removeUnreferencedPhotos(prisma, removed)
    }
  } catch (error) {
    console.warn('Sesiunile foto expirate nu au putut fi curățate:', error)
  }
}

export async function issueUploadQr(req: Request, res: Response) {
  const { sessionId } = req.params
  const { kind } = req.body ?? {}
  if (!req.user) return res.sendStatus(401)
  const ownerId = req.user.id
  if (kind !== 'model' && kind !== 'other' && kind !== 'sugar') return res.sendStatus(400)
  try {
    await prisma.$transaction(tx => lockUploadSession(tx, sessionId, ownerId))
    return res.json(issueUploadToken(sessionId, kind))
  } catch (error) {
    return handleError(res, error)
  }
}

function regularKind(req: Request) {
  return req.query.otherProducts === 'true' || req.body?.otherProducts === 'true' || req.body?.otherProducts === true
    ? 'other' : 'model'
}

export function uploadPhoto(req: Request, res: Response) {
  return savePhotos(req, res, regularKind(req))
}

export function uploadFoaieDeZahar(req: Request, res: Response) {
  return savePhotos(req, res, 'sugar')
}

async function savePhotos(req: Request, res: Response, kind: PhotoKind) {
  const { sessionId } = req.params
  const ownerId = req.user?.id ?? null
  const authorized = () => ownerId || validUploadToken(req.headers.authorization, sessionId, kind)
  if (!authorized()) return invalidQr(res)
  const files = Array.isArray(req.files) ? req.files : req.file ? [req.file] : []
  if (!files.length || !validSessionId(sessionId)) return res.status(400).json({ error: 'Cerere foto invalidă.' })

  const staged: Array<Awaited<ReturnType<typeof storeOrderPhoto>>> = []
  const flags = { isFoaieDeZahar: kind === 'sugar', isOtherProducts: kind === 'other' }
  try {
    checkPhotoLimit(kind, files.length)
    // Decode sequentially, outside the transaction and its row lock.
    for (const file of files) {
      staged.push(await storeOrderPhoto(file, flags.isFoaieDeZahar))
      file.buffer = Buffer.alloc(0)
    }
    await prisma.$transaction(async tx => {
      await lockUploadSession(tx, sessionId, ownerId)
      if (!authorized()) throw new PhotoSessionConflict('Codul QR a expirat. Scanează un cod nou.')
      const count = await tx.uploadPhoto.count({ where: { uploadSessionId: sessionId, linkedAt: null, ...flags } })
      checkPhotoLimit(kind, count + staged.length)
      for (const photo of staged) {
        await tx.uploadPhoto.create({ data: { ...photo, ...flags, uploadSessionId: sessionId } })
      }
    })
  } catch (error) {
    await removeUnreferencedPhotos(prisma, staged)
    return handleError(res, error)
  }
  void cleanupOldPendingUploads()
  const photos = staged.map(({ url, filename }) => ({ url, filename }))
  return res.json({ ...photos[0], photos })
}


export async function removePendingPhoto(req: Request, res: Response) {
  const { sessionId } = req.params
  const ownerId = req.user?.id
  if (!ownerId) return res.sendStatus(401)
  const raw = req.body?.url
  const url = typeof raw === 'string' ? raw.split(/[?#]/, 1)[0] : ''
  if (!/^\/uploads\/[\w-]+\.\w+$/.test(url)) return res.sendStatus(400)
  try {
    const removed = await prisma.$transaction(async tx => {
      await lockUploadSession(tx, sessionId, ownerId)
      return deletePending(tx, sessionId, url)
    })
    if (!removed.length) return res.sendStatus(404)
    await removeUnreferencedPhotos(prisma, removed)
    return res.sendStatus(204)
  } catch (error) {
    return handleError(res, error)
  }
}

export async function cancelUploadSession(req: Request, res: Response) {
  const { sessionId } = req.params
  const ownerId = req.user?.id
  if (!ownerId) return res.sendStatus(401)
  try {
    const removed = await prisma.$transaction(async tx => {
      await lockUploadSession(tx, sessionId, ownerId, {})
      return deletePending(tx, sessionId)
    })
    await removeUnreferencedPhotos(prisma, removed)
    return res.sendStatus(204)
  } catch (error) {
    return handleError(res, error)
  }
}

export async function getPhotosBySessionId(req: Request, res: Response) {
  const { sessionId } = req.params
  if (!validSessionId(sessionId)) return res.sendStatus(400)
  if (!req.user) return res.sendStatus(401)
  try {
    const pending = await prisma.uploadPhoto.findMany({
      where: {
        uploadSessionId: sessionId, linkedAt: null,
        uploadSession: { ownerId: req.user.id, orderId: null, closedAt: null },
      },
      orderBy: { createdAt: 'asc' },
    })
    const photos = []
    const otherProductPhotos = []
    let foaieDeZahar = null
    for (const row of pending) {
      if (!row.path) continue
      try {
        await fs.access(row.path)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          await prisma.uploadPhoto.deleteMany({ where: { id: row.id, linkedAt: null } })
        }
        continue
      }
      const photo = { url: row.url, filename: row.filename }
      if (row.isFoaieDeZahar) foaieDeZahar = photo
      else if (row.isOtherProducts) otherProductPhotos.push(photo)
      else photos.push(photo)
    }
    return res.json({ photos, otherProductPhotos, count: photos.length, foaieDeZahar })
  } catch (error) {
    return handleError(res, error)
  }
}

export async function markPhotosAsSent(req: Request, res: Response) {
  const { sessionId } = req.params
  const kind = regularKind(req)
  if (!req.user && !validUploadToken(req.headers.authorization, sessionId, kind)) return invalidQr(res)
  try {
    const session = await prisma.uploadSession.findFirst({
      where: { id: sessionId, ownerId: req.user?.id ?? { not: null }, orderId: null, closedAt: null },
      select: { _count: { select: { photos: { where: { linkedAt: null, isOtherProducts: kind === 'other', isFoaieDeZahar: false } } } } },
    })
    if (!session) throw new PhotoSessionConflict('Sesiunea foto este închisă.')
    return res.json({ success: true, message: 'Pozele au fost trimise', count: session._count.photos })
  } catch (error) {
    return handleError(res, error)
  }
}
