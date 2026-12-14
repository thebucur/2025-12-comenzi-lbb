import { createHash } from 'node:crypto'
import { Request, Response } from 'express'
import prisma from '../lib/prisma'
import { linkSessionToOrder, PhotoSessionConflict } from './upload.controller'
import type { AuthRequest } from '../middleware/auth.middleware'
import { getBucharestTodayString } from '../utils/date'
import { CozonacInputError } from '../utils/cozonacOrders'
import { deliveryWhere } from '../utils/orderDeliveries'
import { InvalidCakeDetails } from '../utils/cakeDetails'
import { normalizeOrderCakes, normalizeOrderFields, requireOrderContent, validateCakeDates } from '../utils/orderValidation'

export const createOrder = async (req: Request, res: Response) => {
  try {
    const orderData = req.body
    if (!orderData || typeof orderData !== 'object' || Array.isArray(orderData)) {
      throw new InvalidCakeDetails('Datele comenzii sunt invalide.')
    }
    // Older clients send a single cake at the top level.
    const legacyCake = ![true, 'true', 1, '1'].includes(orderData.noCake) &&
      (orderData.cakeType || orderData.weight || orderData.shape || orderData.floors || orderData.customWeight)
    const cakes = normalizeOrderCakes(orderData.cakes ?? (legacyCake ? [orderData] : []))
    const fields = normalizeOrderFields(orderData, cakes)
    validateCakeDates(cakes, fields.pickupDate)
    const cakePhotoKeys = cakes.flatMap(cake => cake.photoKey ? [cake.photoKey] : [])
    if (new Set(cakePhotoKeys).size !== cakePhotoKeys.length || cakePhotoKeys.includes(orderData.uploadSessionId)) {
      return res.status(400).json({ error: 'Fiecare tort trebuie să aibă propria sesiune foto.' })
    }
    const idempotencyKey = orderData.idempotencyKey ? String(orderData.idempotencyKey).trim() : null
    const photoSessions = [...cakePhotoKeys, ...(orderData.uploadSessionId ? [String(orderData.uploadSessionId)] : [])].sort()
    const requestHash = createHash('sha256').update(JSON.stringify([fields, cakes, photoSessions])).digest('hex')
    const withPhotos = { photos: true, cakes: { orderBy: { position: 'asc' as const } } }

    const orderWithPhotos = await prisma.$transaction(async tx => {
      // Serialize order number assignment and check retries after taking the counter lock.
      await tx.orderCounter.createMany({ data: { id: 'global-counter', lastOrder: 0 }, skipDuplicates: true })
      const counter = await tx.orderCounter.update({ where: { id: 'global-counter' }, data: { lastOrder: { increment: 0 } } })
      if (idempotencyKey) {
        const existing = await tx.order.findUnique({ where: { idempotencyKey }, include: withPhotos })
        if (existing) {
          if (existing.createdById !== req.user!.id || existing.requestHash !== requestHash) {
            throw new PhotoSessionConflict('Cererea a fost deja salvată. Verifică istoricul înainte de a modifica datele.')
          }
          return existing
        }
      }

      const [orderMax, counterMax] = await Promise.all([
        tx.order.aggregate({ _max: { orderNumber: true } }),
        tx.orderCounter.aggregate({ _max: { lastOrder: true } }),
      ])
      const nextOrderNumber = Math.max(counter.lastOrder, orderMax._max.orderNumber ?? 0, counterMax._max.lastOrder ?? 0) + 1
      await tx.orderCounter.update({ where: { id: 'global-counter' }, data: { lastOrder: nextOrderNumber } })

      const createdOrder = await tx.order.create({
        data: {
          orderNumber: nextOrderNumber,
          idempotencyKey: idempotencyKey || undefined, requestHash,
          ...fields,
          createdById: req.user!.id,
          createdByUsername: req.user!.username,
          cakes: cakes.length > 0
            ? {
                create: cakes.map((c, idx) => ({
                  position: c.position ?? idx + 1,
                  cakeType: c.cakeType,
                  weight: c.weight,
                  customWeight: c.customWeight,
                  shape: c.shape,
                  floors: c.floors,
                  details: c.details,
                  photoKey: c.photoKey,
                })),
              }
            : undefined,
        },
        select: { id: true },
      })

      for (const sessionId of photoSessions) await linkSessionToOrder(tx, sessionId, createdOrder.id, req.user!.id)
      const saved = await tx.order.findUniqueOrThrow({ where: { id: createdOrder.id }, include: withPhotos })
      requireOrderContent(saved)
      return saved
    }, { maxWait: 5000, timeout: 15000 })

    res.status(201).json(orderWithPhotos)
  } catch (error: any) {
    if (error instanceof InvalidCakeDetails) return res.status(400).json({ error: error.message })
    if (error instanceof PhotoSessionConflict) return res.status(409).json({ error: error.message })
    console.error('Error creating order:', error.code ?? 'unknown')
    
    // Handle Prisma validation errors
    if (error.code === 'P2002') {
      console.error('Duplicate order number error')
      return res.status(409).json({
        error: 'Duplicate order number',
        message: 'Numărul comenzii există deja. Vă rugăm să reîncercați.',
      })
    }

    if (error.code === 'P2003') {
      console.error('Invalid foreign key error')
      return res.status(400).json({
        error: 'Invalid foreign key',
        message: 'Date invalide: referință la înregistrare inexistentă.',
      })
    }

    if (error.code === 'P2011') {
      console.error('Null constraint violation')
      return res.status(400).json({
        error: 'Null constraint violation',
        message: 'Lipsesc câmpuri obligatorii.',
      })
    }

    if (error.code === 'P2012') {
      console.error('Missing required value')
      return res.status(400).json({
        error: 'Missing required value',
        message: `Lipsește o valoare obligatorie: ${error.meta?.target?.join(', ') || 'necunoscut'}`,
      })
    }

    // Handle database connection errors
    if (error.code === 'P1001' || error.message?.includes('connect')) {
      console.error('Database connection error')
      return res.status(503).json({
        error: 'Database connection error',
        message: 'Nu s-a putut conecta la baza de date. Vă rugăm să verificați conexiunea.',
      })
    }

    res.status(500).json({ error: 'Comanda nu a putut fi salvată. Încearcă din nou.' })
  }
}

