import type { CozonacDispatch, CozonacOrder, Prisma } from '@prisma/client'
import { Router, type Request, type RequestHandler } from 'express'
import prisma from '../lib/prisma'
import { isLaboratory, requireOperationsView } from '../middleware/order-edit-session'
import { COZONAC_LAB, CozonacInputError, parseCozonacItems, type CozonacItem } from '../utils/cozonacOrders'
import { CozonacOperationError, deriveCozonacBalance, type StockChange } from '../utils/cozonacStock'
import { cozonacRequestHash } from '../utils/cozonacRequests'
import { saleLedger } from '../services/cozonacSales'

const router = Router()
const MAX_ORDERS_PER_DISPATCH = 100
const MAX_ORDERS_PER_HANDOVER = 1_000

type Actor = NonNullable<Request['user']>
type DispatchType = 'shipment' | 'local'

function operation(handler: (req: Request, actor: Actor) => Promise<object>): RequestHandler {
  return async (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!req.user) return res.status(401).json({ error: 'Autentifică-te din nou.' })
    try {
      if (req.method !== 'GET' && req.user.role === 'ADMIN') {
        throw new CozonacOperationError(403, 'Administratorul are doar acces de consultare.')
      }
      res.json(await handler(req, req.user))
    } catch (error) {
      if (error instanceof CozonacOperationError) return res.status(error.status).json({ error: error.message })
      if (error instanceof CozonacInputError) return res.status(400).json({ error: error.message })
      next(error)
    }
  }
}

function laboratoryOnly(actor: Actor) {
  if (!isLaboratory(actor)) throw new CozonacOperationError(403, 'Operațiunea este rezervată laboratorului.')
}

function readIdentifier(value: unknown, label: string) {
  if (typeof value !== 'string' || value.length > 128 || value.includes('\0') || !value.trim() || value !== value.trim()) {
    throw new CozonacOperationError(400, `${label} este invalid.`)
  }
  return value
}

function readOrderIds(value: unknown, { allowEmpty = false, limit = MAX_ORDERS_PER_DISPATCH } = {}) {
  if (allowEmpty && value === undefined) return []
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0) || value.length > limit) {
    throw new CozonacOperationError(400, 'Verifică lista de comenzi selectate.')
  }
  const ids = value.map(id => readIdentifier(id, 'ID-ul comenzii'))
  if (new Set(ids).size !== ids.length) throw new CozonacOperationError(400, 'Aceeași comandă este selectată de mai multe ori.')
  return ids
}

