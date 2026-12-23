import assert from 'node:assert/strict'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import test from 'node:test'
import express, { type Request } from 'express'
import { cozonacLocations, cozonacUser } from './cozonac-fixtures'

test('active schedule is bounded, skips unchanged rows and finds free shipments independently of the archive', async t => {
  const singleton = globalThis as typeof globalThis & { prisma: unknown }
  const previous = singleton.prisma
  const archived = Array.from({ length: 200 }, (_, index) => ({
    id: 'report-' + index, locationId: 'shop', locationName: 'CARAIMAN', createdAt: new Date(),
    snapshot: { type: 'delivery-sheet', orders: [{ phone: 'secret' }], freeItems: [] },
  }))
  const free = { id: 'older', locationId: 'shop', items: [{ key: 'ncsr', name: 'NCSR', size: 'large', quantity: 3 }] }
  let version = 1
  const reads: any[] = []
  const dispatchQueries: any[] = []
  const accounts = ['admin', 'laboratory', 'shop'].map(cozonacUser)
  const receipts: { orderId: string }[] = []
  const database = {
    cozonacPrintReceipt: { findMany: async () => receipts },
    location: cozonacLocations,
    user: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        ({ ...accounts.find(account => account.id === where.id), staffNames: ['Ana'] }),
    },
    cozonacBalance: { aggregate: async () => ({}), findMany: async () => [] },
    cozonacMovement: { findMany: async () => [{ id: 'never-load-history' }] },
    cozonacOrder: {
      groupBy: async (query: any) => {
        assert.equal(query.take, 16)
        assert.deepEqual(query.where, { pickupDay: { lte: '2026-12-19' }, cancelledAt: null })
        return Array.from({ length: 16 }, (_, i) => ({ pickupDay: '2026-11-' + (30 - i) }))
      },
      aggregate: async () => ({ _count: 1, _max: { updatedAt: new Date(version) } }),
      findMany: async (query: any) => {
        reads.push(query)
        return ['shop', 'colleague'].map(user => ({ id: user, createdById: cozonacUser(user).id, locationId: 'shop' }))
      },
    },
    cozonacDispatch: {
      findFirst: async ({ where }: any) => archived.find(row => row.id === where.id),
      findMany: async (query: any) => {
        dispatchQueries.push(query)
        if (query.where.freeSheetId === null) return [{ id: free.id, locationId: free.locationId,
          snapshot: { freeItems: free.items, orders: [{ phone: 'secret' }] } }]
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
    req.user = cozonacUser(req.header('x-test-user')!)
    next()
  }).use(orders, reports).use((_req, res) => res.status(404).json({}))
  const get = (path: string, user = 'laboratory') => new Promise<{ status: number; body: any }>(resolve => {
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
  assert.equal(first.body.role, 'LABORATORY')
  assert.equal(first.body.ownLocationId, 'lab')
  assert.equal(first.body.admin, false)
  assert.deepEqual(first.body.freeShipments, [free])
  assert.equal(first.body.dispatches, undefined)
  assert.equal(first.body.movements, undefined)
  assert.deepEqual(reads[0].where.OR[0].pickupDay, { gte: '2026-12-20', lte: '2027-01-03' })
  assert.deepEqual(reads[0].where.OR[1], { method: 'pickup', locationId: { not: 'lab' }, deliveredAt: { not: null }, sentAt: null })
  assert.equal(first.body.locations.filter(({ id }: { id: string }) => id === 'lab').length, 1)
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
  receipts.push({ orderId: 'shop' })
  const printed = await get(poll)
  assert.equal(printed.status, 200)
  assert.deepEqual(printed.body.orders.map((o: any) => o.sentToPrint), [true, false])
  version++
  assert.equal(reads.length, 2)
  assert.equal((await get(url + '&to=2026-12-31')).status, 200)
  assert.equal(reads.at(-1).where.OR[0].pickupDay.lte, '2026-12-31')
  const shop = await get(poll, 'shop')
  assert.deepEqual(shop.body.freeShipments, [])
  assert.equal(shop.body.ownLocationId, 'shop')
  assert.equal(shop.body.role, 'STORE')
  assert.deepEqual(reads.at(-1).where.OR, [{ createdById: cozonacUser('shop').id }, { locationId: 'shop' }])
  assert.equal(dispatchQueries.length, 4)
  const admin = await get(url, 'admin')
  assert.equal(admin.status, 200)
  assert.equal(admin.body.role, 'ADMIN')
  assert.equal(admin.body.ownLocationId, 'lab')
  assert.equal(admin.body.admin, true)
  assert.deepEqual(first.body.orders.map((o: any) => o.canEdit), [true, true])
  assert.deepEqual(shop.body.orders.map((o: any) => o.canEdit), [true, false])
  assert.deepEqual(admin.body.orders.map((o: any) => o.canEdit), [false, false])
  assert.equal(first.body.orders[0].createdById, undefined)
  assert.deepEqual(admin.body.balances, [])

  const historyUrl = '/bootstrap?from=2026-12-19&to=2026-12-19&dispatchHistory=true'
  const history = await get(historyUrl)
  assert.equal(history.body.nextDay, '2026-11-15')
  assert.deepEqual(reads.at(-1).where, { pickupDay: { gte: '2026-11-16', lte: '2026-12-19' }, cancelledAt: null })
  assert.equal((await get(historyUrl, 'shop')).body.nextDay, undefined)
  assert.equal(reads.at(-1).where.pickupDay.gte, '2026-12-19')

  const archive = '/reports/archive?type=delivery-sheet'
  assert.equal((await get(archive, 'shop')).status, 403)
  assert.equal((await get(archive, 'admin')).status, 200)
  assert.equal((await get('/reports/archive?type=invalid')).status, 400)
  const page = await get(archive)
  assert.equal(page.status, 200)
  assert.equal(page.body.reports.length, 20)
  assert.equal(page.body.reports[0].snapshot, undefined)
  assert.equal(page.body.next, 'report-19')
  assert.equal((await get(archive + '&after=' + page.body.next)).body.reports[0].id, 'report-20')
})
