import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import express from 'express'
import { google } from 'googleapis'

test('reprinting an owned order sends the PDF to the configured printer without replacing the archive', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'lbb-print-'))
  const previous = process.env
  process.env = {
    ...previous, PDF_DIR: dir, GMAIL_SENDER: 'test@example.invalid',
    GMAIL_CLIENT_ID: 'test', GMAIL_CLIENT_SECRET: 'test', GMAIL_REFRESH_TOKEN: 'test',
  }
  const singleton = globalThis as typeof globalThis & { prisma: unknown }
  const original = singleton.prisma
  t.after(async () => {
    singleton.prisma = original
    process.env = previous
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  })

  const messages: string[] = []
  let rejectPastry = false
  t.mock.method(google, 'gmail', () => ({ users: { messages: {
    send: async ({ requestBody }: { requestBody: { raw: string } }) => {
      if (rejectPastry && messages.length === 2) throw new Error('Second message rejected')
      messages.push(Buffer.from(requestBody.raw, 'base64url').toString())
    },
  } } }))

  const order = {
    id: 'cake', orderNumber: 42, createdById: 'other', createdByUsername: 'Shop',
    cakes: [], photos: [], colors: [], hasPastry: false, otherProducts: 'Cozonac',
    deliveryMethod: 'ridicare', location: 'Shop', pickupDate: new Date(), pickupTime: '10:00',
    createdAt: new Date(), clientName: 'Test', phoneNumber: '0700000000', staffName: 'Test',
  }
  singleton.prisma = {
    $connect: async () => {}, $disconnect: async () => {},
    authSession: { findUnique: async () => ({
      user: { id: 'owner', role: 'STORE', password: 'fixture' }, scope: 'store',
      passwordVersion: createHash('sha256').update('fixture').digest('hex'), expiresAt: new Date(Date.now() + 60000),
    }) },
    globalConfig: { findUnique: async () => ({ value: { recipientEmail: 'print@example.invalid' } }) },
    order: { findUnique: async () => order },
  }
  const { default: router } = await import('../src/routes/orders.routes')
  const app = express().use(router)
  const reprint = () => new Promise<{ status: number; body: { emailSent?: boolean; emailError?: string } }>(resolve => {
    const req = new IncomingMessage(new Socket()) as express.Request
    req.method = 'POST'
    req.url = '/cake/generate-pdf'
    req.headers = { authorization: 'Bearer ' + 'x'.repeat(43) }
    req.body = { sendEmail: true, reprint: true, recipientEmail: 'ignored@example.invalid' }
    const res = new ServerResponse(req)
    res.end = ((chunk: Buffer | string) => {
      resolve({ status: res.statusCode, body: JSON.parse(String(chunk)) })
      return res
    }) as typeof res.end
    app(req, res)
  })

  assert.equal((await reprint()).status, 403)
  assert.equal(messages.length, 0)
  order.createdById = 'owner'
  assert.equal((await reprint()).body.emailSent, true)
  assert.equal(messages.length, 1)
  assert.match(messages[0], /To: print@example\.invalid/)
  assert.doesNotMatch(messages[0], /ignored@example\.invalid/)
  assert.match(messages[0], /filename="comanda-42.pdf"\r\n\r\nJVBER/)
  order.hasPastry = true
  rejectPastry = true
  const partial = await reprint()
  assert.equal(partial.body.emailSent, false)
  assert.match(partial.body.emailError!, /foaia pentru patiserie/)
  assert.equal(messages.length, 2)
  for (let i = 0; i < 20 && (await readdir(dir)).length; i++) await wait(10)
  assert.deepEqual(await readdir(dir), [])
})
