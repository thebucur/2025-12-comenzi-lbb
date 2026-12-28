import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import test from 'node:test'
import express, { type NextFunction, type Request, type Response } from 'express'
import { cozonacLocations, cozonacUser } from './cozonac-fixtures'

test('selected-order PDF ignores legacy filters and rejects incomplete or invalid selections', { timeout: 5000 }, async t => {
  const rows = ['first', 'second'].map((id, index) => ({
    id, number: index + 1, pickupDay: index ? '2026-12-24' : '2026-12-23', pickupTime: index ? '15:30' : '09:00', method: 'pickup',
    locationId: 'shop', locationName: 'AFI', clientName: 'Ana', protocol: index === 0,
    items: [{ key: 'ncsr', name: 'NCSR', size: 'large', quantity: index + 2 }], sentAt: null, preparedAt: null,
  }))
  const queries: Record<string, unknown>[] = []
  const shipmentQueries: Record<string, unknown>[] = []
  const ncsr = { key: 'ncsr', name: 'NCSR', size: 'large' }
  const manual = { key: 'custom:large:mar', name: 'Măr', size: 'large', quantity: 3 }
  const shop = { locationId: 'shop', locationName: 'CARAIMAN' }
  const courier = { locationId: 'lab', locationName: 'LABORATOR' }
  const sentOrders = [
    { ...shop, protocol: true, items: [{ ...ncsr, quantity: 5 }, manual] },
    { ...shop, protocol: false, items: [{ ...ncsr, quantity: 2 }, { ...manual, size: 'small', key: 'custom:small:mar' }] },
    { ...courier, protocol: true, items: [{ ...ncsr, quantity: 1 }] },
  ]
  const sentLots = [{ ...shop, snapshot: { type: 'shipment', orders: sentOrders, freeItems: [{ ...ncsr, quantity: 4 }] } }]
  const matches = (where: Record<string, unknown>, id: string) => !where.locationId || (where.locationId as { in: string[] }).in.includes(id)
  const movement = { id: 'inventory-1', kind: 'set', locationId: 'shop', createdAt: new Date('2026-12-13T21:59:37Z'),
    items: [{ key: 'ncsr', name: 'NCSR', size: 'large', quantity: 0 }],
  }
  const singleton = globalThis as typeof globalThis & { prisma: unknown }
  const previous = singleton.prisma
  singleton.prisma = {
    $transaction: (read: (tx: unknown) => unknown) => read({
      cozonacOrder: { findMany: ({ where, select }: { where: Record<string, unknown>; select: object }) => {
        assert.deepEqual(select, { locationId: true, locationName: true, items: true, protocol: true })
        queries.push(where)
        return sentOrders.filter(order => matches(where, order.locationId))
      } },
      cozonacDispatch: { findMany: ({ where }: { where: Record<string, unknown> }) => {
        shipmentQueries.push(where)
        return sentLots.filter(lot => matches(where, lot.locationId))
      } },
    }),
    $connect: async () => {}, $disconnect: async () => {},
    location: cozonacLocations,
    cozonacDispatch: { findMany: async ({ where }: { where: Record<string, unknown> }) => {
      shipmentQueries.push(where)
      return [{ id: 'shipment-1', locationId: 'shop', locationName: 'AFI', createdAt: new Date('2026-12-24T13:05:00Z'),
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

  await t.test('period PDF has one row per assortment across days and hours, with free goods separate from protocol', async () => {
    const summary = await request({ from: '2026-12-01', to: '2026-12-31', locationIds: ['shop'],
      includeOrders: false, includeTotals: true }, 'laboratory')
    assert.equal(summary.status, 200)
    assert.equal(summary.disposition, 'inline; filename="sumar-cozonaci.pdf"')
    const pdf = spawnSync('pdftotext', ['-layout', '-', '-'], { input: Buffer.from(summary.output, 'latin1') })
    if (pdf.error?.code === 'ENOENT') return
    assert.equal(pdf.status, 0)
    const text = pdf.stdout.toString()
    assert.match(text, /Sumar cozonaci/)
    assert.match(text, /Din care Protocol\s+La liber/)
    assert.match(text, /AFI\s+5\s+2\s+3/)
    assert.match(text, /NCSR\s+5\s+2\s+3/)
    assert.equal(text.match(/NCSR/g)?.length, 1)
    assert.doesNotMatch(text, /\d\d:\d\d|Loturi|Ana|#\d+C|Fără oră/)
  })

  assert.equal((await request(undefined, 'staff', '/inventory/inventory-1')).status, 403)
  assert.equal((await request(undefined, 'admin', '/inventory/absent')).status, 404)
  const inventory = await request(undefined, 'admin', '/inventory/inventory-1')
  assert.equal(inventory.status, 200)
  assert.equal(inventory.disposition, 'inline; filename="istoric_2026-12-13_23-59-37.pdf"')
  assert.match(inventory.output, /%PDF-1\.3/)

  await t.test('sent summary counts units, protocol subsets and only extra free goods across the selected local days', async () => {
    const period = { from: '2026-03-28', to: '2026-03-29' }
    const sent = (body: object, role = 'laboratory') => request(body, role, '/sent-summary')
    assert.equal((await sent(period, 'staff')).status, 403)
    for (const body of [{}, { ...period, from: '2026-03-30' }, { ...period, to: '2026-02-30' }, { ...period, format: 'orders' }]) {
      assert.equal((await sent(body)).status, 400)
    }
    for (const locationIds of ['shop', [' '], [false], ['shop\0'], Array(201).fill('shop')]) {
      assert.equal((await sent({ ...period, locationIds })).status, 400)
    }
    const response = await sent(period)
    assert.equal(response.status, 200, response.output)
    const range = { gte: new Date('2026-03-27T22:00:00Z'), lt: new Date('2026-03-29T21:00:00Z') }
    assert.deepEqual(queries.at(-1), { sentFrom: 'lab', cancelledAt: null, sentAt: range })
    assert.deepEqual(shipmentQueries.at(-1), { createdAt: range, freeCancelledAt: null,
      AND: [{ snapshot: { path: ['type'], equals: 'shipment' } }, { snapshot: { path: ['freeItems'], not: [] } }] })
    const parse = (output: string) => JSON.parse(Buffer.from(output, 'latin1').toString('utf8'))
    const { version, locations, ...report } = parse(response.output)
    assert.deepEqual(report, { ...period, locationIds: [], total: 18, protocol: 9, rows: [
      { key: 'ncsr', name: 'NCSR', total: 12, protocol: 6 },
      { key: manual.key, name: 'Măr (mare)', total: 3, protocol: 3 },
      { key: 'custom:small:mar', name: 'Măr (mic)', total: 3, protocol: 0 },
    ] })
    assert.deepEqual(locations, [
      { id: 'shop', name: 'CARAIMAN', total: 17, protocol: 8, rows: [
        { key: 'ncsr', name: 'NCSR', total: 11, protocol: 5 }, ...report.rows.slice(1),
      ] },
      { id: 'lab', name: 'LABORATOR · Curier', total: 1, protocol: 1, rows: [
        { key: 'ncsr', name: 'NCSR', total: 1, protocol: 1 },
      ] },
    ])
    const filtered = parse((await sent({ ...period, locationIds: ['lab'] })).output)
    assert.deepEqual(queries.at(-1)?.locationId, { in: ['lab'] })
    assert.deepEqual(shipmentQueries.at(-1)?.locationId, { in: ['lab'] })
    assert.deepEqual(filtered.locations, [locations[1]])
    assert.equal(filtered.total, 1)
    assert.equal(filtered.protocol, 1)
    const download = { ...period, version, format: 'pdf' }
    assert.equal((await sent({ ...download, locationIds: ['lab'] })).status, 409)
    assert.equal((await sent({ ...download, locationIds: ['lab'], version: filtered.version })).status, 200)
    const file = await sent(download, 'admin')
    assert.equal(file.status, 200)
    assert.match(file.output, /^%PDF-/)
    sentOrders[0].protocol = false
    assert.equal((await sent(download)).status, 409)
    sentOrders.length = 0
    sentLots.length = 0
    const empty = JSON.parse((await sent({ from: period.from, to: period.from })).output)
    assert.deepEqual(empty.rows, [])
    assert.equal(empty.total, 0)
    assert.equal(empty.protocol, 0)
  })
})

test('courier and direct lab pickup use distinct report headings even at the same hour', async () => {
  const { reportDestination } = await import('../src/utils/cozonacOrders')
  const lab = { locationId: 'lab', locationName: 'LABORATOR' }
  assert.equal(reportDestination({ ...lab, method: 'pickup' }), 'LABORATOR · Ridicare')
  assert.equal(reportDestination({ ...lab, method: 'delivery' }), 'LABORATOR · Curier')
  assert.equal(reportDestination({ locationId: 'shop', locationName: 'AFI', method: 'pickup' }), 'AFI')
})
