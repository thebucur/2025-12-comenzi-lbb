import type { Prisma } from '@prisma/client'
import { COZONAC_CATALOG, CozonacInputError, parsePickupDay, type CozonacItem } from '../utils/cozonacOrders'

type Selection = { scope: 'day' } | { scope: 'hour'; hour: string } | { scope: 'location'; locationId: string }

const catalogOrder = new Map(COZONAC_CATALOG.map(({ key }, i) => [key, i]))
const byName = new Intl.Collator('ro', { numeric: true })
const rank = (item: CozonacItem) => catalogOrder.get(item.key) ?? COZONAC_CATALOG.length

export function reportItems<T extends CozonacItem>(items: Map<string, T>) {
  const rows = [...items.values()].sort((a, b) => rank(a) - rank(b) || byName.compare(a.name, b.name) || a.key.localeCompare(b.key))
  // Two manual assortments can have the same name but different sizes.
  return rows.map(item => {
    const otherSize = item.size === 'large' ? 'small' : 'large'
    if (item.key.startsWith('custom:') && items.has(item.key.replace(/^custom:(large|small):/, 'custom:' + otherSize + ':'))) {
      return { ...item, name: item.name + (item.size === 'large' ? ' (mare)' : ' (mic)') }
    }
    return item
  })
}

function selection({ scope, hour, locationId }: Record<string, unknown>): Selection {
  if (scope === 'day' && hour === undefined && locationId === undefined) return { scope }
  if (scope === 'hour' && locationId === undefined && typeof hour === 'string' && /^(?:[01]\d|2[0-3]|none)$/.test(hour)) {
    return { scope, hour }
  }
  if (scope === 'location' && hour === undefined && typeof locationId === 'string' &&
    locationId.trim() && locationId.length <= 128 && !locationId.includes('\0')) {
    return { scope, locationId }
  }
  throw new CozonacInputError('Alege ziua, intervalul orar sau locația pentru centralizare.')
}

function interval(hour: string) {
  if (!hour) return 'Fără oră'
  const end = String((Number(hour) + 1) % 24).padStart(2, '0')
  return hour + ':00–' + end + ':00'
}

export async function loadDispatchSummary(db: Pick<Prisma.TransactionClient, 'cozonacOrder'>, input: Record<string, unknown>) {
  const day = parsePickupDay(input.day)
  const filter = selection(input)
  const orders = await db.cozonacOrder.findMany({
    where: {
      pickupDay: day, cancelledAt: null,
      ...(filter.scope === 'location' && { locationId: filter.locationId }),
      ...(filter.scope === 'hour' && { pickupTime: filter.hour === 'none' ? '' : { startsWith: filter.hour + ':' } }),
    },
    select: { id: true, pickupTime: true, locationName: true, items: true, updatedAt: true },
    orderBy: { number: 'asc' },
  })
  if (!orders.length) throw new CozonacInputError('Nu mai sunt comenzi pentru această centralizare.', 404)

  const hours = new Map<string, Map<string, CozonacItem>>()
  let updatedAt = orders[0].updatedAt
  for (const order of orders) {
    if (order.updatedAt > updatedAt) updatedAt = order.updatedAt
    const hour = order.pickupTime.slice(0, 2)
    const rows = hours.get(hour) ?? new Map<string, CozonacItem>()
    for (const item of order.items as unknown as CozonacItem[]) {
      const row = rows.get(item.key)
      if (row) row.quantity += item.quantity
      else rows.set(item.key, { ...item })
    }
    hours.set(hour, rows)
  }
  const groups = [...hours].sort(([a], [b]) => (a || '24').localeCompare(b || '24')).map(([hour, items]) => {
    const rows = reportItems(items)
    return { label: interval(hour), rows, total: rows.reduce((sum, item) => sum + item.quantity, 0) }
  })
  const location = filter.scope === 'location' ? orders[0].locationName : undefined
  const detail = filter.scope === 'hour' ? groups[0].label : location
  const subject = 'Centralizare cozonaci · ' + day + (detail ? ' · ' + detail : '')
  const suffix = filter.scope === 'hour' ? '-' + filter.hour : location ? '-locatie' : ''
  return { day, location, updatedAt, groups, subject, orderIds: orders.map(order => order.id),
    filename: 'centralizare-' + day + suffix + '.pdf' }
}

export type DispatchSummary = Awaited<ReturnType<typeof loadDispatchSummary>>
