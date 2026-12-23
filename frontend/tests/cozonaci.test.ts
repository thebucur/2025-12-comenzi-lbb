import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canPrepare, deliveryDraft, dispatchSchedule, groupCozonacSchedule, productionPlan, shiftDay, stockItems, stockRequest,
} from '../src/components/cozonaci/schedule.ts'
import type { CozonacOrder } from '../src/components/cozonaci/types.ts'

function order(number: number, pickupTime: string, overrides: Partial<CozonacOrder> = {}): CozonacOrder {
  return {
    id: String(number), number, locationId: 'store', locationName: 'Cofetărie',
    method: 'pickup', address: null, clientName: 'Client', phone: '0700000000',
    pickupDay: '2026-12-08', pickupTime, notes: null, cakeOrderId: null, cakeOrderNumber: null, protocol: false,
    items: [{ key: 'nuca-mare', name: 'Nucă', size: 'large', quantity: 2 }],
    preparedAt: null, sentAt: null, printedAt: null, sentFrom: null, deliveredAt: null, dispatchId: null,
    ...overrides,
  }
}

test('preparation and shipping batches respect the 100 order limit in both views', () => {
  for (const [amount, expected] of [[99, [99]], [100, [100]], [101, [100, 1]]] as const) {
    const orders = Array.from({ length: amount }, (_, n) => order(n + 1, '10:00'))
    const plan = dispatchSchedule([...orders, order(200, '10:30', { locationId: 'other' })], 'store', '2026-12-08')
    const groups = plan.hoursByDay[0].hours[0].locations
    assert.deepEqual(groups.map(group => group.orders.length), expected)
    assert.deepEqual(groups.flatMap(group => group.orders), orders)
    assert.equal(plan.groups.size, expected.length)
    assert.deepEqual(plan.hoursByDay[0].sites[0].shifts.map(({ group }) => group.orders.length), expected)
    assert.equal(plan.hoursByDay[0].hours[0].totals[0].quantity, (amount + 1) * 2)
    assert.equal(plan.hoursByDay[0].hours[0].orderCount, amount + 1)
  }
})

test('the free lots counted on screen are the exact IDs submitted per destination', () => {
  const pending = [{ id: 'old', locationId: 'store' }, { id: 'new', locationId: 'other' }]
  assert.deepEqual(deliveryDraft({}, pending), new Map([
    ['store', { ids: [], freeShipmentIds: ['old'] }],
    ['other', { ids: [], freeShipmentIds: ['new'] }],
  ]))
  assert.deepEqual(deliveryDraft({ a: 'store', b: 'store' }, pending), new Map([
    ['store', { ids: ['a', 'b'], freeShipmentIds: ['old'] }],
  ]))
})

test('the production plan includes unsent demand, local deficits and custom inventory without leaking balance metadata into retries', () => {
  const custom = { key: 'custom:large:mere', name: 'Mere', size: 'large' as const, quantity: -3, locationId: 'store', updatedAt: '2026-12-08' }
  const plan = productionPlan([], [order(1, '10:30'), order(2, '10:00', { sentAt: '2026-12-08' })], [custom])
  assert.equal(plan.demand.get('nuca-mare'), 2)
  assert.deepEqual(plan.deficits, [custom])
  assert.deepEqual(stockItems(plan.products, { [custom.key]: '0' }, true), [
    { key: 'custom:large:mere', name: 'Mere', size: 'large', quantity: 0 },
  ])
  assert.deepEqual(stockItems(plan.products, { [custom.key]: '0' }), [])
})

