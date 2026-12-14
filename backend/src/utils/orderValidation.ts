import { getBucharestTodayString } from './date'
import { isValidTenDigitPhone, normalizePhoneDigits } from './phone'
import { getCakeDetails, InvalidCakeDetails, normalizeCakeDetails } from './cakeDetails'

const dayFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Bucharest' })
const dayOf = (date: Date) => dayFormatter.format(date)

function text(value: unknown) {
  if (value == null) return null
  if (typeof value !== 'string' || value.includes('\0')) throw new InvalidCakeDetails('Text invalid în comandă.')
  return value.trim() || null
}

function advanceAmount(value: unknown) {
  if (value == null || value === '') return null
  if ((typeof value !== 'number' && typeof value !== 'string') ||
      !/^\d+(?:\.\d{1,2})?$/.test(String(value)) || !Number.isSafeInteger(Math.round(Number(value) * 100))) {
    throw new InvalidCakeDetails('Avansul trebuie să fie o sumă pozitivă sau zero, cu cel mult două zecimale.')
  }
  return Number(value)
}

function readDate(input: unknown) {
  if (input instanceof Date) return input
  const date = text(input)
  if (!date || !/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z)?$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date.slice(0, 10)) {
    throw new InvalidCakeDetails('Data ridicării este invalidă.')
  }
  return new Date(date)
}

type Assortment = {
  cakeType?: string | null; weight?: string | null; customWeight?: string | null
  shape?: string | null; floors?: string | null
}

/** Validate the merged order and return only fields the operator can write. */
export function normalizeOrderFields(value: Record<string, unknown>, cakes: Assortment[], previousDate?: Date) {
  const staffName = text(value.staffName)
  const clientName = text(value.clientName)
  if (!staffName || !clientName) throw new InvalidCakeDetails('Completează numele clientului și al angajatului.')
  const rawPhone = text(value.phoneNumber)
  const phoneNumber = normalizePhoneDigits(rawPhone ?? '')
  if (rawPhone && (!/^[\d\s().-]+$/.test(rawPhone) || !isValidTenDigitPhone(phoneNumber))) {
    throw new InvalidCakeDetails('Numărul de telefon trebuie să înceapă cu 07 și să aibă 10 cifre.')
  }
  const deliveryMethod = value.deliveryMethod
  const location = deliveryMethod === 'ridicare' ? text(value.location) : null
  const address = deliveryMethod === 'livrare' ? text(value.address) : null
  if ((deliveryMethod !== 'ridicare' && deliveryMethod !== 'livrare') || !(location || address)) {
    throw new InvalidCakeDetails('Completează locația de ridicare sau adresa de livrare.')
  }
  const pickupDate = readDate(value.pickupDate)
  if (dayOf(pickupDate) < getBucharestTodayString() && (!previousDate || dayOf(pickupDate) !== dayOf(previousDate))) {
    throw new InvalidCakeDetails('Data ridicării nu poate fi mutată în trecut.')
  }
  const pickupTime = text(value.pickupTime)
  if (pickupTime && !/^(?:[01]?\d|2[0-3]):[0-5]\d(?::00)?$/.test(pickupTime)) {
    throw new InvalidCakeDetails('Ora ridicării este invalidă.')
  }
  const coating = text(value.coating)
  const decorType = text(value.decorType)
  if (cakes.length && (!coating || !decorType)) throw new InvalidCakeDetails('Completează îmbrăcămintea și tipul de decor.')
  const colors = value.colors ?? []
  if (!Array.isArray(colors)) throw new InvalidCakeDetails('Culorile sunt invalide.')
  for (const flag of [value.tomorrowVerification, value.hasPastry]) {
    if (flag !== undefined && typeof flag !== 'boolean') throw new InvalidCakeDetails('Opțiune invalidă în comandă.')
  }
  for (const [index, cake] of cakes.entries()) {
    const weight = cake.weight
    const custom = weight === 'ALTĂ GREUTATE'
    const needsFloors = custom || weight === '3 KG'
    const needsShape = needsFloors || weight === '2 KG' || weight === '2.5 KG'
    if (!cake.cakeType || cake.cakeType === 'ALT TIP' || !weight || (custom && !cake.customWeight) ||
        (needsShape && !cake.shape) || (needsFloors && !cake.floors)) {
      throw new InvalidCakeDetails(`Completează sortimentul și greutatea, forma sau etajele necesare pentru tortul ${index + 1}.`)
    }
  }
  return {
    deliveryMethod, location, address, staffName, clientName, phoneNumber, pickupDate, pickupTime,
    advance: advanceAmount(value.advance), otherProducts: text(value.otherProducts),
    coating, colors: colors.map(text).filter((color): color is string => !!color),
    decorType, decorDetails: text(value.decorDetails), observations: text(value.observations),
    tomorrowVerification: value.tomorrowVerification === true, hasPastry: value.hasPastry === true,
  }
}

