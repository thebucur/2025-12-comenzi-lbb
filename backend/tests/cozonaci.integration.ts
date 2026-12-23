import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcrypt'
import { parseCozonacItems } from '../src/utils/cozonacOrders'

const base = process.env.LBB_TEST_API
const db = process.env.DATABASE_URL

test('cozonaci on PostgreSQL: role access, central pickup, duplicate submissions and delivery-sheet allocation', { skip: !base }, async t => {
  assert.ok(base && /^http:\/\/127\.0\.0\.1:\d+\/api$/.test(base))
  assert.ok(db && /^postgresql:\/\/[^/]+@127\.0\.0\.1:\d+\/lbb_verify\w*(\?|$)/.test(db))
  const prisma = new PrismaClient()
  const call = (path: string, token: string, data?: object) => fetch(base + '/cozonaci' + path, {
    method: data ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: data && JSON.stringify(data),
  })
  const { createSession } = await import('../src/middleware/order-edit-session')
  const password = await bcrypt.hash(randomUUID(), 4)
  const adminUser = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } })
  const existingLab = await prisma.user.findFirst({ where: { role: 'LABORATORY' } })
  const labUser = existingLab ?? await prisma.user.upsert({
    where: { username: 'LABORATOR' }, update: {},
    create: { username: 'LABORATOR', password, role: 'LABORATORY', locationId: 'lab' },
  })
  assert.equal(labUser.role, 'LABORATORY')
  assert.equal(labUser.locationId, 'lab')
  const location = await prisma.location.create({ data: { name: 'SHOP-C-' + randomUUID(), isDeliveryLocation: true } })
  const locationId = location.id
  const shop = await prisma.user.create({ data: { username: 'CASHIER-' + randomUUID(), password, role: 'STORE', locationId } })
  const admin = await createSession(adminUser, 'admin')
  const lab = await createSession(labUser, 'store')
  const store = await createSession(shop, 'store')
  // Isolate central stock so other tests can reuse the same laboratory and product catalog.
  const [product] = parseCozonacItems([{ name: randomUUID(), size: 'small', quantity: 1 }])
  const directId = randomUUID()
  const courierId = randomUUID()
  const shipmentId = randomUUID()
  const labAllocationId = randomUUID()
  t.after(async () => {
    for (const token of [admin, lab, store]) {
      await fetch(base + '/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token } })
    }
    await prisma.cozonacOrder.deleteMany({ where: { requestId: { in: [directId, courierId] } } })
    await prisma.cozonacDispatch.deleteMany({ where: { requestId: { in: [shipmentId, labAllocationId] } } })
    await prisma.cozonacBalance.deleteMany({ where: { locationId: 'lab', key: product.key } })
    await prisma.cozonacMovement.deleteMany({ where: { locationId: 'lab', items: { path: ['0', 'key'], equals: product.key } } })
    await prisma.cozonacOrder.deleteMany({ where: { locationId } })
    await prisma.cozonacDispatch.deleteMany({ where: { locationId, freeSheetId: { not: null } } })
    await prisma.cozonacDispatch.deleteMany({ where: { locationId } })
    await prisma.cozonacBalance.deleteMany({ where: { locationId } })
    await prisma.cozonacMovement.deleteMany({ where: { locationId } })
    await prisma.user.delete({ where: { id: shop.id } })
    await prisma.location.delete({ where: { id: locationId } })
    if (!existingLab) await prisma.user.delete({ where: { id: labUser.id } })
    await prisma.$disconnect()
  })
  const items = [{ key: 'fistic', name: 'Fistic', size: 'small', quantity: 1 }]
  const sale = { requestId: randomUUID(), locationId, kind: 'sell', items }
  assert.equal((await call('/stock', admin, sale)).status, 403)
  assert.equal((await call('/stock', lab, sale)).status, 403)
  const sales = await Promise.all([call('/stock', store, sale), call('/stock', store, sale)])
  assert.deepEqual(sales.map(res => res.status), [200, 200])
  assert.deepEqual(await sales[0].json(), await sales[1].json())
  assert.equal((await prisma.cozonacBalance.findFirstOrThrow({ where: { locationId } })).quantity, -1)
  assert.equal(await prisma.cozonacMovement.count({ where: { locationId } }), 1)
  assert.equal((await call('/stock', store, { ...sale, kind: 'undo' })).status, 409)
  assert.equal((await call('/stock', store, { ...sale, kind: 'undo', requestId: randomUUID() })).status, 200)

  // A location ID can never be substituted with the operator's login ID.
  await assert.rejects(prisma.$transaction(async tx => {
    await tx.cozonacBalance.create({ data: { locationId: labUser.id, key: product.key, name: product.name, size: product.size } })
    throw new Error('PostgreSQL accepted a second balance under the LABORATOR account ID')
  }), { code: 'P2003' })

  const pickupDay = '2099-12-24'
  const order = { requestId: randomUUID(), clientName: 'Demo', phone: '0700000000', method: 'pickup', locationId, pickupDay, pickupTime: '10:30', items }
  assert.equal((await call('/orders', admin, order)).status, 403)
  assert.equal((await call('/orders/bulk', admin, { orders: [order] })).status, 403)
  const central = { ...order, locationId: 'lab', requestId: directId, items: [product] }
  const production = { locationId: 'lab', requestId: randomUUID(), kind: 'produce', items: [{ ...product, quantity: 4 }] }
  for (const token of [admin, store]) assert.equal((await call('/stock', token, production)).status, 403)
  for (const kind of ['sell', 'undo']) {
    const payload = { ...production, kind, requestId: randomUUID() }
    for (const token of [admin, store]) assert.equal((await call('/stock', token, payload)).status, 403)
    assert.equal((await call('/stock', lab, payload)).status, 409)
  }
  const balance = () => prisma.cozonacBalance.findUniqueOrThrow({ where: { locationId_key: { locationId: 'lab', key: product.key } } })
  const direct = await call('/orders', lab, central)
  assert.equal(direct.status, 201)
  const { id } = await direct.json()
  const dispatchRequest = { locationId: 'lab', ids: [id], requestId: shipmentId }
  assert.equal((await call('/dispatch', lab, dispatchRequest)).status, 409)
  assert.equal((await call('/allocate', lab, dispatchRequest)).status, 400)
  assert.equal((await call('/deliver', store, { id })).status, 404)
  assert.equal((await call('/deliver', admin, { id })).status, 403)
  assert.equal((await call('/deliver', lab, { id })).status, 409)
  assert.equal((await prisma.cozonacOrder.findUniqueOrThrow({ where: { id } })).deliveredAt, null)
  assert.equal((await call('/stock', lab, production)).status, 200)
  assert.equal((await balance()).quantity, 4)
  const labSale = { ...production, kind: 'sell', requestId: randomUUID() }
  const lastUnits = await Promise.all([labSale, { ...labSale, requestId: randomUUID() }].map(body => call('/stock', lab, body)))
  assert.deepEqual(lastUnits.map(res => res.status).sort(), [200, 409])
  assert.equal((await balance()).quantity, 0)
  assert.equal((await balance()).soldSinceSet, 4)
  const undo = { ...labSale, kind: 'undo', requestId: randomUUID() }
  assert.equal((await call('/stock', lab, undo)).status, 200)
  assert.equal((await call('/stock', lab, undo)).status, 200)
  assert.equal((await balance()).quantity, 4)
  assert.equal((await balance()).soldSinceSet, 0)
  const handovers = await Promise.all([call('/deliver', lab, { id }), call('/deliver', lab, { id })])
  assert.deepEqual(handovers.map(result => result.status), [200, 200])
  const handedOver = await handovers[0].json()
  assert.deepEqual(handedOver, await handovers[1].json())
  assert.ok(handedOver.deliveredAt)
  assert.equal(handedOver.sentAt, null)
  assert.equal((await balance()).quantity, 3)
  const courier = await call('/orders', store, { ...central, requestId: courierId, method: 'delivery', address: 'Str. Test 1' })
  assert.equal(courier.status, 201)
  const courierOrder = await courier.json()
  assert.equal(courierOrder.locationId, handedOver.locationId)
  const earlyDelivery = await call('/deliver', lab, { id: courierOrder.id })
  assert.equal(earlyDelivery.status, 200)
  const deliveredCourier = await earlyDelivery.json()
  assert.ok(deliveredCourier.deliveredAt)
  assert.equal(deliveredCourier.sentAt, null)
  assert.equal((await balance()).quantity, 3)
  assert.equal((await call('/dispatch', lab, { ...dispatchRequest, ids: [courierOrder.id] })).status, 200)
  const shipped = await prisma.cozonacOrder.findUniqueOrThrow({ where: { id: courierOrder.id } })
  assert.ok(shipped.sentAt)
  assert.equal(shipped.deliveredAt?.toISOString(), deliveredCourier.deliveredAt)
  assert.equal((await balance()).quantity, 2)
  const courierUndo = await call('/undeliver', lab, { id: courierOrder.id })
  assert.equal(courierUndo.status, 200)
  assert.equal((await courierUndo.json()).sentAt, shipped.sentAt.toISOString())
  assert.equal((await balance()).quantity, 2)

  const saved = await Promise.all([call('/orders', store, order), call('/orders', store, order)])
  assert.deepEqual(saved.map(res => res.status).sort(), [200, 201])
  const shopOrder = await saved[0].json()
  assert.deepEqual(shopOrder, await saved[1].json())
  const changed = await call('/orders', store, { ...order, items: [{ key: 'fistic', quantity: 4 }] })
  assert.equal(changed.status, 409)
  assert.equal((await changed.json()).savedOrder.items[0].quantity, 1)
  const shopHandover = await call('/deliver', lab, { id: shopOrder.id })
  assert.equal(shopHandover.status, 200)
  const deliveredShopOrder = await shopHandover.json()
  assert.ok(deliveredShopOrder.deliveredAt)
  assert.equal(deliveredShopOrder.sentAt, null)
  assert.equal((await prisma.cozonacBalance.findFirstOrThrow({ where: { locationId, key: 'fistic' } })).quantity, -1)
  for (let batch = 0; batch < 10; batch++) {
    const orders = Array.from({ length: 100 }, () => ({ ...order, requestId: randomUUID() }))
    assert.equal((await call('/orders/bulk', lab, { orders })).status, 201)
    if (batch === 0) {
      assert.equal((await call('/orders/bulk', lab, { orders })).status, 200)
      orders[0].clientName = 'Changed'
      assert.equal((await call('/orders/bulk', lab, { orders })).status, 409)
    }
  }
  const dispatch = { locationId, locationName: location.name, createdById: labUser.id }
  const old = await prisma.cozonacDispatch.create({ data: {
    ...dispatch, requestId: randomUUID(), snapshot: { type: 'shipment', orders: [], freeItems: items },
  } })
  await prisma.cozonacDispatch.createMany({ data: Array.from({ length: 200 }, () => ({
    ...dispatch, requestId: randomUUID(), snapshot: { type: 'shipment', orders: [], freeItems: [] },
  })) })

  const path = '/bootstrap?from=' + pickupDay + '&to=' + pickupDay
  const adminView = await call(path, admin)
  assert.equal(adminView.status, 200)
  const adminData = await adminView.json()
  assert.equal(adminData.balances.find((row: { key: string }) => row.key === product.key).quantity, 2)
  const first = await call(path, lab)
  assert.equal(first.status, 200)
  const text = await first.text()
  const data = JSON.parse(text)
  for (const delivered of [handedOver, deliveredShopOrder]) {
    const row = data.orders.find((order: { id: string }) => order.id === delivered.id)
    assert.equal(row.deliveredAt, delivered.deliveredAt)
    assert.equal(row.sentAt, null)
  }
  const ids = data.orders.filter((row: { locationId: string }) => row.locationId === locationId).map((row: { id: string }) => row.id)
  assert.equal(ids.length, 1001)
  const lots = (body: typeof data) => body.freeShipments.filter((lot: { locationId: string }) => lot.locationId === locationId)
  assert.deepEqual(lots(data), [{ id: old.id, locationId, items }])
  assert.equal(data.dispatches, undefined)
  assert.equal(data.movements, undefined)
  const poll = path + '&version=' + data.version
  const unchanged = await call(poll, lab)
  assert.equal(unchanged.status, 204)
  assert.equal(await unchanged.text(), '')
  t.diagnostic('Cozonac bootstrap, ' + data.orders.length + ' active orders and 200 newer shipments, uncompressed JSON ' + Buffer.byteLength(text) + ' bytes. Unchanged refresh 0 bytes.')
  assert.equal((await call('/prepared', admin, { ids: ids.slice(0, 1) })).status, 403)
  for (const [amount, status] of [[99, 200], [100, 200], [101, 400]]) {
    assert.equal((await call('/prepared', lab, { ids: ids.slice(0, amount) })).status, status)
  }
  const archive = await call('/reports/archive?type=shipment', admin)
  assert.equal(archive.status, 200)
  const page = await archive.json()
  assert.equal(page.reports.length, 20)
  assert.ok(page.next)
  assert.equal(page.reports[0].snapshot, undefined)
  const sheet = { locationId, freeItems: items, freeShipmentIds: [old.id], requestId: randomUUID() }
  assert.equal((await call('/reports/delivery', admin, sheet)).status, 403)
  const sheets = await Promise.all([call('/reports/delivery', lab, sheet), call('/reports/delivery', lab, { ...sheet, requestId: randomUUID() })])
  assert.deepEqual(sheets.map(res => res.status).sort(), [201, 409])
  const linked = await prisma.cozonacDispatch.findUniqueOrThrow({ where: { id: old.id } })
  assert.equal(linked.freeSheetId, (await sheets.find(res => res.status === 201)!.json()).id)
  const updated = await call(poll, lab)
  assert.equal(updated.status, 200)
  assert.deepEqual(lots(await updated.json()), [])

  // Only free-only shipments may overdraw the laboratory, even under concurrent retries.
  await call('/stock', lab, { ...production, requestId: randomUUID(), items: [product] })
  assert.equal((await balance()).quantity, 3)
  const free = { locationId, ids: [], freeItems: [{ ...product, quantity: 5 }], requestId: randomUUID() }
  const storeBalance = () => prisma.cozonacBalance.findUnique({ where: { locationId_key: { locationId, key: product.key } } })
  const stale = await call('/dispatch', lab, { ...free, confirmedDeficits: { [product.key]: -1 } })
  assert.equal(stale.status, 409)
  assert.equal((await balance()).quantity, 3)
  assert.equal(await storeBalance(), null)
  const confirmed = { ...free, confirmedDeficits: { [product.key]: -2 } }
  const retries = await Promise.all([call('/dispatch', lab, confirmed), call('/dispatch', lab, confirmed)])
  assert.deepEqual(retries.map(response => response.status), [200, 200])
  assert.deepEqual(await retries[0].json(), await retries[1].json())
  assert.equal((await balance()).quantity, -2)
  assert.equal((await storeBalance())?.quantity, 5)
  assert.equal((await call('/stock', lab, { ...production, requestId: randomUUID(), items: [product] })).status, 200)
  assert.equal((await balance()).quantity, -1)

  const range = '&from=' + pickupDay + '&to=' + pickupDay
  const dailyPath = '/overview?kind=daily' + range
  assert.equal((await call(dailyPath, store)).status, 403)
  const daily = await (await call(dailyPath, lab)).json()
  const quantities = (report: any) => report.groups.flatMap((group: any) => group.rows)
    .find((row: any) => row.key === product.key).values
  assert.deepEqual(daily.columns, ['Comandate'])
  assert.deepEqual(quantities(daily), [2])
  const plan = await (await call('/overview?kind=production' + range, admin)).json()
  assert.deepEqual(plan.columns, ['De produs'])
  // Both orders are covered. Only the one-unit laboratory deficit remains.
  assert.deepEqual(quantities(plan), [1])
  const live = call(dailyPath + '&cursor=' + daily.cursor + '&version=' + daily.version, lab)
  const extra = { ...order, requestId: randomUUID(), items: [{ ...product, quantity: 5 }] }
  assert.equal((await call('/orders', store, extra)).status, 201)
  assert.deepEqual(quantities(await (await live).json()), [7])

  const pastOrders = Array.from({ length: 16 }, (_, i) => ({
    ...order, requestId: randomUUID(), pickupDay: '2099-10-' + (10 + i),
  }))
  assert.equal((await call('/orders/bulk', lab, { orders: pastOrders })).status, 201)
  const history = async (from: string) => {
    const response = await call('/bootstrap?dispatchHistory=true&from=' + from + '&to=2099-11-30', lab)
    assert.equal(response.status, 200)
    return response.json()
  }
  const latest = await history('2099-11-30')
  assert.equal(latest.nextDay, '2099-10-10')
  assert.equal(latest.orders.filter((row: { locationId: string }) => row.locationId === locationId).length, 15)
  const earlier = await history(latest.nextDay)
  assert.equal(earlier.orders.filter((row: { locationId: string }) => row.locationId === locationId).length, 16)

  assert.equal((await call('/undeliver', store, { id })).status, 404)
  assert.equal((await call('/undeliver', lab, { id })).status, 200)
  assert.equal((await balance()).quantity, 0)
  await call('/stock', lab, { ...production, requestId: randomUUID() })
  const again = await (await call('/deliver', lab, { id })).json()
  assert.ok(again.deliveredAt)
  assert.equal((await balance()).quantity, 3)
  const allocation = { locationId: 'lab', ids: [id], requestId: labAllocationId }
  assert.equal((await call('/allocate', lab, allocation)).status, 200)
  const marked = await prisma.cozonacOrder.findUniqueOrThrow({ where: { id } })
  assert.equal(marked.deliveredAt?.toISOString(), again.deliveredAt)
  assert.ok(marked.sentAt)
  assert.equal(marked.sentFrom, 'local')
  assert.equal((await balance()).quantity, 3)
  const undoPickup = await (await call('/undeliver', lab, { id })).json()
  assert.equal(undoPickup.deliveredAt, null)
  assert.equal(undoPickup.sentAt, marked.sentAt.toISOString())
  assert.equal((await balance()).quantity, 3)
  assert.equal((await call('/unship', lab, { ids: [id] })).status, 200)
  assert.equal((await balance()).quantity, 4)
})
