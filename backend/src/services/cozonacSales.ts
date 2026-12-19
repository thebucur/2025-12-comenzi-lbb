import type { Prisma } from '@prisma/client'
import type { CozonacItem } from '../utils/cozonacOrders'

// Replay quick corrections against the latest sale of each product. A physical
// count starts a new soldSinceSet window but does not erase older sales.
// Earlier sales cannot absorb an undo before a newer sale, so start at the
// oldest sale on the requested page, even when the location has years of data.
export async function saleLedger(tx: Prisma.TransactionClient, locationId: string, since: number) {
  const movements = await tx.cozonacMovement.findMany({
    where: { locationId, sequence: { gte: since }, kind: { in: ['sell', 'set', 'count', 'undo', 'cancel-sale'] } },
    orderBy: { sequence: 'asc' },
    select: { id: true, actorId: true, actorName: true, sequence: true, kind: true, createdAt: true, items: true, saleId: true },
  })
  type Sale = {
    id: string; createdAt: Date; sequence: number; actor: string; items: CozonacItem[]
    remaining: CozonacItem[]; correctedAt?: Date; correctedBy?: string
  }
  const sales = new Map<string, Sale>()
  const lastCount = new Map<string, number>()
  const stacks = new Map<string, { sale: Sale; line: CozonacItem }[]>()
  for (const movement of movements) {
    const { id, kind, createdAt, sequence, saleId } = movement
    const actor = movement.actorName ?? movement.actorId
    const items = movement.items as unknown as CozonacItem[]
    if (kind === 'sell') {
      const sale = { id, actor, createdAt, sequence, items, remaining: items.map(item => ({ ...item })) }
      sales.set(id, sale)
      for (const line of sale.remaining) {
        const stack = stacks.get(line.key) ?? []
        stack.push({ sale, line })
        stacks.set(line.key, stack)
      }
    } else if (kind === 'cancel-sale') {
      const sale = saleId && sales.get(saleId)
      if (sale) {
        for (const line of sale.remaining) line.quantity = 0
        sale.correctedAt = createdAt
        sale.correctedBy = actor
      }
    } else if (kind === 'undo') {
      for (const item of items) {
        let units = item.quantity
        const stack = stacks.get(item.key)
        while (units && stack?.length) {
          const { sale, line } = stack[stack.length - 1]
          const returned = Math.min(units, line.quantity)
          if (returned) {
            line.quantity -= returned
            units -= returned
            sale.correctedAt = createdAt
            sale.correctedBy = actor
          }
          if (!line.quantity) stack.pop()
        }
      }
    } else {
      for (const item of items) {
        stacks.delete(item.key)
        lastCount.set(item.key, sequence)
      }
    }
  }
  for (const sale of sales.values()) sale.remaining = sale.remaining.filter(line => line.quantity > 0)
  return { sales, lastCount }
}
