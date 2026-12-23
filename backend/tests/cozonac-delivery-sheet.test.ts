import assert from 'node:assert/strict'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import test from 'node:test'
import express, { type NextFunction, type Request, type Response } from 'express'
import { cozonacUser } from './cozonac-fixtures'

const at = new Date('2026-12-13T10:00:00Z')
const item = (quantity: number) => ({ key: 'ncsr', name: 'NCSR', size: 'large', quantity })
const pickup = { number: 1, method: 'pickup', pickupDay: '2026-12-24', pickupTime: '15:30', items: [item(2)] }

test('free delivery sheets preview and save edited products without orders or stock changes', { timeout: 5000 }, async t => {
  type Order = typeof pickup & { id: string; replenishesFreeStock?: boolean; dispatchId?: string }
  type Snapshot = { type: string; orders: Order[]; freeItems: ReturnType<typeof item>[]; freeShipmentIds?: string[] }
  type Dispatch = { id: string; locationId: string; locationName: string; requestId: string; createdById: string; createdAt: Date; snapshot: Snapshot; freeSheetId?: string }
  const rows = new Map<string, Dispatch>()
  const seed = (id: string, orders: Order[], freeItems: ReturnType<typeof item>[], locationId = 'shop') => {
    rows.set(id, { id, locationId, locationName: 'CARAIMAN', requestId: id, createdById: cozonacUser('laboratory').id, createdAt: at,
      snapshot: { type: 'shipment', orders, freeItems } })
  }
  seed('first-lot', [{ ...pickup, id: 'one', replenishesFreeStock: true }], [item(3)])
  seed('second-lot', [{ ...pickup, id: 'two', number: 2, pickupDay: '2026-12-25', pickupTime: '09:30' }], [])
  seed('free-lot', [], [item(5)])
  seed('other-site', [], [item(13)], 'elsewhere')
  const cozonacDispatch = {
    findUnique: async ({ where }: { where: { id?: string; requestId?: string } }) =>
      where.id ? rows.get(where.id) : [...rows.values()].find(row => row.requestId === where.requestId),
    findMany: async ({ where }: { where: { locationId: string; id?: { in: string[] }; freeSheetId?: null } }) =>
      [...rows.values()].filter(row => row.locationId === where.locationId && (!where.id || where.id.in.includes(row.id))
        && (where.freeSheetId !== null || (!row.freeSheetId && row.snapshot.type === 'shipment' && row.snapshot.freeItems.length))),
    updateMany: async ({ where, data }: { where: { id: { in: string[] } }; data: { freeSheetId: string } }) => {
      const lots = [...rows.values()].filter(row => where.id.in.includes(row.id) && !row.freeSheetId)
      for (const lot of lots) lot.freeSheetId = data.freeSheetId
      return { count: lots.length }
    },
    create: async ({ data }: { data: Omit<Dispatch, 'id'> }) => {
      const report = { ...data, id: `sheet-${rows.size}` }
      rows.set(report.id, report)
      return report
    },
  }
  const tx = {
    $queryRaw: async () => [], cozonacDispatch,
    location: { findFirst: async () => ({ name: 'CARAIMAN' }) },
  }
  const singleton = globalThis as typeof globalThis & { prisma: unknown }
  const previous = singleton.prisma
  singleton.prisma = { $connect: async () => {}, $disconnect: async () => {}, ...tx,
    $transaction: async (run: (transaction: typeof tx) => Promise<unknown>) => run(tx) }
  t.after(() => { singleton.prisma = previous })
  const { default: router } = await import('../src/routes/cozonac-reports.routes')
  const app = express().use((req, _res, next) => {
    req.user = cozonacUser(req.header('x-test-user')!)
    next()
  }).use('/cozonaci', router).use((_req, res) => res.status(404).json({ error: 'Rută indisponibilă.' }))
    .use((error: Error, _req: Request, res: Response, _next: NextFunction) => res.status(500).json({ error: error.message }))

  const request = (path: string, input?: unknown, user = 'laboratory') => new Promise<{ status: number; output: string }>(resolve => {
    const req = new IncomingMessage(new Socket()) as Request
    req.method = input === undefined ? 'GET' : 'POST'
    req.url = `/cozonaci/reports/delivery${path}`
    req.headers = { 'x-test-user': user }
    req.body = input
    const res = new ServerResponse(req)
    const output: Buffer[] = []
    res.write = chunk => { output.push(Buffer.from(chunk)); return true }
    res.end = ((chunk?: Buffer | string) => {
      if (chunk) output.push(Buffer.from(chunk))
      resolve({ status: res.statusCode, output: Buffer.concat(output).toString('latin1') })
      return res
    }) as typeof res.end
    app(req, res)
  })

  const manual = { key: 'custom:small:mar', name: 'Măr', size: 'small', quantity: 3 }
  const selection = { locationId: 'shop', freeItems: [item(2), manual, item(4)], requestId: 'prepare-1',
    freeShipmentIds: ['free-lot', 'first-lot'] }
  assert.equal((await request('', selection, 'staff')).status, 403)
  assert.equal((await request('', selection, 'admin')).status, 403)
  assert.equal((await request('/preview', selection, 'admin')).status, 403)
  assert.equal((await request('', { ...selection, ids: ['one'] })).status, 400)
  assert.equal((await request('', { ...selection, freeItems: [] })).status, 400)
  assert.equal((await request('', { ...selection, freeItems: [item(-1)] })).status, 400)
  assert.equal((await request('', { ...selection, locationId: 'lab' })).status, 400)
  assert.equal((await request('', { ...selection, freeShipmentIds: ['free-lot'] })).status, 409)
  const preview = await request('/preview', selection)
  assert.equal(preview.status, 200, preview.output.slice(0, 100))
  assert.match(preview.output, /%PDF-1\.3/)
  assert.equal(rows.size, 4)
  assert.equal(rows.get('first-lot')?.freeSheetId, undefined)
  const created = await request('', selection)
  assert.equal(created.status, 201, created.output)
  const { id } = JSON.parse(created.output)
  const snapshot = rows.get(id)!.snapshot
  assert.equal(snapshot.type, 'delivery-sheet')
  assert.deepEqual(snapshot.freeShipmentIds, ['first-lot', 'free-lot'])
  assert.equal(rows.get('first-lot')?.freeSheetId, id)
  assert.equal(rows.get('free-lot')?.freeSheetId, id)
  assert.equal(rows.get('other-site')?.freeSheetId, undefined)
  assert.deepEqual(snapshot.freeItems, [item(6), manual])
  assert.deepEqual(snapshot.orders, [])
  assert.deepEqual(rows.get('first-lot')?.snapshot.freeItems, [item(3)])
  assert.deepEqual(await request('', selection), { status: 200, output: created.output })
  assert.equal((await request('', { ...selection, freeItems: [item(3)] })).status, 409)
  assert.equal((await request('', { ...selection, locationId: 'elsewhere' })).status, 409)
  assert.equal((await request('', { ...selection, requestId: 'stale' })).status, 409)
  assert.equal((await request('', { ...selection, requestId: 'standalone', freeShipmentIds: [] })).status, 201)
  assert.equal((await request('/' + id, undefined, 'staff')).status, 403)
  assert.equal((await request('/first-lot')).status, 404)
  assert.equal((await request('/' + id, undefined, 'admin')).status, 200)
  const pdf = await request('/' + id)
  assert.equal(pdf.status, 200)
  assert.match(pdf.output, /%PDF-1\.3/)
  const old = rows.get('first-lot')!
  rows.set('archive', { ...old, snapshot: { ...old.snapshot, type: 'delivery-sheet' } })
  assert.equal((await request('/archive')).status, 200)
})
