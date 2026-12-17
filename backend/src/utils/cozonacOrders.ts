import { deliveryKey, getCakeDetails } from './cakeDetails'
import { formatPhoneDisplay, isValidTenDigitPhone, normalizePhoneDigits } from './phone'

type Size = 'large' | 'small'
type CozonacProduct = { key: string; name: string; size: Size }
export type CozonacItem = CozonacProduct & { quantity: number }

export const COZONAC_LAB = { id: 'lab', name: 'LABORATOR' }
export function reportDestination(order: { locationId: string; locationName: string; method: string }) {
  if (order.locationId !== COZONAC_LAB.id) return order.locationName
  return order.locationName + (order.method === 'delivery' ? ' · Curier' : ' · Ridicare')
}

export const COZONAC_CATALOG: readonly CozonacProduct[] = [
  { key: 'ncsr', name: 'NCSR', size: 'large' },
  { key: 'ncs', name: 'NCS', size: 'large' },
  { key: 'ncr', name: 'NCR', size: 'large' },
  { key: 'nc', name: 'NC', size: 'large' },
  { key: 'nutella', name: 'Nutella', size: 'large' },
  { key: 'fistic', name: 'Fistic', size: 'small' },
  { key: 'dubai', name: 'Dubai', size: 'small' },
  { key: 'fara-zahar', name: 'Fără zahăr', size: 'large' },
  // Keep the manual key so existing balances, dispatches and reversals share the same stock.
  { key: 'custom:large:babka', name: 'Babka', size: 'large' },
]

export class CozonacInputError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 = 400) {
    super(message)
  }

  atRow(row: number) {
    return new CozonacInputError(`Rândul ${row}: ${this.message}`, this.status)
  }
}

const text = (value: unknown) => {
  if (typeof value !== 'string') return ''
  if (value.includes('\0')) throw new CozonacInputError('Verifică textul introdus.')
  return value.trim()
}
const normalizedName = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/gu, ' ')
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))

export function parseCozonacItems(
  value: unknown, { allowEmpty = false, allowZero = false }: { allowEmpty?: boolean; allowZero?: boolean } = {},
): CozonacItem[] {
  if (!Array.isArray(value) || (!allowEmpty && !value.length) || value.length > 100) {
    throw new CozonacInputError('Verifică lista de cozonaci.')
  }
  const items = new Map<string, CozonacItem>()
  for (const input of value) {
    if (!isRecord(input)) throw new CozonacInputError('Produs invalid.')
    const key = text(input.key).toLowerCase()
    const catalogProduct = COZONAC_CATALOG.find(product => product.key === key)
    const name = input.name === undefined && catalogProduct ? catalogProduct.name : text(input.name).replace(/\s+/gu, ' ')
    const size = input.size === undefined ? catalogProduct?.size : input.size
    const { quantity } = input
    if (name.length > 100 || (size !== 'large' && size !== 'small')) {
      throw new CozonacInputError('Verifică numele și mărimea produsului.')
    }
    const normalized = normalizedName(name)
    const fixed = catalogProduct ?? COZONAC_CATALOG.find(product =>
      normalizedName(product.name) === normalized && (product.size === size || !product.key.startsWith('custom:')),
    )
    if (!normalized || (fixed && (fixed.size !== size || normalized !== normalizedName(fixed.name)))) {
      throw new CozonacInputError('Verifică numele și mărimea produsului.')
    }
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < (allowZero ? 0 : 1)) {
      throw new CozonacInputError('Cantitatea trebuie să fie un număr întreg valid.')
    }
    const product = fixed ?? { key: `custom:${size}:${normalized}`, name, size }
    const previous = items.get(product.key)
    const total = (previous?.quantity ?? 0) + quantity
    if (total > 10_000) throw new CozonacInputError('Cantitatea maximă pentru un produs este 10000.')
    items.set(product.key, { ...product, name: previous?.name ?? product.name, quantity: total })
  }
  return [...items.values()]
}

export function parsePickupDay(value: unknown): string {
  const day = text(value)
  const date = new Date(day)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day || day.startsWith('0000-')) {
    throw new CozonacInputError('Alege o dată calendaristică validă.')
  }
  return day
}

export function normalizeCozonacPhone(value: string) {
  const digits = normalizePhoneDigits(value)
  if (/^(?:00)?407\d{8}$/.test(digits)) return `0${digits.slice(-9)}`
  return digits
}

export function parseCozonacProtocol(value: unknown) {
  if (typeof value !== 'boolean') throw new CozonacInputError('Valoarea pentru protocol trebuie să fie adevărată sau falsă.')
  return value
}