async function transaction<T>(handler: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(async tx => {
    // Shared with the cozonac order router so transfers and fulfillment see the same order state.
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(29384617)`
    return handler(tx)
  }, { maxWait: 5_000, timeout: 15_000 })
}

async function locationName(tx: Prisma.TransactionClient, locationId: string, sale = false) {
  const site = await tx.location.findFirst({
    where: { id: locationId, isDeliveryLocation: true }, select: { name: true, canSell: true },
  })
  if (!site) throw new CozonacOperationError(404, 'Locația selectată nu a fost găsită.')
  if (sale && !site.canSell) throw new CozonacOperationError(403, 'Vânzarea la liber nu este permisă aici.')
  return site.name
}

async function findOrders(tx: Prisma.TransactionClient, ids: string[]) {
  const orders = await tx.cozonacOrder.findMany({ where: { id: { in: ids }, cancelledAt: null }, orderBy: { number: 'asc' } })
  if (orders.length !== ids.length) throw new CozonacOperationError(404, 'Cel puțin o comandă selectată nu a fost găsită.')
  return orders
}

function groupedItems(lines: CozonacItem[]) {
  const sums = new Map<string, CozonacItem>()
  for (const line of lines) {
    const current = sums.get(line.key)
    if (current) current.quantity += line.quantity
    else sums.set(line.key, { ...line })
  }
  return [...sums.values()]
}

async function updateBalances(tx: Prisma.TransactionClient, locationId: string, lines: CozonacItem[], change: StockChange, actor: Actor,
  { request, confirmedDeficits, expected, saleId, resetKeys }: {
    expected?: number
    saleId?: string
    resetKeys?: Set<string>
    request?: { requestId: string; requestHash: string }
    confirmedDeficits?: Record<string, number>
  } = {}) {
  const items = groupedItems(lines)
  if (!items.length) return []
  const existing = new Map((await tx.cozonacBalance.findMany({
    where: { locationId, key: { in: items.map(item => item.key) } },
  })).map(balance => [balance.key, balance]))
  const before = existing.get(items[0].key)?.quantity ?? 0
  if (change === 'count' && expected !== before) {
    throw new CozonacOperationError(409, 'Stocul s-a schimbat. Verifică diferența și confirmă din nou.')
  }
  const changes = items.map(item => ({
    item,
    newBalance: deriveCozonacBalance(existing.get(item.key) ?? { quantity: 0, soldSinceSet: 0 },
      change === 'cancel-sale' && !resetKeys?.has(item.key) ? 'undo' : change, item.quantity, item.name),
  }))
  if (locationId === COZONAC_LAB.id) {
    for (const { item, newBalance } of changes) {
      if (newBalance.quantity >= 0) continue
      // Restocking and reversals can reduce an existing deficit in several steps.
      if (change !== 'dispatch-free' && newBalance.quantity < (existing.get(item.key)?.quantity ?? 0)) {
        throw new CozonacOperationError(409, 'Stoc insuficient în laborator.')
      }
      if (change === 'dispatch-free' && confirmedDeficits && confirmedDeficits[item.key] !== newBalance.quantity) {
        throw new CozonacOperationError(409, `Stocul s-a schimbat. Soldul pentru ${item.name} ar fi ${newBalance.quantity} buc. Verifică lotul și confirmă din nou.`)
      }
    }
  }
  const balances = []
  for (const { item, newBalance } of changes) {
    balances.push(await tx.cozonacBalance.upsert({
      where: { locationId_key: { locationId, key: item.key } },
      create: { locationId, key: item.key, name: item.name, size: item.size, ...newBalance },
      update: newBalance,
    }))
  }
  await tx.cozonacMovement.create({ data: {
    locationId, kind: change === 'dispatch-free' ? 'dispatch' : change, actorId: actor.id, items,
    actorName: actor.username, saleId,
    ...(change === 'count' && { difference: items[0].quantity - before }),
    ...(request && { ...request, result: balances.map(row => ({ ...row, updatedAt: row.updatedAt.toISOString() })) }),
  } })
  return balances
}

function snapshotOrder(order: CozonacOrder, items: CozonacItem[]) {
  const { id, number, method, locationId, locationName, address, clientName, phone, pickupDay, pickupTime, notes, cakeOrderId, cakeOrderNumber } = order
  return { id, number, method, locationId, locationName, address, clientName, phone, pickupDay, pickupTime, notes, cakeOrderId, cakeOrderNumber, items,
    ...(method === 'pickup' && locationId !== COZONAC_LAB.id && order.deliveredAt ? { replenishesFreeStock: true } : {}),
  }
}

function sameDispatch(dispatch: CozonacDispatch, actor: Actor, locationId: string, kind: DispatchType, requestedIds: string[], freeItems: CozonacItem[]) {
  const snapshot = dispatch.snapshot as { type: DispatchType; orders: Array<{ id: string }>; freeItems: CozonacItem[] }
  const sameIds = JSON.stringify(snapshot.orders.map(order => order.id).sort()) === JSON.stringify([...requestedIds].sort())
  const quantities = (items: CozonacItem[]) => JSON.stringify(items.map(item => [item.key, item.quantity] as const).sort(([first], [second]) => first.localeCompare(second)))
  return dispatch.createdById === actor.id && dispatch.locationId === locationId && snapshot.type === kind && sameIds && quantities(snapshot.freeItems) === quantities(freeItems)
}

router.post('/prepared', operation(async (req, actor) => {
  laboratoryOnly(actor)
  const ids = readOrderIds(req.body?.ids)
  const prepared = req.body?.prepared === undefined ? true : req.body.prepared
  if (typeof prepared !== 'boolean') throw new CozonacOperationError(400, 'Alege starea de pregătire a comenzilor.')
  return transaction(async tx => {
    const orders = await findOrders(tx, ids)
    if (orders.some(order => order.sentAt || (order.locationId === COZONAC_LAB.id && order.deliveredAt))) throw new CozonacOperationError(409, 'Comenzile finalizate nu pot schimba starea de pregătire.')
    await tx.cozonacOrder.updateMany({
      where: { id: { in: ids }, sentAt: null, preparedAt: prepared ? null : { not: null } },
      data: { preparedAt: prepared ? new Date() : null },
    })
    return { orders: await findOrders(tx, ids) }
  })
}))

function dispatchHandler(type: DispatchType) {
  return operation(async (req, actor) => {
    laboratoryOnly(actor)
    const locationId = readIdentifier(req.body?.locationId, 'ID-ul locației')
    const requestId = readIdentifier(req.body?.requestId, 'ID-ul cererii')
    const ids = readOrderIds(req.body?.ids, { allowEmpty: type === 'shipment' })
    const freeItems = parseCozonacItems(req.body?.freeItems ?? [], { allowEmpty: true })
    if (!ids.length && !freeItems.length) throw new CozonacOperationError(400, 'Selectează comenzi sau adaugă produse pentru stocul liber.')
    if (type === 'local' && freeItems.length) throw new CozonacOperationError(400, 'Alege doar comenzi pentru alocarea din stocul local.')
    const labPickup = locationId === COZONAC_LAB.id && type === 'local'
    if (locationId === COZONAC_LAB.id && freeItems.length > 0) {
      throw new CozonacOperationError(400, 'Pentru curier se pot trimite doar comenzi cu livrare.')
    }
    return transaction(async tx => {
      const existing = await tx.cozonacDispatch.findUnique({ where: { requestId } })
      if (existing) {
        if (!sameDispatch(existing, actor, locationId, type, ids, freeItems)) {
          throw new CozonacOperationError(409, 'Identificatorul a fost folosit pentru o altă operațiune.')
        }
        return existing
      }

      const destination = await locationName(tx, locationId)
      const orders = await findOrders(tx, ids)
      const method = locationId === COZONAC_LAB.id && !labPickup ? 'delivery' : 'pickup'
      if (orders.some(order => order.locationId !== locationId || order.method !== method)) {
        throw new CozonacOperationError(409, 'Toate comenzile selectate trebuie să aibă aceeași destinație.')
      }
      if (orders.some(order => order.sentAt)) throw new CozonacOperationError(409, 'Cel puțin o comandă selectată a fost deja trimisă.')
      if (req.body.pendingOnly === true && orders.some(order => order.deliveredAt)) {
        throw new CozonacOperationError(409, 'O comandă a fost deja predată. Verifică lista actualizată.')
      }
      if (req.body.pendingOnly === false && orders.some(order => !order.deliveredAt)) {
        throw new CozonacOperationError(409, 'Predarea a fost anulată. Verifică lista actualizată.')
      }
      if (labPickup && orders.some(order => !order.deliveredAt)) {
        throw new CozonacOperationError(400, 'O ridicare din laborator poate fi marcată ca trimisă numai după predare.')
      }
      if (type === 'local' && !labPickup && orders.some(order => order.deliveredAt)) {
        throw new CozonacOperationError(409, 'Comenzile deja predate au consumat stoc local. Selectează-le pentru expediere din laborator.')
      }

      const snapshotOrders = orders.map(order => snapshotOrder(order, parseCozonacItems(order.items)))
      const reservedItems = snapshotOrders.flatMap(order => order.items)
      if (type === 'shipment') {
        const change = ids.length ? 'dispatch' : 'dispatch-free'
        await updateBalances(tx, COZONAC_LAB.id, [...reservedItems, ...freeItems], change, actor, {
          confirmedDeficits: req.body.confirmedDeficits,
        })
        const replenishment = snapshotOrders.filter(order => order.replenishesFreeStock).flatMap(order => order.items)
        await updateBalances(tx, locationId, [...freeItems, ...replenishment], 'receive', actor)
      } else if (!labPickup) {
        // A lab pickup already debited this same stock at handover.
        await updateBalances(tx, locationId, reservedItems, 'allocate', actor)
      }

      const dispatch = await tx.cozonacDispatch.create({ data: {
        locationId,
        locationName: destination,
        createdById: actor.id,
        requestId,
        snapshot: { orders: snapshotOrders, freeItems, type },
      } })

      const sentAt = new Date()
      if (type === 'local' && !labPickup) {
        await tx.cozonacOrder.updateMany({ where: { id: { in: ids }, preparedAt: null }, data: { preparedAt: sentAt } })
      }
      await tx.cozonacOrder.updateMany({
        where: { id: { in: ids } },
        data: { sentAt, sentFrom: type === 'local' ? 'local' : 'lab', dispatchId: dispatch.id, printedAt: null },
      })
      return dispatch
    })
  })
}

router.post('/dispatch', dispatchHandler('shipment'))
router.post('/allocate', dispatchHandler('local'))

router.post('/unship', operation(async (req, actor) => {
  laboratoryOnly(actor)
  const ids = readOrderIds(req.body?.ids)
  return transaction(async tx => {
    const orders = await findOrders(tx, ids)
    const sentOrders = orders.filter(order => order.sentAt)
    if (!sentOrders.length) return { orders }
    if (req.body.dispatchId !== undefined && sentOrders.some(order =>
      order.dispatchId !== req.body.dispatchId || (order.deliveredAt?.toISOString() ?? null) !== req.body.deliveredAt)) {
      throw new CozonacOperationError(409, 'Expedierea sau predarea s-a schimbat. Verifică din nou comanda.')
    }

    const changes = new Map<StockChange, Map<string, CozonacItem[]>>()
    const adjust = (kind: StockChange, locationId: string, items: CozonacItem[]) => {
      const byLocation = changes.get(kind) ?? new Map<string, CozonacItem[]>()
      const lines = byLocation.get(locationId) ?? []
      lines.push(...items)
      byLocation.set(locationId, lines)
      changes.set(kind, byLocation)
    }
    for (const order of sentOrders) {
      if (order.sentFrom === 'lab') {
        const items = parseCozonacItems(order.items)
        adjust('unship-lab-return', COZONAC_LAB.id, items)
        // A delivered pickup remains a handover from free stock after reversal.
        if (order.method === 'pickup' && order.deliveredAt) adjust('unship-store-debit', order.locationId, items)
      } else if (order.sentFrom === 'local' && order.method === 'pickup') {
        if (!order.deliveredAt) adjust('unship-local-release', order.locationId, parseCozonacItems(order.items))
      } else {
        throw new CozonacOperationError(409, `Originea expedierii pentru comanda #${order.number}C nu este disponibilă.`)
      }
    }

    for (const [kind, byLocation] of changes) {
      for (const [locationId, items] of byLocation) await updateBalances(tx, locationId, items, kind, actor)
    }
    const updated = await tx.cozonacOrder.updateMany({
      where: { id: { in: sentOrders.map(order => order.id) }, sentAt: { not: null } },
      data: { sentAt: null, sentFrom: null, dispatchId: null, printedAt: null },
    })
    if (updated.count !== sentOrders.length) {
      throw new CozonacOperationError(409, 'Starea comenzilor s-a schimbat. Actualizează lista și încearcă din nou.')
    }
    return { orders: await findOrders(tx, ids) }
  })
}))

