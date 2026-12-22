import assert from 'node:assert/strict'
import { once } from 'node:events'
import { IncomingMessage, ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { Duplex } from 'node:stream'
import test from 'node:test'
import express, { type Request } from 'express'
import { cozonacLocations, cozonacUser } from './cozonac-fixtures'

const pickup = {
  requestId: 'request-1', clientName: 'Ana', locationId: 'shop', method: 'pickup',
  pickupDay: '2026-12-24', pickupTime: '15:30', items: [{ key: 'fistic', quantity: 1 }],
}

test('only the laboratory can manage protocol orders, with batch validation and replay', async t => {
  type StoredOrder = typeof pickup & { id: string; createdById: string; number: number; protocol: boolean; updatedAt: Date }
  const rows = new Map<string, StoredOrder>()
  let lastNumber = 0
  const tx = {
    $queryRaw: async () => [],
    location: cozonacLocations,
    order: { findMany: async () => [], findFirst: async () => null },
    cozonacCounter: { upsert: async ({ update }: { update: { lastNumber: { increment: number } } }) => {
      lastNumber += update.lastNumber.increment
      return { lastNumber }
    } },
    cozonacOrder: {
      findMany: async ({ where }: { where: { requestId: { in: string[] } } }) =>
        [...rows.values()].filter(row => where.requestId.in.includes(row.requestId)),
      createManyAndReturn: async ({ data }: { data: Omit<StoredOrder, 'id' | 'updatedAt'>[] }) => data.map(order => {
        const row = { ...order, id: `order-${order.number}`, updatedAt: new Date(1) }
        rows.set(row.requestId, row)
        return row
      }),
      findUnique: async ({ where }: { where: { id: string } }) => [...rows.values()].find(row => row.id === where.id),
      update: async ({ where, data }: { where: { id: string; updatedAt?: Date }; data: Partial<StoredOrder> }) => {
        const row = [...rows.values()].find(candidate => candidate.id === where.id)!
        if (where.updatedAt) assert.deepEqual(where.updatedAt, row.updatedAt)
        Object.assign(row, Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)),
          { updatedAt: new Date(row.updatedAt.getTime() + 1) })
        return row
      },
    },
  }
  const singleton = globalThis as typeof globalThis & { prisma: unknown }
  const originalPrisma = singleton.prisma
  const originalEnvironment = process.env.NODE_ENV
  process.env.NODE_ENV = 'test'
  singleton.prisma = {
    $connect: async () => {}, $disconnect: async () => {},
    $transaction: async (run: (transaction: typeof tx) => Promise<unknown>) => run(tx),
    cozonacOrder: {
      findUnique: tx.cozonacOrder.findUnique,
      findMany: async ({ where, take, select }: { where: { createdById: string; number?: { lt: number } }; take: number; select?: Record<string, boolean> }) =>
        [...rows.values()].filter(row => row.createdById === where.createdById && row.number < (where.number?.lt ?? Infinity))
          .sort((a, b) => b.number - a.number).slice(0, take)
          .map(row => select ? Object.fromEntries(Object.entries(row).filter(([field]) => select[field])) : row),
    },
  }
  const { default: router } = await import('../src/routes/cozonac-orders.routes')
  t.after(() => {
    singleton.prisma = originalPrisma
    if (originalEnvironment === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = originalEnvironment
  })

  const app = express().use((req, _res, next) => {
    req.user = cozonacUser(req.header('x-test-user')!)
    next()
  }).use('/cozonaci', router)
  const request = async (path: string, value: unknown, username = 'laboratory', method = 'POST') => {
    const written: Buffer[] = []
    const socket = new Duplex({
      read() {},
      write(chunk, _encoding, done) { written.push(chunk); done() },
    }) as unknown as Socket
    const req = new IncomingMessage(socket) as Request
    req.method = method
    req.url = `/cozonaci${path}`
    req.headers = { 'x-test-user': username }
    req.body = value
    const res = new ServerResponse(req)
    res.assignSocket(socket)
    const finish = once(res, 'finish')
    app(req, res)
    await finish
    const output = Buffer.concat(written).toString()
    return { status: res.statusCode, json: () => JSON.parse(output.slice(output.indexOf('\r\n\r\n') + 4)) }
  }

  assert.equal((await request('/orders', { ...pickup, phone: '0700000000' }, 'admin')).status, 403)
  for (const user of ['staff', 'admin']) {
    assert.equal((await request('/orders', { ...pickup, protocol: true }, user)).status, 403)
    assert.equal((await request('/orders/bulk', { orders: [pickup] }, user)).status, 403)
  }

  const invalid = await request('/orders/bulk', { orders: [pickup, { ...pickup, requestId: 'request-2', locationId: 'missing' }] })
  assert.equal(invalid.status, 400)
  assert.match((await invalid.json()).error, /Rândul 2:.*locația/i)
  assert.equal(rows.size, 0)
  assert.equal(lastNumber, 0)

  const batch = { orders: [pickup, { ...pickup, requestId: 'request-2', clientName: 'Mara' }] }
  const created = await request('/orders/bulk', batch)
  assert.equal(created.status, 201)
  assert.deepEqual((await created.json()).orders.map(({ number, protocol }: StoredOrder) => [number, protocol]), [[1, true], [2, true]])
  const replay = await request('/orders/bulk', batch)
  assert.equal(replay.status, 200)
  assert.deepEqual((await replay.json()).orders.map(({ number }: StoredOrder) => number), [1, 2])
  assert.equal(lastNumber, 2)

  const path = '/orders/order-1/protocol'
  assert.equal((await request(path, { protocol: false }, 'staff', 'PATCH')).status, 403)
  assert.equal((await request(path, { protocol: false }, 'admin', 'PATCH')).status, 403)
  const unmarked = await request(path, { protocol: false }, 'laboratory', 'PATCH')
  assert.equal(unmarked.status, 200)
  assert.equal((await unmarked.json()).protocol, false)
  // Replaying the original input after a protocol toggle must not overwrite that later edit.
  assert.equal((await request('/orders/bulk', batch)).status, 200)
  assert.equal(rows.get(pickup.requestId)?.protocol, false)
  const conflict = await request('/orders/bulk', { orders: [
    { ...pickup, requestId: 'fresh' }, { ...pickup, clientName: 'Changed' },
  ] })
  assert.equal(conflict.status, 409)
  assert.equal(conflict.json().savedOrder.number, 1)
  assert.equal(conflict.json().row, 2)
  assert.equal(lastNumber, 2)

  const staffOrder = await request('/orders', { ...pickup, requestId: 'staff-other-store', phone: '0700000000', pickupDay: '2026-01-01' }, 'staff')
  assert.equal(staffOrder.status, 201)
  const history = await request('/my-orders', undefined, 'staff', 'GET')
  assert.equal(history.status, 200)
  assert.deepEqual(history.json().orders.map((order: StoredOrder) => order.number), [3])
  assert.equal(history.json().orders[0].protocol, false)
  assert.equal(history.json().orders[0].requestId, undefined)
  assert.equal(history.json().orders[0].requestHash, undefined)
  assert.equal(history.json().orders[0].phone, undefined)
  assert.deepEqual((await request('/my-orders', undefined, 'shop', 'GET')).json().orders, [])
  assert.deepEqual((await request('/my-orders?before=2', undefined, 'laboratory', 'GET')).json().orders.map((order: StoredOrder) => order.number), [1])
  const retry = { ...pickup, requestId: 'staff-other-store', phone: '0700000000', pickupDay: '2026-01-01' }
  const identical = await request('/orders', { ...retry, clientName: ' Ana ', items: [{ key: 'FISTIC', quantity: 1 }] }, 'staff')
  assert.equal(identical.status, 200)
  assert.deepEqual(identical.json(), staffOrder.json())
  const changed = await request('/orders', { ...retry, items: [{ key: 'fistic', quantity: 4 }] }, 'staff')
  assert.equal(changed.status, 409)
  assert.equal(changed.json().savedOrder.items[0].quantity, 1)
  assert.equal(changed.json().savedOrder.number, 3)
  const foreign = await request('/orders', retry, 'shop')
  assert.equal(foreign.status, 409)
  assert.equal(foreign.json().savedOrder, undefined)
  assert.equal(lastNumber, 3)
  assert.equal(staffOrder.json().locationName, 'CARAIMAN')
  await t.test('only author and laboratory edit, preserving identity, stock and creation retries', async () => {
    const url = '/orders/order-3'
    const read = (user: string) => request(url + '/edit', undefined, user, 'GET')
    const patch = (body: object, user = 'staff') => request(url, body, user, 'PATCH')
    const existing = (await read('staff')).json()
    assert.equal(existing.requestId, undefined)
    assert.equal(existing.createdById, undefined)
    assert.equal(existing.requestHash, undefined)
    const { updatedAt } = existing
    for (const user of ['shop', 'colleague', 'admin']) {
      const expected = user === 'admin' ? 403 : 404
      assert.equal((await read(user)).status, expected)
      assert.equal((await patch({ updatedAt, clientName: 'Alt nume' }, user)).status, expected)
    }
    assert.equal((await patch({ updatedAt, protocol: true })).status, 403)
    assert.equal((await patch({ updatedAt, cakeOrderId: 'private' })).status, 400)
    assert.equal((await patch({ updatedAt, locationId: 'unknown' })).status, 400)
    assert.equal((await patch({ updatedAt, items: [] })).status, 400)
    const row = rows.get(retry.requestId)!
    Object.assign(row, { preparedAt: new Date(1) })
    const result = await patch({ updatedAt, number: 44, createdById: 'cashier', requestId: 'new', sentAt: new Date(),
      items: [{ key: 'fistic', quantity: 3 }], clientName: 'Ioana', locationId: 'lab' })
    assert.equal(result.status, 200)
    assert.equal(result.json().number, 3)
    assert.equal(result.json().locationName, 'LABORATOR')
    assert.equal(result.json().preparedAt, null)
    assert.ok(!result.json().sentAt)
    assert.equal(row.createdById, cozonacUser('staff').id)
    assert.equal(row.requestId, retry.requestId)
    assert.equal((await patch({ updatedAt, notes: 'stale' }, 'laboratory')).status, 409)
    const fresh = (await read('laboratory')).json()
    const lab = await patch({ updatedAt: fresh.updatedAt, protocol: true, advance: 45 }, 'laboratory')
    assert.equal(lab.status, 200)
    assert.equal(lab.json().advance, 45)
    const markedHistory = await request('/my-orders', undefined, 'staff', 'GET')
    assert.equal(markedHistory.json().orders[0].protocol, true)
    const replay = await request('/orders', retry, 'staff')
    assert.equal(replay.status, 200)
    assert.equal(replay.json().items[0].quantity, 3)
    assert.equal(replay.json().clientName, 'Ioana')
    assert.equal(lastNumber, 3)
    for (const field of ['sentAt', 'deliveredAt']) {
      Object.assign(row, { [field]: new Date() })
      const version = (await read('staff')).json().updatedAt
      assert.equal((await patch({ updatedAt: version, items: pickup.items }, 'laboratory')).status, 409)
      assert.equal((await patch({ updatedAt: version, locationId: 'shop' })).status, 409)
      const correction = await patch({ updatedAt: version, notes: 'Corecție' })
      assert.equal(correction.status, 200)
      assert.equal(correction.json().protocol, true)
      assert.ok(correction.json()[field])
      Object.assign(row, { [field]: null })
    }
  })
  for (const account of ['staff', 'laboratory']) {
    const direct = await request('/orders', { ...retry, requestId: 'direct-' + account, locationId: 'lab' }, account)
    assert.equal(direct.status, 201)
    assert.equal(direct.json().locationName, 'LABORATOR')
    assert.equal(direct.json().method, 'pickup')
  }
})
