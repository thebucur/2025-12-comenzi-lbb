import type { CakeDecoration, CakeType, Floors, Order, OrderCake, Shape, Weight } from '../types/order.types'

export const ALT_CAKE_TYPE = 'ALT TIP'

export function formatCakeExclusions(ingredients: readonly string[] = []) {
  return ingredients.map(ingredient => ingredient.trim().replace(/^f[aă]r[aă]\s+/i, '')).filter(Boolean)
    .map(ingredient => `FĂRĂ ${ingredient.toLocaleUpperCase('ro-RO')}`).join(' · ')
}

function normalizedIngredient(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('ro-RO')
    .trim().replace(/^fara\b\s*/u, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

export function findUnlistedCakeExclusions(notes: string | null | undefined, ingredients: readonly string[] = []) {
  const seen = new Set(ingredients.map(normalizedIngredient).filter(Boolean))
  const exclusions: string[] = []
  const phrases = (notes ?? '').normalize('NFC').matchAll(/(?<!\p{L})f[aă]r[aă](?!\p{L})((?:(?!\bf[aă]r[aă](?!\p{L}))[^\n.;!?])*)/giu)
  for (const [, value] of phrases) {
    const list = value.trim().replace(/^[\s,:]+|[\s,:]+$/gu, '').replace(/\s+(?:și|si|sau)$/iu, '')
    if (seen.has(normalizedIngredient(list))) continue
    for (const item of list.split(/\s*,\s*|\s+(?:și|si|sau)\s+/iu)) {
      const ingredient = normalizedIngredient(item)
      if (!ingredient || seen.has(ingredient)) continue
      seen.add(ingredient)
      exclusions.push(`fără ${item.trim()}`)
    }
  }
  return exclusions
}

export function cakeExclusionWarnings(decoration: CakeDecoration | undefined, ingredients?: readonly string[]) {
  return [
    { source: 'Detalii decor', phrases: findUnlistedCakeExclusions(decoration?.decorDetails, ingredients) },
    { source: 'Observații', phrases: findUnlistedCakeExclusions(decoration?.observations, ingredients) },
  ].filter(({ phrases }) => phrases.length > 0)
}

export function cakeFloorOptions(configured: readonly Floors[] = ['2', '3', '4', '5']): Floors[] {
  // '0' is an explicit choice. Keep '1' readable on existing orders and null for unanswered fields.
  return ['0', '2', ...configured.filter(floor => !['0', '1', '2'].includes(floor))]
}

export function cakeFloorLabel(floor: string) {
  if (floor === '0') return 'Fără etaj'
  return floor === '1' ? '1 etaj' : `${floor} etaje`
}

export function isTieredCakeWeight(weight: string | null | undefined) {
  return weight === '3 KG' || weight === 'ALTĂ GREUTATE'
}

export const emptyCakeDecoration: CakeDecoration = {
  coating: null, colors: [], decorType: null, decorDetails: '', observations: '',
}

export function getCakeDecoration(cake: { details?: OrderCake['details'] | null }, index: number, order: CakeDecoration) {
  return cake.details?.decoration ?? (index === 0 ? {
    coating: order.coating, colors: order.colors, decorType: order.decorType,
    decorDetails: order.decorDetails, observations: order.observations,
  } : undefined)
}

export function groupOrderPhotos<T extends { cakeKey?: string | null; isOtherProducts?: boolean }>(
  cakes: ReadonlyArray<{ photoKey?: string | null }>, photos: readonly T[],
) {
  const byCake: T[][] = cakes.map(() => [])
  const otherProducts: T[] = []
  const unassigned: T[] = []
  const indexByKey = new Map(cakes.flatMap((cake, index) => cake.photoKey ? [[cake.photoKey, index] as const] : []))
  for (const photo of photos) {
    if (photo.isOtherProducts) {
      otherProducts.push(photo)
      continue
    }
    const index = photo.cakeKey ? indexByKey.get(photo.cakeKey) : cakes.length === 1 && !cakes[0].photoKey ? 0 : undefined
    if (index === undefined) unassigned.push(photo)
    else byCake[index].push(photo)
  }
  return { byCake, otherProducts, unassigned }
}

export function resolveCakeType(
  cakeType: CakeType | string | null | undefined,
  customCakeType: string,
): string | null {
  if (!cakeType) return null
  if (cakeType === ALT_CAKE_TYPE) return customCakeType?.trim() || null
  return String(cakeType)
}

export function displayCakeType(cake: OrderCake): string {
  if (cake.cakeType === ALT_CAKE_TYPE) return cake.customCakeType?.trim() || ALT_CAKE_TYPE
  return cake.cakeType || ''
}

export function validateCakeSortimentBlock(
  cakeType: CakeType | string | null | undefined,
  customCakeType: string,
  weight: Weight | string | null | undefined,
  customWeight: string,
  shape: Shape | string | null | undefined,
  floors: Floors | string | null | undefined,
): boolean {
  if (!cakeType || !weight) return false
  if (cakeType === ALT_CAKE_TYPE && !customCakeType?.trim()) return false
  if (weight === 'ALTĂ GREUTATE' && !customWeight?.trim()) return false
  const showShape =
    weight === '2 KG' || weight === '2.5 KG' || weight === '3 KG' || weight === 'ALTĂ GREUTATE'
  if (showShape && !shape) return false
  if (isTieredCakeWeight(weight) && !floors) return false
  return true
}

/** A cake is "filled" if the user has touched at least one of its fields. */
export function isCakeStarted(cake: OrderCake): boolean {
  return Boolean(
    cake.cakeType ||
      cake.weight ||
      cake.customWeight?.trim() ||
      cake.shape ||
      cake.floors,
  )
}

/** A cake counts toward submission only if all required sortiment fields are set. */
export function isCakeValid(cake: OrderCake): boolean {
  return validateCakeSortimentBlock(
    cake.cakeType,
    cake.customCakeType,
    cake.weight,
    cake.customWeight,
    cake.shape,
    cake.floors,
  )
}

/** Text or uploaded photos count as "alte produse" content. */
export function hasOtherProductsContent(order: Order): boolean {
  return Boolean(order.otherProducts?.trim()) || order.otherProductPhotos.length > 0
}

/**
 * Step 2 is valid if:
 *  - there is at least one fully-valid cake (started cakes must be fully completed), OR
 *  - there are no started cakes but other products content exists (text or photos).
 *
 * Started-but-incomplete cakes always fail validation.
 */
export function orderStep2SortimentValid(order: Order): boolean {
  const started = order.cakes.filter(isCakeStarted)

  if (started.length === 0) {
    return hasOtherProductsContent(order)
  }

  // Every started cake must be fully valid
  return started.every(isCakeValid)
}
