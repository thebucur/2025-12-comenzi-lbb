export type StockOperation = 'set' | 'produce' | 'sell' | 'undo'
export type StockChange = StockOperation | 'dispatch' | 'dispatch-free' | 'receive' | 'allocate' | 'handover' | 'undo-handover'
  | 'unship-lab-return' | 'unship-store-debit' | 'unship-local-release' | 'count' | 'cancel-sale' | 'return-lot' | 'remove-lot'

export class CozonacOperationError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

type StockBalance = { quantity: number; soldSinceSet: number }
const MAX_BALANCE = 1_000_000

export function deriveCozonacBalance(balance: StockBalance, change: StockChange, quantity: number, name?: string): StockBalance {
  const suffix = name ? ` pentru ${name}` : ''
  if (!Number.isSafeInteger(quantity) || quantity < 0 || (quantity === 0 && change !== 'set' && change !== 'count')) {
    throw new CozonacOperationError(400, `Cantitatea${suffix} este invalidă.`)
  }

  let nextQuantity = balance.quantity
  let soldSinceSet = balance.soldSinceSet
  switch (change) {
    case 'set':
    case 'count':
      nextQuantity = quantity
      soldSinceSet = 0
      break
    case 'produce':
    case 'receive':
    case 'undo-handover':
    case 'return-lot':
    case 'cancel-sale':
    case 'unship-lab-return':
    case 'unship-local-release':
      nextQuantity += quantity
      break
    case 'sell':
      nextQuantity -= quantity
      soldSinceSet += quantity
      break
    case 'dispatch-free':
    case 'remove-lot':
    case 'handover':
    case 'unship-store-debit':
      nextQuantity -= quantity
      break
    case 'undo':
      if (quantity > soldSinceSet) throw new CozonacOperationError(409, `Cantitatea de anulat${suffix} depășește vânzările înregistrate de la ultima corecție de stoc.`)
      nextQuantity += quantity
      soldSinceSet -= quantity
      break
    case 'dispatch':
    case 'allocate':
      if (quantity > nextQuantity) throw new CozonacOperationError(409, `Stoc insuficient${suffix}. Disponibil: ${Math.max(0, nextQuantity)}.`)
      nextQuantity -= quantity
      break
  }

  if (Math.abs(nextQuantity) > MAX_BALANCE || soldSinceSet > MAX_BALANCE) {
    throw new CozonacOperationError(409, `Stocul rezultat${suffix} depășește limita acceptată.`)
  }
  return { quantity: nextQuantity, soldSinceSet }
}
