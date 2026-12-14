import type { Prisma } from '@prisma/client'
import { InvalidCakeDetails } from './cakeDetails'

export function parsePickupDay(value: unknown): string {
  const day = typeof value === 'string' ? value.trim() : ''
  const date = new Date(day)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day || day.startsWith('0000-')) {
    throw new InvalidCakeDetails('Alege o dată calendaristică validă.')
  }
  return day
}

const bucharestHour = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Bucharest' })

// Date-only cake exceptions are stored as YYYY-MM-DD. Root timestamps use Bucharest day boundaries.
function midnight(day: string, nextDay = false) {
  const date = new Date(day)
  if (nextDay) date.setUTCDate(date.getUTCDate() + 1)
  date.setUTCHours(-Number(bucharestHour.format(date)))
  return date
}

export function deliveryWhere(start?: unknown, end?: unknown, location?: unknown): Prisma.OrderWhereInput {
  const from = start === undefined ? undefined : parsePickupDay(start)
  const to = end === undefined ? undefined : parsePickupDay(end)
  if (from && to && from > to) throw new InvalidCakeDetails('Verifică intervalul de livrare.')
  if (location !== undefined && (typeof location !== 'string' || !location.trim() || location.includes('\0'))) {
    throw new InvalidCakeDetails('Locație invalidă.')
  }
  if (!from && !to && !location) return {}
  const root: Prisma.OrderWhereInput = {}
  const cake: Prisma.OrderCakeWhereInput[] = []
  if (from || to) {
    root.pickupDate = { ...(from && { gte: midnight(from) }), ...(to && { lt: midnight(to, true) }) }
    cake.push({ details: { path: ['delivery', 'pickupDate'], gte: from, lte: to } })
  }
  if (location) {
    root.deliveryMethod = 'ridicare'
    root.location = location.trim()
    cake.push({ details: { path: ['delivery', 'location'], equals: location.trim() } })
  }
  // A single "some" prevents matching a date on one cake and a location on a different one.
  return { OR: [root, { cakes: { some: { AND: cake } } }] }
}
