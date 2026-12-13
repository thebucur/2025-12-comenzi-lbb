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
  number: number
  createdById: string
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
  sentFrom: 'lab' | 'local' | null
  deliveredAt: string | null
  dispatchId: string | null
  outsideOwnLocation?: boolean
}

export type CozonacBalance = CozonacItem & {
  locationId: string
  soldSinceSet?: number
  updatedAt: string
}

export type CozonacMovement = {
  id: string
  locationId: string
  kind: string
  actorId: string
  items: CozonacItem[]
  createdAt: string
}

export type CozonacDispatch = {
  id: string
  locationId: string
  locationName: string
  snapshot: {
    type: 'shipment' | 'local' | 'hour-report' | 'delivery-sheet'
    orders: Array<Omit<CozonacOrder, 'createdById' | 'preparedAt' | 'sentAt' | 'printedAt' | 'sentFrom' | 'deliveredAt' | 'dispatchId'> & { dispatchId?: string | null }>
    freeItems: CozonacItem[]
    freeShipmentIds?: string[]
  }
  createdAt: string
}

export type CozonacBootstrap = {
  admin: boolean
  staffNames?: string[]
  ownLocationId: string | null
  locations: CozonacLocation[]
  catalog: CozonacProduct[]
  orders: CozonacOrder[]
  balances: CozonacBalance[]
  movements: CozonacMovement[]
  dispatches: CozonacDispatch[]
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
  data: CozonacBootstrap
  refresh: () => Promise<void>
  from: string
  to: string
  locationId: string
}
