import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { once } from 'node:events'
import { IncomingMessage, ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { Duplex } from 'node:stream'
import express, { type Request, type Response } from 'express'

const order = {
  id: 'one', orderNumber: 52, clientName: 'Ana', deliveryMethod: 'ridicare', otherProducts: null,
  location: 'TIMKEN', address: null, pickupDate: new Date('2020-12-22'), pickupTime: '10:00',
  cakes: [
    { cakeType: 'Vanilie', details: null },
    { cakeType: 'Ciocolată', details: { delivery: {
      deliveryMethod: 'ridicare', location: 'NORD', address: null, pickupDate: '2099-12-23', pickupTime: '14:30',
    } } },
  ],
}
let controllers: typeof import('../src/controllers/orders.controller')
let app: ReturnType<typeof express>
let where: any
let reads = 0
before(async t => {
  const singleton = globalThis as typeof globalThis & { prisma: unknown }
  const previous = singleton.prisma
  const db = {
    $connect: async () => {}, $disconnect: async () => {},
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db),
    order: {
      aggregate: async () => ({ _count: 1, _max: { updatedAt: new Date('2020-12-12') } }),
      findMany: async (args: { where: unknown }) => { where = args.where; reads++; return [order] },
    },
  }
  singleton.prisma = db
  t.after(() => { singleton.prisma = previous })
  controllers = await import('../src/controllers/orders.controller')
  const { default: router } = await import('../src/routes/cozonac-orders.routes')
  app = express().use((req, _res, next) => {
    req.user = { id: 'admin', username: 'admin', role: 'ADMIN', locationId: 'lab' }
    next()
  }).use(router)
})

test('one SQL branch must match the day AND location of the very same delivery', async () => {
  const query = { startDate: '2099-12-23', endDate: '2099-12-23', location: 'NORD' }
  await controllers.listOrders({ query } as unknown as Request, { json() {} } as unknown as Response)
  assert.deepEqual(where.OR?.[0], {
    deliveryMethod: 'ridicare', location: 'NORD',
    pickupDate: { gte: new Date('2099-12-22T22:00Z'), lt: new Date('2099-12-23T22:00Z') },
  })
  assert.deepEqual(where.OR[1].cakes.some.AND, [
    { details: { path: ['delivery', 'pickupDate'], gte: '2099-12-23', lte: '2099-12-23' } },
    { details: { path: ['delivery', 'location'], equals: 'NORD' } },
  ])
})

test('the owner restriction also covers a future cake after the primary delivery has passed', async () => {
  await controllers.getUserOrders({ user: { id: 'shop' } } as Request, { json() {} } as unknown as Response)
  assert.equal(where.createdById, 'shop')
  assert.ok(where.OR?.[0]?.pickupDate.gte instanceof Date)
  const filter = where.OR[1].cakes.some.AND[0].details
  assert.deepEqual(filter.path, ['delivery', 'pickupDate'])
  assert.ok(filter.gte > '2020-12-22' && filter.gte < '2099-12-23')
})

async function ordinary(query: string) {
  const chunks: Buffer[] = []
  const socket = new Duplex({
    read() {}, write(chunk, _encoding, done) { chunks.push(chunk); done() },
  }) as unknown as Socket
  const req = new IncomingMessage(socket)
  req.method = 'GET'
  req.url = '/ordinary?' + query
  const res = new ServerResponse(req)
  res.assignSocket(socket)
  const finished = once(res, 'finish')
  app(req, res)
  await finished
  return { status: res.statusCode, version: res.getHeader('X-Delivery-Version'), body: Buffer.concat(chunks).toString().split('\r\n\r\n')[1] }
}

test('the schedule only returns the selected delivery and skips unchanged rows on refresh', async () => {
  const first = await ordinary('from=2099-12-23')
  assert.equal(first.status, 200)
  assert.deepEqual(JSON.parse(first.body).map((row: any) => [row.day, row.location, row.products]), [['2099-12-23', 'NORD', 'Ciocolată']])
  assert.ok(first.version)
  assert.equal(where.OR[1].cakes.some.AND[0].details.lte, '2099-12-29')
  const before = reads
  const refresh = await ordinary('from=2099-12-23&version=' + first.version)
  assert.equal(refresh.status, 204)
  assert.equal(reads, before)
  const history = await ordinary('from=2020-12-22&version=' + first.version)
  assert.equal(history.status, 200)
  assert.deepEqual(JSON.parse(history.body).map((row: any) => row.location), ['TIMKEN'])
})
