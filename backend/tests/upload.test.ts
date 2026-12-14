import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { IncomingMessage, ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { Duplex } from 'node:stream'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import express, { type Request, type Response } from 'express'
import type { Prisma } from '@prisma/client'
import sharp from 'sharp'

const sessionId = randomUUID()
const singleton = globalThis as typeof globalThis & { prisma: unknown }
const original = { prisma: singleton.prisma, directory: process.env.UPLOAD_DIR }
let upload: typeof import('../src/controllers/upload.controller')
let png: Buffer
let directory: string

type Photo = { id: string; url: string; path: string; isFoaieDeZahar: boolean; isOtherProducts: boolean }
const session = { id: sessionId, ownerId: 'owner', orderId: null as string | null, closedAt: null as Date | null }
let pending: Photo[] = []
const linked: Photo[] = []
const db = {
  $connect: async () => {}, $disconnect: async () => {},
  $transaction: async (run: (tx: Prisma.TransactionClient) => Promise<unknown>) => run(db as unknown as Prisma.TransactionClient),
  uploadSession: {
    findMany: async () => [],
    findUnique: async () => session,
    createMany: async () => ({ count: 0 }),
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: object }) => {
      if (where.id !== session.id || (where.orderId === null && session.orderId) ||
        (where.closedAt === null && session.closedAt) || (typeof where.ownerId === 'string' && where.ownerId !== session.ownerId)) {
        return { count: 0 }
      }
      Object.assign(session, data)
      return { count: 1 }
    },
  },
  uploadPhoto: {
    count: async ({ where }: { where: Partial<Photo> }) => pending.filter(p =>
      p.isFoaieDeZahar === where.isFoaieDeZahar && p.isOtherProducts === where.isOtherProducts).length,
    create: async ({ data }: { data: Photo }) => pending.push({ ...data, id: randomUUID() }),
    findMany: async ({ where }: { where: { url?: string } }) => pending.filter(p => !where.url || p.url === where.url),
    findFirst: async ({ where }: { where: { OR: { url?: string }[] } }) =>
      pending.find(photo => where.OR.some(item => item.url === photo.url)),
    deleteMany: async ({ where }: { where: { url?: string; uploadSessionId?: string } }) => {
      const before = pending.length
      pending = pending.filter(p => where.uploadSessionId !== sessionId || Boolean(where.url && where.url !== p.url))
      return { count: before - pending.length }
    },
    update: async () => {},
  },
  orderCake: { findFirst: async () => ({ photoKey: sessionId }) },
  photo: {
    count: async () => linked.length,
    findFirst: async ({ where }: { where: { OR: { url?: string }[] } }) =>
      linked.find(photo => where.OR.some(item => item.url === photo.url)),
    create: async ({ data }: { data: Photo }) => {
      const photo = { ...data, id: randomUUID() }
      linked.push(photo)
      return photo
    },
  },
}

before(async () => {
  singleton.prisma = db
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lbb-upload-'))
  process.env.UPLOAD_DIR = directory
  upload = await import('../src/controllers/upload.controller')
  png = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'blue' } }).png().toBuffer()
})

beforeEach(() => {
  session.orderId = null
  session.closedAt = null
  pending = []
  linked.length = 0
})

after(async () => {
  singleton.prisma = original.prisma
  if (original.directory === undefined) delete process.env.UPLOAD_DIR
  else process.env.UPLOAD_DIR = original.directory
  await fs.rm(directory, { recursive: true, force: true })
})

async function request(action: (req: Request, res: Response) => unknown, overrides: object = {}, buffers = [png]) {
  const req = {
    params: { sessionId }, body: {}, headers: {}, query: {}, user: { id: 'owner' },
    files: buffers.map(buffer => ({ buffer, size: buffer.length, originalname: 'cake.html', mimetype: 'image/png' })),
    ...overrides,
  } as unknown as Request
  let status = 200
  let result: { url: string; token: string } | undefined
  const res = {
    status(code: number) { status = code; return this },
    json(value: typeof result) { result = value },
    sendStatus(code: number) { status = code },
  } as unknown as Response
  await action(req, res)
  return { status, result }
}

test('phone sugar sheet uploads validate content, preserve the original, and only accept one', async () => {
  assert.equal((await request(upload.uploadFoaieDeZahar, {}, [Buffer.from('bad')])).status, 400)
  const response = await request(upload.uploadFoaieDeZahar)
  assert.equal(response.status, 200)
  assert.match(response.result!.url, /\.png$/)
  assert.deepEqual(await fs.readFile(pending[0].path), png)
  const before = await fs.readdir(directory)
  assert.equal((await request(upload.uploadFoaieDeZahar)).status, 400)
  assert.deepEqual(await fs.readdir(directory), before)
})

test('failed batches leave no partial files', async () => {
  const before = await fs.readdir(directory)
  assert.equal((await request(upload.uploadPhoto, {}, [png, Buffer.from('bad')])).status, 400)
  assert.deepEqual(await fs.readdir(directory), before)
})

