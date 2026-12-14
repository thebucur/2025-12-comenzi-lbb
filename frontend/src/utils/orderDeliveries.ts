import type { CakeDetails } from '../types/order.types'

export interface CakeData {
  id?: string
  position?: number
  cakeType: string | null
  weight: string | null
  customWeight: string | null
  shape: string | null
  floors: string | null
  details?: CakeDetails | null
  photoKey?: string | null
}

export function cakeFields(cakes: CakeData[]) {
  return cakes.map((cake, index) => ({
    id: cake.id,
    position: cake.position ?? index + 1,
    cakeType: cake.cakeType || null,
    weight: cake.weight || null,
    customWeight: cake.customWeight || null,
    shape: cake.shape || null,
    floors: cake.floors || null,
    decoration: cake.details?.decoration,
    excludedIngredients: cake.details?.excludedIngredients,
    delivery: cake.details?.delivery ?? null,
  })).filter(cake => cake.cakeType || cake.weight || cake.customWeight || cake.shape || cake.floors)
}

type Delivery = {
  deliveryMethod: string
  location: string | null
  address: string | null
  pickupDate: string
  pickupTime: string | null
}

const dateFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Bucharest' })

export function orderDeliveries(order: Delivery & { cakes?: { details?: CakeDetails | null }[] }) {
  const stops = new Map<string, Delivery>()
  const add = ({ deliveryMethod, address, location, pickupDate, pickupTime }: Delivery) => {
    const destination = deliveryMethod === 'ridicare' ? location : address
    const day = dateFormatter.format(new Date(pickupDate))
    const time = pickupTime?.trim().replace(/^(\d{1,2}:\d{2}):\d{2}$/, '$1').replace(/^(\d):/, '0$1:') || null
    const key = JSON.stringify([deliveryMethod, destination?.trim().replace(/\s+/g, ' ').toLocaleLowerCase('ro'), day, time])
    if (!stops.has(key)) stops.set(key, { deliveryMethod, address, location, pickupDate: day, pickupTime: time })
  }
  add(order)
  for (const cake of order.cakes ?? []) if (cake.details?.delivery) add(cake.details.delivery)
  return [...stops.values()]
}

export function groupDeliveries<T extends { day: string }>(orders: T[]) {
  const groups = new Map<string, T[]>()
  for (const order of orders) {
    const group = groups.get(order.day)
    if (group) group.push(order)
    else groups.set(order.day, [order])
  }
  return groups
}
