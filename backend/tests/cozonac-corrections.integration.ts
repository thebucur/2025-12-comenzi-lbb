import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import express from 'express'
import { parseCozonacItems } from '../src/utils/cozonacOrders'

test('PostgreSQL: physical stock, scoped alerts and exactly-once corrections', {
  skip: !process.env.LBB_VERIFY_CORRECTIONS,
}, async t => {
  assert.match(process.env.DATABASE_URL ?? '', /^postgresql:\/\/[^/]+@127\.0\.0\.1:\d+\/lbb_verify\w*(\?|$)/)
  const { default: db } = await import('../src/lib/prisma')
  const { default: overview } = await import('../src/routes/cozonac-overview.routes')
  const { default: orders } = await import('../src/routes/cozonac-orders.routes')
  const { default: operations } = await import('../src/routes/cozonac-operations.routes')
  const shop = await db.location.create({ data: { name: 'CENTRU-' + randomUUID(), isDeliveryLocation: true } })
  const locationId = shop.id
  const user = (role: 'ADMIN' | 'LABORATORY' | 'STORE') => db.user.create({
    data: { username: randomUUID(), role, locationId: role === 'STORE' ? locationId : 'lab', password: 'disabled' },
  })
  const users = { admin: await user('ADMIN'), lab: await user('LABORATORY'), store: await user('STORE'), colleague: await user('STORE') }
  const app = express().use(express.json()).use((req, _res, next) => {
    req.user = users[req.header('actor') as keyof typeof users]
    next()
  }).use(overview, orders, operations)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const call = async (path: string, actor: keyof typeof users, body?: object, status = 200) => {
    const response = await fetch(url + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { actor, 'content-type': 'application/json' } })
    const data = await response.json()
    assert.equal(response.status, status, path + ' ' + JSON.stringify(data))
    return data
  }
  const [product] = parseCozonacItems([{ name: 'Test ' + randomUUID(), quantity: 1, size: 'large' }])
  const items = (quantity: number) => [{ ...product, quantity }]
  const second = { key: 'ncr', quantity: 2 }
  t.after(async () => {
    server.closeAllConnections()
    server.close()
    await db.cozonacOrder.deleteMany({ where: { locationId } })
    await db.cozonacDispatch.deleteMany({ where: { locationId } })
    await db.cozonacBalance.deleteMany({ where: { OR: [{ locationId }, { locationId: 'lab', key: product.key }] } })
    await db.cozonacMovement.deleteMany({ where: { actorId: { in: Object.values(users).map(u => u.id) } } })
    await db.user.deleteMany({ where: { id: { in: Object.values(users).map(u => u.id) } } })
    await db.location.delete({ where: { id: locationId } })
    await db.$disconnect()
  })
  const pickupDay = '2099-12-23'
  const period = '?from=' + pickupDay + '&to=' + pickupDay
  const bootstrap = (actor: keyof typeof users) => call('/bootstrap' + period, actor)
  const balance = (site = locationId, key = product.key) => db.cozonacBalance.findUniqueOrThrow({ where: { locationId_key: { locationId: site, key } } })
  const stock = (kind: string, quantity: number, expected?: number) => ({ kind, locationId, requestId: randomUUID(), items: items(quantity), expected })
  const count = stock('count', 10, 8)
  await call('/stock', 'lab', stock('set', 8))
  await call('/stock', 'store', { ...count, locationId: 'lab' }, 403)
  await call('/stock', 'store', { ...count, expected: 7 }, 409)
  await Promise.all([call('/stock', 'store', count), call('/stock', 'store', count)])
  assert.equal((await balance()).quantity, 10)
  assert.equal((await bootstrap('store')).stockAlerts, undefined)
  assert.equal((await bootstrap('admin')).stockAlerts, undefined)
  const alerts = (await bootstrap('lab')).stockAlerts.filter((a: any) => a.locationId === locationId)
  assert.equal(alerts.length, 1)
  assert.equal(alerts[0].difference, 2)
  const close = '/stock-alerts/' + alerts[0].id + '/close'
  await call(close, 'store', {}, 403)
  await call(close, 'lab', {})
  assert.ok(!(await bootstrap('lab')).stockAlerts.some((a: any) => a.id === alerts[0].id))
  const history = (await call('/free-history?type=counts', 'store')).movements[0]
  assert.deepEqual([history.actorName, history.difference, history.items[0].quantity], [users.store.username, 2, 10])
  await call('/stock', 'store', stock('count', 10, 10))
  assert.ok(!(await bootstrap('lab')).stockAlerts.some((a: any) => a.locationId === locationId))
  await call('/stock', 'store', stock('count', 0, 10))
  assert.equal((await balance()).quantity, 0)
  await call('/stock', 'lab', { ...stock('set', 3), locationId: 'lab' })
  const lot = await call('/dispatch', 'lab', { locationId, ids: [], freeItems: items(5), confirmedDeficits: { [product.key]: -2 }, requestId: randomUUID() })
  assert.deepEqual([(await balance()).quantity, (await balance('lab')).quantity], [5, -2])
  const cancelLot = '/dispatch/' + lot.id + '/cancel-free'
  await call(cancelLot, 'store', {}, 403)
  await Promise.all([call(cancelLot, 'lab', {}), call(cancelLot, 'lab', {})])
  assert.deepEqual([(await balance()).quantity, (await balance('lab')).quantity], [0, 3])
  assert.ok(!(await bootstrap('lab')).freeShipments.some((row: any) => row.id === lot.id))
  assert.ok((await call('/free-history?type=lots', 'lab')).movements.find((row: any) => row.id === lot.id).cancelledAt)
  await call('/stock', 'store', { ...stock('sell', 3), items: [...items(3), second] })
  const sales = async () => (await call('/free-history?type=sales', 'store')).movements
  const sale = (await sales())[0]
  const cancelSale = '/sales/' + sale.id + '/cancel'
  await call('/stock', 'store', stock('undo', 1))
  await call(cancelSale, 'store', { items: sale.items }, 409)
  const corrected = (await sales())[0]
  assert.deepEqual(corrected.remaining.map((i: any) => i.quantity), [2, 2])
  await call(cancelSale, 'lab', { items: corrected.remaining }, 404)
  await Promise.all([1, 2].map(() => call(cancelSale, 'store', { items: corrected.remaining })))
  assert.deepEqual([(await balance()).quantity, (await balance(locationId, 'ncr')).quantity], [0, 0])
  assert.deepEqual((await sales())[0].remaining, [])
  await call('/stock', 'store', stock('undo', 1), 409)
  await call('/stock', 'store', stock('sell', 2))
  const older = (await sales())[0]
  await call('/stock', 'store', stock('count', 4, -2))
  await call('/stock', 'store', stock('sell', 1))
  await call('/sales/' + older.id + '/cancel', 'store', { items: older.remaining })
  assert.deepEqual([(await balance()).quantity, (await balance()).soldSinceSet], [5, 1])

  const create = (quantity: number) => call('/orders', 'store', { locationId, method: 'pickup', clientName: 'Test', phone: '0700000000',
    pickupDay, pickupTime: '10:30', items: items(quantity), requestId: randomUUID() }, 201)
  const order = await create(2)
  const other = await create(6)
  const report = async (query: string) => (await call('/overview' + period + '&kind=' + query, 'lab')).groups[0]
    .rows.find((i: any) => i.key === product.key)?.values[0]
  const cancel = '/orders/' + order.id + '/cancel'
  await call(cancel, 'colleague', { updatedAt: order.updatedAt }, 404)
  assert.equal(await report('production'), 5)
  const mixed = await call('/dispatch', 'lab', { locationId, ids: [order.id], freeItems: items(1), requestId: randomUUID() })
  assert.deepEqual([(await balance()).quantity, (await balance('lab')).quantity], [6, 0])
  await call('/dispatch/' + mixed.id + '/cancel-free', 'lab', {})
  assert.deepEqual([(await balance()).quantity, (await balance('lab')).quantity], [5, 1])
  assert.equal((await bootstrap('lab')).orders.find((o: any) => o.id === order.id).dispatchId, mixed.id)
  assert.equal(await report('daily'), 8)
  assert.equal(await report('production&mode=ordered'), 8)
  assert.equal(await report('production'), 5)
  await call(cancel, 'lab', {}, 409)
  await call('/unship', 'lab', { ids: [order.id] })
  assert.equal((await balance('lab')).quantity, 3)
  assert.equal(await report('production'), 5)
  const active = (await bootstrap('store')).orders.find((o: any) => o.id === order.id)
  await Promise.all([1, 2].map(() => call(cancel, 'store', { updatedAt: active.updatedAt })))
  assert.equal(await report('daily'), 6)
  assert.equal(await report('production'), 3)
  assert.ok((await bootstrap('lab')).cancelledOrders.find((o: any) => o.id === order.id).cancelledAt)
  assert.ok((await call('/my-orders', 'store')).orders.find((o: any) => o.id === order.id).cancelledAt)
  await call('/orders/' + order.id + '/edit', 'store', undefined, 409)
  await call('/deliver', 'store', { id: order.id }, 404)
  await call('/prepared', 'lab', { ids: [order.id] }, 404)
  await call('/stock', 'store', stock('count', 7, 5))
  await call('/allocate', 'lab', { locationId, ids: [other.id], requestId: randomUUID() })
  assert.equal(await report('production'), 0)
  assert.equal(await report('daily'), 6)
  await call('/unship', 'lab', { ids: [other.id] })
  assert.equal(await report('production'), 3)
  assert.equal((await balance()).quantity, 7)
  await call('/deliver', 'store', { id: other.id })
  await call('/orders/' + other.id + '/cancel', 'lab', {}, 409)
  assert.equal(await report('production'), 0)
  assert.equal(await report('production&mode=ordered'), 6)
  assert.equal((await balance()).quantity, 1)
  const undo = { id: other.id, deliveredAt: (await call('/deliver', 'lab', { id: other.id })).deliveredAt }
  await call('/undeliver', 'admin', undo, 403)
  await call('/undeliver', 'lab', { id: order.id }, 404)
  await call('/undeliver', 'lab', { ...undo, deliveredAt: '2000-01-01T00:00:00.000Z' }, 409)
  const reversals = await Promise.all([call('/undeliver', 'store', undo), call('/undeliver', 'lab', undo)])
  assert.ok(reversals.every(row => !row.sentAt && !row.deliveredAt))
  assert.equal((await balance()).quantity, 7)
  assert.equal(await report('production'), 3)
  assert.equal(await report('production&mode=ordered'), 6)

  const redelivered = await call('/deliver', 'store', { id: other.id })
  await call('/stock', 'lab', { ...stock('produce', 5), locationId: 'lab' })
  const shipment = await call('/dispatch', 'lab', { locationId, ids: [other.id], requestId: randomUUID() })
  const sent = await db.cozonacOrder.findUniqueOrThrow({ where: { id: other.id } })
  assert.equal(sent.deliveredAt?.toISOString(), redelivered.deliveredAt)
  assert.ok(sent.sentAt)
  assert.deepEqual([(await balance()).quantity, (await balance('lab')).quantity], [7, 2])
  const shippedOnly = await call('/undeliver', 'lab', { id: other.id, deliveredAt: redelivered.deliveredAt })
  assert.equal(shippedOnly.deliveredAt, null)
  assert.equal(shippedOnly.sentAt, sent.sentAt.toISOString())
  assert.equal(shippedOnly.dispatchId, shipment.id)
  assert.deepEqual([(await balance()).quantity, (await balance('lab')).quantity], [7, 2])
  assert.equal(await report('production'), 0)
  assert.equal(await report('production&mode=ordered'), 6)
  await call('/deliver', 'store', { id: other.id })
  await call('/undeliver', 'store', { id: other.id })
  assert.deepEqual([(await balance()).quantity, (await balance('lab')).quantity], [7, 2])
  assert.equal((await db.cozonacOrder.findUniqueOrThrow({ where: { id: order.id } })).cancelledById, users.store.id)
  assert.equal((await db.cozonacDispatch.findUniqueOrThrow({ where: { id: lot.id } })).freeCancelledById, users.lab.id)
  assert.equal((await db.cozonacMovement.findUniqueOrThrow({ where: { saleId: sale.id } })).actorId, users.store.id)
  assert.equal((await db.cozonacMovement.findUniqueOrThrow({ where: { id: alerts[0].id } })).closedById, users.lab.id)
})