test('a session id alone cannot authorize an upload or let another shop claim the draft', async () => {
  assert.equal((await request(upload.uploadPhoto, { user: undefined })).status, 401)
  assert.equal((await request(upload.uploadPhoto, { user: { id: 'other' } })).status, 409)
  await assert.rejects(upload.linkSessionToOrder(db as unknown as Prisma.TransactionClient, sessionId, 'order', 'other'), upload.PhotoSessionConflict)
})

test('closing a session when linking prevents late additions even if the order is later removed', async () => {
  assert.equal((await request(upload.uploadPhoto)).status, 200)
  await upload.linkSessionToOrder(db as unknown as Prisma.TransactionClient, sessionId, 'order', 'owner')
  assert.equal((await request(upload.uploadPhoto)).status, 409)
  session.orderId = null
  assert.equal((await request(upload.uploadPhoto)).status, 409)
})

test('a keyed cake cannot attach extra other-product photos through the compatibility path', async () => {
  const other = { query: { otherProducts: 'true' } }
  assert.equal((await request(upload.uploadPhoto, other)).status, 200)
  await assert.rejects(upload.linkSessionToOrder(
    db as unknown as Prisma.TransactionClient, sessionId, 'order', 'owner', true,
  ), upload.PhotoSessionConflict)
})

test('removing a pending signed URL deletes its file and frees its slot', async () => {
  assert.equal((await request(upload.uploadFoaieDeZahar)).status, 200)
  const [photo] = pending
  const result = await request(upload.removePendingPhoto, { body: { url: photo.url + '?access=test' } })
  assert.equal(result.status, 204)
  await assert.rejects(fs.access(photo.path), { code: 'ENOENT' })
  assert.equal((await request(upload.uploadFoaieDeZahar)).status, 200)
})

test('QR grants expire, are bound to one cake and upload type, and cannot survive cancellation', async t => {
  const issue = () => request(upload.issueUploadQr, { body: { kind: 'model' } })
  const first = await issue()
  assert.equal(first.status, 200)
  const mobile = { user: undefined, headers: { authorization: 'Upload ' + first.result!.token } }
  assert.equal((await request(upload.uploadFoaieDeZahar, mobile)).status, 401)
  assert.equal((await request(upload.uploadPhoto, { ...mobile, query: { otherProducts: 'true' } })).status, 401)
  assert.equal((await request(upload.uploadPhoto, { ...mobile, params: { sessionId: randomUUID() } })).status, 401)
  assert.equal((await request(upload.uploadPhoto, mobile)).status, 200)
  const [photo] = pending
  const later = Date.now() + 16 * 60 * 1000
  t.mock.method(Date, 'now', () => later)
  assert.equal((await request(upload.uploadPhoto, mobile)).status, 401)
  const renewed = { user: undefined, headers: { authorization: 'Upload ' + (await issue()).result!.token } }
  assert.equal((await request(upload.uploadPhoto, renewed)).status, 200)
  assert.equal((await request(upload.cancelUploadSession)).status, 204)
  await assert.rejects(fs.access(photo.path), { code: 'ENOENT' })
  assert.equal((await request(upload.uploadPhoto, renewed)).status, 409)
  assert.equal((await issue()).status, 409)
})

test('oversized model and other product batches are rejected as a unit without losing existing files', async () => {
  const other = { query: { otherProducts: 'true' } }
  assert.equal((await request(upload.uploadPhoto, {}, [png, png])).status, 200)
  assert.equal((await request(upload.uploadPhoto, other)).status, 200)
  const before = await fs.readdir(directory)
  assert.equal((await request(upload.uploadPhoto, {}, [png, png])).status, 400)
  assert.equal((await request(upload.uploadPhoto, other, [png, png])).status, 400)
  assert.deepEqual(await fs.readdir(directory), before)
})

test('anonymous or invalid QR requests fail before parsing a multipart body', async () => {
  const { default: router } = await import('../src/routes/upload.routes')
  const app = express().use('/upload', router)
  for (const [method, suffix] of [['GET', '/photos'], ['DELETE', '/photo'], ['POST', '/qr'], ['POST', ''], ['POST', '/foaie-de-zahar'], ['POST', '/send']]) {
    const socket = new Duplex({ read() {}, write(_chunk, _encoding, done) { done() } }) as unknown as Socket
    const req = new IncomingMessage(socket)
    req.method = method
    req.url = '/upload/' + sessionId + suffix
    req.headers = { authorization: 'Upload invalid', 'content-type': 'multipart/form-data', 'content-length': '1' }
    const res = new ServerResponse(req)
    res.assignSocket(socket)
    const finish = once(res, 'finish')
    app(req, res)
    req.push('x')
    req.push(null)
    await finish
    assert.equal(res.statusCode, 401, method + suffix)
  }
})
