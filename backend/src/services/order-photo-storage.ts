import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

const storageBase = process.env.STORAGE_BASE || process.env.RAILWAY_VOLUME_MOUNT_PATH || process.cwd()
export const orderPhotoDirectory = process.env.UPLOAD_DIR || path.join(storageBase, 'uploads')

export class InvalidOrderPhoto extends Error {}

export async function storeOrderPhoto(file: Express.Multer.File, isSugarSheet = false) {
  let contents: Buffer
  let extension: string
  try {
    const image = sharp(file.buffer)
    if (isSugarSheet) {
      const { format } = await image.metadata()
      if (!format || !['jpeg', 'png', 'webp', 'gif', 'tiff'].includes(format)) throw new Error('Unsupported image')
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