function handoverScope(actor: Actor) {
  if (!isLaboratory(actor) && (actor.role !== 'STORE' || !actor.locationId || actor.locationId === COZONAC_LAB.id)) {
    throw new CozonacOperationError(403, 'Contul nu poate preda comenzile acestei locații.')
  }
  return isLaboratory(actor) ? {} : { locationId: actor.locationId!, method: 'pickup' }
}

async function deliverOrders(tx: Prisma.TransactionClient, ids: string[], actor: Actor, labPickupOnly = false) {
  const scope = handoverScope(actor)
  const where = { ...scope, id: { in: ids }, cancelledAt: null }
  const query = { where, orderBy: { number: 'asc' } } as const
  const orders = await tx.cozonacOrder.findMany(query)
  if (orders.length !== ids.length) {
    throw new CozonacOperationError(404, ids.length === 1 ? 'Comanda nu a fost găsită.' : 'Cel puțin o comandă selectată nu a fost găsită.')
  }

  const [first] = orders
  if (labPickupOnly && (first.locationId !== COZONAC_LAB.id || first.method !== 'pickup')) {
    throw new CozonacOperationError(409, 'Comanda nu mai este pentru ridicare din laborator. Verifică destinația.')
  }
  const hour = first.pickupTime.slice(0, 2)
  if (orders.some(order => order.locationId !== first.locationId || order.method !== first.method
    || order.pickupDay !== first.pickupDay || order.pickupTime.slice(0, 2) !== hour)) {
    throw new CozonacOperationError(409, 'Alege comenzi din aceeași locație, zi și oră.')
  }
  const pending = orders.filter(order => !order.deliveredAt)
  if (!pending.length) return orders
  // Courier stock is debited by dispatch, regardless of when handover is confirmed.
  if (first.method === 'pickup') {
    const fromFreeStock = pending.filter(order => !order.sentAt).flatMap(order => parseCozonacItems(order.items))
    await updateBalances(tx, first.locationId, fromFreeStock, 'handover', actor)
  }

  const updated = await tx.cozonacOrder.updateMany({
    where: { ...scope, id: { in: pending.map(order => order.id) }, deliveredAt: null },
    data: { deliveredAt: new Date() },
  })
  if (updated.count !== pending.length) {
    throw new CozonacOperationError(409, 'Starea comenzilor s-a schimbat. Actualizează lista și încearcă din nou.')
  }
  return tx.cozonacOrder.findMany(query)
}

