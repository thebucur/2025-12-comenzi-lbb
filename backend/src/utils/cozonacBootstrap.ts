import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { COZONAC_CATALOG, COZONAC_LAB, CozonacInputError, parsePickupDay } from './cozonacOrders'

const bucharest = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Bucharest' })

export function cozonacPeriod(start: unknown, end: unknown) {
  const from = start === undefined ? bucharest.format(new Date()) : parsePickupDay(start)
  const lastDay = new Date(from)
  lastDay.setUTCDate(lastDay.getUTCDate() + 6)
  const to = end === undefined ? lastDay.toISOString().slice(0, 10) : parsePickupDay(end)
  if (from > to) throw new CozonacInputError('Data de început trebuie să fie înaintea datei de sfârșit.')
  return { from, to }
}

export function pendingFreeShipments(tx: Prisma.TransactionClient, locationId?: string) {
  return tx.cozonacDispatch.findMany({
    where: { locationId, freeSheetId: null, AND: [
      { snapshot: { path: ['type'], equals: 'shipment' } },
      { snapshot: { path: ['freeItems'], not: [] } },
    ] },
    select: { id: true, locationId: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
}

export async function cozonacBootstrap(tx: Prisma.TransactionClient, userId: string, admin: boolean,
  period: ReturnType<typeof cozonacPeriod>, previous: string) {
  const stores = await tx.user.findMany({
    where: { isDeliveryLocation: true }, select: { id: true, username: true }, orderBy: { username: 'asc' },
  })
  const ownLocationId = stores.some(store => store.id === userId) ? userId : null
  const locations = stores.map(store => ({ id: store.id, name: store.username }))
  if (admin) locations.push(COZONAC_LAB)
  const account = await tx.user.findUnique({ where: { id: userId }, select: { staffNames: true } })
  const staffNames = Array.isArray(account?.staffNames) ? account.staffNames.filter(name => typeof name === 'string') : []
  const dateScope = { pickupDay: { gte: period.from, lte: period.to } }
  // Keep pickups awaiting replenishment visible even when the handover predates the schedule.
  const orderScope = admin
    ? { OR: [dateScope, { method: 'pickup', deliveredAt: { not: null }, sentAt: null }] }
    : { ...dateScope, OR: [{ createdById: userId }, ...(ownLocationId ? [{ locationId: ownLocationId }] : [])] }
  const locationScope = admin ? {} : { locationId: { in: ownLocationId ? [ownLocationId] : [] } }
  const freeShipments = admin ? await pendingFreeShipments(tx) : []
  const revision = { _count: true, _max: { updatedAt: true } } as const
  const ordersVersion = await tx.cozonacOrder.aggregate({ where: orderScope, ...revision })
  const stockVersion = await tx.cozonacBalance.aggregate({ where: locationScope, ...revision })
  const base = { admin, ownLocationId, locations, catalog: COZONAC_CATALOG, staffNames, freeShipments }
  const version = createHash('sha256').update(JSON.stringify([userId, period, base, ordersVersion, stockVersion])).digest('hex')
  if (previous === version) return null

  const orders = await tx.cozonacOrder.findMany({
    where: orderScope,
    select: {
      id: true, number: true, locationId: true, locationName: true, method: true, address: true,
      clientName: true, phone: true, pickupDay: true, pickupTime: true, staffName: true, advance: true,
      notes: true, protocol: true, cakeOrderId: true, cakeOrderNumber: true, items: true, preparedAt: true,
      sentAt: true, printedAt: true, sentFrom: true, deliveredAt: true, dispatchId: true,
    },
    orderBy: [{ pickupDay: 'asc' }, { pickupTime: 'asc' }, { number: 'asc' }],
  })
  const balances = await tx.cozonacBalance.findMany({
    where: locationScope, orderBy: [{ locationId: 'asc' }, { name: 'asc' }, { size: 'asc' }],
  })
  return { ...base, version, orders, balances }
}
