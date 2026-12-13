import { randomUUID } from 'node:crypto'
import type { OrderCake, Prisma } from '@prisma/client'
import { InvalidOrderPhoto, storeOrderPhoto } from './order-photo-storage'

export type StagedOrderPhoto = Awaited<ReturnType<typeof storeOrderPhoto>> & {
  cakeId: string | null
  isFoaieDeZahar: boolean
}

export function readPhotoRemovals(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.every(id => typeof id === 'string' && id.length > 0 && id.length <= 64)) {
    throw new InvalidOrderPhoto('Selecția de poze pentru ștergere este invalidă.')
  }
  return [...new Set(value)]
}

export async function stageOrderPhotos(files: Express.Multer.File[], cakes: Pick<OrderCake, 'id'>[], staged: StagedOrderPhoto[]) {
  for (const file of files) {
    const match = /^cake:([^:]+):(model|sugar)$/.exec(file.fieldname)
    if (file.fieldname !== 'other' && (!match || !cakes.some(cake => cake.id === match[1]))) {
      throw new InvalidOrderPhoto('Alege un tort din comandă pentru imagine.')
    }
    const isFoaieDeZahar = match?.[2] === 'sugar'
    staged.push({ ...await storeOrderPhoto(file, isFoaieDeZahar), cakeId: match?.[1] ?? null, isFoaieDeZahar })
    file.buffer = Buffer.alloc(0)
  }
}

export async function applyOrderPhotoEdits(tx: Prisma.TransactionClient, orderId: string, removeIds: string[], staged: StagedOrderPhoto[]) {
  if (removeIds.length) {
    const removed = await tx.photo.deleteMany({ where: { orderId, id: { in: removeIds } } })
    if (removed.count !== removeIds.length) throw new InvalidOrderPhoto('Una dintre pozele selectate nu mai este disponibilă în această comandă.')
  }
  if (!staged.length) return

  const cakes = await tx.orderCake.findMany({ where: { orderId } })
  for (const photo of staged) {
    const cake = cakes.find(item => item.id === photo.cakeId)
    if (photo.cakeId && !cake) throw new InvalidOrderPhoto('Tortul pentru una dintre poze nu mai este în comandă.')
    if (cake && !cake.photoKey) {
      cake.photoKey = randomUUID()
      await tx.orderCake.update({ where: { id: cake.id }, data: { photoKey: cake.photoKey } })
      if (cakes.length === 1) {
        // Keep the photos already displayed under this sole cake when it gets its first explicit key.
        await tx.photo.updateMany({ where: { orderId, cakeKey: null, isOtherProducts: false }, data: { cakeKey: cake.photoKey } })
      }
    }

    const group = { orderId, cakeKey: cake?.photoKey ?? null, isOtherProducts: !cake, isFoaieDeZahar: photo.isFoaieDeZahar }
    const limit = photo.isFoaieDeZahar ? 1 : cake ? 3 : 2
    if (await tx.photo.count({ where: group }) >= limit) {
      throw new InvalidOrderPhoto(photo.isFoaieDeZahar ? 'Șterge foaia de zahăr existentă înainte de a adăuga alta.' :
        cake ? `Poți păstra maximum 3 poze pentru tortul ${cake.position}.` : 'Poți păstra maximum 2 poze pentru alte produse.')
    }
    await tx.photo.create({ data: { ...group, url: photo.url, path: photo.path } })
  }
}