type StoredCake = Assortment & { id: string; position: number; photoKey: string | null; details: unknown }

/** Omission preserves an existing exception. Explicit null restores the shared delivery. */
export function normalizeOrderCakes(raw: unknown, previous?: StoredCake[]) {
  if (!Array.isArray(raw)) throw new InvalidCakeDetails('Lista de torturi este invalidă.')
  const seen = new Set<string>()
  return raw.map((entry, index) => {
    const position = index + 1
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
        (entry.position !== undefined && entry.position !== position)) {
      throw new InvalidCakeDetails(`Verifică datele și poziția tortului ${position}.`)
    }
    const prior = previous?.find(cake => entry.id != null ? entry.id === cake.id : cake.position === position)
    if ((previous && entry.id != null && !prior) || (prior && seen.has(prior.id))) {
      throw new InvalidCakeDetails('Identificator de tort invalid sau duplicat.')
    }
    if (prior) seen.add(prior.id)
    const photoKey = previous ? prior?.photoKey : entry.photoKey
    if (!previous && photoKey != null && (typeof photoKey !== 'string' || !/^[\da-f-]{36}$/i.test(photoKey))) {
      throw new InvalidCakeDetails(`Sesiune foto invalidă pentru tortul ${position}.`)
    }
    const old = getCakeDetails(prior?.details)
    const supplied = entry.details
    if (supplied != null && (typeof supplied !== 'object' || Array.isArray(supplied))) throw new InvalidCakeDetails('Detalii tort invalide.')
    const decoration = entry.decoration !== undefined ? entry.decoration : supplied?.decoration
    const delivery = entry.delivery !== undefined ? entry.delivery : supplied?.delivery
    const excludedIngredients = entry.excludedIngredients !== undefined ? entry.excludedIngredients : supplied?.excludedIngredients
    const details = normalizeCakeDetails({
      excludedIngredients: excludedIngredients === undefined ? old.excludedIngredients : excludedIngredients,
      decoration: decoration === undefined ? old.decoration : decoration,
      delivery: delivery === undefined ? old.delivery : delivery,
    }, position)
    // Legacy cakes can still share a decoration after adding ingredient exclusions.
    const legacyShared = prior && !prior.photoKey && !details?.delivery &&
      (prior.details == null || (old.excludedIngredients !== undefined && !old.delivery && !old.decoration))
    if (decoration === null || (index > 0 && !details?.decoration && !legacyShared)) {
      throw new InvalidCakeDetails(`Completează decorul pentru tortul ${position}.`)
    }
    if (!index && details?.delivery) throw new InvalidCakeDetails('Editează livrarea primului tort în detaliile comenzii.')
    const merged = { ...prior, ...entry }
    return {
      id: prior?.id, position, cakeType: text(merged.cakeType), weight: text(merged.weight),
      customWeight: text(merged.customWeight), shape: text(merged.shape), floors: text(merged.floors),
      details, photoKey: photoKey as string | null | undefined,
    }
  })
}

/** An old date may stay only on the same cake, including when removing an exception. */
export function validateCakeDates(cakes: ReturnType<typeof normalizeOrderCakes>, date: Date,
  previous?: { pickupDate: Date; cakes: StoredCake[] }) {
  const today = getBucharestTodayString()
  for (const cake of cakes) {
    const day = cake.details?.delivery?.pickupDate ?? dayOf(date)
    if (day >= today) continue
    const old = previous?.cakes.find(item => item.id === cake.id)
    if (!previous || !old || day !== (getCakeDetails(old.details).delivery?.pickupDate ?? dayOf(previous.pickupDate))) {
      throw new InvalidCakeDetails(`Livrarea tortului ${cake.position} nu poate fi mutată în trecut.`)
    }
  }
}

export function requireOrderContent(order: {
  cakes: unknown[]; otherProducts: string | null; photos: { isOtherProducts: boolean }[]
}) {
  if (!order.cakes.length && !order.otherProducts?.trim() && !order.photos.some(photo => photo.isOtherProducts)) {
    throw new InvalidCakeDetails('Adaugă un tort sau alte produse, prin descriere sau fotografie.')
  }
}
