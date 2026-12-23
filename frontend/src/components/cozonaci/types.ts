import type { UserRole } from '../../services/session'

export type CozonacSize = 'large' | 'small'
export type CozonacMethod = 'pickup' | 'delivery'

export type CozonacLocation = { id: string; name: string }

export type CozonacProduct = {
  key: string
  name: string
  size: CozonacSize
}

export type CozonacItem = CozonacProduct & { quantity: number }

export type CozonacOrder = {
  id: string
  updatedAt?: string
  cancelledAt?: string | null
  canEdit?: boolean
  number: number
  locationId: string
  locationName: string
  method: CozonacMethod
  address: string | null
  clientName: string
  phone: string
  pickupDay: string
  pickupTime: string
  staffName?: string | null
  advance?: number | null
  notes: string | null
  protocol: boolean
  cakeOrderId: string | null
  cakeOrderNumber: number | null
  items: CozonacItem[]
  preparedAt: string | null
  sentAt: string | null
  printedAt: string | null
  sentToPrint?: boolean
  sentFrom: 'lab' | 'local' | null
  deliveredAt: string | null
  dispatchId: string | null
}

export type EditableCozonacOrder = CozonacOrder & { updatedAt: string }

export type CozonacBalance = CozonacItem & {
  locationId: string
  soldSinceSet?: number
  updatedAt: string
}

export type CozonacMovement = {
  id: string
  kind: string
  createdAt: string
}

export type FreeShipment = { id: string; locationId: string; items: CozonacItem[] }
export type StockAlert = { id: string; locationId: string; createdAt: string; items: CozonacItem[]; difference: number }

export type CozonacRole = UserRole

export type CozonacBootstrap = {
  role: CozonacRole
  admin: boolean
  staffNames?: string[]
  ownLocationId: string | null
  locations: CozonacLocation[]
  catalog: CozonacProduct[]
  orders: CozonacOrder[]
  cancelledOrders?: CozonacOrder[]
  stockAlerts?: StockAlert[]
  balances: CozonacBalance[]
  version: string
  freeShipments: FreeShipment[]
  nextDay?: string | null
}

export type CozonacCake = {
  id: string
  orderNumber: number
  clientName: string
  phoneNumber: string | null
  pickupDate: string | null
  pickupTime: string | null
  location: string | null
  deliveryMethod: 'ridicare' | 'livrare' | null
  address: string | null
}

export type CozonacAdminPanelProps = {
  today: string
  admin: boolean
  data: CozonacBootstrap
  refresh: () => Promise<void>
  from: string
  to: string
  locationId: string
}
