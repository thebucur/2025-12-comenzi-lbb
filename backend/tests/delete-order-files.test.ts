import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { Request, Response } from 'express'

test('deleting orders removes unshared files only after commit and leaves other directories alone', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lbb-delete-'))
  const singleton = globalThis as typeof globalThis & { prisma: unknown }
  const original = { prisma: singleton.prisma, upload: process.env.UPLOAD_DIR, pdf: process.env.PDF_DIR }
  const photos = process.env.UPLOAD_DIR = path.join(dir, 'uploads')
  const pdfs = process.env.PDF_DIR = path.join(dir, 'pdfs')
  t.after(async () => {
    singleton.prisma = original.prisma
    if (original.upload === undefined) delete process.env.UPLOAD_DIR
    else process.env.UPLOAD_DIR = original.upload
    if (original.pdf === undefined) delete process.env.PDF_DIR
    else process.env.PDF_DIR = original.pdf
    await fs.rm(dir, { recursive: true, force: true })
  })
  await fs.mkdir(photos)
  await fs.mkdir(pdfs)
  const removed = path.join(photos, 'remove.jpg')
  const shared = path.join(photos, 'shared.jpg')
  const pdf = path.join(pdfs, 'order.pdf')
  const unrelated = path.join(dir, 'unrelated.pdf')
  for (const file of [removed, shared, pdf, unrelated]) await fs.writeFile(file, 'fixture')

  let fail = true
  const db = {
    $connect: async () => {}, $disconnect: async () => {},
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db),
    $queryRaw: async () => [{ id: 'one' }, { id: 'two' }],
    order: {
      findMany: async () => [
        { id: 'one', pdfPath: pdf, photos: [{ url: '/uploads/remove.jpg', path: removed }, { url: '/uploads/shared.jpg', path: shared }] },
        { id: 'two', pdfPath: unrelated, photos: [] },
      ],
      findFirst: async () => null,
      deleteMany: async () => {
        if (fail) throw new Error('transaction rolled back')
        return { count: 2 }
      },
    },
    photo: { findFirst: async ({ where }: { where: { OR: { path?: string }[] } }) =>
      where.OR.some(item => item.path === shared) ? { id: 'kept' } : null },
    uploadPhoto: { deleteMany: async () => ({ count: 0 }), findFirst: async () => null },
  }
  singleton.prisma = db
  const { deleteOrders } = await import('../src/controllers/admin.controller')
  const req = { body: { orderIds: ['one', 'two'] } } as Request
  let status = 200
  const res = { status(code: number) { status = code; return this }, json() {} } as unknown as Response

  t.mock.method(console, 'error', () => {})
  await deleteOrders(req, res)
  assert.equal(status, 500)
  for (const file of [removed, shared, pdf, unrelated]) await fs.access(file)

  fail = false
  status = 200
  await deleteOrders(req, res)
  assert.equal(status, 200)
  await assert.rejects(fs.access(removed), { code: 'ENOENT' })
  await assert.rejects(fs.access(pdf), { code: 'ENOENT' })
  await fs.access(shared)
  await fs.access(unrelated)
})
