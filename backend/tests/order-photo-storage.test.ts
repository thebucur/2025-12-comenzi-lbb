import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import sharp from 'sharp'
import type { Prisma } from '@prisma/client'

const originalDirectory = process.env.UPLOAD_DIR
let storage: typeof import('../src/services/order-photo-storage')
let png: Buffer

before(async () => {
  process.env.UPLOAD_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'lbb-photo-'))
  storage = await import('../src/services/order-photo-storage')
  png = await sharp({ create: { width: 50, height: 50, channels: 3, background: 'red' } }).png().toBuffer()
})

after(async () => {
  await fs.rm(storage.orderPhotoDirectory, { recursive: true, force: true })
  if (originalDirectory === undefined) delete process.env.UPLOAD_DIR
  else process.env.UPLOAD_DIR = originalDirectory
})

function image(buffer: Buffer) {
  return { buffer, originalname: 'foaie.html', mimetype: 'image/png' } as Express.Multer.File
}

test('a recognizable header without decodable pixels is not a valid sugar sheet', async () => {
  const truncated = png.subarray(0, 68)
  assert.equal((await sharp(truncated).metadata()).format, 'png')
  await assert.rejects(storage.storeOrderPhoto(image(truncated), true), storage.InvalidOrderPhoto)
  assert.deepEqual(await fs.readdir(storage.orderPhotoDirectory), [])
})

test('sugar sheets retain their original bytes under the detected raster extension', async () => {
  const saved = await storage.storeOrderPhoto(image(png), true)
  assert.match(saved.url, /^\/uploads\/foaie-de-zahar-[a-f0-9-]+\.png$/)
  assert.deepEqual(await fs.readFile(saved.path), png)
})

test('after moving storage, cleanup removes the served copy without deleting a file in the former directory', async () => {
  const saved = await storage.storeOrderPhoto(image(png))
  const former = path.join(storage.orderPhotoDirectory, 'old')
  await fs.mkdir(former)
  const oldPath = path.join(former, saved.filename)
  await fs.copyFile(saved.path, oldPath)
  const db = {
    photo: { findFirst: async () => null }, uploadPhoto: { findFirst: async () => null },
  } as unknown as Prisma.TransactionClient
  await storage.removeUnreferencedPhotos(db, [{ ...saved, path: oldPath }])
  await fs.access(oldPath)
  await assert.rejects(fs.access(saved.path), { code: 'ENOENT' })
})

test('editing removes an unreferenced file only after commit and protects other orders and pending uploads', async () => {
  const { applyOrderPhotoEdits } = await import('../src/services/edit-order-photos')
  const files = await Promise.all([0, 1, 2].map(async id => ({
    ...await storage.storeOrderPhoto(image(png)), id: String(id),
  })))
  const tx = {
    photo: {
      findMany: async () => files,
      deleteMany: async () => ({ count: 3 }),
      findFirst: async ({ where }: { where: { OR: { url?: string }[] } }) =>
        where.OR.some(item => item.url === files[1].url) ? { id: 'another-order' } : null,
    },
    uploadPhoto: {
      deleteMany: async () => ({ count: 3 }),
      findFirst: async ({ where }: { where: { OR: { path?: string }[] } }) =>
        where.OR.some(item => item.path === files[2].path) ? { id: 'another-draft' } : null,
    },
  } as unknown as Prisma.TransactionClient
  const removed = await applyOrderPhotoEdits(tx, 'order', ['0', '1', '2'], [])
  assert.equal(removed?.length, 3)
  await fs.access(files[0].path)
  await storage.removeUnreferencedPhotos(tx, removed)
  await assert.rejects(fs.access(files[0].path), { code: 'ENOENT' })
  await fs.access(files[1].path)
  await fs.access(files[2].path)
})