test('either handover or dispatch covers a quantity once while gross totals include every order', () => {
  const lab = { locationId: 'lab', locationName: 'LABORATOR' }
  const orders = [
    order(1, '10:00', { ...lab, deliveredAt: '2026-12-08' }),
    order(2, '10:00', { ...lab, preparedAt: '2026-12-08' }),
    order(3, '10:00', { deliveredAt: '2026-12-08' }),
    order(4, '10:00', { ...lab, method: 'delivery', sentAt: '2026-12-08' }),
    order(5, '10:00', { sentAt: '2026-12-08', deliveredAt: '2026-12-08' }),
    order(6, '10:00', { ...lab, method: 'delivery', deliveredAt: '2026-12-08' }),
  ]
  const [day] = groupCozonacSchedule(orders, null, '2026-12-08')
  assert.deepEqual(day.locations.map(site => site.hours[0].orders.map(row => row.number)), [[3, 5], [1, 2, 4, 6]])
  assert.deepEqual([day.total, day.remaining], [12, 2])
  assert.deepEqual(day.locations.map(site => site.assortments[0].remaining), [0, 2])
  assert.equal(productionPlan([], orders, []).demand.get('nuca-mare'), 2)
  const [dispatch] = dispatchSchedule(orders, '', '2026-12-08').hoursByDay
  assert.equal(dispatch.remaining, 2)
  assert.deepEqual(dispatch.sites.flatMap(site => site.stages.done.map(row => row.number)), [3, 5, 1, 4, 6])
})

test('direct pickups get their own preparation batch, separate from couriers at the same hour and location', () => {
  const lab = { locationId: 'lab', locationName: 'LABORATOR' }
  const plan = dispatchSchedule([
    order(1, '10:00', { ...lab, deliveredAt: '2026-12-08' }),
    order(2, '10:00', lab),
    order(3, '10:00', { ...lab, method: 'delivery' }),
  ], 'lab', '2026-12-08')
  const [hour] = plan.hoursByDay[0].hours
  assert.deepEqual(hour.locations.map(group => group.orders.map(row => row.number)), [[1, 2], [3]])
  assert.deepEqual(hour.locations[0].orders.filter(canPrepare).map(row => row.number), [2])
  assert.equal(plan.hoursByDay[0].remaining, 4)
  assert.equal(plan.groups.size, 2)
  assert.equal(plan.hoursByDay[0].sites.length, 1)
  const site = plan.hoursByDay[0].sites[0]
  assert.deepEqual(site.stages.todo.map(row => row.number), [2, 3])
  assert.deepEqual(site.shifts.map(({ group }) => group.orders.map(row => row.number)), [[1, 2], [3]])
})

test('locations classify active orders once by saved status and sort across pickup and courier batches', () => {
  const ready = { preparedAt: 'ready' }
  const orders = [
    order(1, '10:10', ready),
    order(2, '10:30', { ...ready, sentAt: 'sent' }),
    order(3, '10:20', { ...ready, deliveredAt: 'delivered' }),
    order(4, '10:40', { ...ready, sentAt: 'sent', deliveredAt: 'delivered' }),
    order(5, '10:50', ready),
    order(6, '10:25', { ...ready, method: 'delivery' }),
    order(7, '09:00', { cancelledAt: 'cancelled' }),
    order(8, ''),
    order(9, '08:00'),
  ]
  const [day] = dispatchSchedule(orders, '', '2026-12-08').hoursByDay
  const { todo, ready: prepared, done } = day.sites[0].stages
  assert.deepEqual(todo.map(row => row.number), [9, 8])
  assert.deepEqual(prepared.map(row => row.number), [1, 6, 5])
  assert.deepEqual(done.map(row => row.number), [3, 2, 4])
  assert.equal(day.orderCount, 8)
})

test('a stock retry reuses the pending operation and only the next confirmed sale receives a fresh ID', () => {
  const sale = { kind: 'sell' as const, locationId: 'shop', items: order(1, '').items }
  const first = stockRequest(sale)
  assert.ok(first.requestId)
  const changed = { ...sale, kind: 'undo' as const }
  assert.deepEqual(stockRequest(changed, first), first)
  assert.notEqual(stockRequest(sale).requestId, first.requestId)
})

test('week navigation uses calendar days across month and year boundaries', () => {
  assert.equal(shiftDay('2026-12-29', 6), '2027-01-04')
  assert.equal(shiftDay('2027-01-04', -6), '2026-12-29')
})

test('hour groups sort by day and exact time and omit empty intervals', () => {
  const days = groupCozonacSchedule([
    order(5, '09:00', { pickupDay: '2026-12-09' }),
    order(6, '11:00', { pickupDay: '2026-12-05' }),
    order(7, '11:30', { pickupDay: '2026-12-07' }),
    order(4, '23:59'),
    order(2, '10:59'),
    order(1, '10:03'),
    order(3, '12:00'),
  ], 'store', '2026-12-08')
  assert.deepEqual(days.flatMap(({ day, locations }) => locations[0].hours.map(({ label, orders }) => [
    day, label, orders.map(({ number }) => number),
  ])), [
    ['2026-12-08', '10:00–11:00', [1, 2]],
    ['2026-12-08', '12:00–13:00', [3]],
    ['2026-12-08', '23:00–00:00', [4]],
    ['2026-12-09', '09:00–10:00', [5]],
    ['2026-12-07', '11:00–12:00', [7]],
    ['2026-12-05', '11:00–12:00', [6]],
  ])
})

