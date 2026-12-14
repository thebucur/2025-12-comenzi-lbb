import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { CozonacInputError, getOrdinaryDeliveries, parsePickupDay } from './cozonacOrders'
import { getBucharestTodayString } from './date'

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
  if (from && to && from > to) throw new CozonacInputError('Verifică intervalul de livrare.')
  if (location !== undefined && (typeof location !== 'string' || !location.trim() || location.includes('\0'))) {
    throw new CozonacInputError('Locație invalidă.')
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

export async function ordinarySchedule(tx: Prisma.TransactionClient, { from, to }: { from: string; to: string }, previous: string) {
  const where = deliveryWhere(from, to)
  const today = getBucharestTodayString()
  const revision = await tx.order.aggregate({ where, _count: true, _max: { updatedAt: true } })
  const version = createHash('sha256').update(JSON.stringify([from, to, today, revision])).digest('hex')
  if (version === previous) return null

  const orders = await tx.order.findMany({ where, select: {
    id: true, orderNumber: true, clientName: true, pickupDate: true, pickupTime: true,
    deliveryMethod: true, address: true, location: true, otherProducts: true,
    cakes: { orderBy: { position: 'asc' }, select: { cakeType: true, details: true } },
  } })
  // Matching a split order must not bring its out-of-range deliveries into this schedule.
  const rows = getOrdinaryDeliveries(orders, today).filter(row => row.day >= from && row.day <= to)
  return { version, rows }
}
