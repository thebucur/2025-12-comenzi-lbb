import assert from 'node:assert/strict'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import test from 'node:test'
import express, { type Request } from 'express'
import type { CozonacBalance, CozonacMovement } from '@prisma/client'
import { cozonacLocations, cozonacUser } from './cozonac-fixtures'

test('a lost stock response is replayed once, even after another sale changes the balance', async t => {
  const balances = new Map<string, CozonacBalance>()
  const movements: CozonacMovement[] = []
  const tx = {
    $queryRaw: async () => [],
    location: cozonacLocations,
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
    req.user = cozonacUser(req.header('x-test-user')!)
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
  assert.equal((await request(sale, 'colleague')).status, 409)
  for (const kind of ['sell', 'undo']) {
    for (const account of ['admin', 'laboratory', 'other-shop', 'unassigned']) {
      assert.equal((await request({ ...sale, kind }, account)).status, 403)
    }
    const central = { ...sale, locationId: 'lab', kind, requestId: 'central-' + kind }
    for (const account of ['admin', 'shop', 'lab']) {
      assert.equal((await request(central, account)).status, 403)
    }
    assert.equal((await request(central, 'laboratory')).status, 409)
    const disabled = { ...sale, locationId: 'pickup-only', kind, requestId: 'disabled-' + kind }
    assert.equal((await request(disabled, 'pickup-only')).status, 403)
  }
  assert.equal(movements.length, 2)
  for (const kind of ['undo', 'set', 'produce']) {
    const payload = { ...sale, locationId: kind === 'produce' ? 'lab' : 'shop', kind, requestId: kind }
    assert.equal((await request(payload, 'admin')).status, 403)
    if (kind !== 'undo') assert.equal((await request(payload, 'shop')).status, 403)
    const account = kind === 'undo' ? 'shop' : 'laboratory'
    const result = await request(payload, account)
    assert.equal(result.status, 200)
    assert.deepEqual(await request(payload, account), result)
  }
  assert.equal(movements.length, 5)
  assert.equal(balances.get('labfistic')?.quantity, 2)
})
