import assert from 'node:assert/strict'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import test from 'node:test'
import express, { type Request } from 'express'

test('active schedule is bounded, skips unchanged rows and finds free shipments independently of the archive', async t => {
  const singleton = globalThis as typeof globalThis & { prisma: unknown }
  const previous = singleton.prisma
  const archived = Array.from({ length: 200 }, (_, index) => ({
    id: 'report-' + index, locationId: 'shop', locationName: 'CARAIMAN', createdAt: new Date(),
    snapshot: { type: 'delivery-sheet', orders: [{ phone: 'secret' }], freeItems: [] },
  }))
  const free = { id: 'older', locationId: 'shop' }
  let version = 1
  const reads: any[] = []
  const dispatchQueries: any[] = []
  const database = {
    user: {
      findMany: async () => [{ id: 'shop', username: 'CARAIMAN' }],
      findUnique: async () => ({ staffNames: ['Ana'] }),
    },
    cozonacBalance: { aggregate: async () => ({}), findMany: async () => [] },
    cozonacMovement: { findMany: async () => [{ id: 'never-load-history' }] },
    cozonacOrder: {
      aggregate: async () => ({ _count: 1, _max: { updatedAt: new Date(version) } }),
      findMany: async (query: any) => { reads.push(query); return [] },
    },
    cozonacDispatch: {
      findFirst: async ({ where }: any) => archived.find(row => row.id === where.id),
      findMany: async (query: any) => {
        dispatchQueries.push(query)
        if (query.where.freeSheetId === null) return [free]
        const start = query.cursor ? archived.findIndex(row => row.id === query.cursor.id) + query.skip : 0
        return archived.slice(start, start + query.take).map(row => query.select && !query.select.snapshot
          ? { id: row.id, locationName: row.locationName, createdAt: row.createdAt } : row)
      },
    },
  }
  singleton.prisma = {
    ...database, $connect: async () => {}, $disconnect: async () => {},
    $transaction: async (work: any) => typeof work === 'function' ? work(database) : Promise.all(work),
  }
  t.after(() => { singleton.prisma = previous })
  const { default: orders } = await import('../src/routes/cozonac-orders.routes')
  const { default: reports } = await import('../src/routes/cozonac-reports.routes')
  const app = express().use((req, _res, next) => {
    const user = req.header('x-test-user')!
    req.user = { id: user, username: user }
    next()
  }).use(orders, reports).use((_req, res) => res.status(404).json({}))
  const get = (path: string, user = 'admin') => new Promise<{ status: number; body: any }>(resolve => {
    const req = new IncomingMessage(new Socket()) as Request
    req.method = 'GET'
    req.url = path
    req.headers = { 'x-test-user': user }
    const res = new ServerResponse(req)
    res.end = ((chunk?: Buffer | string) => {
      resolve({ status: res.statusCode, body: chunk ? JSON.parse(String(chunk)) : undefined })
      return res
    }) as typeof res.end
    app(req, res)
  })

  const url = '/bootstrap?from=2026-12-20'
  const first = await get(url)
  assert.equal(first.status, 200)
  assert.deepEqual(first.body.freeShipments, [free])
  assert.equal(first.body.dispatches, undefined)
  assert.equal(first.body.movements, undefined)
  assert.deepEqual(reads[0].where.OR[0].pickupDay, { gte: '2026-12-20', lte: '2026-12-26' })
  assert.deepEqual(reads[0].where.OR[1], { method: 'pickup', deliveredAt: { not: null }, sentAt: null })
  assert.ok(reads[0].select.items)
  assert.ok(!reads[0].select.requestHash)
  assert.equal(dispatchQueries[0].take, undefined)
  assert.deepEqual(dispatchQueries[0].where.AND, [
    { snapshot: { path: ['type'], equals: 'shipment' } },
    { snapshot: { path: ['freeItems'], not: [] } },
  ])
  const poll = url + '&version=' + first.body.version
  assert.equal((await get(poll)).status, 204)
  assert.equal(reads.length, 1)
  version++
  assert.equal((await get(poll)).status, 200)
  assert.equal(reads.length, 2)
  assert.equal((await get(url + '&to=2026-12-31')).status, 200)
  assert.equal(reads.at(-1).where.OR[0].pickupDay.lte, '2026-12-31')
  assert.deepEqual((await get(poll, 'shop')).body.freeShipments, [])
  assert.equal(dispatchQueries.length, 4)

  const archive = '/reports/archive?type=delivery-sheet'
  assert.equal((await get(archive, 'shop')).status, 403)
  assert.equal((await get('/reports/archive?type=invalid')).status, 400)
  const page = await get(archive)
  assert.equal(page.status, 200)
  assert.equal(page.body.reports.length, 20)
  assert.equal(page.body.reports[0].snapshot, undefined)
  assert.equal(page.body.next, 'report-19')
  assert.equal((await get(archive + '&after=' + page.body.next)).body.reports[0].id, 'report-20')
})
