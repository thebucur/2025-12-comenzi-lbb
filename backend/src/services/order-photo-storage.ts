import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Prisma } from '@prisma/client'
import sharp from 'sharp'

const storageBase = process.env.STORAGE_BASE || process.env.RAILWAY_VOLUME_MOUNT_PATH || process.cwd()
export const orderPhotoDirectory = process.env.UPLOAD_DIR || path.join(storageBase, 'uploads')

export class InvalidOrderPhoto extends Error {}

export type PhotoKind = 'model' | 'sugar' | 'other'

export function checkPhotoLimit(kind: PhotoKind, total: number) {
  if (kind === 'sugar' && total > 1) throw new InvalidOrderPhoto('Poți păstra o singură foaie de zahăr pentru fiecare tort.')
  if (kind === 'other' && total > 2) throw new InvalidOrderPhoto('Poți păstra maximum 2 poze pentru alte produse.')
  if (kind === 'model' && total > 3) throw new InvalidOrderPhoto('Poți păstra maximum 3 poze pentru fiecare tort.')
}

export type PhotoFile = { url: string; path: string | null }

// Only run after the transaction ends. An interrupted commit may have succeeded,
// so check both persisted orders and drafts before discarding even staged files.
export async function removeUnreferencedPhotos(
  db: Pick<Prisma.TransactionClient, 'photo' | 'uploadPhoto'>,
  candidates: readonly PhotoFile[],
) {
  const result = { deletedFiles: 0, failedFiles: 0 }
  for (const { url } of candidates) {
    // Legacy path fields can point to the former volume after a restore.
    // Unlink only a single filename in the directory currently being served.
    const filename = /^\/uploads\/([\w-]+\.[\w]+)$/.exec(url)?.[1]
    if (!filename) continue
    const filepath = path.join(orderPhotoDirectory, filename)
    try {
      const where = { OR: [{ url }, { path: filepath }] }
      if (await db.photo.findFirst({ where, select: { id: true } })) continue
      if (await db.uploadPhoto.findFirst({ where, select: { id: true } })) continue
      await fs.unlink(filepath)
      result.deletedFiles++
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      result.failedFiles++
      // A cleanup error must not turn a committed order into a failed save.
      console.warn('Fișierul foto nu a putut fi curățat:', error)
    }
  }
  return result
}

export async function storeOrderPhoto(file: Express.Multer.File, isSugarSheet = false) {
  let contents: Buffer
  let extension: string
  try {
    const image = sharp(file.buffer)
    if (isSugarSheet) {
      const { format } = await image.metadata()
      if (!format || !['jpeg', 'png', 'webp', 'gif', 'tiff'].includes(format)) throw new Error('Unsupported image')
      // Metadata alone accepts truncated images. Decode without changing the saved bytes.
      await image.resize(1, 1).png().toBuffer()
      extension = format === 'jpeg' ? 'jpg' : format
      contents = file.buffer
    } else {
      extension = 'jpg'
      contents = await image.resize(800, 800, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 75 }).toBuffer()
    }
  } catch {
    throw new InvalidOrderPhoto('Imaginea nu a putut fi citită. Alege un fișier imagine valid.')
  }
  await fs.mkdir(orderPhotoDirectory, { recursive: true })
  const filename = `${isSugarSheet ? 'foaie-de-zahar-' : ''}${randomUUID()}.${extension}`
  const filepath = path.join(orderPhotoDirectory, filename)
  try {
    await fs.writeFile(filepath, contents)
  } catch (error) {
    await fs.rm(filepath, { force: true }).catch(() => undefined)
    throw error
  }
  return { url: `/uploads/${filename}`, path: filepath, filename }
}
