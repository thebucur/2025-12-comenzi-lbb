import assert from 'node:assert/strict'
import { once } from 'node:events'
import { IncomingMessage, ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { Duplex } from 'node:stream'
import test from 'node:test'
import express, { type Request } from 'express'

const sent = new Date('2026-12-24T11:00:00Z')
const handedOver = new Date('2026-12-24T12:15:00Z')
const pickup = { number: 1, method: 'pickup', locationId: 'shop', pickupDay: '2026-12-24', pickupTime: '15:30', sentAt: sent as Date | null, deliveredAt: null as Date | null,
  items: [{ key: 'ncsr', name: 'NCSR', size: 'large', quantity: 2 }],
}

test('batch handover authorizes and validates every order before updating the selected hour', async t => {
  const rows = new Map(Object.entries({
    first: pickup,
    second: { ...pickup, number: 2, pickupTime: '15:50' },
    already: { ...pickup, number: 3, deliveredAt: handedOver },
    unsent: { ...pickup, number: 4, sentAt: null },
    foreign: { ...pickup, locationId: 'other-shop' },
    otherDay: { ...pickup, pickupDay: '2026-12-25' },
    otherHour: { ...pickup, pickupTime: '16:00' },
    noTime: { ...pickup, number: 5, pickupTime: '' },
    noTimeAgain: { ...pickup, number: 6, pickupTime: '' },
    courier: { ...pickup, method: 'delivery', locationId: 'lab' },
  }).map(([id, order]) => [id, { ...order, id }]))
  let writeCount = 0
  let free = { quantity: 1, soldSinceSet: 0 }
  type Where = { id: { in: string[] }; locationId?: string; method?: string; deliveredAt?: null }
  const matching = (where: Where) => [...rows.values()].filter(order => where.id.in.includes(order.id)
    && (!where.locationId || where.locationId === order.locationId)
    && (!where.method || where.method === order.method)
    && (where.deliveredAt === undefined || order.deliveredAt === null))
  const tx = {
    $queryRaw: async () => [],
    cozonacBalance: {
      findMany: async () => [{ key: 'ncsr', ...free }],
      upsert: async ({ update }: { update: typeof free }) => { free = update; return free },
    },
    cozonacMovement: { create: async () => ({}) },
    cozonacOrder: {
      findMany: async ({ where }: { where: Where }) => matching(where).sort((a, b) => a.number - b.number).map(order => ({ ...order })),
      updateMany: async ({ where, data }: { where: Where; data: { deliveredAt: Date } }) => {
        writeCount += 1
        const orders = matching(where)
        for (const order of orders) order.deliveredAt = data.deliveredAt
        return { count: orders.length }
      },
    },
  }
  const singleton = globalThis as typeof globalThis & { prisma: unknown }
  const originalPrisma = singleton.prisma
  singleton.prisma = {
    $connect: async () => {}, $disconnect: async () => {},
    $transaction: async (run: (transaction: typeof tx) => Promise<unknown>) => run(tx),
  }
  t.after(() => { singleton.prisma = originalPrisma })
  const { default: router } = await import('../src/routes/cozonac-operations.routes')
  const app = express().use((req, _res, next) => {
    const user = req.header('x-test-user') ?? 'shop'
    req.user = { id: user, username: user }
    next()
  }).use('/cozonaci', router).use((_req, res) => res.status(404).json({ error: 'Rută indisponibilă.' }))
  const request = async (value: unknown, user = 'shop', path = '/deliver-batch') => {
    const written: Buffer[] = []
    const socket = new Duplex({
      read() {},
      write(chunk, _encoding, done) { written.push(chunk); done() },
    }) as unknown as Socket
    const req = new IncomingMessage(socket) as Request
    req.method = 'POST'
    req.url = `/cozonaci${path}`
    req.headers = { 'x-test-user': user }
    req.body = value
    const res = new ServerResponse(req)
    res.assignSocket(socket)
    const finish = once(res, 'finish')
    app(req, res)
    await finish
    const output = Buffer.concat(written).toString()
    return { status: res.statusCode, json: () => JSON.parse(output.slice(output.indexOf('\r\n\r\n') + 4)) }
  }

  for (const ids of [[], ['first', 'first'], Array.from({ length: 1001 }, (_, index) => `order-${index}`)]) {
    assert.equal((await request({ ids })).status, 400)
  }
  const foreign = await request({ ids: ['first', 'foreign'] })
  const missing = await request({ ids: ['first', 'missing'] })
  assert.equal(foreign.status, 404)
  assert.equal(missing.status, 404)
  assert.deepEqual(foreign.json(), missing.json())
  for (const id of ['otherDay', 'otherHour']) {
    assert.equal((await request({ ids: ['first', id] })).status, 409)
  }
  assert.equal(writeCount, 0)
  assert.equal(rows.get('first')!.deliveredAt, null)

  const options = { ids: ['already', 'second', 'unsent', 'first'] }
  const success = await request(options)
  assert.equal(success.status, 200)
  const delivered = success.json().orders
  assert.deepEqual(delivered.map((order: { id: string }) => order.id), ['first', 'second', 'already', 'unsent'])
  assert.ok(delivered[0].deliveredAt)
  assert.equal(delivered[0].deliveredAt, delivered[1].deliveredAt)
  assert.equal(delivered[2].deliveredAt, handedOver.toISOString())
  assert.equal(delivered[3].deliveredAt, delivered[0].deliveredAt)
  assert.deepEqual(free, { quantity: -1, soldSinceSet: 0 })
  assert.deepEqual((await request(options)).json().orders, delivered)
  assert.equal(writeCount, 1)
  assert.deepEqual(free, { quantity: -1, soldSinceSet: 0 })

  assert.equal((await request({ ids: ['noTime', 'noTimeAgain'] })).status, 200)
  assert.equal((await request({ ids: ['courier'] })).status, 404)
  assert.equal((await request({ ids: ['courier'] }, 'admin')).status, 200)
  const single = await request({ id: 'first' }, 'shop', '/deliver')
  assert.equal(single.status, 200)
  assert.equal(single.json().deliveredAt, delivered[0].deliveredAt)
})
