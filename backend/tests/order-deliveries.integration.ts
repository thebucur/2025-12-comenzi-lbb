import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { deliveryWhere, ordinarySchedule } from '../src/utils/orderDeliveries'

const api = process.env.LBB_TEST_API
const db = process.env.DATABASE_URL

test('PostgreSQL matches all filters on one delivery and limits history to its author', { skip: !api }, async t => {
  assert.ok(api && /^http:\/\/127\.0\.0\.1:\d+\/api$/.test(api))
  assert.ok(db && /^postgresql:\/\/[^/]+@127\.0\.0\.1:\d+\/lbb_verify\w*(\?|$)/.test(db))
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const rollback = new Error('Rollback test fixtures')
  await assert.rejects(prisma.$transaction(async tx => {
    const shop = await tx.user.create({ data: { username: 'DELIVERY-' + randomUUID(), password: randomUUID() } })
    const delivery = { deliveryMethod: 'ridicare', address: null, pickupTime: '15:30' }
    const secondDay = '2099-12-23'
    const { id } = await tx.order.create({ data: {
      createdById: shop.id, orderNumber: -randomInt(1, 2_000_000_000), clientName: 'Ana', staffName: 'Maria', phoneNumber: '',
      ...delivery, location: 'TIMKEN', pickupDate: new Date('2020-12-22'), colors: [], coating: 'Frișcă', decorType: 'Simplu',
      cakes: { create: [
        { position: 1, cakeType: 'Vanilie', weight: '1 KG' },
        { position: 2, cakeType: 'Cacao', weight: '1 KG', details: { delivery: { ...delivery, location: 'NORD', pickupDate: secondDay } } },
        { position: 3, cakeType: 'Fistic', weight: '1 KG', details: { delivery: { ...delivery, location: 'CENTRU', pickupDate: '2099-12-24' } } },
      ] },
    } })
    const count = (where: ReturnType<typeof deliveryWhere>) => tx.order.count({ where: { id, ...where } })
    assert.equal(await count(deliveryWhere(secondDay, secondDay)), 1)
    assert.equal(await count(deliveryWhere(undefined, undefined, 'NORD')), 1)
    assert.equal(await count(deliveryWhere(secondDay, secondDay, 'NORD')), 1)
    assert.equal(await count(deliveryWhere(secondDay, secondDay, 'CENTRU')), 0)
    assert.equal(await count(deliveryWhere(secondDay, secondDay, 'TIMKEN')), 0)
    assert.equal(await count(deliveryWhere('2020-12-22', '2020-12-22', 'TIMKEN')), 1)
    const upcoming = deliveryWhere('2099-12-01')
    assert.equal(await count({ createdById: shop.id, ...upcoming }), 1)
    assert.equal(await count({ createdById: randomUUID(), ...upcoming }), 0)
    const period = { from: secondDay, to: secondDay }
    const page = await ordinarySchedule(tx, period, '')
    assert.ok(page)
    assert.deepEqual(page.rows.filter(row => row.id === id).map(row => row.products), ['Cacao'])
    assert.equal(await ordinarySchedule(tx, period, page.version), null)
    throw rollback
  }, { isolationLevel: 'RepeatableRead' }), error => error === rollback)
})
