import assert from 'node:assert/strict'
import test from 'node:test'
import { cakeFields, groupDeliveries, orderDeliveries } from '../src/utils/orderDeliveries.ts'

const root = {
  deliveryMethod: 'ridicare', location: 'TIMKEN', address: null, pickupDate: '2026-12-22T00:00:00Z', pickupTime: '09:00',
} as const
const delivery = { ...root, location: 'NORD', pickupDate: '2026-12-23' }
const cake = { id: 'one', cakeType: 'Vanilie', weight: '1 KG', shape: null, floors: null, customWeight: null }

test('history and administrator lists include a second stop but collapse equivalent pickups', () => {
  const cakes = [
    cake,
    { ...cake, details: { delivery: { ...root, location: ' timken ', pickupTime: '9:00:00', pickupDate: '2026-12-22' } } },
    { ...cake, details: { delivery } },
  ]
  const rows = orderDeliveries({ ...root, cakes })
  assert.deepEqual(rows.map(row => [row.location, row.pickupDate, row.pickupTime]), [
    ['TIMKEN', '2026-12-22', '09:00'], ['NORD', '2026-12-23', '09:00'],
  ])
})

test('clearing an override sends an explicit null and assigning one carries the new destination', () => {
  const changed = cakeFields([cake, { ...cake, id: 'two', details: { delivery } }])
  assert.deepEqual(changed[1].delivery, delivery)
  const reset = cakeFields([cake, { ...cake, id: 'two' }])
  assert.equal(reset[1].delivery, null)
  assert.equal(reset[1].position, 2)
})

test('one-pass grouping preserves the sequence and all same-day deliveries', () => {
  const rows = Array.from({ length: 1001 }, (_, index) => ({ day: index ? '2026-12-23' : '2026-12-22', index }))
  const groups = groupDeliveries(rows)
  assert.deepEqual([...groups.keys()], ['2026-12-22', '2026-12-23'])
  assert.equal(groups.get('2026-12-23')?.length, 1000)
  assert.equal(groups.get('2026-12-23')?.[999].index, 1000)
})

test('edits carry the excluded ingredients alongside each individual delivery', () => {
  const rows = cakeFields([{ ...cake, details: { excludedIngredients: [] } },
    { ...cake, id: 'two', details: { delivery, excludedIngredients: ['fistic'] } }])
  assert.deepEqual(rows.map(row => [row.excludedIngredients, row.delivery]), [[[], null], [['fistic'], delivery]])
})
