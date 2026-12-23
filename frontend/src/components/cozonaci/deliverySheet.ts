import { requestId, sumItems } from './schedule'
import type { CozonacItem, CozonacProduct, CozonacSize, FreeShipment } from './types'

export type SheetDraft = { requestId: string; freeShipmentIds: string[]; freeItems: CozonacItem[] }

export function freeSheet(lots: FreeShipment[]): SheetDraft {
  return {
    requestId: requestId(),
    freeShipmentIds: lots.map(lot => lot.id).sort(),
    freeItems: sumItems(lots.flatMap(lot => lot.items)),
  }
}

export function readSheet(key: string) {
  const saved = localStorage.getItem(key)
  if (!saved) return
  const draft: SheetDraft = JSON.parse(saved)
  if (typeof draft.requestId !== 'string' || !Array.isArray(draft.freeShipmentIds) ||
    !Array.isArray(draft.freeItems) || !draft.freeItems.every(item => typeof item.key === 'string' &&
      typeof item.name === 'string' && ['large', 'small'].includes(item.size) && Number.isInteger(item.quantity))) {
    throw new Error('Ciornă invalidă')
  }
  return draft
}

const normalize = (value: string) => value.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/gu, ' ')

export function manualProduct(name: string, size: CozonacSize, products: CozonacProduct[]): CozonacProduct {
  const normalized = normalize(name)
  return products.find(product => normalize(product.name) === normalized &&
    (product.size === size || !product.key.startsWith('custom:'))) ??
    { key: 'custom:' + size + ':' + normalized, name: name.trim().replace(/\s+/gu, ' '), size }
}

export function changeSheetItem(items: CozonacItem[], index: number, product: CozonacProduct, quantity: number) {
  const next = [...items]
  const { key, name, size } = product
  next.splice(index, index === items.length ? 0 : 1, { key, name, size, quantity })
  return sumItems(next)
}
