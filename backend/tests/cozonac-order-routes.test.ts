import assert from 'node:assert/strict'
import { once } from 'node:events'
import { IncomingMessage, ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { Duplex } from 'node:stream'
import test from 'node:test'
import express, { type Request } from 'express'

const pickup = {
  requestId: 'request-1', clientName: 'Ana', locationId: 'shop', method: 'pickup',
  pickupDay: '2026-12-24', pickupTime: '15:30', items: [{ key: 'fistic', quantity: 1 }],
}

test('protocol routes enforce admin access, validate the full batch, and replay saved rows', async t => {
  type StoredOrder = typeof pickup & { id: string; createdById: string; number: number; protocol: boolean }
  const rows = new Map<string, StoredOrder>()
  let lastNumber = 0
  const tx = {
    $queryRaw: async () => [],
    user: { findMany: async () => [{ id: 'shop', username: 'Cofetăria' }] },
    order: { findMany: async () => [] },
    cozonacCounter: { upsert: async ({ update }: { update: { lastNumber: { increment: number } } }) => {
      lastNumber += update.lastNumber.increment
      return { lastNumber }
    } },
    cozonacOrder: {
      findMany: async ({ where }: { where: { requestId: { in: string[] } } }) =>
        [...rows.values()].filter(row => where.requestId.in.includes(row.requestId)),
      createManyAndReturn: async ({ data }: { data: Omit<StoredOrder, 'id'>[] }) => data.map(order => {
        const row = { ...order, id: `order-${order.number}` }
        rows.set(row.requestId, row)
        return row
      }),
      findUnique: async ({ where }: { where: { id: string } }) => [...rows.values()].find(row => row.id === where.id),
      update: async ({ where, data }: { where: { id: string }; data: { protocol: boolean } }) => {
        const row = [...rows.values()].find(candidate => candidate.id === where.id)!
        row.protocol = data.protocol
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
      findMany: async ({ where, take }: { where: { createdById: string; number?: { lt: number } }; take: number }) =>
        [...rows.values()].filter(row => row.createdById === where.createdById && row.number < (where.number?.lt ?? Infinity))
          .sort((a, b) => b.number - a.number).slice(0, take),
    },
  }
  const { default: router } = await import('../src/routes/cozonac-orders.routes')
  t.after(() => {
    singleton.prisma = originalPrisma
    if (originalEnvironment === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = originalEnvironment
  })

  const app = express().use((req, _res, next) => {
    const username = req.header('x-test-user') ?? 'admin'
    req.user = { id: username, username }
    next()
  }).use('/cozonaci', router)
  const request = async (path: string, value: unknown, username = 'admin', method = 'POST') => {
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

  const denied = await request('/orders', { protocol: true }, 'staff')
  assert.equal(denied.status, 403)
  assert.equal((await request('/orders/bulk', { orders: [pickup] }, 'staff')).status, 403)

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
  const unmarked = await request(path, { protocol: false }, 'admin', 'PATCH')
  assert.equal(unmarked.status, 200)
  assert.equal((await unmarked.json()).protocol, false)

  const staffOrder = await request('/orders', { ...pickup, requestId: 'staff-other-store', phone: '0700000000', pickupDay: '2026-01-01' }, 'staff')
  assert.equal(staffOrder.status, 201)
  const history = await request('/my-orders', undefined, 'staff', 'GET')
  assert.equal(history.status, 200)
  assert.deepEqual(history.json().orders.map((order: StoredOrder) => order.requestId), ['staff-other-store'])
  assert.deepEqual((await request('/my-orders', undefined, 'shop', 'GET')).json().orders, [])
  assert.deepEqual((await request('/my-orders?before=2', undefined, 'admin', 'GET')).json().orders.map((order: StoredOrder) => order.number), [1])
})
