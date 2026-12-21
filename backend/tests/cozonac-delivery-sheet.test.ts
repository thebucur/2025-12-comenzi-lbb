import assert from 'node:assert/strict'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import test from 'node:test'
import express, { type NextFunction, type Request, type Response } from 'express'
import { cozonacUser } from './cozonac-fixtures'

const at = new Date('2026-12-13T10:00:00Z')
const item = (quantity: number) => ({ key: 'ncsr', name: 'NCSR', size: 'large', quantity })
const pickup = { number: 1, method: 'pickup', pickupDay: '2026-12-24', pickupTime: '15:30', items: [item(2)] }

test('delivery sheets can repeat selected orders while explicit free stock is included once', { timeout: 5000 }, async t => {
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
  const orders = [
    { ...pickup, id: 'one', locationId: 'shop', sentAt: at, deliveredAt: at as Date | null, sentFrom: 'lab', dispatchId: 'first-lot', printedAt: at },
    { ...pickup, id: 'two', locationId: 'shop', sentAt: at, sentFrom: 'lab', dispatchId: 'second-lot', printedAt: null as Date | null },
  ]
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
    cozonacOrder: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) => orders.filter(order => where.id.in.includes(order.id)),
      updateMany: async ({ where, data }: { where: { id: { in: string[] } }; data: { printedAt: Date } }) => {
        const marked = orders.filter(order => where.id.in.includes(order.id) && !order.printedAt)
        for (const order of marked) order.printedAt = data.printedAt
        return { count: marked.length }
      },
    },
  }
  const singleton = globalThis as typeof globalThis & { prisma: unknown }
  const previous = singleton.prisma
  singleton.prisma = { $connect: async () => {}, $disconnect: async () => {}, cozonacDispatch,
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

  const selection = { locationId: 'shop', ids: ['two', 'one'], requestId: 'prepare-1', freeShipmentIds: ['free-lot', 'first-lot'] }
  assert.equal((await request('', selection, 'staff')).status, 403)
  assert.equal((await request('', selection, 'admin')).status, 403)
  assert.equal((await request('', { ...selection, freeShipmentIds: ['free-lot'] })).status, 409)
  const created = await request('', selection)
  assert.equal(created.status, 201, created.output)
  const { id } = JSON.parse(created.output)
  const snapshot = rows.get(id)!.snapshot
  assert.equal(snapshot.type, 'delivery-sheet')
  assert.deepEqual(snapshot.freeShipmentIds, ['first-lot', 'free-lot'])
  assert.equal(rows.get('first-lot')?.freeSheetId, id)
  assert.equal(rows.get('free-lot')?.freeSheetId, id)
  assert.equal(rows.get('other-site')?.freeSheetId, undefined)
  assert.deepEqual(snapshot.freeItems, [item(8)])
  assert.deepEqual(snapshot.orders.map(order => [order.id, order.dispatchId, Boolean(order.replenishesFreeStock)]),
    [['one', 'first-lot', true], ['two', 'second-lot', false]])
  assert.equal(orders[0].printedAt, at)
  assert.ok(orders[1].printedAt)
  assert.deepEqual(await request('', { ...selection, ids: ['one', 'two'] }), { status: 200, output: created.output })
  assert.equal((await request('', { ...selection, freeShipmentIds: [] })).status, 409)
  assert.equal((await request('', { ...selection, locationId: 'elsewhere' })).status, 409)
  selection.freeShipmentIds = []
  const firstPrintedTime = orders[1].printedAt
  const repeated = await request('', { ...selection, requestId: 'repeat-selection' })
  assert.equal(repeated.status, 201)
  const repeatedSheet = rows.get(JSON.parse(repeated.output).id)!.snapshot
  assert.deepEqual(repeatedSheet.orders, snapshot.orders)
  assert.deepEqual(repeatedSheet.freeShipmentIds, [])
  assert.deepEqual(repeatedSheet.freeItems, [])
  assert.equal(orders[1].printedAt, firstPrintedTime)
  assert.equal((await request('', { ...selection, requestId: 'empty', ids: [] })).status, 409)

  orders[0].deliveredAt = null
  const afterUndo = await request('', { ...selection, ids: ['one'], requestId: 'after-undo' })
  assert.equal(afterUndo.status, 201)
  assert.equal(rows.get(JSON.parse(afterUndo.output).id)!.snapshot.orders[0].replenishesFreeStock, false)
  assert.equal(snapshot.orders[0].replenishesFreeStock, true)

  seed('replacement', [{ ...pickup, id: 'one' }], [])
  orders[0].dispatchId = 'replacement'
  orders[0].printedAt = null
  assert.equal((await request('', { ...selection, ids: ['one'], requestId: 'reship' })).status, 201)
  seed('later-free-lot', [], [item(4)])
  assert.equal((await request('', { ...selection, ids: [], requestId: 'free-only', freeShipmentIds: ['later-free-lot'] })).status, 201)
  assert.deepEqual(rows.get(id)!.snapshot, snapshot)
  assert.equal((await request(`/${id}`, undefined, 'staff')).status, 403)
  assert.equal((await request('/first-lot')).status, 404)
  assert.equal((await request('/' + id, undefined, 'admin')).status, 200)
  const pdf = await request(`/${id}`)
  assert.equal(pdf.status, 200)
  assert.match(pdf.output, /%PDF-1\.3/)
})