router.post('/deliver', operation(async (req, actor) => {
  const id = readIdentifier(req.body?.id, 'ID-ul comenzii')
  const [order] = await transaction(tx => deliverOrders(tx, [id], actor, req.body.labPickupOnly === true))
  return order
}))

router.post('/undeliver', operation(async (req, actor) => {
  const id = readIdentifier(req.body?.id, 'ID-ul comenzii')
  const scope = handoverScope(actor)
  return transaction(async tx => {
    const order = await tx.cozonacOrder.findFirst({ where: { ...scope, id, cancelledAt: null } })
    if (!order) throw new CozonacOperationError(404, 'Comanda nu a fost găsită.')
    if (!order.deliveredAt) return order
    if (req.body.deliveredAt !== undefined && req.body.deliveredAt !== order.deliveredAt.toISOString()) {
      throw new CozonacOperationError(409, 'Predarea s-a schimbat. Verifică din nou comanda.')
    }
    // Sent items stay reserved. A later shipment already replenished any shop
    // stock used for an early handover. Couriers debit stock only at dispatch.
    if (order.method === 'pickup' && !order.sentAt) {
      await updateBalances(tx, order.locationId, parseCozonacItems(order.items), 'undo-handover', actor)
    }
    return tx.cozonacOrder.update({ where: { id }, data: { deliveredAt: null } })
  })
}))

