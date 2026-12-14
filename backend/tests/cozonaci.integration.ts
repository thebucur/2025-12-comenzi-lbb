import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcrypt'

const base = process.env.LBB_TEST_API
const db = process.env.DATABASE_URL

test('cozonaci on PostgreSQL: duplicate submissions, active orders and delivery-sheet allocation', { skip: !base }, async t => {
  assert.ok(base && /^http:\/\/127\.0\.0\.1:\d+\/api$/.test(base))
  assert.ok(db && /^postgresql:\/\/[^/]+@127\.0\.0\.1:\d+\/lbb_verify\w*(\?|$)/.test(db))
  const prisma = new PrismaClient()
  const call = (path: string, token: string, data?: object) => fetch(base + '/cozonaci' + path, {
    method: data ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: data && JSON.stringify(data),
  })
  const { createSession } = await import('../src/middleware/order-edit-session')
  const password = await bcrypt.hash(randomUUID(), 4)
  const existing = await prisma.user.findUnique({ where: { username: 'admin' } })
  const adminUser = existing ?? await prisma.user.create({ data: { username: 'admin', password } })
  const shop = await prisma.user.create({ data: { username: 'SHOP-C-' + randomUUID(), password, isDeliveryLocation: true } })
  const locationId = shop.id
  const admin = await createSession(adminUser, 'admin')
  const store = await createSession(shop, 'store')
  t.after(async () => {
    await fetch(base + '/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + admin } })
    await prisma.cozonacOrder.deleteMany({ where: { locationId } })
    await prisma.cozonacDispatch.deleteMany({ where: { locationId, freeSheetId: { not: null } } })
    await prisma.cozonacDispatch.deleteMany({ where: { locationId } })
    await prisma.cozonacBalance.deleteMany({ where: { locationId } })
    await prisma.cozonacMovement.deleteMany({ where: { locationId } })
    await prisma.user.delete({ where: { id: locationId } })
    if (!existing) await prisma.user.delete({ where: { id: adminUser.id } })
    await prisma.$disconnect()
  })
  const items = [{ key: 'fistic', name: 'Fistic', size: 'small', quantity: 1 }]
  const sale = { requestId: randomUUID(), locationId, kind: 'sell', items }
  const sales = await Promise.all([call('/stock', store, sale), call('/stock', store, sale)])
  assert.deepEqual(sales.map(res => res.status), [200, 200])
  assert.deepEqual(await sales[0].json(), await sales[1].json())
  assert.equal((await prisma.cozonacBalance.findFirstOrThrow({ where: { locationId } })).quantity, -1)
  assert.equal(await prisma.cozonacMovement.count({ where: { locationId } }), 1)
  assert.equal((await call('/stock', store, { ...sale, kind: 'undo' })).status, 409)

  const pickupDay = '2099-12-24'
  const order = { requestId: randomUUID(), clientName: 'Demo', phone: '0700000000', method: 'pickup', locationId, pickupDay, pickupTime: '10:30', items }
  const saved = await Promise.all([call('/orders', store, order), call('/orders', store, order)])
  assert.deepEqual(saved.map(res => res.status).sort(), [200, 201])
  assert.deepEqual(await saved[0].json(), await saved[1].json())
  const changed = await call('/orders', store, { ...order, items: [{ key: 'fistic', quantity: 4 }] })
  assert.equal(changed.status, 409)
  assert.equal((await changed.json()).savedOrder.items[0].quantity, 1)
  for (let batch = 0; batch < 10; batch++) {
    const orders = Array.from({ length: 100 }, () => ({ ...order, requestId: randomUUID() }))
    assert.equal((await call('/orders/bulk', admin, { orders })).status, 201)
    if (batch === 0) {
      assert.equal((await call('/orders/bulk', admin, { orders })).status, 200)
      orders[0].clientName = 'Changed'
      assert.equal((await call('/orders/bulk', admin, { orders })).status, 409)
    }
  }
  const dispatch = { locationId, locationName: shop.username, createdById: adminUser.id }
  const old = await prisma.cozonacDispatch.create({ data: {
    ...dispatch, requestId: randomUUID(), snapshot: { type: 'shipment', orders: [], freeItems: items },
  } })
  await prisma.cozonacDispatch.createMany({ data: Array.from({ length: 200 }, () => ({
    ...dispatch, requestId: randomUUID(), snapshot: { type: 'shipment', orders: [], freeItems: [] },
  })) })

  const path = '/bootstrap?from=' + pickupDay + '&to=' + pickupDay
  const first = await call(path, admin)
  assert.equal(first.status, 200)
  const text = await first.text()
  const data = JSON.parse(text)
  const ids = data.orders.filter((row: { locationId: string }) => row.locationId === locationId).map((row: { id: string }) => row.id)
  assert.equal(ids.length, 1001)
  const lots = (body: typeof data) => body.freeShipments.filter((lot: { locationId: string }) => lot.locationId === locationId)
  assert.deepEqual(lots(data), [{ id: old.id, locationId }])
  assert.equal(data.dispatches, undefined)
  assert.equal(data.movements, undefined)
  const poll = path + '&version=' + data.version
  const unchanged = await call(poll, admin)
  assert.equal(unchanged.status, 204)
  assert.equal(await unchanged.text(), '')
  t.diagnostic('Cozonac bootstrap, ' + data.orders.length + ' active orders and 200 newer shipments, uncompressed JSON ' + Buffer.byteLength(text) + ' bytes. Unchanged refresh 0 bytes.')
  for (const [amount, status] of [[99, 200], [100, 200], [101, 400]]) {
    assert.equal((await call('/prepared', admin, { ids: ids.slice(0, amount) })).status, status)
  }
  const archive = await call('/reports/archive?type=shipment', admin)
  assert.equal(archive.status, 200)
  const page = await archive.json()
  assert.equal(page.reports.length, 20)
  assert.ok(page.next)
  assert.equal(page.reports[0].snapshot, undefined)
  const sheet = { locationId, ids: [], freeShipmentIds: [old.id], requestId: randomUUID() }
  const sheets = await Promise.all([call('/reports/delivery', admin, sheet), call('/reports/delivery', admin, { ...sheet, requestId: randomUUID() })])
  assert.deepEqual(sheets.map(res => res.status).sort(), [201, 409])
  const linked = await prisma.cozonacDispatch.findUniqueOrThrow({ where: { id: old.id } })
  assert.equal(linked.freeSheetId, (await sheets.find(res => res.status === 201)!.json()).id)
  const updated = await call(poll, admin)
  assert.equal(updated.status, 200)
  assert.deepEqual(lots(await updated.json()), [])
})