test('hourly totals include sent orders and only count the current location', () => {
  const orders = [
    order(1, '10:03', { sentAt: '2026-12-08T08:00:00.000Z' }),
    order(2, '10:59'),
    order(3, '10:12', { locationId: 'other-store' }),
  ]
  const [staff] = groupCozonacSchedule(orders, 'store', '2026-12-08')
  const [admin] = groupCozonacSchedule(orders, null, '2026-12-08')
  const [withoutStore] = groupCozonacSchedule(orders, undefined, '2026-12-08')
  const [localAssortment] = staff.locations[0].hours[0].assortments
  assert.deepEqual(staff.locations.map(site => site.hours[0].orders.map(order => order.number)), [[1, 2], [3]])
  assert.deepEqual(staff.locations[1].assortments, [])
  assert.deepEqual(staff.locations[1].hours[0].assortments, [])
  assert.deepEqual([staff.total, staff.remaining], [4, 2])
  assert.deepEqual([localAssortment.total, localAssortment.remaining], [4, 2])
  assert.deepEqual([admin.total, admin.remaining], [6, 4])
  assert.deepEqual([withoutStore.total, withoutStore.remaining], [0, 0])
})

test('untimed orders remain visible in a separate group after scheduled orders', () => {
  const [day] = groupCozonacSchedule([order(1, ''), order(2, '10:30')], 'store', '2026-12-08')
  assert.deepEqual(day.locations[0].hours.map(group => [group.label, group.orders[0].number]), [
    ['10:00–11:00', 2], ['Fără oră', 1],
  ])
})

test('hour summaries count all assortments, while each mixed order is listed once by time, first assortment and number', () => {
  const fistic = { key: 'fistic', name: 'Fistic', size: 'small' as const, quantity: 3 }
  const mixed = order(1, '10:00')
  mixed.items.push(fistic)
  const [day] = groupCozonacSchedule([
    order(2, '10:00'), mixed, order(6, '10:00'),
    order(3, '10:00', { locationId: 'other-store', items: [{ ...fistic, quantity: 7 }] }),
    order(5, '10:30', { items: [{ key: 'amandine', name: 'Amandine', size: 'small', quantity: 3 }], sentAt: '2026-12-08T08:00:00Z' }),
  ], 'store', '2026-12-08')
  const [hour] = day.locations[0].hours
  assert.deepEqual(hour.orders.map(row => row.number), [1, 2, 6, 5])
  assert.deepEqual(hour.assortments.map(({ name, total, remaining }) => [name, total, remaining]), [
    ['Amandine', 3, 0], ['Fistic', 3, 3], ['Nucă', 6, 6],
  ])
})

test('each day groups locations before hours with per-product totals including sent quantities', () => {
  const afi = { locationId: 'afi', locationName: 'AFI' }
  const fistic = { key: 'fistic', name: 'Fistic', size: 'small' as const, quantity: 3 }
  const [day, next] = groupCozonacSchedule([
    order(5, '08:00'), order(2, '10:00', afi),
    order(3, '10:45', { ...afi, items: [fistic] }),
    order(1, '12:00', { ...afi, sentAt: '2026-12-07' }),
    order(4, '10:00', { ...afi, pickupDay: '2026-12-09' }),
  ], null, '2026-12-08')
  assert.deepEqual(day.locations.map(site => [site.name, site.total]), [['AFI', 7], ['Cofetărie', 2]])
  assert.deepEqual(day.locations[0].assortments.map(a => [a.name, a.total, a.remaining]), [['Fistic', 3, 3], ['Nucă', 4, 2]])
  assert.deepEqual(day.locations[0].hours.map(h => h.orders.map(o => o.number)), [[2, 3], [1]])
  assert.deepEqual([day.total, day.remaining, next.locations[0].total], [9, 7, 2])
})
