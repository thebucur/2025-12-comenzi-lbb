import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import type { Request, Response } from 'express'
import { normalizeOrderCakes } from '../src/utils/orderValidation'

const decoration = { coating: 'Frișcă', decorType: 'Simplu', colors: [], decorDetails: '', observations: '' }
const pickup = { deliveryMethod: 'ridicare', location: 'NORD', address: null, pickupDate: '2099-12-23', pickupTime: '15:30' }
const cake = { cakeType: 'Vanilie', weight: '1 KG', shape: null, floors: null, customWeight: null }
const cakes = [
  { ...cake, id: 'one', position: 1, details: { decoration } },
  { ...cake, id: 'two', position: 2, details: { decoration, delivery: pickup } },
]
const original = {
  id: 'order', staffName: 'Ana', clientName: 'Matei', createdById: 'shop', createdByUsername: 'Shop',
  ...decoration, ...pickup, pickupDate: new Date('2020-12-22'), location: 'TIMKEN', phoneNumber: '',
  updatedAt: new Date('2020-10-10'), photos: [], cakes,
}
const version = { expectedUpdatedAt: original.updatedAt.toISOString() }
const creation = { ...original, pickupDate: '2099-12-22' }

let createOrder: typeof import('../src/controllers/orders.controller').createOrder
let updateOwnOrder: typeof import('../src/controllers/admin.controller').updateOwnOrder
let stored: typeof original

// Keep the real HTTP validation and write path. Substitute only persistence, including the version predicate.
before(async t => {
  const singleton = globalThis as typeof globalThis & { prisma: unknown }
  const previous = singleton.prisma
  const db = {
    $connect: async () => {}, $disconnect: async () => {},
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db),
    orderCounter: { createMany: async () => {}, update: async () => ({ lastOrder: 0 }), aggregate: async () => ({ _max: {} }) },
    order: {
      aggregate: async () => ({ _max: {} }),
      create: async ({ data }: { data: { cakes?: { create: typeof cakes } } }) => {
        Object.assign(stored, data, { cakes: data.cakes?.create ?? [] })
        return { id: 'order' }
      },
      findUnique: async () => structuredClone(stored), findUniqueOrThrow: async () => structuredClone(stored),
      updateMany: async ({ where, data }: { where: { updatedAt: Date }; data: object }) => {
        if (where.updatedAt?.getTime() !== stored.updatedAt.getTime()) return { count: 0 }
        Object.assign(stored, data)
        return { count: 1 }
      },
    },
    orderCake: {
      deleteMany: async ({ where }: { where: { id: { notIn: string[] } } }) => {
        stored.cakes = stored.cakes.filter(cake => where.id.notIn.includes(cake.id))
      },
      update: async ({ where, data }: { where: { id: string }; data: object }) =>
        Object.assign(stored.cakes.find(c => c.id === where.id)!, data),
    },
  }
  singleton.prisma = db
  t.after(() => { singleton.prisma = previous })
  ;({ createOrder } = await import('../src/controllers/orders.controller'))
  ;({ updateOwnOrder } = await import('../src/controllers/admin.controller'))
})

async function submit(body: object, create = false) {
  stored = structuredClone(original)
  let status = 200
  const req = { body, params: { id: 'order' }, user: { id: 'shop', username: 'Shop' }, is: () => false } as unknown as Request
  const res = { status(code: number) { status = code; return this }, json() {} } as unknown as Response
  await (create ? createOrder : updateOwnOrder)(req, res)
  return status
}

test('an explicit no-tier choice is stored on large cakes, unlike an unanswered field', async () => {
  for (const weight of ['3 KG', 'ALTĂ GREUTATE']) {
    const large = { ...cakes[0], shape: 'ROTUND', weight, customWeight: weight === '3 KG' ? null : '5 KG' }
    assert.equal(await submit({ ...creation, cakes: [large] }, true), 400)
    assert.equal(await submit({ ...creation, cakes: [{ ...large, floors: '0' }] }, true), 201)
    assert.equal(stored.cakes[0].floors, '0')
  }
})

test('interactive edits require the displayed version and reject stale edits', async () => {
  assert.equal(await submit({ clientName: 'Maria' }), 400)
  assert.equal(await submit({ expectedUpdatedAt: '2021-01-01T00:00:00.000Z', clientName: 'Maria' }), 409)
})

for (const patch of [
  { deliveryMethod: 'livrare', address: ' ' }, { location: '' }, { deliveryMethod: 'other' },
  { pickupDate: '2099-02-29' }, { pickupTime: '25:60' }, { pickupDate: '2019-10-21' },
  { pickupDate: '2099-13-01' }, { hasPastry: 'false' }, { colors: 'red' },
  { clientName: '  ' }, { staffName: null }, { advance: -1 }, { advance: '10abc' }, { advance: 'Infinity' },
  { advance: 1.234 }, { coating: '' }, { decorType: null },
]) {
  test('partial edit rejects ' + JSON.stringify(patch), async () => {
    assert.equal(await submit({ ...version, ...patch }), 400)
  })
  test('creation rejects ' + JSON.stringify(patch), async () => {
    assert.equal(await submit({ ...creation, ...patch }, true), 400)
  })
}