export const getOrder = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const order = await prisma.order.findUnique({
      where: { id },
      include: { photos: true, cakes: { orderBy: { position: 'asc' } } },
    })

    if (!order) {
      return res.status(404).json({ error: 'Order not found' })
    }

    res.json(order)
  } catch (error) {
    console.error('Error fetching order:', error)
    res.status(500).json({ error: 'Failed to fetch order' })
  }
}

export const listOrders = async (req: Request, res: Response) => {
  try {
    const { startDate, endDate, location } = req.query

    const where = deliveryWhere(startDate, endDate, location)

    const orders = await prisma.order.findMany({
      where,
      include: { 
        photos: {
          select: {
            id: true,
            url: true,
            path: true,
            isFoaieDeZahar: true,
            isOtherProducts: true,
            cakeKey: true,
            createdAt: true,
          },
        },
        cakes: { orderBy: { position: 'asc' } },
        pickedUpBy: {
          select: {
            id: true,
            username: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    })

    res.json(orders)
  } catch (error) {
    if (error instanceof CozonacInputError) return res.status(400).json({ error: error.message })
    console.error('Error listing orders:', error)
    res.status(500).json({ error: 'Failed to list orders' })
  }
}

export const getDeliveryLocations = async (req: Request, res: Response) => {
  try {
    const locations = await prisma.location.findMany({
      where: { isDeliveryLocation: true }, select: { id: true, name: true }, orderBy: { name: 'asc' },
    })
    res.json({
      locations: locations.map(location => location.name),
      ownLocationName: locations.find(location => location.id === req.user?.locationId)?.name ?? null,
    })
  } catch (error) {
    console.error('Error fetching delivery locations:', error)
    res.status(500).json({ error: 'Failed to fetch delivery locations' })
  }
}

export const getNextOrderNumber = async (req: Request, res: Response) => {
  try {
    // The preview is read-only. createOrder reserves the number inside its transaction.
    const [orders, counters] = await Promise.all([
      prisma.order.aggregate({ _max: { orderNumber: true } }),
      prisma.orderCounter.aggregate({ _max: { lastOrder: true } }),
    ])
    res.json({ nextOrderNumber: Math.max(orders._max.orderNumber ?? 0, counters._max.lastOrder ?? 0) + 1 })
  } catch (error) {
    console.error('Error getting next order number:', error)
    res.status(500).json({ error: 'Failed to get next order number' })
  }
}

export const getUserOrders = async (req: Request, res: Response) => {
  try {
    const cutoffDate = new Date(getBucharestTodayString())
    cutoffDate.setUTCDate(cutoffDate.getUTCDate() - 1)

    const orders = await prisma.order.findMany({
      where: {
        createdById: req.user!.id,
        ...deliveryWhere(cutoffDate.toISOString().slice(0, 10)),
      },
      include: { 
        photos: {
          select: {
            id: true,
            url: true,
            path: true,
            isFoaieDeZahar: true,
            createdAt: true,
          },
        },
        cakes: { orderBy: { position: 'asc' } },
        pickedUpBy: {
          select: {
            id: true,
            username: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    })

    res.json(orders)
  } catch (error) {
    console.error('Error fetching user orders:', error)
    res.status(500).json({ error: 'Failed to fetch user orders' })
  }
}

export const getMyStaffNames = async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthRequest
    const userId = authReq.userId
    if (!userId) {
      return res.status(401).json({ error: 'Authentication required' })
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { staffNames: true },
    })
    if (!user) {
      return res.status(404).json({ error: 'User not found' })
    }

    const staffNames = Array.isArray(user.staffNames) ? user.staffNames : (user.staffNames ? [] : [])
    res.json({ staffNames })
  } catch (error) {
    console.error('Error fetching staff names:', error)
    res.status(500).json({ error: 'Failed to fetch staff names' })
  }
}

export const updateMyStaffNames = async (req: Request, res: Response) => {
  try {
    const authReq = req as AuthRequest
    const userId = authReq.userId
    if (!userId) {
      return res.status(401).json({ error: 'Authentication required' })
    }

    const { staffNames } = req.body
    if (!Array.isArray(staffNames)) {
      return res.status(400).json({ error: 'staffNames must be an array of strings' })
    }

    const validNames = staffNames
      .filter((n: unknown) => typeof n === 'string' && (n as string).trim())
      .map((n: string) => (n as string).trim().toUpperCase())

    await prisma.user.update({
      where: { id: userId },
      data: { staffNames: validNames },
    })

    res.json({ staffNames: validNames })
  } catch (error) {
    console.error('Error updating staff names:', error)
    res.status(500).json({ error: 'Failed to update staff names' })
  }
}
