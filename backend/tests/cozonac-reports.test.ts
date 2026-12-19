import assert from 'node:assert/strict'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import test from 'node:test'
import express, { type NextFunction, type Request, type Response } from 'express'
import { cozonacLocations, cozonacUser } from './cozonac-fixtures'

test('selected-order PDF ignores legacy filters and rejects incomplete or invalid selections', { timeout: 5000 }, async t => {
  const rows = ['first', 'second'].map((id, index) => ({
    id, number: index + 1, pickupDay: '2026-12-24', pickupTime: '15:30', method: 'pickup',
    locationId: 'shop', locationName: 'Cofetăria', clientName: 'Ana', items: [], sentAt: null, preparedAt: null,
  }))
  const queries: Record<string, unknown>[] = []
  const shipmentQueries: Record<string, unknown>[] = []
  const movement = { id: 'inventory-1', kind: 'set', locationId: 'shop', createdAt: new Date('2026-12-13T21:59:37Z'),
    items: [{ key: 'ncsr', name: 'NCSR', size: 'large', quantity: 0 }],
  }
  const singleton = globalThis as typeof globalThis & { prisma: unknown }
  const previous = singleton.prisma
  singleton.prisma = {
    $connect: async () => {}, $disconnect: async () => {},
    location: cozonacLocations,
    cozonacDispatch: { findMany: async ({ where }: { where: Record<string, unknown> }) => {
      shipmentQueries.push(where)
      return [{ id: 'shipment-1', locationName: 'CARAIMAN', createdAt: new Date('2026-12-24T13:05:00Z'),
        snapshot: { type: 'shipment', orders: [], freeItems: [{ key: 'ncsr', name: 'NCSR', size: 'large', quantity: 3 }] },
      }]
    } },
    cozonacMovement: { findFirst: async ({ where }: { where: { id: string; kind: { in: string[] } } }) => {
      return where.id === movement.id && where.kind.in.includes(movement.kind) ? movement : null
    } },
    cozonacOrder: { findMany: async ({ where }: { where: Record<string, unknown> }) => {
      queries.push(where)
      const { id } = where as { id?: { in: string[] } }
      return rows.filter(row => !id || id.in.includes(row.id))
    } },
  }
  t.after(() => { singleton.prisma = previous })

  const { default: router } = await import('../src/routes/cozonac-reports.routes')
  const app = express().use((req, _res, next) => {
    req.user = cozonacUser(req.header('x-test-user')!)
    next()
  }).use('/cozonaci', router).use((error: Error, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return res.end(error.stack)
    res.status(500).json({ error: error.message })
  })
  const request = (value: unknown, user = 'admin', endpoint = '/summary') =>
    new Promise<{ status: number; output: string; disposition: unknown }>(resolve => {
    const written: Buffer[] = []
    const req = new IncomingMessage(new Socket()) as Request
    req.method = value === undefined ? 'GET' : 'POST'
    req.url = '/cozonaci/reports' + endpoint
    req.headers = { 'x-test-user': user }
    req.body = value
    const res = new ServerResponse(req)
    res.write = chunk => {
      written.push(Buffer.from(chunk))
      return true
    }
    res.end = ((chunk?: Buffer | string) => {
      if (chunk) written.push(Buffer.from(chunk))
      resolve({ status: res.statusCode, output: Buffer.concat(written).toString('latin1'), disposition: res.getHeader('Content-Disposition') })
      return res
    }) as typeof res.end
    app(req, res)
  })

  const selected = { orderIds: ['second'], from: '2000-01-01', to: '2000-12-31', hours: [6], locationIds: ['other-site'], includeOrders: true, includeTotals: true }
  assert.equal((await request(selected, 'staff')).status, 403)
  assert.equal((await request({ requestId: 'new-hour', ids: ['first'] }, 'admin', '/hour')).status, 403)
  const pdf = await request(selected)
  assert.equal(pdf.status, 200, pdf.status !== 200 ? pdf.output : undefined)
  assert.match(pdf.output, /%PDF-1\.3/)
  assert.deepEqual(queries[0], { id: { in: ['second'] }, cancelledAt: null })
  assert.equal((await request(selected, 'laboratory')).status, 200)

  for (const orderIds of [[], ['first', 'first'], [false], [' '], ['first\0']]) {
    assert.equal((await request({ ...selected, orderIds })).status, 400)
  }
  assert.equal((await request({ ...selected, orderIds: ['first', 'missing'] })).status, 404)
  const legacy = await request({ from: '2026-12-01', to: '2026-12-31', locationIds: ['shop'], hours: [15], includeOrders: true, includeTotals: false })
  assert.equal(legacy.status, 200)
  assert.deepEqual(queries.at(-1), { cancelledAt: null, pickupDay: { gte: '2026-12-01', lte: '2026-12-31' }, locationId: { in: ['shop'] } })
  assert.equal(shipmentQueries.length, 1)
  assert.deepEqual(shipmentQueries[0].snapshot, { path: ['type'], equals: 'shipment' })
  assert.deepEqual(shipmentQueries[0].locationId, { in: ['shop'] })

  assert.equal((await request(undefined, 'staff', '/inventory/inventory-1')).status, 403)
  assert.equal((await request(undefined, 'admin', '/inventory/absent')).status, 404)
  const inventory = await request(undefined, 'admin', '/inventory/inventory-1')
  assert.equal(inventory.status, 200)
  assert.equal(inventory.disposition, 'inline; filename="istoric_2026-12-13_23-59-37.pdf"')
  assert.match(inventory.output, /%PDF-1\.3/)
})

test('courier and direct lab pickup use distinct report headings even at the same hour', async () => {
  const { reportDestination } = await import('../src/utils/cozonacOrders')
  const lab = { locationId: 'lab', locationName: 'LABORATOR' }
  assert.equal(reportDestination({ ...lab, method: 'pickup' }), 'LABORATOR · Ridicare')
  assert.equal(reportDestination({ ...lab, method: 'delivery' }), 'LABORATOR · Curier')
  assert.equal(reportDestination({ locationId: 'shop', locationName: 'AFI', method: 'pickup' }), 'AFI')
})