router.post('/deliver-batch', operation(async (req, actor) => {
  const ids = readOrderIds(req.body?.ids, { limit: MAX_ORDERS_PER_HANDOVER })
  return { orders: await transaction(tx => deliverOrders(tx, ids, actor, req.body.labPickupOnly === true)) }
}))

router.post('/stock', operation(async (req, actor) => {
  const locationId = readIdentifier(req.body?.locationId, 'ID-ul locației')
  const requestId = readIdentifier(req.body?.requestId, 'ID-ul cererii')
  const kind: unknown = req.body?.kind
  if (kind !== 'set' && kind !== 'produce' && kind !== 'sell' && kind !== 'undo' && kind !== 'count') {
    throw new CozonacOperationError(400, 'Operațiunea de stoc este invalidă.')
  }
  if (kind === 'set' || kind === 'produce') laboratoryOnly(actor)
  if (kind === 'count' && (actor.role !== 'STORE' || actor.locationId !== locationId || locationId === COZONAC_LAB.id)) {
    throw new CozonacOperationError(403, 'Poți introduce stoc doar în cofetăria proprie.')
  }
  const sale = kind === 'sell' || kind === 'undo'
  if (sale) {
    const allowed = locationId === COZONAC_LAB.id
      ? isLaboratory(actor)
      : actor.role === 'STORE' && actor.locationId === locationId
    if (!allowed) throw new CozonacOperationError(403, 'Vânzările se înregistrează doar din contul locației proprii.')
  }
  if (kind === 'produce' && locationId !== COZONAC_LAB.id) {
    throw new CozonacOperationError(400, 'Operațiunea nu este disponibilă pentru locația selectată.')
  }
  const rawItems: unknown = req.body?.items
  const items = parseCozonacItems(rawItems, { allowZero: kind === 'set' || kind === 'count' })
  const expected = req.body.expected
  if (kind === 'count' && (!Array.isArray(rawItems) || rawItems.length !== 1 || !Number.isSafeInteger(expected))) {
    throw new CozonacOperationError(400, 'Verifică stocul curent și selectează un singur sortiment.')
  }
  if (kind === 'set' && Array.isArray(rawItems) && items.length !== rawItems.length) {
    throw new CozonacOperationError(400, 'Completează o singură cantitate de stoc pentru fiecare sortiment.')
  }
  const requestHash = cozonacRequestHash(kind === 'count' ? [locationId, kind, expected] : [locationId, kind], items)
  return transaction(async tx => {
    const saved = await tx.cozonacMovement.findUnique({
      where: { requestId }, select: { actorId: true, requestHash: true, result: true },
    })
    if (saved) {
      if (saved.actorId !== actor.id || saved.requestHash !== requestHash) {
        throw new CozonacOperationError(409, 'Identificatorul a fost folosit pentru o altă operațiune.')
      }
      return { balances: saved.result }
    }
    await locationName(tx, locationId, sale)
    return { balances: await updateBalances(tx, locationId, items, kind, actor, { expected, request: { requestId, requestHash } }) }
  })
}))

