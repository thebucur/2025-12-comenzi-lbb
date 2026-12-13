import type { CozonacOrder, CozonacProduct } from './types'

type AssortmentTotal = CozonacProduct & { total: number; remaining: number }

export type CozonacScheduleHour = {
  key: string
  label: string
  orders: CozonacOrder[]
  assortments: AssortmentTotal[]
}

type CozonacScheduleDay = {
  day: string
  total: number
  remaining: number
  hours: CozonacScheduleHour[]
}

const assortmentOrder = new Intl.Collator('ro', { sensitivity: 'base' })
const compareNames = (first: string, second: string) => assortmentOrder.compare(first.trim(), second.trim())

export const cozonacOrderHour = (time: string) => time.slice(0, 2)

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

export function groupCozonacSchedule(orders: CozonacOrder[], ownLocationId: string | null | undefined, today: string): CozonacScheduleDay[] {
  const sorted = orders.map(order => ({ order, assortment: firstAssortment(order) })).sort((a, b) =>
    compareDays(a.order.pickupDay, b.order.pickupDay, today) ||
    (a.order.pickupTime || '24:00').localeCompare(b.order.pickupTime || '24:00') ||
    compareNames(a.assortment, b.assortment) ||
    a.order.number - b.order.number,
  )
  const days = new Map<string, {
    summary: CozonacScheduleDay
    hoursByKey: Map<string, { summary: CozonacScheduleHour; totals: Map<string, AssortmentTotal> }>
  }>()
  for (const { order } of sorted) {
    let day = days.get(order.pickupDay)
    if (!day) {
      day = { summary: { day: order.pickupDay, total: 0, remaining: 0, hours: [] }, hoursByKey: new Map() }
      days.set(order.pickupDay, day)
    }

    const key = cozonacOrderHour(order.pickupTime)
    let hour = day.hoursByKey.get(key)
    if (!hour) {
      hour = { summary: { key, label: cozonacHourLabel(key), orders: [], assortments: [] }, totals: new Map() }
      day.hoursByKey.set(key, hour)
      day.summary.hours.push(hour.summary)
    }
    hour.summary.orders.push(order)
    if (ownLocationId === undefined || (ownLocationId !== null && order.locationId !== ownLocationId)) continue
    for (const { key: productKey, name, size, quantity } of order.items) {
      let total = hour.totals.get(productKey)
      if (!total) {
        total = { key: productKey, name, size, total: 0, remaining: 0 }
        hour.totals.set(productKey, total)
        hour.summary.assortments.push(total)
      }
      total.total += quantity
      day.summary.total += quantity
      if (!order.sentAt) {
        total.remaining += quantity
        day.summary.remaining += quantity
      }
    }
  }
  return [...days.values()].map(({ summary }) => {
    for (const hour of summary.hours) hour.assortments.sort((a, b) => compareNames(a.name, b.name))
    return summary
  })
}
