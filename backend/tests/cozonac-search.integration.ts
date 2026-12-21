import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

const api = process.env.LBB_TEST_API

test('order search spans all dates, respects store access and combines protocol with exact numbers or partial names', { skip: !api }, async t => {
  assert.match(api!, /^http:\/\/127\.0\.0\.1:\d+\/api$/)
  assert.match(process.env.DATABASE_URL ?? '', /^postgresql:\/\/[^/]+@127\.0\.0\.1:\d+\/lbb_verify\w*(\?|$)/)
  const { createSession } = await import('../src/middleware/order-edit-session')
  const db = new PrismaClient()
  const lab = await db.user.findFirstOrThrow({ where: { role: 'LABORATORY' } })
  const admin = await db.user.findFirstOrThrow({ where: { role: 'ADMIN' } })
  const site = await db.location.create({ data: { name: randomUUID(), isDeliveryLocation: true } })
  const store = await db.user.create({ data: { username: randomUUID(), password: 'disabled', locationId: site.id } })
  const tokens = {
    lab: await createSession(lab, 'store'), store: await createSession(store, 'store'), admin: await createSession(admin, 'admin'),
  }
  const marker = randomUUID()
  const number = randomInt(10000000, 20000000)
  const base = {
    locationId: 'lab', locationName: 'LABORATOR', pickupDay: '2021-01-03', pickupTime: '10:00',
    method: 'pickup', clientName: 'Ștefan Ionescu ' + marker, phone: '0700000000', notes: marker,
    items: [{ key: 'nc', name: 'NC', size: 'large', quantity: 2 }], createdById: lab.id, protocol: true,
  }
  t.after(async () => {
    for (const token of Object.values(tokens)) {
      await fetch(api + '/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token } })
    }
    await db.cozonacOrder.deleteMany({ where: { notes: marker } })
    await db.user.delete({ where: { id: store.id } })
    await db.location.delete({ where: { id: site.id } })
    await db.$disconnect()
  })
  await db.cozonacOrder.createMany({ data: [
    { ...base, number, requestId: randomUUID() },
    { ...base, number: number * 10, requestId: randomUUID(), protocol: false, createdById: store.id },
    { ...base, number: number + 1, requestId: randomUUID(), locationId: site.id, locationName: site.name, cancelledAt: new Date() },
    ...Array.from({ length: 51 }, (_, i) => ({
      ...base, number: number + 2 + i, requestId: randomUUID(), clientName: 'Alt client ' + marker,
    })),
  ] })
  const search = async (q: string, protocol = '', role: keyof typeof tokens = 'lab', before?: number) => {
    const params = new URLSearchParams({ q, protocol })
    if (before) params.set('before', String(before))
    const res = await fetch(api + '/cozonaci/search?' + params, { headers: { Authorization: 'Bearer ' + tokens[role] } })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('Cache-Control'), 'no-store')
    return res.json()
  }
  const numbers = (page: { orders: { number: number }[] }) => page.orders.map(row => row.number)
  for (const q of [String(number), number + 'C', '#' + number + 'C']) {
    assert.deepEqual(numbers(await search(q)), [number])
  }
  assert.deepEqual(numbers(await search(String(number), 'false')), [])
  assert.deepEqual(numbers(await search(String(number), '', 'store')), [])
  const name = 'TEFAN ionescu ' + marker
  const matches = await search(name, 'true')
  assert.deepEqual(numbers(matches), [number + 1, number])
  assert.ok(matches.orders[0].cancelledAt)
  assert.equal(matches.orders[1].canEdit, true)
  assert.equal(matches.orders[1].createdById, undefined)
  assert.equal(matches.orders[1].requestId, undefined)
  assert.equal((await search(String(number), '', 'admin')).orders[0].canEdit, false)
  const local = await search('șTefan IONESCU ' + marker, '', 'store')
  assert.deepEqual(numbers(local), [number * 10, number + 1])
  assert.deepEqual(local.orders.map((o: { canEdit: boolean }) => o.canEdit), [true, false])
  assert.deepEqual(numbers(await search('cu ' + marker, 'false')), [number * 10])
  assert.deepEqual(numbers(await search('%' + marker)), [])
  const first = await search(marker, 'true')
  assert.equal(first.orders.length, 50)
  assert.deepEqual(numbers(await search(marker, 'true', 'lab', first.next)), [number + 2, number + 1, number])
  assert.ok(numbers(await search('', 'false', 'store')).includes(number * 10))
  await db.location.update({ where: { id: site.id }, data: { isDeliveryLocation: false } })
  assert.deepEqual(numbers(await search(name, '', 'store')), [number * 10])
})