function ownSite(actor: Actor) {
  if (isLaboratory(actor)) return COZONAC_LAB.id
  if (actor.role === 'STORE' && actor.locationId && actor.locationId !== COZONAC_LAB.id) return actor.locationId
  throw new CozonacOperationError(403, 'Nu ai acces la stocul acestei locații.')
}

router.get('/free-history', operation(async (req, actor) => {
  const { type } = req.query
  const after = req.query.after ? readIdentifier(req.query.after, 'Cursorul') : undefined
  const pageSize = 30
  const page = { take: pageSize + 1, ...(after && { cursor: { id: after }, skip: 1 }) }
  const paginate = <T extends { id: string }>(rows: T[]) => ({
    movements: rows.slice(0, pageSize), next: rows.length > pageSize ? rows[pageSize - 1].id : null,
  })
  if (type === 'lots') {
    laboratoryOnly(actor)
    const lots = await prisma.cozonacDispatch.findMany({
      ...page, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      where: { AND: [{ snapshot: { path: ['type'], equals: 'shipment' } }, { snapshot: { path: ['freeItems'], not: [] } }] },
      select: { id: true, locationName: true, createdAt: true, freeCancelledAt: true, snapshot: true },
    })
    return paginate(lots.map(({ snapshot, freeCancelledAt, ...lot }) => ({
      ...lot, items: (snapshot as unknown as { freeItems: CozonacItem[] }).freeItems, cancelledAt: freeCancelledAt,
    })))
  }
  if (type === 'counts') {
    const rows = await prisma.cozonacMovement.findMany({
      ...page, orderBy: { sequence: 'desc' },
      where: { kind: 'count', ...(isLaboratory(actor) ? {} : { locationId: ownSite(actor) }) },
      select: { id: true, createdAt: true, actorName: true, items: true, difference: true, location: { select: { name: true } } },
    })
    return paginate(rows.map(({ location, ...row }) => ({ ...row, locationName: location.name })))
  }
  if (type !== 'sales') throw new CozonacOperationError(400, 'Alege istoricul dorit.')
  const locationId = ownSite(actor)
  const selected = await prisma.cozonacMovement.findMany({
    ...page, where: { locationId, kind: 'sell' }, orderBy: { sequence: 'desc' }, select: { id: true, sequence: true },
  })
  if (!selected.length) return paginate([])
  const { sales } = await saleLedger(prisma, locationId, selected[selected.length - 1].sequence)
  return paginate(selected.map(row => sales.get(row.id)!))
}))

