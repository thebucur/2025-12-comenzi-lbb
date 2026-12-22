import { type CozonacOrder, Prisma } from '@prisma/client'
import { Router, type Request, type Response } from 'express'
import prisma from '../lib/prisma'
import { cozonacRequestHash, CozonacReplayConflict, orderRequestHash } from '../utils/cozonacRequests'
import { cozonacBootstrap, cozonacPeriod } from '../utils/cozonacBootstrap'
import { ordinarySchedule } from '../utils/orderDeliveries'
import { isOrderAdmin as isAdmin, isLaboratory, requireOperator, requireOperationsView, requireLaboratory, requireOrderAdmin } from '../middleware/order-edit-session'
import {
  cakeLinkPhone,
  CozonacInputError,
  getCakePhoneMatches,
  parseBulkCozonacOrders,
  parseCozonacItems,
  parseCozonacOrder,
  parseCozonacProtocol,
} from '../utils/cozonacOrders'

const router = Router()
const HISTORY_PAGE_SIZE = 50
type Actor = NonNullable<Request['user']>

function sendError(res: Response, error: unknown) {
  if (error instanceof CozonacReplayConflict) {
    return res.status(409).json({ error: error.message, savedOrder: error.savedOrder, row: error.row })
  }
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

function cakeScope(user: Actor, ownLocation?: string): Prisma.OrderWhereInput {
  if (isAdmin(user) || isLaboratory(user)) return {}
  const creator = { createdById: user.id }
  return ownLocation ? {
    OR: [creator, { deliveryMethod: 'ridicare', location: { equals: literalSearch(ownLocation), mode: 'insensitive' } }],
  } : creator
}

function historyCursor(value: unknown) {
  const raw = queryString(value, 10)
  if (!raw) return null
  const before = Number(raw)
  if (!/^\d+$/.test(raw) || before < 1 || before > 2_147_483_647) {
    throw new CozonacInputError('Pagina de istoric este invalidă.')
  }
  return before
}

router.get('/search', async (req, res) => {
  try {
    const user = req.user!
    const q = queryString(req.query.q, 300)
    const protocol = queryString(req.query.protocol, 5)
    const before = historyCursor(req.query.before)
    if (!['', 'true', 'false'].includes(protocol) || (!q && !protocol)) {
      throw new CozonacInputError('Filtru de căutare invalid.')
    }
    const filters: Prisma.Sql[] = []
    // Same visibility as the dashboard, including orders entered for another site.
    if (!isAdmin(user) && !isLaboratory(user)) {
      filters.push(Prisma.sql`("createdById" = ${user.id} OR "locationId" IN (
        SELECT id FROM "Location" WHERE id = ${user.locationId} AND "isDeliveryLocation"
      ))`)
    }
    if (protocol) filters.push(Prisma.sql`protocol = ${protocol === 'true'}`)
    if (before) filters.push(Prisma.sql`number < ${before}`)
    const match = /^#?(\d+)c?$/i.exec(q)
    if (match) {
      const number = Number(match[1])
      if (number < 1 || number > 2_147_483_647) return res.set('Cache-Control', 'no-store').json({ orders: [], next: null })
      filters.push(Prisma.sql`number = ${number}`)
    } else if (q) {
      // Decompose both forms of Romanian ș/ş and ț/ţ. strpos treats % and _ literally.
      const accents = '[\u0300-\u036f]'
      const name = q.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      if (!name) throw new CozonacInputError('Filtru de căutare invalid.')
      filters.push(Prisma.sql`strpos(lower(regexp_replace(normalize("clientName", NFD), ${accents}, '', 'g')), ${name}) > 0`)
    }
    const rows = await prisma.$queryRaw<{ number: number }[]>`
      SELECT id, number, "locationId", "locationName", method, address, "clientName", phone,
        "pickupDay", "pickupTime", "staffName", advance, notes, protocol, "cakeOrderId", "cakeOrderNumber",
        items, "preparedAt", "sentAt", "printedAt", "sentFrom", "deliveredAt", "dispatchId", "cancelledAt", "updatedAt",
        (${isLaboratory(user)} OR (${user.role === 'STORE'} AND "createdById" = ${user.id})) AS "canEdit"
      FROM "CozonacOrder"
      WHERE ${Prisma.join(filters, ' AND ')}
      ORDER BY number DESC LIMIT ${HISTORY_PAGE_SIZE + 1}
    `
    res.set('Cache-Control', 'no-store').json({
      orders: rows.slice(0, HISTORY_PAGE_SIZE),
      next: rows.length > HISTORY_PAGE_SIZE ? rows[HISTORY_PAGE_SIZE - 1].number : null,
    })
  } catch (error) { sendError(res, error) }
})

router.get('/my-orders', requireOperator, async (req, res) => {
  try {
    const before = historyCursor(req.query.before)
    const rows = await prisma.cozonacOrder.findMany({
      where: { createdById: req.user!.id, ...(before !== null && { number: { lt: before } }) },
      select: {
        id: true, number: true, clientName: true, pickupDay: true, pickupTime: true, method: true, address: true,
        locationName: true, items: true, cakeOrderNumber: true, notes: true, deliveredAt: true, sentAt: true, preparedAt: true,
        protocol: true, cancelledAt: true, updatedAt: true,
      },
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
    const period = cozonacPeriod(req.query.from, req.query.to)
    const version = queryString(req.query.version, 64)
    const history = req.query.dispatchHistory === 'true' && isLaboratory(user)
    const result = await prisma.$transaction(tx => cozonacBootstrap(tx, user.id, admin, period, version, history),
      { isolationLevel: 'RepeatableRead' })
    res.set('Cache-Control', 'no-store')
    if (!result) return res.status(204).end()
    res.json(result)
  } catch (error) {
    sendError(res, error)
  }
})

router.get('/inventory-history', requireOperationsView, async (req, res) => {
  try {
    const locationId = queryString(req.query.locationId, 128)
    const after = queryString(req.query.after, 128)
    if (!locationId) throw new CozonacInputError('Alege locația pentru istoric.')
    const where = { locationId, kind: { in: ['set', 'produce'] } }
    if (after && !await prisma.cozonacMovement.findFirst({ where: { ...where, id: after }, select: { id: true } })) {
      throw new CozonacInputError('Nu s-a găsit poziția în istoricul acestei locații.')
    }
    const rows = await prisma.cozonacMovement.findMany({
      select: { id: true, kind: true, createdAt: true },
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

    const store = user.role === 'STORE' && user.locationId ? await prisma.location.findFirst({
      where: { id: user.locationId, isDeliveryLocation: true }, select: { id: true, name: true },
    }) : null
    const orders = await prisma.order.findMany({
      where: { AND: [cakeScope(user, store?.name), { OR: matches }] }, select: cakeFields,
      orderBy: [{ pickupDate: 'desc' }, { orderNumber: 'desc' }], take: 20,
    })
    res.json(orders.map(order => ({ ...order, phoneNumber: cakeLinkPhone(order.phoneNumber) })))
  } catch (error) {
    sendError(res, error)
  }
})

function orderTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(async tx => {
    // Order writes share the lock used by stock and dispatch.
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
    const storeIds = new Set(newOrders.map(order => order.locationId))
    const cakeIds = [...new Set(newOrders.flatMap(order => order.cakeOrderId ? [order.cakeOrderId] : []))]
    if (user.locationId && cakeIds.length) storeIds.add(user.locationId)
    const stores = await tx.location.findMany({
      where: { isDeliveryLocation: true, id: { in: [...storeIds] } }, select: { id: true, name: true },
    })
    const locations = new Map(stores.map(store => [store.id, store.name]))
    const cakes = await tx.order.findMany({
      where: { AND: [{ id: { in: cakeIds } }, cakeScope(user, user.locationId ? locations.get(user.locationId) : undefined)] },
      select: { id: true, orderNumber: true },
    })
    const cakeNumbers = new Map(cakes.map(cake => [cake.id, cake.orderNumber]))

    const pending: Omit<Prisma.CozonacOrderCreateManyInput, 'number'>[] = []
    for (const [index, order] of input.entries()) {
      try {
        const replay = byRequest.get(order.requestId)
        const requestHash = orderRequestHash(order)
        if (replay) {
          if (replay.createdById !== user.id) throw new CozonacInputError('Identificatorul cererii este deja folosit.', 409)
          if (requestHash !== (replay.requestHash ?? orderRequestHash(replay))) {
            throw new CozonacReplayConflict(replay, bulk ? index + 1 : undefined)
          }
          continue
        }
        const locationName = locations.get(order.locationId)
        if (!locationName) throw new CozonacInputError('Locația de ridicare nu este disponibilă.')
        const cakeOrderNumber = order.cakeOrderId ? cakeNumbers.get(order.cakeOrderId) : null
        if (cakeOrderNumber === undefined) throw new CozonacInputError('Comanda de tort selectată nu este disponibilă.')
        pending.push({ ...order, requestHash, locationName, cakeOrderNumber, createdById: user.id })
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

router.post('/orders', requireOperator, async (req, res) => {
  try {
    const user = req.user!
    if (req.body?.protocol === true && !isLaboratory(user)) {
      throw new CozonacInputError('Comenzile de protocol sunt disponibile laboratorului.', 403)
    }
    const result = await saveOrders(user, [parseCozonacOrder(req.body)])
    res.status(result.status).json(result.orders[0])
  } catch (error) {
    sendError(res, error)
  }
})

router.post('/orders/bulk', requireLaboratory, async (req, res) => {
  try {
    const result = await saveOrders(req.user!, parseBulkCozonacOrders(req.body), true)
    res.status(result.status).json({ orders: result.orders })
  } catch (error) {
    sendError(res, error)
  }
})

async function editableOrder(db: Pick<Prisma.TransactionClient, 'cozonacOrder'>, user: Actor, id: string) {
  const order = await db.cozonacOrder.findUnique({ where: { id } })
  if (!order || (!isLaboratory(user) && order.createdById !== user.id)) {
    throw new CozonacInputError('Comanda nu este disponibilă pentru editare.', 404)
  }
  if (order.cancelledAt) throw new CozonacInputError('Comanda este anulată.', 409)
  return order
}

function editView({ createdById, requestId, requestHash, ...order }: CozonacOrder) {
  return order
}

router.get('/orders/:id/edit', requireOperator, async (req, res) => {
  try {
    const order = await editableOrder(prisma, req.user!, queryString(req.params.id, 128))
    res.set('Cache-Control', 'no-store').json(editView(order))
  } catch (error) { sendError(res, error) }
})

router.patch('/orders/:id', requireOperator, async (req, res) => {
  const stale = 'Comanda a fost modificată între timp. Redeschide-o înainte de a salva.'
  try {
    const user = req.user!
    const id = queryString(req.params.id, 128)
    const saved = await orderTransaction(async tx => {
      const current = await editableOrder(tx, user, id)
      if (req.body?.updatedAt !== current.updatedAt.toISOString()) throw new CozonacInputError(stale, 409)
      if (!isLaboratory(user) && req.body.protocol !== undefined && req.body.protocol !== current.protocol) {
        throw new CozonacInputError('Doar laboratorul poate schimba marcajul Protocol.', 403)
      }
      // Only parsed order fields are writable. Preserve the original creation replay key and hash.
      const { requestId, ...changes } = parseCozonacOrder({ ...current, ...req.body, requestId: current.requestId })
      const moved = changes.method !== current.method || changes.locationId !== current.locationId
      const rescheduled = changes.pickupDay !== current.pickupDay || changes.pickupTime !== current.pickupTime
      const itemsChanged = cozonacRequestHash([], changes.items) !== cozonacRequestHash([], parseCozonacItems(current.items))
      const locked = current.sentAt || current.dispatchId || current.deliveredAt || current.printedAt
      if (locked && (moved || rescheduled || itemsChanged || changes.address !== current.address)) {
        throw new CozonacInputError('Produsele și datele de predare sunt blocate după expediere sau predare.', 409)
      }
      let locationName = current.locationName
      if (moved) {
        const site = await tx.location.findFirst({
          where: { id: changes.locationId, isDeliveryLocation: true }, select: { name: true },
        })
        if (!site) throw new CozonacInputError('Locația de ridicare nu este disponibilă.')
        locationName = site.name
      }
      let cakeOrderNumber = current.cakeOrderNumber
      if (changes.cakeOrderId !== current.cakeOrderId) {
        cakeOrderNumber = null
        if (changes.cakeOrderId) {
          const store = user.role === 'STORE' && user.locationId ? await tx.location.findFirst({
            where: { id: user.locationId, isDeliveryLocation: true }, select: { name: true },
          }) : null
          const cake = await tx.order.findFirst({
            where: { id: changes.cakeOrderId, ...cakeScope(user, store?.name) }, select: { orderNumber: true },
          })
          if (!cake) throw new CozonacInputError('Comanda de tort selectată nu este disponibilă.')
          cakeOrderNumber = cake.orderNumber
        }
      }
      return tx.cozonacOrder.update({
        where: { id, updatedAt: current.updatedAt },
        data: {
          ...changes, locationName, cakeOrderNumber,
          items: itemsChanged ? changes.items : undefined,
          ...(!locked && current.preparedAt && (itemsChanged || moved || rescheduled) && { preparedAt: null }),
          requestHash: current.requestHash ?? orderRequestHash(current),
        },
      })
    })
    res.json(editView(saved))
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') {
      return res.status(409).json({ error: stale })
    }
    sendError(res, error)
  }
})

router.patch('/orders/:id/protocol', requireLaboratory, async (req, res) => {
  try {
    const id = queryString(req.params.id, 128)
    const protocol = parseCozonacProtocol(req.body?.protocol)
    const order = await orderTransaction(async tx => {
      const existing = await tx.cozonacOrder.findUnique({ where: { id } })
      if (!existing) throw new CozonacInputError('Comanda nu a fost găsită.', 404)
      if (existing.cancelledAt) throw new CozonacInputError('Comanda este anulată.', 409)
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
    const store = user.role === 'STORE' && user.locationId ? await prisma.location.findFirst({
      where: { id: user.locationId, isDeliveryLocation: true }, select: { id: true, name: true },
    }) : null
    const scope = isAdmin(user) || isLaboratory(user) ? {} : { OR: [
      { createdById: user.id }, ...(store ? [{ locationId: store.id }] : []),
    ] }
    const current = await prisma.cozonacOrder.findFirst({
      where: { id, ...scope }, select: { cakeOrderId: true, cakeOrderNumber: true },
    })
    if (!current) return res.status(404).json({ error: 'Comanda nu este disponibilă.' })
    const orders = current.cakeOrderId ? await prisma.cozonacOrder.findMany({
      where: { ...scope, id: { not: id }, cakeOrderId: current.cakeOrderId, cancelledAt: null },
      select: { id: true, number: true, pickupDay: true, pickupTime: true, method: true, locationName: true, protocol: true },
      orderBy: [{ pickupDay: 'asc' }, { pickupTime: 'asc' }, { number: 'asc' }],
    }) : []
    res.set('Cache-Control', 'no-store').json({ cakeOrderNumber: current.cakeOrderNumber, orders })
  } catch (error) { sendError(res, error) }
})

router.get('/ordinary', requireOrderAdmin, async (req, res) => {
  try {
    const period = cozonacPeriod(req.query.from, req.query.to, 7)
    const version = queryString(req.query.version, 64)
    const result = await prisma.$transaction(tx => ordinarySchedule(tx, period, version), { isolationLevel: 'RepeatableRead' })
    res.set('Cache-Control', 'no-store')
    if (!result) return res.status(204).end()
    res.append('Access-Control-Expose-Headers', 'X-Delivery-Version').set('X-Delivery-Version', result.version).json(result.rows)
  } catch (error) {
    sendError(res, error)
  }
})

export default router
