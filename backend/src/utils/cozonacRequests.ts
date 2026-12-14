import { createHash } from 'node:crypto'
import type { CozonacOrder } from '@prisma/client'
import type { CozonacItem, parseCozonacOrder } from './cozonacOrders'

// Item order and spelling do not affect stock. The normalized key includes size for custom products.
export function cozonacRequestHash(fields: unknown[], items: CozonacItem[]) {
  const quantities = items.map(({ key, quantity }) => [key, quantity] as const)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  return createHash('sha256').update(JSON.stringify([fields, quantities])).digest('hex')
}

export function orderRequestHash(order: ReturnType<typeof parseCozonacOrder> | CozonacOrder) {
  return cozonacRequestHash([
    order.locationId, order.method, order.address, order.clientName, order.phone, order.pickupDay,
    order.pickupTime, order.staffName, order.advance, order.notes, order.cakeOrderId, order.protocol,
  ], order.items as CozonacItem[])
}

export class CozonacReplayConflict extends Error {
  constructor(readonly savedOrder: CozonacOrder, readonly row?: number) {
    super(`${row ? 'Rândul ' + row + ' · ' : ''}Comanda #${savedOrder.number}C a fost deja salvată cu alte date. Modificările nu s-au aplicat.`)
  }
}
