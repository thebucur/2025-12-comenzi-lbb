import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { checkPhotoLimit, InvalidOrderPhoto, type PhotoKind } from './order-photo-storage'

const processKey = randomBytes(32)
const qrLifetime = 15 * 60 * 1000

export class PhotoSessionConflict extends Error {}

export function validSessionId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
}

function signature(sessionId: string, kind: PhotoKind, expiresAt: number) {
  return createHmac('sha256', process.env.ORDER_EDIT_SESSION_SECRET || processKey)
    .update(`photo-upload:${sessionId}:${kind}:${expiresAt}`).digest('base64url')
}

export function issueUploadToken(sessionId: string, kind: PhotoKind) {
  const expiresAt = Date.now() + qrLifetime
  return { expiresAt, token: `${expiresAt}.${signature(sessionId, kind, expiresAt)}` }
}

export function validUploadToken(header: string | undefined, sessionId: string, kind: PhotoKind) {
  const match = /^Upload (\d{13})\.([\w-]{43})$/.exec(header ?? '')
  if (!match || Number(match[1]) <= Date.now()) return false
  return timingSafeEqual(Buffer.from(match[2]), Buffer.from(signature(sessionId, kind, Number(match[1]))))
}

// Every mutation (including cancellation and order submission) takes this same
// PostgreSQL row lock. A phone may only use a draft already opened by its owner.
export async function lockUploadSession(
  tx: Prisma.TransactionClient,
  sessionId: string,
  ownerId: string | null,
  close?: { orderId?: string },
) {
  if (!validSessionId(sessionId)) throw new PhotoSessionConflict('Sesiunea foto este invalidă.')
  if (ownerId) {
    await tx.uploadSession.createMany({ data: { id: sessionId, ownerId }, skipDuplicates: true })
  }
  const now = new Date()
  const result = await tx.uploadSession.updateMany({
    where: { id: sessionId, ownerId: ownerId ?? { not: null }, orderId: null, closedAt: null },
    data: { updatedAt: now, ...(close && { closedAt: now, orderId: close.orderId }) },
  })
  if (!result.count) throw new PhotoSessionConflict('Sesiunea foto este închisă sau aparține altei cofetării.')
}

export async function linkSessionToOrder(
  tx: Prisma.TransactionClient,
  sessionId: string,
  orderId: string,
  ownerId: string,
  legacySharedSession = false,
) {
  if (!ownerId) throw new PhotoSessionConflict('Sesiunea foto nu are un proprietar.')
  await lockUploadSession(tx, sessionId, ownerId, { orderId })
  const cake = await tx.orderCake.findFirst({ where: { photoKey: sessionId, orderId }, select: { photoKey: true } })
  const pending = await tx.uploadPhoto.findMany({
    where: { uploadSessionId: sessionId, linkedAt: null },
    orderBy: { createdAt: 'asc' },
  })

  const totals = { model: 0, sugar: 0, other: 0 }
  for (const photo of pending) {
    const wrongProduct = cake ? photo.isOtherProducts : !legacySharedSession && !photo.isOtherProducts
    if (wrongProduct || (photo.isOtherProducts && photo.isFoaieDeZahar)) {
      throw new PhotoSessionConflict('Pozele nu corespund produsului ales.')
    }
    const kind = photo.isFoaieDeZahar ? 'sugar' : photo.isOtherProducts ? 'other' : 'model'
    try {
      checkPhotoLimit(kind, ++totals[kind])
    } catch (error) {
      if (error instanceof InvalidOrderPhoto) throw new PhotoSessionConflict(error.message)
      throw error
    }
    const linked = await tx.photo.create({
      data: {
        orderId, url: photo.url, path: photo.path,
        isFoaieDeZahar: photo.isFoaieDeZahar, isOtherProducts: photo.isOtherProducts,
        cakeKey: photo.isOtherProducts ? null : cake?.photoKey ?? null,
      },
      select: { id: true },
    })
    await tx.uploadPhoto.update({
      where: { id: photo.id },
      data: { linkedAt: new Date(), linkedPhotoId: linked.id },
    })
  }
}
