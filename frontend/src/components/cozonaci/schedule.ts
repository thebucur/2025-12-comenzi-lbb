import type { CozonacBalance, CozonacItem, CozonacOrder, CozonacProduct, FreeShipment } from './types'

type AssortmentTotal = CozonacProduct & { total: number; remaining: number }

export type CozonacScheduleHour = {
  key: string
  label: string
  orders: CozonacOrder[]
  assortments: AssortmentTotal[]
}

type CozonacScheduleLocation = {
  id: string
  name: string
  total: number
  assortments: AssortmentTotal[]
  hours: CozonacScheduleHour[]
}

type CozonacScheduleDay = {
  day: string
  total: number
  remaining: number
  locations: CozonacScheduleLocation[]
}

const assortmentOrder = new Intl.Collator('ro', { sensitivity: 'base' })
const compareNames = (first: string, second: string) => assortmentOrder.compare(first.trim(), second.trim())

export function shiftDay(day: string, days: number) {
  const date = new Date(day)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export const requestId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')

export type StockChange = {
  locationId: string
  kind: 'sell' | 'undo' | 'set' | 'produce' | 'count'
  expected?: number
  items: Array<Omit<CozonacItem, 'key'> & { key?: string }>
}

export function stockRequest(change: StockChange, pending?: StockChange & { requestId: string }) {
  return pending ?? { ...change, requestId: requestId() }
}

export const cozonacOrderHour = (time: string) => time.slice(0, 2)

export const isLabPickup = (order: CozonacOrder) => order.locationId === 'lab' && order.method === 'pickup'

export const canPrepare = (order: CozonacOrder) => !order.sentAt && !(order.locationId === 'lab' && order.deliveredAt)

// A later shipment can replenish a shop without adding production demand.
const needsStock = (order: CozonacOrder) => !order.deliveredAt && !order.sentAt

export function cozonacHourLabel(hour: string) {
  if (!hour) return 'Fără oră'
  const end = String((Number(hour) + 1) % 24).padStart(2, '0')
  return `${hour}:00–${end}:00`
}

function firstAssortment(order: CozonacOrder) {
  return order.items.reduce((first, { name }) => !first || compareNames(name, first) < 0 ? name : first, '')
}

function compareDays(first: string, second: string, today: string) {
  if (first < today && second < today) return second.localeCompare(first)
  if (first < today) return 1
  if (second < today) return -1
  return first.localeCompare(second)
}

function groupOrders(orders: CozonacOrder[], keyOf: (order: CozonacOrder) => string) {
  const groups = new Map<string, CozonacOrder[]>()
  for (const order of orders) {
    const key = keyOf(order)
    const group = groups.get(key)
    if (group) group.push(order)
    else groups.set(key, [order])
  }
  return groups
}

function assortmentTotals(orders: CozonacOrder[]) {
  const totals = new Map<string, AssortmentTotal>()
  for (const order of orders) {
    const pending = needsStock(order)
    for (const { key, name, size, quantity } of order.items) {
      const row = totals.get(key) ?? { key, name, size, total: 0, remaining: 0 }
      row.total += quantity
      if (pending) row.remaining += quantity
      totals.set(key, row)
    }
  }
  return [...totals.values()].sort((a, b) => compareNames(a.name, b.name))
}

function groupHours(rows: CozonacOrder[], count: boolean) {
  const hours: CozonacScheduleHour[] = []
  for (const [key, entries] of groupOrders(rows, order => cozonacOrderHour(order.pickupTime))) {
    entries.sort((a, b) => a.pickupTime.localeCompare(b.pickupTime) ||
      compareNames(firstAssortment(a), firstAssortment(b)) || a.number - b.number)
    hours.push({ key, label: cozonacHourLabel(key), orders: entries, assortments: count ? assortmentTotals(entries) : [] })
  }
  hours.sort((a, b) => (a.key || '24').localeCompare(b.key || '24'))
  return hours
}

export function groupCozonacSchedule(orders: CozonacOrder[], ownLocationId: string | null | undefined, today: string): CozonacScheduleDay[] {
  const days: CozonacScheduleDay[] = []
  for (const [day, dailyOrders] of groupOrders(orders, order => order.pickupDay)) {
    const locations: CozonacScheduleLocation[] = []
    let total = 0
    let remaining = 0
    for (const [id, rows] of groupOrders(dailyOrders, order => order.locationId)) {
      const count = ownLocationId === null || ownLocationId === id
      const assortments = count ? assortmentTotals(rows) : []
      const quantity = assortments.reduce((sum, item) => sum + item.total, 0)
      total += quantity
      remaining += assortments.reduce((sum, item) => sum + item.remaining, 0)
      const hours = groupHours(rows, count)
      locations.push({ id, name: rows[0].locationName, total: quantity, assortments, hours })
    }
    locations.sort((a, b) => compareNames(a.name, b.name))
    days.push({ day, total, remaining, locations })
  }
  return days.sort((a, b) => compareDays(a.day, b.day, today))
}

export function sumItems(items: CozonacItem[]) {
  const grouped = new Map<string, CozonacItem>()
  for (const item of items) {
    const current = grouped.get(item.key)
    if (current) current.quantity += item.quantity
    else grouped.set(item.key, { ...item })
  }
  return [...grouped.values()]
}

export function productionPlan(catalog: CozonacProduct[], orders: CozonacOrder[], balances: CozonacBalance[]) {
  const productsByKey = new Map(catalog.map(product => [product.key, product]))
  const demand = new Map<string, number>()
  for (const order of orders) {
    for (const item of order.items) {
      productsByKey.set(item.key, item)
      if (needsStock(order)) demand.set(item.key, (demand.get(item.key) ?? 0) + item.quantity)
    }
  }
  for (const balance of balances) productsByKey.set(balance.key, balance)
  const lab = new Map(balances.filter(stock => stock.locationId === 'lab').map(stock => [stock.key, stock.quantity]))
  const deficits = balances.filter(stock => stock.quantity < 0 && stock.locationId !== 'lab')
  return { productsByKey, products: [...productsByKey.values()], demand, lab, deficits }
}

export function stockItems(products: CozonacProduct[], values: Record<string, string>, allowZero = false) {
  return products.flatMap(({ key, name, size }) => {
    const raw = values[key]
    const quantity = Number(raw)
    return raw?.trim() && Number.isInteger(quantity) && (allowZero ? quantity >= 0 : quantity > 0)
      ? [{ key, name, size, quantity }] : []
  })
}

export const MAX_DISPATCH_ORDERS = 100
export type Group = { id: string; locationId: string; locationName: string; orders: CozonacOrder[]; batch?: string }
export type LocationSchedule = {
  name: string
  id: string
  shifts: { group: Group; label: string }[]
  stages: Record<'done' | 'ready' | 'todo', CozonacOrder[]>
}

export function dispatchSchedule(orders: CozonacOrder[], locationId: string, today: string) {
  const groups = new Map<string, Group>()
  const days = groupOrders(orders.filter(order => !order.cancelledAt), order => order.pickupDay)
  const hoursByDay = [...days].sort(([a], [b]) => compareDays(a, b, today)).map(([day, rows]) => {
    const schedulesByLocation = new Map<string, LocationSchedule>()
    const visible = groupHours(rows, false).flatMap(hour => {
      const id = `${day}/${hour.key}`
      const byLocation = new Map<string, CozonacOrder[]>()
      for (const order of hour.orders) {
        if (locationId && order.locationId !== locationId) continue
        const key = `${order.locationId}/${order.method}`
        const rows = byLocation.get(key) ?? []
        rows.push(order)
        byLocation.set(key, rows)
      }
      if (!byLocation.size) return []
      const locations: Group[] = []
      for (const [key, rows] of byLocation) {
        const { locationId, locationName } = rows[0]
        const schedule: LocationSchedule = schedulesByLocation.get(locationId) ?? {
          id: locationId, name: locationName, shifts: [], stages: { done: [], ready: [], todo: [] },
        }
        for (const order of rows) {
          const stage = order.sentAt || order.deliveredAt ? 'done' : order.preparedAt ? 'ready' : 'todo'
          schedule.stages[stage].push(order)
        }
        const batches = Math.ceil(rows.length / MAX_DISPATCH_ORDERS)
        for (let i = 0; i < batches; i++) {
          const batch = batches > 1 ? `Lot ${i + 1}/${batches}` : undefined
          const group = { id: `${id}/${key}/${i}`, locationId, locationName, batch,
            orders: rows.slice(i * MAX_DISPATCH_ORDERS, (i + 1) * MAX_DISPATCH_ORDERS) }
          groups.set(group.id, group)
          locations.push(group)
          schedule.shifts.push({ group, label: hour.label })
        }
        schedulesByLocation.set(locationId, schedule)
      }
      locations.sort((a, b) => compareNames(a.locationName, b.locationName))
      return [{ id, label: hour.label, key: hour.key, locations, orders: locations.flatMap(group => group.orders),
        orderCount: hour.orders.length, totals: sumItems(hour.orders.flatMap(order => order.items)) }]
    })
    const orders = visible.flatMap(hour => hour.orders)
    const quantity = (rows: CozonacOrder[]) => rows.reduce((sum, order) =>
      sum + order.items.reduce((subtotal, item) => subtotal + item.quantity, 0), 0)
    const sites = [...schedulesByLocation.values()].sort((a, b) => compareNames(a.name, b.name))
    // Merge pickup and courier batches back into pickup time order within each day.
    for (const site of sites) {
      for (const stage of Object.values(site.stages)) {
        stage.sort((a, b) => (a.pickupTime || '24:00').localeCompare(b.pickupTime || '24:00') || a.number - b.number)
      }
    }
    return { day, hours: visible, sites, orderCount: orders.length, total: quantity(orders), remaining: quantity(orders.filter(needsStock)) }
  }).filter(day => day.hours.length)
  return { groups, hoursByDay }
}

export function deliveryDraft(selected: Record<string, string>, pending: FreeShipment[]) {
  const draft = new Map<string, { ids: string[]; freeShipmentIds: string[] }>()
  function destination(locationId: string) {
    const group = draft.get(locationId) ?? { ids: [], freeShipmentIds: [] }
    draft.set(locationId, group)
    return group
  }
  for (const [id, locationId] of Object.entries(selected)) destination(locationId).ids.push(id)
  const freeOnly = draft.size === 0
  for (const { id, locationId } of pending) {
    if (freeOnly || draft.has(locationId)) destination(locationId).freeShipmentIds.push(id)
  }
  return draft
}
