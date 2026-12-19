import { createHash } from 'node:crypto'
import type { CozonacBalance, CozonacOrder, Prisma } from '@prisma/client'
import { COZONAC_LAB, CozonacInputError, parsePickupDay, type CozonacItem } from '../utils/cozonacOrders'

export type OverviewQuery = { kind: 'daily' | 'production'; from: string; to: string; days: string[]; mode?: 'remaining' | 'ordered' }
type Order = Pick<CozonacOrder, 'pickupDay' | 'locationId' | 'method' | 'sentAt' | 'deliveredAt' | 'items'>
type Stock = Pick<CozonacBalance, 'key' | 'name' | 'size' | 'quantity'>
export type ReportRow = { key: string; name: string; values: number[] }
export type ReportGroup = { label: string; totals: number[]; rows: ReportRow[] }
export type Overview = OverviewQuery & { columns: string[]; groups: ReportGroup[]; version: string }

export function overviewQuery(input: Record<string, unknown>): OverviewQuery {
  const { kind } = input
  if (kind !== 'daily' && kind !== 'production') throw new CozonacInputError('Alege un raport valid.')
  const from = parsePickupDay(input.from)
  const to = parsePickupDay(input.to)
  if (from > to) throw new CozonacInputError('Verifică perioada selectată.')
  const selected = typeof input.days === 'string' ? input.days.split(',') : input.days
  if (selected !== undefined && !Array.isArray(selected)) throw new CozonacInputError('Selecția de zile este invalidă.')
  const days = [...new Set<string>((selected ?? []).map(parsePickupDay))].sort()
  if (days.some(day => day < from || day > to) || (kind === 'production' && days.length)) {
    throw new CozonacInputError('Alege zile din perioada activă.')
  }
  if (kind === 'daily') return { kind, from, to, days }
  const mode = input.mode ?? 'remaining'
  if (mode !== 'remaining' && mode !== 'ordered') throw new CozonacInputError('Mod de producție invalid.')
  return { kind, from, to, days, mode }
}

const date = new Intl.DateTimeFormat('ro-RO', { timeZone: 'Europe/Bucharest', dateStyle: 'long' })
const byName = (a: ReportRow, b: ReportRow) => a.name.localeCompare(b.name, 'ro') || a.key.localeCompare(b.key)

function group(label: string, rows: ReportRow[], columns: number): ReportGroup {
  const totals = Array<number>(columns).fill(0)
  for (const row of rows) row.values.forEach((value, i) => { totals[i] += value })
  return { label, totals, rows: rows.sort(byName) }
}

function dailyGroups(orders: Order[], days: string[]) {
  const buckets = new Map((days.length ? days : ['']).map(day => [day, new Map<string, ReportRow>()]))
  for (const order of orders) {
    const rows = buckets.get(days.length ? order.pickupDay : '')!
    for (const item of order.items as unknown as CozonacItem[]) {
      const row = rows.get(item.key) ?? { key: item.key, name: item.name, values: [0] }
      row.values[0] += item.quantity
      rows.set(item.key, row)
    }
  }
  return [...buckets].map(([day, rows]) => group(day ? date.format(new Date(day)) : 'Total general', [...rows.values()], 1))
}

function productionGroups(orders: Order[], stock: Stock[], ordered: boolean) {
  const products = new Map(stock.map(item => [item.key, { ...item, needed: 0 }]))
  for (const order of orders) {
    const direct = order.locationId === COZONAC_LAB.id && order.method === 'pickup'
    // Direct pickups consume laboratory stock at handover. All other orders need dispatch.
    if (!ordered && (direct ? order.deliveredAt : order.sentAt)) continue
    for (const item of order.items as unknown as CozonacItem[]) {
      const product = products.get(item.key) ?? { ...item, quantity: 0, needed: 0 }
      product.needed += item.quantity
      products.set(item.key, product)
    }
  }
  return ['large', 'small'].map(size => {
    const rows = [...products.values()].filter(item => item.size === size && (item.needed || item.quantity))
      .map(({ key, name, quantity, needed }) => ({
        key, name, values: [ordered ? needed : Math.max(0, needed - quantity)],
      }))
    return group(size === 'large' ? 'Cozonaci mari' : 'Cozonaci mici', rows, 1)
  })
}

export async function loadOverview(tx: Prisma.TransactionClient, query: OverviewQuery): Promise<Overview> {
  const { kind, days, from, to } = query
  const orders = await tx.cozonacOrder.findMany({
    where: { cancelledAt: null, pickupDay: days.length ? { in: days } : { gte: from, lte: to } },
    select: { pickupDay: true, locationId: true, method: true, deliveredAt: true, sentAt: true, items: true },
    orderBy: { number: 'asc' },
  })
  const ordered = query.mode === 'ordered'
  const groups = kind === 'daily' ? dailyGroups(orders, days) : productionGroups(orders, ordered ? [] : await tx.cozonacBalance.findMany({
    where: { locationId: COZONAC_LAB.id }, select: { key: true, name: true, size: true, quantity: true },
  }), ordered)
  const columns = [kind === 'daily' || ordered ? 'Comandate' : 'De produs']
  const result = { ...query, columns, groups }
  return { ...result, version: createHash('sha256').update(JSON.stringify(result)).digest('hex') }
}
