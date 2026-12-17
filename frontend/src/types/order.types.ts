export type DeliveryMethod = 'ridicare' | 'livrare'

// Locațiile de livrare sunt derivate din usernames (magazine) cu isDeliveryLocation=true
export type Location = string

export type CakeType = 
  | 'MOUSSE DE CIOCOLATĂ NEAGRĂ'
  | 'MOUSSE DE FRUCTE'
  | 'MOUSSE DE VANILIE'
  | 'MOUSSE DE CAFEA'
  | 'MOUSSE DE LĂMÂIE'
  | 'MOUSSE DE COCO'
  | 'MOUSSE DE MENTĂ'
  | 'MOUSSE DE ZMEURĂ'
  | 'MOUSSE DE CĂPȘUNI'
  | 'MOUSSE DE ANANAS'
  | 'MOUSSE DE MANGOSTEEN'
  | 'MOUSSE DE PISTACHIO'
  | 'MOUSSE DE CARAMEL'
  | 'MOUSSE DE BANANĂ'
  | 'MOUSSE DE CIREȘE'
  | 'MOUSSE DE PORTOCALĂ'
  | 'MOUSSE DE MIRABELLE'
  | 'ALT TIP'

// Allow dynamic weights coming from config (including ranges like "1-1.5 KG")
export type Weight = string

export type Shape = 'ROTUND' | 'DREPTUNGHIULAR' | 'ALTĂ FORMĂ'

export type Floors = '0' | '1' | '2' | '3' | '4' | '5'

export type Coating = 'GLAZURĂ' | 'FRIȘCĂ' | 'CREMĂ' | 'NAKED' | 'DOAR CAPAC'

export type DecorType = string

export type CakeDecoration = {
  coating: string | null
  colors: string[]
  decorType: string | null
  decorDetails: string | null
  observations: string | null
}

export interface CakeDelivery {
  deliveryMethod: DeliveryMethod
  location: string | null
  address: string | null
  pickupDate: string
  pickupTime: string | null
}

export interface CakeDetails {
  decoration?: CakeDecoration
  delivery?: CakeDelivery
  excludedIngredients?: string[]
}

/** The local cake ID also identifies its pending photo session. */
export interface OrderCake {
  id: string
  cakeType: CakeType | string | null
  customCakeType: string
  weight: Weight | null
  customWeight: string
  shape: Shape | string | null
  floors: Floors | string | null
  details?: CakeDetails
  photos?: string[]
  foaieDeZaharPhoto?: string | null
}

export interface Order {
  idempotencyKey: string

  // Screen 1 - Ridicare
  deliveryMethod: DeliveryMethod | null
  location: Location | null
  address: string
  staffName: string | null
  clientName: string
  phoneNumber: string
  pickupDate: string
  pickupTime: string
  tomorrowVerification: boolean
  advance: number | null
  
  // Screen 2 - Produse (tabs)
  cakes: OrderCake[]
  otherProducts: string
  
  // Screen 3 - Decor
  coating: Coating | null
  colors: string[]
  decorType: DecorType | null
  decorDetails: string
  observations: string
  photos: string[]
  otherProductPhotos: string[]
  uploadSessionId?: string
  foaieDeZaharPhoto: string | null

  // Patiserie checkbox — when true, the print email is sent twice
  hasPastry: boolean
  
  // Screen 4 - Finalizare
  orderNumber: string | null
}

export interface OrderContextType {
  order: Order
  updateOrder: (updates: Partial<Order> | ((previous: Order) => Partial<Order> | undefined)) => void
  resetOrder: () => void
  validateStep: (step: number) => boolean
}
