import assert from 'node:assert/strict'
import test from 'node:test'
import { groupCozonacSchedule } from '../src/components/cozonaci/schedule.ts'
import type { CozonacOrder } from '../src/components/cozonaci/types.ts'

function order(number: number, pickupTime: string, overrides: Partial<CozonacOrder> = {}): CozonacOrder {
  return {
    id: String(number), number, createdById: 'staff', locationId: 'store', locationName: 'Cofetărie',
    method: 'pickup', address: null, clientName: 'Client', phone: '0700000000',
    pickupDay: '2026-12-08', pickupTime, notes: null, cakeOrderId: null, cakeOrderNumber: null, protocol: false,
    items: [{ key: 'nuca-mare', name: 'Nucă', size: 'large', quantity: 2 }],
    preparedAt: null, sentAt: null, printedAt: null, sentFrom: null, deliveredAt: null, dispatchId: null,
    ...overrides,
  }
}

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
  assert.deepEqual(days.flatMap(({ day, hours }) => hours.map(({ label, orders }) => [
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
  const [localAssortment] = staff.hours[0].assortments
  assert.deepEqual(staff.hours[0].orders.map(order => order.number), [1, 3, 2])
  assert.deepEqual([staff.total, staff.remaining], [4, 2])
  assert.deepEqual([localAssortment.total, localAssortment.remaining], [4, 2])
  assert.deepEqual([admin.total, admin.remaining], [6, 4])
  assert.deepEqual([withoutStore.total, withoutStore.remaining], [0, 0])
})

test('untimed orders remain visible in a separate group after scheduled orders', () => {
  const [day] = groupCozonacSchedule([order(1, ''), order(2, '10:30')], 'store', '2026-12-08')
  assert.deepEqual(day.hours.map(group => [group.label, group.orders[0].number]), [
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
  const [hour] = day.hours
  assert.deepEqual(hour.orders.map(row => row.number), [1, 3, 2, 6, 5])
  assert.deepEqual(hour.assortments.map(({ name, total, remaining }) => [name, total, remaining]), [
    ['Amandine', 3, 0], ['Fistic', 3, 3], ['Nucă', 6, 6],
  ])
})