export function parseCozonacOrder(input: unknown, { forceProtocol = false } = {}) {
  if (!isRecord(input)) throw new CozonacInputError('Comandă invalidă.')
  const { method } = input
  if (method !== 'pickup' && method !== 'delivery') throw new CozonacInputError('Alege metoda de predare.')
  const requestedProtocol = input.protocol === undefined ? false : parseCozonacProtocol(input.protocol)
  const protocol = forceProtocol || requestedProtocol
  const requestId = text(input.requestId)
  if (!/^[\w-]{1,128}$/.test(requestId)) throw new CozonacInputError('Identificator de cerere invalid.')
  const locationId = text(input.locationId)
  if (!locationId || locationId.length > 128 || (method === 'delivery' && locationId !== COZONAC_LAB.id)) {
    throw new CozonacInputError('Alege o destinație validă pentru metoda de predare.')
  }
  const address = method === 'delivery' ? text(input.address) : null
  if (method === 'delivery' && (!address || address.length > 500)) throw new CozonacInputError('Completează adresa de livrare.')
  const clientName = text(input.clientName)
  if (!clientName || clientName.length > 150) throw new CozonacInputError('Completează numele clientului.')
  const phone = text(input.phone)
  if (input.phone != null && typeof input.phone !== 'string') throw new CozonacInputError('Introdu telefonul ca text.')
  if (!phone && !(protocol && method === 'pickup')) throw new CozonacInputError('Completează telefonul.')
  if (phone.length > 120) throw new CozonacInputError('Telefonul poate avea maximum 120 de caractere.')
  const pickupDay = parsePickupDay(input.pickupDay)
  const pickupTime = text(input.pickupTime)
  if (input.pickupTime != null && typeof input.pickupTime !== 'string') throw new CozonacInputError('Alege o oră validă.')
  if (pickupTime && !/^(?:[01]\d|2[0-3]):(?:00|30)$/.test(pickupTime)) {
    throw new CozonacInputError('Alege o oră fixă sau la jumătate, ori lasă ora necompletată.')
  }
  const notes = text(input.notes) || null
  if (notes && notes.length > 2000) throw new CozonacInputError('Observațiile pot avea maximum 2000 de caractere.')
  const staffName = text(input.staffName) || null
  if ((input.staffName != null && typeof input.staffName !== 'string') || (staffName && staffName.length > 100)) {
    throw new CozonacInputError('Numele persoanei care a preluat comanda este invalid.')
  }
  const advance = input.advance ?? null
  if (advance !== null && (typeof advance !== 'number' || !Number.isFinite(advance) || advance < 0)) {
    throw new CozonacInputError('Introdu un avans valid.')
  }
  const cakeOrderId = text(input.cakeOrderId) || null
  if (cakeOrderId && cakeOrderId.length > 128) throw new CozonacInputError('Identificatorul comenzii de tort este invalid.')
  const items = parseCozonacItems(input.items)
  return { requestId, locationId, method, address, clientName, phone, pickupDay, pickupTime, staffName, advance, notes, cakeOrderId, items, protocol }
}

export function parseBulkCozonacOrders(input: unknown) {
  if (!isRecord(input) || !Array.isArray(input.orders) || input.orders.length < 1 || input.orders.length > 100) {
    throw new CozonacInputError('Un import trebuie să conțină între 1 și 100 de comenzi.')
  }
  const usedIds = new Set<string>()
  return input.orders.map((value, index) => {
    try {
      const order = parseCozonacOrder(value, { forceProtocol: true })
      if (usedIds.has(order.requestId)) throw new CozonacInputError('Identificatorul cererii a fost deja folosit în acest import.')
      usedIds.add(order.requestId)
      return order
    } catch (error) {
      if (error instanceof CozonacInputError) throw error.atRow(index + 1)
      throw error
    }
  })
}

export function getCakePhoneMatches(phone: string) {
  const local = normalizeCozonacPhone(phone)
  if (!isValidTenDigitPhone(local)) return []
  return [local, local.slice(2), `40${local.slice(1)}`, `+40${local.slice(1)}`, `0040${local.slice(1)}`]
}

export const cakeLinkPhone = (phone: string) => formatPhoneDisplay(normalizeCozonacPhone(phone))

type OrdinaryDeliveryFields = Parameters<typeof deliveryKey>[0]
type OrdinaryOrder = OrdinaryDeliveryFields & {
  id: string
  orderNumber: number
  clientName: string
  otherProducts: string | null
  cakes: { cakeType: string | null; details: unknown }[]
}

const bucharestDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Bucharest', year: 'numeric', month: '2-digit', day: '2-digit',
})

export function getOrdinaryDeliveries(orders: OrdinaryOrder[], today = bucharestDate.format(new Date())) {
  const rows = orders.flatMap(order => {
    const groups = new Map<string, { delivery: OrdinaryDeliveryFields; products: string[] }>()
    const groupFor = (delivery: OrdinaryDeliveryFields) => {
      const key = deliveryKey(delivery)
      const group = groups.get(key) ?? { delivery, products: [] }
      groups.set(key, group)
      return group
    }
    for (const cake of order.cakes) {
      const delivery = getCakeDetails(cake.details).delivery ?? order
      groupFor(delivery).products.push(cake.cakeType?.trim() || 'Tort')
    }
    const otherProducts = order.otherProducts?.trim()
    if (otherProducts) groupFor(order).products.push(otherProducts)
    if (!groups.size) groupFor(order)
    return [...groups.values()].map(({ delivery, products }) => {
      const method = delivery.deliveryMethod === 'livrare' ? 'delivery' : 'pickup'
      return {
        id: order.id, number: order.orderNumber, clientName: order.clientName,
        day: bucharestDate.format(new Date(delivery.pickupDate)),
        time: delivery.pickupTime?.trim().replace(/^(\d{1,2}:\d{2}):\d{2}$/, '$1').replace(/^(\d):/, '0$1:') || null,
        method, location: method === 'pickup' ? delivery.location : null,
        address: method === 'delivery' ? delivery.address : null, products: products.join(', '),
      }
    })
  })
  const rank = (day: string) => day === today ? 0 : day > today ? 1 : 2
  return rows.sort((a, b) => rank(a.day) - rank(b.day)
    || (rank(a.day) === 2 ? b.day.localeCompare(a.day) : a.day.localeCompare(b.day))
    || (a.time ?? '99:99').localeCompare(b.time ?? '99:99') || a.number - b.number)
}