router.post('/stock-alerts/:id/close', operation(async (req, actor) => {
  laboratoryOnly(actor)
  const id = readIdentifier(req.params.id, 'ID-ul ajustării')
  await prisma.cozonacMovement.updateMany({
    where: { id, kind: 'count', closedAt: null, difference: { not: 0 } },
    data: { closedAt: new Date(), closedById: actor.id },
  })
  return { closed: true }
}))

router.post('/sales/:id/cancel', operation(async (req, actor) => {
  const locationId = ownSite(actor)
  const saleId = readIdentifier(req.params.id, 'ID-ul vânzării')
  return transaction(async tx => {
    await locationName(tx, locationId, true)
    const source = await tx.cozonacMovement.findFirst({
      where: { id: saleId, locationId, kind: 'sell' }, select: { sequence: true },
    })
    if (!source) throw new CozonacOperationError(404, 'Vânzarea nu este disponibilă.')
    const { sales, lastCount } = await saleLedger(tx, locationId, source.sequence)
    const sale = sales.get(saleId)!
    const { remaining } = sale
    if (!remaining.length) return { cancelled: true }
    if (cozonacRequestHash([], parseCozonacItems(req.body?.items)) !== cozonacRequestHash([], remaining)) {
      throw new CozonacOperationError(409, 'Vânzarea a fost corectată între timp. Verifică din nou cantitățile.')
    }
    const resetKeys = new Set(remaining.filter(item => (lastCount.get(item.key) ?? 0) > sale.sequence).map(item => item.key))
    await updateBalances(tx, locationId, remaining, 'cancel-sale', actor, { saleId, resetKeys })
    return { cancelled: true }
  })
}))

router.post('/dispatch/:id/cancel-free', operation(async (req, actor) => {
  laboratoryOnly(actor)
  const id = readIdentifier(req.params.id, 'ID-ul lotului')
  return transaction(async tx => {
    const lot = await tx.cozonacDispatch.findUnique({ where: { id } })
    const snapshot = lot?.snapshot as unknown as { type: string; freeItems: CozonacItem[] } | undefined
    if (!lot || snapshot?.type !== 'shipment' || !snapshot.freeItems?.length || lot.locationId === COZONAC_LAB.id) {
      throw new CozonacOperationError(404, 'Lotul la liber nu este disponibil.')
    }
    if (!lot.freeCancelledAt) {
      const items = parseCozonacItems(snapshot.freeItems)
      await updateBalances(tx, COZONAC_LAB.id, items, 'return-lot', actor)
      await updateBalances(tx, lot.locationId, items, 'remove-lot', actor)
      await tx.cozonacDispatch.update({ where: { id }, data: { freeCancelledAt: new Date(), freeCancelledById: actor.id } })
    }
    return { cancelled: true }
  })
}))

router.post('/orders/:id/cancel', operation(async (req, actor) => {
  const id = readIdentifier(req.params.id, 'ID-ul comenzii')
  return transaction(async tx => {
    const order = await tx.cozonacOrder.findUnique({ where: { id } })
    if (!order || !(isLaboratory(actor) || (actor.role === 'STORE' && order.createdById === actor.id))) {
      throw new CozonacOperationError(404, 'Comanda nu este disponibilă pentru anulare.')
    }
    if (order.cancelledAt) return { cancelledAt: order.cancelledAt }
    if (order.deliveredAt) throw new CozonacOperationError(409, 'Corectează mai întâi predarea comenzii.')
    if (order.sentAt || order.dispatchId) throw new CozonacOperationError(409, 'Retrage trimiterea înainte de anulare.')
    if (order.updatedAt.toISOString() !== req.body?.updatedAt) {
      throw new CozonacOperationError(409, 'Comanda s-a schimbat. Verifică din nou cantitățile.')
    }
    return tx.cozonacOrder.update({
      where: { id }, data: { cancelledAt: new Date(), cancelledById: actor.id }, select: { cancelledAt: true },
    })
  })
}))

router.get('/dispatch/:id', requireOperationsView, operation(async (req) => {
  const id = readIdentifier(req.params.id, 'ID-ul transferului')
  const dispatch = await prisma.cozonacDispatch.findUnique({ where: { id } })
  if (!dispatch) throw new CozonacOperationError(404, 'Raportul nu a fost găsit.')
  return dispatch
}))

export default router
