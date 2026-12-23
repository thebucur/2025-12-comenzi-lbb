import assert from 'node:assert/strict'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import test from 'node:test'
import express, { type NextFunction, type Request, type Response } from 'express'
import { cozonacLocations, cozonacUser } from './cozonac-fixtures'

const at = new Date('2026-12-24T11:00:00Z')
const pickup = {
  pickupDay: '2026-12-24', pickupTime: '11:30',
  locationId: 'shop', method: 'pickup', preparedAt: at as Date | null, sentAt: at as Date | null,
  sentFrom: 'lab' as string | null, deliveredAt: null as Date | null,
  dispatchId: 'batch' as string | null, printedAt: at as Date | null,
}

test('shipping does not imply preparation, and the laboratory can reverse shipment stock effects', async t => {
  const rows = new Map(Object.entries({
    draft: { ...pickup, sentAt: null, sentFrom: null, dispatchId: null, printedAt: null },
    labPending: pickup,
    labDelivered: { ...pickup, locationId: 'other-shop', deliveredAt: at },
    localPending: { ...pickup, sentFrom: 'local' },
    localDelivered: { ...pickup, sentFrom: 'local', deliveredAt: at },
    courier: { ...pickup, locationId: 'lab', method: 'delivery', deliveredAt: at },
    unknownSource: { ...pickup, sentFrom: null },
    localDraft: { ...pickup, preparedAt: null, sentAt: null, sentFrom: null, dispatchId: null, printedAt: null },
    direct: { ...pickup, locationId: 'lab', sentAt: null, sentFrom: null, dispatchId: null, printedAt: null },
  }).map(([id, order], index) => [id, {
    ...order, id, number: index + 1, items: [{ key: 'ncsr', name: 'NCSR', size: 'large', quantity: id === 'localDraft' ? 1 : index + 1 }],
  }]))
  const balances = new Map([['lab', 10], ['shop', 2], ['other-shop', 1]])
  const movements: { locationId: string; kind: string; items: { quantity: number }[] }[] = []
  type Where = { id: { in: string[] }; preparedAt?: null | { not: null }; sentAt?: null | { not: null } }
  const matching = (where: Where) => [...rows.values()].filter(order => where.id.in.includes(order.id)
    && (where.preparedAt === undefined || (where.preparedAt === null) === (order.preparedAt === null))
    && (where.sentAt === undefined || (where.sentAt === null) === (order.sentAt === null)))
  const tx = {
    $queryRaw: async () => [],
    location: cozonacLocations,
    cozonacDispatch: {
      findUnique: async () => null,
      create: async ({ data }: { data: { requestId: string } }) => ({ ...data, id: data.requestId }),
    },
    cozonacBalance: {
      findMany: async ({ where }: { where: { locationId: string } }) => [{ key: 'ncsr', quantity: balances.get(where.locationId), soldSinceSet: 5 }],
      upsert: async ({ where, update }: { where: { locationId_key: { locationId: string } }; update: { quantity: number; soldSinceSet: number } }) => {
        assert.equal(update.soldSinceSet, 5)
        balances.set(where.locationId_key.locationId, update.quantity)
        return update
      },
    },
    cozonacMovement: { create: async ({ data }: { data: typeof movements[number] }) => { movements.push(data); return data } },
    cozonacOrder: {
      findMany: async ({ where }: { where: Where }) => matching(where).sort((a, b) => a.number - b.number).map(order => ({ ...order })),
      updateMany: async ({ where, data }: { where: Where; data: Partial<typeof pickup> }) => {
        const orders = matching(where)
        for (const order of orders) Object.assign(order, data)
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
    req.user = cozonacUser(req.header('x-test-user')!)
    next()
  }).use('/cozonaci', router).use((_req, res) => res.status(404).json({ error: 'Rută indisponibilă.' }))
    .use((error: Error, _req: Request, res: Response, _next: NextFunction) => res.status(500).json({ error: error.message }))
  const request = (path: string, value: unknown, user = 'laboratory') => new Promise<{ status: number; body: any }>(resolve => {
    const req = new IncomingMessage(new Socket()) as Request
    req.method = 'POST'
    req.url = `/cozonaci${path}`
    req.headers = { 'x-test-user': user }
    req.body = value
    const res = new ServerResponse(req)
    res.end = ((chunk?: Buffer | string) => {
      resolve({ status: res.statusCode, body: JSON.parse(String(chunk)) })
      return res
    }) as typeof res.end
    app(req, res)
  })

  for (const account of ['shop', 'admin']) {
    assert.equal((await request('/prepared', { ids: ['draft'] }, account)).status, 403)
    assert.equal((await request('/unship', { ids: ['labPending'] }, account)).status, 403)
    for (const path of ['/dispatch', '/allocate']) {
      assert.equal((await request(path, { locationId: 'shop', ids: ['draft'], requestId: 'denied' }, account)).status, 403)
    }
  }
  const direct = { locationId: 'lab', ids: ['direct'], requestId: 'pickup-at-lab' }
  assert.equal((await request('/dispatch', direct)).status, 409)
  assert.equal((await request('/allocate', direct)).status, 400)
  assert.equal(rows.get('direct')!.sentAt, null)
  assert.equal((await request('/prepared', { ids: ['draft', 'labPending'], prepared: false })).status, 409)
  assert.equal(rows.get('draft')!.preparedAt, at)
  assert.equal((await request('/prepared', { ids: ['draft'], prepared: false })).body.orders[0].preparedAt, null)
  assert.equal((await request('/prepared', { ids: ['draft'], prepared: 'false' })).status, 400)
  assert.ok((await request('/prepared', { ids: ['draft'] })).body.orders[0].preparedAt)

  assert.equal((await request('/unship', { ids: ['labPending', 'unknownSource'] })).status, 409)
  assert.equal(movements.length, 0)
  const ids = ['draft', 'labPending', 'labDelivered', 'localPending', 'localDelivered', 'courier']
  const result = await request('/unship', { ids })
  assert.equal(result.status, 200)
  assert.deepEqual([...balances], [['lab', 21], ['shop', 6], ['other-shop', -2]])
  assert.deepEqual(movements.map(({ kind, items }) => [kind, items[0].quantity]).sort(), [
    ['unship-lab-return', 11], ['unship-local-release', 4], ['unship-store-debit', 3],
  ])
  for (const order of result.body.orders) {
    assert.ok(order.preparedAt)
    for (const field of ['sentAt', 'sentFrom', 'dispatchId', 'printedAt']) assert.equal(order[field], null)
  }
  assert.equal(rows.get('labDelivered')!.deliveredAt, at)
  assert.equal(rows.get('localDelivered')!.deliveredAt, at)
  assert.equal(rows.get('courier')!.deliveredAt, at)
  assert.deepEqual((await request('/unship', { ids })).body, result.body)
  assert.equal(movements.length, 3)

  const ship = { locationId: 'shop', ids: ['draft'], requestId: 'new-lab-shipment' }
  assert.equal((await request('/prepared', { ids: ['draft'], prepared: false })).status, 200)
  assert.equal((await request('/dispatch', ship)).status, 200)
  assert.ok(rows.get('draft')!.sentAt)
  assert.equal(rows.get('draft')!.preparedAt, null)
  assert.equal(balances.get('lab'), 20)
  assert.equal((await request('/unship', { ids: ['draft'] })).status, 200)
  assert.equal(balances.get('lab'), 21)
  assert.equal(rows.get('draft')!.preparedAt, null)

  const allocate = { locationId: 'shop', ids: ['localDraft'], requestId: 'new-local-allocation' }
  assert.equal((await request('/allocate', allocate)).status, 200)
  assert.ok(rows.get('localDraft')!.sentAt)
  assert.ok(rows.get('localDraft')!.preparedAt)

  // The lab sends an unprepared order. Only the shop completes the customer handover.
  const before = movements.length
  const localStock = balances.get('shop')
  const pending = { ...ship, requestId: 'lab-to-shop', pendingOnly: true }
  assert.equal((await request('/dispatch', pending)).status, 200)
  assert.equal(rows.get('draft')!.deliveredAt, null)
  assert.ok(rows.get('draft')!.sentAt)
  assert.equal(balances.get('lab'), 20)
  assert.equal((await request('/dispatch', { ...pending, requestId: 'second-click' })).status, 409)
  assert.equal((await request('/deliver', { id: 'draft' }, 'shop')).status, 200)
  assert.ok(rows.get('draft')!.deliveredAt)
  assert.equal(balances.get('shop'), localStock)
  assert.equal(balances.get('lab'), 20)
  assert.equal((await request('/unship', { ids: ['draft'], dispatchId: pending.requestId, deliveredAt: null })).status, 409)
  assert.equal((await request('/dispatch', { ...pending, ids: ['labDelivered'], requestId: 'already-picked-up' })).status, 409)
  assert.equal(movements.length, before + 1)

  rows.get('courier')!.deliveredAt = null
  assert.equal((await request('/dispatch', { ...pending, locationId: 'lab', ids: ['courier'], requestId: 'to-courier' })).status, 200)
  assert.equal(balances.get('lab'), 14)
  assert.equal((await request('/unship', { ids: ['courier'], dispatchId: 'to-courier', deliveredAt: null })).status, 200)
  assert.equal(balances.get('lab'), 20)

  balances.set('lab', 3)
  balances.set('shop', 0)
  const free = { locationId: 'shop', requestId: 'free-lot', freeItems: [{ key: 'ncsr', quantity: 5 }] }
  assert.equal((await request('/dispatch', { ...free, ids: ['labPending'] })).status, 409)
  assert.equal((await request('/dispatch', { ...free, ids: [], confirmedDeficits: {} })).status, 409)
  assert.equal(balances.get('lab'), 3)
  assert.equal((await request('/dispatch', { ...free, ids: [], confirmedDeficits: { ncsr: -2 } })).status, 200)
  assert.equal(balances.get('lab'), -2)
  assert.equal(balances.get('shop'), 5)
  assert.equal((await request('/dispatch', { ...ship, ids: ['labPending'], requestId: 'ordinary' })).status, 409)
  assert.deepEqual(movements.slice(-2).map(row => [row.locationId, row.kind, row.items[0].quantity]),
    [['lab', 'dispatch', 5], ['shop', 'receive', 5]])
})
