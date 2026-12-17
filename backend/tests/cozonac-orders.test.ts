import assert from 'node:assert/strict'
import test from 'node:test'
import {
  COZONAC_CATALOG,
  getCakePhoneMatches,
  getOrdinaryDeliveries,
  parseBulkCozonacOrders,
  parseCozonacItems,
  parseCozonacOrder,
  parseCozonacProtocol,
} from '../src/utils/cozonacOrders'

const validOrder = {
  requestId: 'ticket-1', locationId: 'store-1', method: 'pickup', clientName: '  Ana  ',
  phone: '+40 712 345 678', pickupDay: '2026-12-24', pickupTime: '15:30',
  items: [{ key: 'fistic', name: 'Fistic', size: 'small', quantity: 2 }],
}

test('order validates actual dates, preserves free-format phone numbers, and accepts only scheduled half-hours', () => {
  assert.throws(() => parseCozonacOrder({ ...validOrder, pickupDay: '2026-02-29' }))
  assert.throws(() => parseCozonacOrder({ ...validOrder, pickupTime: '24:00' }))
  assert.throws(() => parseCozonacOrder({ ...validOrder, pickupTime: '10:15' }))
  assert.equal(parseCozonacOrder({ ...validOrder, phone: '+44 20 1234 5678 ext. 2', pickupTime: undefined }).phone, '+44 20 1234 5678 ext. 2')
  assert.equal(parseCozonacOrder({ ...validOrder, pickupTime: '' }).pickupTime, '')
  assert.equal(parseCozonacOrder({ ...validOrder, pickupTime: undefined }).pickupTime, '')
  assert.equal(parseCozonacOrder({ ...validOrder, pickupTime: '10:00' }).pickupTime, '10:00')
  assert.equal(parseCozonacOrder(validOrder).phone, '+40 712 345 678')
  assert.equal(parseCozonacOrder(validOrder).clientName, 'Ana')
})

test('ordinary orders default protocol to false and reject a non-boolean flag', () => {
  assert.equal(parseCozonacOrder(validOrder).protocol, false)
  assert.equal(parseCozonacOrder({ ...validOrder, protocol: true }).protocol, true)
  assert.throws(() => parseCozonacOrder({ ...validOrder, protocol: 'true' }))
})

test('staff and advance are optional and preserve valid order details', () => {
  const legacy = parseCozonacOrder(validOrder)
  assert.equal(legacy.staffName, null)
  assert.equal(legacy.advance, null)
  const order = parseCozonacOrder({ ...validOrder, staffName: '  Ana  ', advance: 24.5 })
  assert.equal(order.staffName, 'Ana')
  assert.equal(order.advance, 24.5)
  assert.throws(() => parseCozonacOrder({ ...validOrder, staffName: { name: 'Ana' } }))
  assert.throws(() => parseCozonacOrder({ ...validOrder, advance: -1 }))
  assert.throws(() => parseCozonacOrder({ ...validOrder, advance: Infinity }))
})

test('only protocol pickup orders can omit the phone', () => {
  assert.equal(parseCozonacOrder({ ...validOrder, protocol: true, phone: undefined }).phone, '')
  assert.equal(parseCozonacOrder({ ...validOrder, protocol: true, phone: '  ' }).phone, '')
  assert.throws(() => parseCozonacOrder({ ...validOrder, phone: '' }), /telefon/)
  assert.throws(() => parseCozonacOrder({
    ...validOrder, method: 'delivery', locationId: 'lab', address: 'Str. Test 1', protocol: true, phone: '',
  }), /telefon/)
})

test('protocol updates require an explicit boolean', () => {
  assert.equal(parseCozonacProtocol(false), false)
  assert.throws(() => parseCozonacProtocol(undefined))
})

test('valid bulk rows keep input order and are marked as protocol', () => {
  const rows = parseBulkCozonacOrders({ orders: [validOrder, { ...validOrder, requestId: 'ticket-2', protocol: false, phone: '' }] })
  assert.deepEqual(rows.map(({ requestId, protocol }) => [requestId, protocol]), [['ticket-1', true], ['ticket-2', true]])
  assert.equal(rows[1].phone, '')
})

test('bulk validation reports the one-based row for invalid or duplicate input', () => {
  assert.throws(() => parseBulkCozonacOrders({ orders: [validOrder, { ...validOrder, pickupDay: '2026-02-29' }] }), /Rândul 2:.*dată/)
  assert.throws(() => parseBulkCozonacOrders({ orders: [validOrder, validOrder] }), /Rândul 2:.*folosit/)
  assert.throws(() => parseBulkCozonacOrders({ orders: [] }))
  assert.throws(() => parseBulkCozonacOrders({ orders: Array(101).fill(validOrder) }))
})

