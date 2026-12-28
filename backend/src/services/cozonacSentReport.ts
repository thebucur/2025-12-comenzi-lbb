import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { COZONAC_LAB, type CozonacItem } from '../utils/cozonacOrders'
import { bucharestMidnight } from '../utils/date'
import { reportItems } from './cozonacDispatchSummary'

type Quantity = CozonacItem & { protocol: number; free: number }
type Quantities = Map<string, Quantity>
type Destination = { locationId: string; locationName: string }

function accumulate(items: Quantities, products: CozonacItem[], protocol: boolean, free = false) {
  for (const { key, name, size, quantity } of products) {
    const row = items.get(key) ?? { key, name, size, quantity: 0, protocol: 0, free: 0 }
    if (free) row.free += quantity
    else row.quantity += quantity
    if (protocol) row.protocol += quantity
    items.set(key, row)
  }
}

// The existing period summary keeps scheduled orders and free shipments separate.
export function periodSummary(
  orders: (Destination & { items: Prisma.JsonValue; protocol: boolean })[],
  shipments: (Destination & { items: CozonacItem[] })[],
) {
  const locations = new Map<string, { name: string; items: Quantities }>()
  function at({ locationId, locationName }: Destination) {
    const group = locations.get(locationId) ?? { name: locationName, items: new Map<string, Quantity>() }
    locations.set(locationId, group)
    return group.items
  }
  for (const order of orders) accumulate(at(order), order.items as unknown as CozonacItem[], order.protocol)
  for (const shipment of shipments) accumulate(at(shipment), shipment.items, false, true)
  const groups = [...locations.values()].sort((a, b) => a.name.localeCompare(b.name, 'ro')).map(({ name, items }) => {
    const rows = reportItems(items).map(({ name, size, quantity, protocol, free }) => ({ name, size, total: quantity, protocol, free }))
    return { name, rows, ...counts(rows) }
  })
  const rows = groups.flatMap(group => group.rows)
  const large = rows.reduce((sum, row) => sum + (row.size === 'large' ? row.total : 0), 0)
  return { groups, large, ...counts(rows) }
}

function counts(rows: { total: number; protocol: number; free: number }[]) {
  return rows.reduce((sum, row) => ({
    total: sum.total + row.total, protocol: sum.protocol + row.protocol, free: sum.free + row.free,
  }), { total: 0, protocol: 0, free: 0 })
}
function summarize(items: Quantities) {
  const rows = reportItems(items).map(({ key, name, quantity, protocol }) => ({ key, name, total: quantity, protocol }))
  return {
    rows,
    total: rows.reduce((sum, row) => sum + row.total, 0),
    protocol: rows.reduce((sum, row) => sum + row.protocol, 0),
  }
}

export async function loadSentReport(tx: Prisma.TransactionClient, from: string, to: string, locationIds: string[]) {
  const period = { gte: bucharestMidnight(from), lt: bucharestMidnight(to, true) }
  const scope = locationIds.length ? { locationId: { in: locationIds } } : {}
  // Withdrawing an order clears sentAt but leaves the original shipment snapshot intact.
  const orders = await tx.cozonacOrder.findMany({
    where: { ...scope, cancelledAt: null, sentFrom: 'lab', sentAt: period },
    select: { locationId: true, locationName: true, items: true, protocol: true },
    orderBy: { number: 'asc' },
  })
  const lots = await tx.cozonacDispatch.findMany({
    where: {
      ...scope, createdAt: period, freeCancelledAt: null,
      AND: [{ snapshot: { path: ['type'], equals: 'shipment' } }, { snapshot: { path: ['freeItems'], not: [] } }],
    },
    select: { locationId: true, locationName: true, snapshot: true },
    orderBy: { id: 'asc' },
  })
  const all: Quantities = new Map()
  const destinations = new Map<string, { id: string; name: string; items: Quantities }>()
  function add({ locationId: id, locationName }: Destination, products: CozonacItem[], protocol: boolean) {
    const name = id === COZONAC_LAB.id ? locationName + ' · Curier' : locationName
    const group = destinations.get(id) ?? { id, name, items: new Map<string, Quantity>() }
    destinations.set(id, group)
    accumulate(all, products, protocol)
    accumulate(group.items, products, protocol)
  }
  for (const order of orders) add(order, order.items as unknown as CozonacItem[], order.protocol)
  // Mixed lots also contain copies of orders. Only the free goods are additional.
  for (const lot of lots) add(lot, (lot.snapshot as unknown as { freeItems: CozonacItem[] }).freeItems, false)
  const locations = [...destinations.values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'ro') || a.id.localeCompare(b.id))
    .map(({ id, name, items }) => ({ id, name, ...summarize(items) }))
  const report = { from, to, locationIds, locations, ...summarize(all) }
  return { ...report, version: createHash('sha256').update(JSON.stringify(report)).digest('hex') }
}
