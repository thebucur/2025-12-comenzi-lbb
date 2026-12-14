import assert from 'node:assert/strict'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import test from 'node:test'
import express, { type Request } from 'express'
import type { CozonacBalance, CozonacMovement } from '@prisma/client'

test('a lost stock response is replayed once, even after another sale changes the balance', async t => {
  const balances = new Map<string, CozonacBalance>()
  const movements: CozonacMovement[] = []
  const tx = {
    $queryRaw: async () => [],
    user: { findFirst: async () => ({ username: 'CARAIMAN' }) },
    cozonacBalance: {
      findMany: async ({ where }: { where: { locationId: string } }) =>
        [...balances.values()].filter(row => row.locationId === where.locationId),
      upsert: async ({ create }: { create: CozonacBalance }) => {
        const row = { ...create, updatedAt: new Date() }
        balances.set(row.locationId + row.key, row)
        return row
      },
    },
    cozonacMovement: {
      create: async ({ data }: { data: CozonacMovement }) => { movements.push(data); return data },
      findUnique: async ({ where }: { where: { requestId: string } }) => movements.find(row => row.requestId === where.requestId),
    },
  }
  const singleton = globalThis as typeof globalThis & { prisma: unknown }
  const previous = singleton.prisma
  singleton.prisma = {
    $connect: async () => {}, $disconnect: async () => {},
    $transaction: async (run: (transaction: typeof tx) => Promise<unknown>) => run(tx),
  }
  t.after(() => { singleton.prisma = previous })
  const { default: router } = await import('../src/routes/cozonac-operations.routes')
  const app = express().use((req, _res, next) => {
    const user = req.header('x-test-user')!
    req.user = { id: user, username: user }
    next()
  }).use(router)
  const request = (body: object, user = 'shop') => new Promise<{ status: number; body: any }>(resolve => {
    const req = new IncomingMessage(new Socket()) as Request
    req.method = 'POST'
    req.url = '/stock'
    req.headers = { 'x-test-user': user }
    req.body = body
    const res = new ServerResponse(req)
    res.end = ((chunk?: Buffer | string) => {
      resolve({ status: res.statusCode, body: JSON.parse(String(chunk)) })
      return res
    }) as typeof res.end
    app(req, res)
  })

  const sale = { requestId: 'sale-1', locationId: 'shop', kind: 'sell', items: [{ key: 'fistic', quantity: 2 }, { key: 'nc', quantity: 1 }] }
  const first = await request(sale)
  assert.equal(first.status, 200)
  assert.deepEqual(first.body.balances.map((row: CozonacBalance) => row.quantity), [-2, -1])
  await request({ ...sale, requestId: 'sale-2' })
  const retry = await request({ ...sale, items: [{ key: 'NC', quantity: 1 }, { key: 'fistic', quantity: 1 }, { key: 'fistic', quantity: 1 }] })
  assert.deepEqual(retry, first)
  assert.equal(balances.get('shopfistic')?.quantity, -4)
  assert.equal((await request({ ...sale, requestId: undefined })).status, 400)
  assert.equal((await request({ ...sale, items: [{ key: 'fistic', quantity: 1 }] })).status, 409)
  assert.equal((await request({ ...sale, kind: 'undo' })).status, 409)
  assert.equal((await request(sale, 'admin')).status, 409)
  assert.equal((await request(sale, 'other-shop')).status, 403)
  for (const kind of ['undo', 'set', 'produce']) {
    const payload = { ...sale, locationId: kind === 'produce' ? 'lab' : 'shop', kind, requestId: kind }
    const result = await request(payload, 'admin')
    assert.equal(result.status, 200)
    assert.deepEqual(await request(payload, 'admin'), result)
  }
  assert.equal(movements.length, 5)
  assert.equal(balances.get('labfistic')?.quantity, 2)
})