test('the laboratory supports direct pickup and courier delivery, which requires an address', () => {
  assert.throws(() => parseCozonacOrder({ ...validOrder, method: 'delivery', address: 'Str. Test 1' }))
  assert.throws(() => parseCozonacOrder({ ...validOrder, locationId: 'lab', method: 'delivery' }))
  const pickup = parseCozonacOrder({ ...validOrder, locationId: 'lab' })
  assert.equal(pickup.locationId, 'lab')
  assert.equal(pickup.method, 'pickup')
  assert.equal(pickup.address, null)
  assert.equal(parseCozonacOrder({ ...validOrder, locationId: 'lab', method: 'delivery', address: 'Str. Test 1' }).address, 'Str. Test 1')
})

test('fixed products enforce their size and combine duplicate quantities', () => {
  const [fistic] = validOrder.items
  assert.throws(() => parseCozonacItems([{ ...fistic, size: 'large' }]))
  assert.throws(() => parseCozonacItems([{ ...fistic, quantity: -1 }]))
  assert.deepEqual(parseCozonacItems([fistic, fistic]), [{ ...fistic, quantity: 4 }])
})

test('fixed product submissions can use the catalog key and quantity alone', () => {
  assert.deepEqual(parseCozonacItems([{ key: 'fistic', quantity: 3 }]), [
    { key: 'fistic', name: 'Fistic', size: 'small', quantity: 3 },
  ])
})

test('Babka uses the existing manual stock key in normal and protocol orders', () => {
  const babka = COZONAC_CATALOG.find(product => product.name === 'Babka')
  assert.ok(babka)
  const items = [{ key: babka.key, quantity: 2 }, { name: ' BABKA ', size: babka.size, quantity: 1 }]
  assert.equal(babka.key, `custom:${babka.size}:babka`)
  assert.deepEqual(parseCozonacOrder({ ...validOrder, items }).items, [{ ...babka, quantity: 3 }])
  assert.deepEqual(parseBulkCozonacOrders({ orders: [{ ...validOrder, items }] })[0].items, [{ ...babka, quantity: 3 }])
  const otherSize = babka.size === 'large' ? 'small' : 'large'
  const other = { key: `custom:${otherSize}:babka`, name: 'Babka', size: otherSize, quantity: 1 }
  assert.deepEqual(parseCozonacItems([other]), [other])
})

test('cake phone matching finds legacy numbers and omits partial numbers', () => {
  assert.deepEqual(getCakePhoneMatches('0712 34'), [])
  assert.ok(getCakePhoneMatches('0712 345 678').includes('12345678'))
})

test('custom product keys distinguish sizes and match equivalent names', () => {
  const input = { name: 'Măr și scorțișoară', size: 'large', quantity: 1 }
  const [large, small] = parseCozonacItems([
    input,
    { ...input, name: 'mar  si scortisoara' },
    { ...input, size: 'small' },
  ])
  assert.notEqual(large.key, small.key)
  assert.equal(large.quantity, 2)
  assert.equal(small.quantity, 1)
})

test('ordinary deliveries group cake overrides, include other products once, and put today first', () => {
  const order = {
    id: 'cake-order', orderNumber: 14, clientName: 'Ana', deliveryMethod: 'ridicare',
    location: 'CENTRU', address: null, pickupDate: new Date('2026-12-24'), pickupTime: '12:00',
    otherProducts: 'Fursecuri', cakes: [
      { cakeType: 'Ciocolată', details: null },
      { cakeType: 'Vanilie', details: { delivery: {
        deliveryMethod: 'livrare', location: null, address: 'Str. Test 1',
        pickupDate: '2026-12-23', pickupTime: '13:00',
      } } },
      { cakeType: 'Fructe', details: null },
    ],
  }
  const productOrder = {
    ...order, id: 'product-order', orderNumber: 15, pickupDate: new Date('2026-12-22'), cakes: [],
  }
  const rows = getOrdinaryDeliveries([order, productOrder], '2026-12-23')
  assert.deepEqual(rows.map(({day, method, products}) => [day, method, products]), [
    ['2026-12-23', 'delivery', 'Vanilie'],
    ['2026-12-24', 'pickup', 'Ciocolată, Fructe, Fursecuri'],
    ['2026-12-22', 'pickup', 'Fursecuri'],
  ])
})
