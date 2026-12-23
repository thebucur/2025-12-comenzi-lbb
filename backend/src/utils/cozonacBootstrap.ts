import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { COZONAC_CATALOG, COZONAC_LAB, CozonacInputError, parsePickupDay, type CozonacItem } from './cozonacOrders'

const bucharest = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Bucharest' })
const HISTORY_DAYS = 15

export function cozonacPeriod(start: unknown, end: unknown, defaultDays = 15) {
  const from = start === undefined ? bucharest.format(new Date()) : parsePickupDay(start)
  const lastDay = new Date(from)
  lastDay.setUTCDate(lastDay.getUTCDate() + defaultDays - 1)
  const to = end === undefined ? lastDay.toISOString().slice(0, 10) : parsePickupDay(end)
  if (from > to) throw new CozonacInputError('Data de început trebuie să fie înaintea datei de sfârșit.')
  return { from, to }
}

export async function pendingFreeShipments(tx: Prisma.TransactionClient, locationId?: string) {
  const rows = await tx.cozonacDispatch.findMany({
    where: { locationId, freeSheetId: null, freeCancelledAt: null, AND: [
      { snapshot: { path: ['type'], equals: 'shipment' } },
      { snapshot: { path: ['freeItems'], not: [] } },
    ] },
    select: { id: true, locationId: true, snapshot: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  // Mixed shipments also contain customer details. Only send the free products to the editor.
  return rows.map(({ id, locationId, snapshot }) => ({
    id, locationId, items: (snapshot as unknown as { freeItems: CozonacItem[] }).freeItems,
  }))
}

export async function cozonacBootstrap(tx: Prisma.TransactionClient, userId: string, admin: boolean,
  period: ReturnType<typeof cozonacPeriod>, previous: string, dispatchHistory = false) {
  const account = await tx.user.findUnique({
    where: { id: userId }, select: { role: true, locationId: true, staffNames: true },
  })
  if (!account || admin !== (account.role === 'ADMIN')) throw new CozonacInputError('Cont indisponibil.', 403)
  const { role } = account
  const globalView = admin || (role === 'LABORATORY' && account.locationId === COZONAC_LAB.id)
  const locations = await tx.location.findMany({
    where: { isDeliveryLocation: true }, select: { id: true, name: true }, orderBy: { name: 'asc' },
  })
  const ownLocationId = locations.some(site => site.id === account.locationId) ? account.locationId : null
  const staffNames = Array.isArray(account.staffNames) ? account.staffNames.filter(name => typeof name === 'string') : []
  const dateScope = { pickupDay: { gte: period.from, lte: period.to } }
  const history = dispatchHistory && globalView && !admin
  const dispatchScope = { cancelledAt: null }
  let nextDay: string | null = null
  if (history) {
    // Extend the window by 15 whole dispatch days, skipping gaps between seasons.
    const dates = await tx.cozonacOrder.groupBy({
      by: ['pickupDay'], orderBy: { pickupDay: 'desc' }, take: HISTORY_DAYS + 1,
      where: { pickupDay: { lte: period.from }, ...dispatchScope },
    })
    nextDay = dates.length > HISTORY_DAYS ? dates.pop()!.pickupDay : null
    dateScope.pickupDay.gte = dates[dates.length - 1]?.pickupDay ?? period.from
  }
  // Only a shop handover from shelf stock creates a pending replenishment.
  const orderScope = history ? { ...dateScope, ...dispatchScope } : globalView
    ? { OR: [dateScope, { method: 'pickup', locationId: { not: COZONAC_LAB.id }, deliveredAt: { not: null }, sentAt: null }] }
    : { ...dateScope, OR: [{ createdById: userId }, ...(ownLocationId ? [{ locationId: ownLocationId }] : [])] }
  const locationScope = globalView ? {} : { locationId: { in: ownLocationId ? [ownLocationId] : [] } }
  const freeShipments = globalView ? await pendingFreeShipments(tx) : []
  const stockAlerts = globalView && !admin && !history ? await tx.cozonacMovement.findMany({
    where: { kind: 'count', difference: { not: 0 }, closedAt: null },
    select: { id: true, locationId: true, items: true, difference: true, createdAt: true },
    orderBy: { sequence: 'desc' },
  }) : undefined
  const revision = { _count: true, _max: { updatedAt: true } } as const
  const ordersVersion = await tx.cozonacOrder.aggregate({ where: orderScope, ...revision })
  const stockVersion = await tx.cozonacBalance.aggregate({ where: locationScope, ...revision })
  const printed = new Set(globalView && !admin ? (await tx.cozonacPrintReceipt.findMany({
    where: { order: orderScope }, select: { orderId: true }, distinct: ['orderId'], orderBy: { orderId: 'asc' },
  })).map(receipt => receipt.orderId) : [])
  const base = { admin, role, ownLocationId, locations, catalog: COZONAC_CATALOG, staffNames, freeShipments,
    stockAlerts, ...(history && { nextDay }) }
  const version = createHash('sha256').update(JSON.stringify([userId, period, base, ordersVersion, stockVersion, [...printed]])).digest('hex')
  if (previous === version) return null

  const rows = await tx.cozonacOrder.findMany({
    where: orderScope,
    select: {
      id: true, number: true, createdById: true, locationId: true, locationName: true, method: true, address: true,
      clientName: true, phone: true, pickupDay: true, pickupTime: true, staffName: true, advance: true,
      notes: true, protocol: true, cakeOrderId: true, cakeOrderNumber: true, items: true, preparedAt: true,
      sentAt: true, printedAt: true, sentFrom: true, deliveredAt: true, dispatchId: true,
      cancelledAt: true, updatedAt: true,
    },
    orderBy: [{ pickupDay: 'asc' }, { pickupTime: 'asc' }, { number: 'asc' }],
  })
  const orders = rows.map(({ createdById, ...order }) => ({
    ...order, sentToPrint: printed.has(order.id), canEdit: !admin && (globalView || createdById === userId),
  }))
  const balances = await tx.cozonacBalance.findMany({
    where: locationScope, orderBy: [{ locationId: 'asc' }, { name: 'asc' }, { size: 'asc' }],
  })
  return { ...base, version, orders: orders.filter(row => !row.cancelledAt),
    cancelledOrders: orders.filter(row => row.cancelledAt), balances }
}
