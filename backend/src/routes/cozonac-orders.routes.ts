import type { Prisma } from '@prisma/client'
import { Router, type Request, type Response } from 'express'
import prisma from '../lib/prisma'
import { isOrderAdmin as isAdmin, requireOrderAdmin } from '../middleware/order-edit-session'
import {
  cakeLinkPhone,
  COZONAC_CATALOG,
  COZONAC_LAB,
  CozonacInputError,
  getCakePhoneMatches,
  getOrdinaryDeliveries,
  parseBulkCozonacOrders,
  parseCozonacOrder,
  parseCozonacProtocol,
  parsePickupDay,
} from '../utils/cozonacOrders'

const router = Router()
const HISTORY_PAGE_SIZE = 50
type Actor = NonNullable<Request['user']>

function sendError(res: Response, error: unknown) {
  if (error instanceof CozonacInputError) return res.status(error.status).json({ error: error.message })
  console.error('Eroare la procesarea comenzilor de cozonaci:', error)
  return res.status(500).json({ error: 'Datele pentru cozonaci nu au putut fi procesate.' })
}

function queryString(value: unknown, limit: number) {
  if (value === undefined) return ''
  if (typeof value !== 'string' || value.length > limit || value.includes('\0')) {
    throw new CozonacInputError('Filtru de căutare invalid.')
  }
  return value.trim()
}

const literalSearch = (value: string) => value.replace(/[\\%_]/g, '\\$&')

function cakeScope(user: Actor, ownLocation: boolean): Prisma.OrderWhereInput {
  if (isAdmin(user)) return {}
  const creator = { createdByUsername: user.username }
  return ownLocation ? {
    OR: [creator, { deliveryMethod: 'ridicare', location: { equals: literalSearch(user.username), mode: 'insensitive' } }],
  } : creator
}

router.get('/my-orders', async (req, res) => {
  try {
    const raw = queryString(req.query.before, 10)
    const before = raw ? Number(raw) : null
    if (before !== null && (!/^\d+$/.test(raw) || before < 1 || before > 2_147_483_647)) {
      throw new CozonacInputError('Pagina de istoric este invalidă.')
    }
    const rows = await prisma.cozonacOrder.findMany({
      where: { createdById: req.user!.id, ...(before !== null && { number: { lt: before } }) },
      orderBy: { number: 'desc' },
      take: HISTORY_PAGE_SIZE + 1,
    })
    const orders = rows.slice(0, HISTORY_PAGE_SIZE)
    res.set('Cache-Control', 'no-store').json({
      orders, next: rows.length > HISTORY_PAGE_SIZE ? orders[orders.length - 1].number : null,
    })
  } catch (error) { sendError(res, error) }
})