test('a historical correction preserves the existing past day and a valid zero advance', async () => {
  assert.equal(await submit({ ...version, clientName: 'Maria', advance: 0 }), 200)
  assert.equal(stored.clientName, 'Maria')
  assert.equal(stored.pickupDate.toISOString(), '2020-12-22T00:00:00.000Z')
  assert.equal(stored.advance, 0)
})

test('reject incomplete decorations and unfinished assortments for every cake', async () => {
  for (const patch of [{ decoration: { coating: 'X' } }, { weight: '3 KG' }, { cakeType: '' }]) {
    assert.equal(await submit({ ...version, cakes: [cakes[0], { ...cakes[1], ...patch }] }), 400)
  }
})

test('creation requires an independent decoration on additional cakes', async () => {
  assert.equal(await submit({ ...creation, cakes: [cakes[0], { ...cake, position: 2 }] }, true), 400)
})

test('a delivery override cannot mask a missing secondary decoration when merging old data', () => {
  const incomplete = [
    { ...cakes[0], photoKey: null },
    { ...cakes[1], photoKey: null, details: { delivery: pickup } },
  ]
  assert.throws(() => normalizeOrderCakes(incomplete, incomplete), /decorul/)
})

test('editing the nested first decoration also updates the shared decoration', async () => {
  const first = { ...cakes[0], details: { decoration: { ...decoration, coating: 'Cremă' } } }
  assert.equal(await submit({ ...version, cakes: [first, cakes[1]] }), 200)
  assert.equal(stored.coating, 'Cremă')
})

test('an order needs at least one product after replacing its cakes', async () => {
  assert.equal(await submit({ ...creation, cakes: [] }, true), 400)
  assert.equal(await submit({ ...version, cakes: [] }), 400)
  assert.equal(await submit({ ...version, cakes: [], otherProducts: 'Biscuiți' }), 200)
})

test('an invalid time type and malformed decoration fields on an override are rejected', async () => {
  for (const patch of [
    { delivery: { ...pickup, pickupTime: 1234 } },
    { decoration: { ...decoration, colors: 'red' } },
    { decoration: { ...decoration, colors: ['red', 7] } },
  ]) {
    assert.equal(await submit({ ...version, cakes: [cakes[0], { ...cakes[1], ...patch }] }), 400)
  }
})

test('one cake cannot be reused under two positions by omitting the second id', async () => {
  const first = { ...cakes[1], position: 1, delivery: null }
  const second = { ...cakes[1], id: undefined }
  assert.equal(await submit({ ...version, pickupDate: '2099-12-22', cakes: [first, second] }), 400)
})

test('edit and clear a delivery separately without losing decoration or accepting a past day', async () => {
  const edit = (delivery: unknown, pickupDate = '2099-12-22') => submit({
    ...version, pickupDate, cakes: [cakes[0], { ...cakes[1], delivery }],
  })
  const changed = { ...pickup, location: 'CENTRU' }
  assert.equal(await edit(changed), 200)
  assert.deepEqual(stored.cakes[1].details, { decoration, delivery: changed })
  assert.equal(await edit(null), 200)
  assert.deepEqual(stored.cakes[1].details, { decoration })
  assert.equal(await edit({ ...pickup, pickupDate: '2020-12-23' }), 400)
  assert.equal(await edit(null, '2020-12-22'), 400)
})

test('cake exclusions survive creation and independent edits without losing delivery or decoration', async () => {
  const values = cakes.map((item, index) => ({ ...item, details: {
    ...item.details, excludedIngredients: [index ? 'fără nuci' : 'migdale'],
  } }))
  assert.equal(await submit({ ...creation, cakes: values }, true), 201)
  assert.deepEqual(stored.cakes.map(item => item.details), [
    { decoration, excludedIngredients: ['migdale'] },
    { decoration, delivery: pickup, excludedIngredients: ['nuci'] },
  ])
  const edits = [cakes[0], { ...cakes[1], excludedIngredients: ['fistic'] }]
  assert.equal(await submit({ ...version, cakes: edits }), 200)
  assert.deepEqual(stored.cakes[1].details, { decoration, delivery: pickup, excludedIngredients: ['fistic'] })
})

test('omission preserves exclusions and photo keys, clearing affects only the requested cake', () => {
  const before = cakes.map(item => ({ ...item, photoKey: item.id, details: { ...item.details, excludedIngredients: ['nuci'] } }))
  const updated = normalizeOrderCakes([{ id: 'one' }, { id: 'two', excludedIngredients: [] }], before)
  assert.deepEqual(updated.map(c => [c.photoKey, c.details?.excludedIngredients]), [['one', ['nuci']], ['two', []]])
  assert.deepEqual(updated[1].details?.delivery, pickup)
})

test('invalid exclusions are rejected by both save paths', async () => {
  for (const excludedIngredients of [null, 'cocos', ['a\nb'], [123], ['x'.repeat(121)], Array(13).fill('nuci')]) {
    assert.equal(await submit({ ...creation, cakes: [{ ...cake, details: { excludedIngredients } }] }, true), 400)
    assert.equal(await submit({ ...version, cakes: [{ ...cakes[0], excludedIngredients }] }), 400)
  }
})
