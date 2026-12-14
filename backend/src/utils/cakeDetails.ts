export type CakeDelivery = {
  deliveryMethod: 'ridicare' | 'livrare'
  location: string | null
  address: string | null
  pickupDate: string
  pickupTime: string | null
}

export type CakeDecoration = {
  coating: string | null
  colors: string[]
  decorType: string | null
  decorDetails: string
  observations: string
}

export type CakeDetails = { delivery?: CakeDelivery; decoration?: CakeDecoration; excludedIngredients?: string[] }

export class InvalidCakeDetails extends Error {}

const text = (value: unknown) => {
  if (value == null) return ''
  if (typeof value !== 'string' || value.includes('\0')) throw new InvalidCakeDetails('Text invalid în detaliile tortului.')
  return value.trim()
}

export function normalizeCakeDetails(value: unknown, position: number): CakeDetails | undefined {
  if (value == null) return undefined
  if (typeof value !== 'object' || Array.isArray(value)) throw new InvalidCakeDetails(`Detalii invalide pentru tortul ${position}.`)
  const { delivery, decoration, excludedIngredients } = value as {
    delivery?: Record<string, unknown>; decoration?: Record<string, unknown>; excludedIngredients?: unknown
  }
  const details: CakeDetails = {}
  if (delivery != null) {
    const deliveryMethod = delivery.deliveryMethod
    const location = deliveryMethod === 'ridicare' ? text(delivery.location) : null
    const address = deliveryMethod === 'livrare' ? text(delivery.address) : null
    const pickupDate = text(delivery.pickupDate)
    const pickupTime = text(delivery.pickupTime) || null
    const date = new Date(pickupDate)
    if ((deliveryMethod !== 'ridicare' && deliveryMethod !== 'livrare') || !(location || address) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(pickupDate) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== pickupDate ||
        (pickupTime && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(pickupTime))) {
      throw new InvalidCakeDetails(`Verifică metoda, destinația, data și ora pentru tortul ${position}.`)
    }
    details.delivery = { deliveryMethod, location, address, pickupDate, pickupTime }
  }
  if (decoration != null) {
    if (typeof decoration !== 'object' || Array.isArray(decoration)) throw new InvalidCakeDetails(`Decor invalid pentru tortul ${position}.`)
    const coating = text(decoration.coating) || null
    const decorType = text(decoration.decorType) || null
    if (!coating || !decorType) throw new InvalidCakeDetails(`Completează îmbrăcămintea și tipul de decor pentru tortul ${position}.`)
    if (decoration.colors != null && !Array.isArray(decoration.colors)) throw new InvalidCakeDetails(`Culori invalide pentru tortul ${position}.`)
    details.decoration = {
      coating,
      decorType,
      colors: Array.isArray(decoration.colors) ? decoration.colors.map(text).filter(Boolean) : [],
      decorDetails: text(decoration.decorDetails),
      observations: text(decoration.observations),
    }
  }
  if (excludedIngredients !== undefined) {
    if (!Array.isArray(excludedIngredients) || excludedIngredients.length > 12 ||
        excludedIngredients.some(ingredient => typeof ingredient !== 'string' || ingredient.length > 120 || /[\r\n]/.test(ingredient))) {
      throw new InvalidCakeDetails(`Verifică ingredientele de exclus pentru tortul ${position}.`)
    }
    details.excludedIngredients = excludedIngredients.map(ingredient => text(ingredient).replace(/^f[aă]r[aă]\s+/i, '')).filter(Boolean)
  }
  return Object.keys(details).length ? details : undefined
}

export function getCakeDetails(value: unknown): CakeDetails {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as CakeDetails : {}
}

type DeliveryFields = {
  deliveryMethod: string
  location: string | null
  address: string | null
  pickupDate: string | Date
  pickupTime: string | null
}

const deliveryDateFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Bucharest', year: 'numeric', month: '2-digit', day: '2-digit',
})

export function deliveryKey(delivery: DeliveryFields) {
  const destination = delivery.deliveryMethod === 'ridicare' ? delivery.location : delivery.address
  const time = delivery.pickupTime?.trim().replace(/^(\d{1,2}:\d{2}):\d{2}$/, '$1').replace(/^(\d):/, '0$1:')
  return JSON.stringify([
    delivery.deliveryMethod,
    destination?.trim().replace(/\s+/g, ' ').toLocaleLowerCase('ro') || '',
    deliveryDateFormatter.format(new Date(delivery.pickupDate)),
    time || '',
  ])
}