router.get('/bootstrap', async (req, res) => {
  const user = req.user!
  const admin = isAdmin(user)
  try {
    const from = req.query.from === undefined ? undefined : parsePickupDay(req.query.from)
    const to = req.query.to === undefined ? undefined : parsePickupDay(req.query.to)
    if (from && to && from > to) throw new CozonacInputError('Data de început trebuie să fie înaintea datei de sfârșit.')

    const stores = await prisma.user.findMany({
      where: { isDeliveryLocation: true }, select: { id: true, username: true }, orderBy: { username: 'asc' },
    })
    const ownLocationId = stores.some(store => store.id === user.id) ? user.id : null
    const locations = stores.map(store => ({ id: store.id, name: store.username }))
    if (admin) locations.push(COZONAC_LAB)
    const scope = admin ? {} : { OR: [
      { createdById: user.id }, ...(ownLocationId ? [{ locationId: ownLocationId }] : []),
    ] }
    const locationScope = admin ? {} : { locationId: { in: ownLocationId ? [ownLocationId] : [] } }
    const dateScope = from || to ? { pickupDay: { gte: from, lte: to } } : undefined
    const [orders, balances, movements, dispatches, account] = await prisma.$transaction([
      prisma.cozonacOrder.findMany({
        where: admin && dateScope
          ? { OR: [dateScope, { method: 'pickup', deliveredAt: { not: null }, sentAt: null }] }
          : { ...scope, ...dateScope },
        orderBy: [{ pickupDay: 'asc' }, { pickupTime: 'asc' }, { number: 'asc' }],
      }),
      prisma.cozonacBalance.findMany({
        where: locationScope,
        orderBy: [{ locationId: 'asc' }, { name: 'asc' }, { size: 'asc' }],
      }),
      prisma.cozonacMovement.findMany({
        where: locationScope,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 500,
      }),
      prisma.cozonacDispatch.findMany({
        where: admin ? {} : { locationId: { in: [] } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 200,
      }),
      prisma.user.findUnique({ where: { id: user.id }, select: { staffNames: true } }),
    ], { isolationLevel: 'RepeatableRead' })
    res.set('Cache-Control', 'no-store').json({
      admin, ownLocationId, locations, catalog: COZONAC_CATALOG, balances, movements, dispatches,
      staffNames: Array.isArray(account?.staffNames) ? account.staffNames.filter(name => typeof name === 'string') : [],
      orders: orders.map(order => ({ ...order, outsideOwnLocation: !admin && order.locationId !== ownLocationId })),
    })
  } catch (error) {
    sendError(res, error)
  }
})

router.get('/inventory-history', requireOrderAdmin, async (req, res) => {
  try {
    const locationId = queryString(req.query.locationId, 128)
    const after = queryString(req.query.after, 128)
    if (!locationId) throw new CozonacInputError('Alege locația pentru istoric.')
    const where = { locationId, kind: { in: ['set', 'produce'] } }
    if (after && !await prisma.cozonacMovement.findFirst({ where: { ...where, id: after }, select: { id: true } })) {
      throw new CozonacInputError('Nu s-a găsit poziția în istoricul acestei locații.')
    }
    const rows = await prisma.cozonacMovement.findMany({
      where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 51,
      ...(after && { cursor: { id: after }, skip: 1 }),
    })
    const movements = rows.slice(0, 50)
    res.set('Cache-Control', 'no-store').json({ movements, next: rows.length > 50 ? movements.at(-1)?.id : null })
  } catch (error) { sendError(res, error) }
})

const cakeFields = {
  id: true, orderNumber: true, clientName: true, phoneNumber: true, pickupDate: true,
  pickupTime: true, location: true, deliveryMethod: true, address: true,
} as const

router.get('/cakes', async (req, res) => {
  const user = req.user!
  try {
    const id = queryString(req.query.id, 128)
    const phone = queryString(req.query.phone, 40)
    const name = queryString(req.query.name, 150)
    const matches: Prisma.OrderWhereInput[] = []
    if (id) {
      matches.push({ id })
    } else {
      const phoneMatches = getCakePhoneMatches(phone)
      if (phoneMatches.length) matches.push({ phoneNumber: { in: phoneMatches } })
      if (name.length >= 2) matches.push({ clientName: { contains: literalSearch(name), mode: 'insensitive' } })
      if (!matches.length && phone) throw new CozonacInputError('Introdu un număr de telefon mobil valid.')
    }
    res.set('Cache-Control', 'no-store')
    if (!matches.length) return res.json([])

    const store = !isAdmin(user) && await prisma.user.findFirst({
      where: { id: user.id, isDeliveryLocation: true }, select: { id: true },
    })
    const orders = await prisma.order.findMany({
      where: { AND: [cakeScope(user, !!store), { OR: matches }] }, select: cakeFields,
      orderBy: [{ pickupDate: 'desc' }, { orderNumber: 'desc' }], take: 20,
    })
    res.json(orders.map(order => ({ ...order, phoneNumber: cakeLinkPhone(order.phoneNumber) })))
  } catch (error) {
    sendError(res, error)
  }
})

function orderTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(async tx => {
    // Order creation and protocol updates share the lock used by stock and dispatch.
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(29384617)`
    return work(tx)
  }, { isolationLevel: 'ReadCommitted', timeout: 15_000 })
}

type NewOrder = ReturnType<typeof parseCozonacOrder>

function saveOrders(user: Actor, input: NewOrder[], bulk = false) {
  return orderTransaction(async tx => {
    const existing = await tx.cozonacOrder.findMany({ where: { requestId: { in: input.map(order => order.requestId) } } })
    const byRequest = new Map(existing.map(order => [order.requestId, order]))
    const newOrders = input.filter(order => !byRequest.has(order.requestId))
    const storeIds = [...new Set(newOrders.map(order => order.locationId).filter(id => id !== COZONAC_LAB.id))]
    const cakeIds = [...new Set(newOrders.flatMap(order => order.cakeOrderId ? [order.cakeOrderId] : []))]
    const stores = await tx.user.findMany({
      where: { isDeliveryLocation: true, id: { in: !isAdmin(user) && cakeIds.length ? [...storeIds, user.id] : storeIds } },
      select: { id: true, username: true },
    })
    const locations = new Map(stores.map(store => [store.id, store.username]))
    locations.set(COZONAC_LAB.id, COZONAC_LAB.name)
    const cakes = await tx.order.findMany({
      where: { AND: [{ id: { in: cakeIds } }, cakeScope(user, locations.has(user.id))] },
      select: { id: true, orderNumber: true },
    })
    const cakeNumbers = new Map(cakes.map(cake => [cake.id, cake.orderNumber]))

    const pending: Omit<Prisma.CozonacOrderCreateManyInput, 'number'>[] = []
    for (const [index, order] of input.entries()) {
      try {
        const replay = byRequest.get(order.requestId)
        if (replay) {
          if (replay.createdById !== user.id) throw new CozonacInputError('Identificatorul cererii este deja folosit.', 409)
          continue
        }
        const locationName = locations.get(order.locationId)
        if (!locationName) throw new CozonacInputError('Locația de ridicare nu este disponibilă.')
        const cakeOrderNumber = order.cakeOrderId ? cakeNumbers.get(order.cakeOrderId) : null
        if (cakeOrderNumber === undefined) throw new CozonacInputError('Comanda de tort selectată nu este disponibilă.')
        pending.push({ ...order, locationName, cakeOrderNumber, createdById: user.id })
      } catch (error) {
        if (bulk && error instanceof CozonacInputError) throw error.atRow(index + 1)
        throw error
      }
    }

    if (pending.length) {
      const count = pending.length
      const counter = await tx.cozonacCounter.upsert({
        where: { id: 'orders' }, create: { id: 'orders', lastNumber: count },
        update: { lastNumber: { increment: count } }, select: { lastNumber: true },
      })
      const created = await tx.cozonacOrder.createManyAndReturn({
        data: pending.map((order, index) => ({ ...order, number: counter.lastNumber - count + index + 1 })),
      })
      for (const order of created) byRequest.set(order.requestId, order)
    }
    return { status: pending.length ? 201 : 200, orders: input.map(order => byRequest.get(order.requestId)!) }
  })
}

router.post('/orders', async (req, res) => {
  try {
    const user = req.user!
    if (req.body?.protocol === true && !isAdmin(user)) {
      throw new CozonacInputError('Comenzile de protocol sunt disponibile administratorului.', 403)
    }
    const result = await saveOrders(user, [parseCozonacOrder(req.body)])
    res.status(result.status).json(result.orders[0])
  } catch (error) {
    sendError(res, error)
  }
})

router.post('/orders/bulk', requireOrderAdmin, async (req, res) => {
  try {
    const result = await saveOrders(req.user!, parseBulkCozonacOrders(req.body), true)
    res.status(result.status).json({ orders: result.orders })
  } catch (error) {
    sendError(res, error)
  }
})

router.patch('/orders/:id/protocol', requireOrderAdmin, async (req, res) => {
  try {
    const id = queryString(req.params.id, 128)
    const protocol = parseCozonacProtocol(req.body?.protocol)
    const order = await orderTransaction(async tx => {
      const existing = await tx.cozonacOrder.findUnique({ where: { id } })
      if (!existing) throw new CozonacInputError('Comanda nu a fost găsită.', 404)
      if (existing.protocol === protocol) return existing
      return tx.cozonacOrder.update({ where: { id }, data: { protocol } })
    })
    res.json(order)
  } catch (error) {
    sendError(res, error)
  }
})

router.get('/orders/:id/related', async (req, res) => {
  const user = req.user!
  try {
    const id = queryString(req.params.id, 128)
    const store = !isAdmin(user) && await prisma.user.findFirst({
      where: { id: user.id, isDeliveryLocation: true }, select: { id: true },
    })
    const scope = isAdmin(user) ? {} : { OR: [
      { createdById: user.id }, ...(store ? [{ locationId: store.id }] : []),
    ] }
    const current = await prisma.cozonacOrder.findFirst({
      where: { id, ...scope }, select: { cakeOrderId: true, cakeOrderNumber: true },
    })
    if (!current) return res.status(404).json({ error: 'Comanda nu este disponibilă.' })
    const orders = current.cakeOrderId ? await prisma.cozonacOrder.findMany({
      where: { ...scope, id: { not: id }, cakeOrderId: current.cakeOrderId },
      select: { id: true, number: true, pickupDay: true, pickupTime: true, method: true, locationName: true },
      orderBy: [{ pickupDay: 'asc' }, { pickupTime: 'asc' }, { number: 'asc' }],
    }) : []
    res.set('Cache-Control', 'no-store').json({ cakeOrderNumber: current.cakeOrderNumber, orders })
  } catch (error) { sendError(res, error) }
})

router.get('/ordinary', requireOrderAdmin, async (_req, res) => {
  try {
    const orders = await prisma.order.findMany({ select: {
      id: true, orderNumber: true, clientName: true, pickupDate: true, pickupTime: true,
      deliveryMethod: true, address: true, location: true, otherProducts: true,
      cakes: { orderBy: { position: 'asc' }, select: { cakeType: true, details: true } },
    } })
    res.set('Cache-Control', 'no-store').json(getOrdinaryDeliveries(orders))
  } catch (error) {
    sendError(res, error)
  }
})

export default router
