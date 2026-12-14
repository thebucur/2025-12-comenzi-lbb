// Account IDs and login names intentionally differ from their location IDs and labels.
export function cozonacUser(account: string) {
  if (account === 'admin') return { id: 'manager', username: 'Manager', role: 'ADMIN' as const, locationId: 'lab' }
  if (account === 'laboratory') return { id: 'baker', username: 'Brutar', role: 'LABORATORY' as const, locationId: 'lab' }
  if (account === 'colleague') return { id: 'cashier', username: 'Casier', role: 'STORE' as const, locationId: 'shop' }
  if (account === 'unassigned') return { id: 'unassigned', username: 'Nou', role: 'STORE' as const, locationId: null }
  return { id: 'user-' + account, username: 'Login-' + account, role: 'STORE' as const, locationId: account }
}

const locations = [
  { id: 'shop', name: 'CARAIMAN', isDeliveryLocation: true, isProduction: false, canSell: true },
  { id: 'pickup-only', name: 'Ridicare', isDeliveryLocation: true, isProduction: false, canSell: false },
  { id: 'lab', name: 'LABORATOR', isDeliveryLocation: true, isProduction: true, canSell: false },
]

type LocationQuery = { where?: { id?: string | { in: string[] } } }
function matchingLocations({ where }: LocationQuery = {}) {
  const ids = where?.id
  return locations.filter(location => !ids || (typeof ids === 'string' ? ids === location.id : ids.in.includes(location.id)))
}

export const cozonacLocations = {
  findMany: async (query: LocationQuery) => matchingLocations(query),
  findFirst: async (query: LocationQuery) => matchingLocations(query)[0] ?? null,
  findUnique: async (query: LocationQuery) => matchingLocations(query)[0] ?? null,
}
