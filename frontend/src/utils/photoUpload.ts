export type PhotoKind = 'model' | 'sugar' | 'other'

export function newOrderId(source: Pick<Crypto, 'getRandomValues'> & Partial<Pick<Crypto, 'randomUUID'>> = crypto) {
  if (source.randomUUID) return source.randomUUID()
  // randomUUID needs a secure context. getRandomValues is also available
  // when a phone opens the development QR over plain HTTP on the LAN.
  const bytes = source.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

export function lanOrigin(origin: string, ip: string) {
  const url = new URL(origin)
  url.hostname = ip
  return url.origin
}

export function resolvePhotoUrl(url: string, base: string | undefined, origin: string) {
  const backend = new URL(base || '/api', origin)
  const resolved = new URL(url, backend)
  return ['http:', 'https:'].includes(resolved.protocol) ? resolved.href : ''
}

export function phoneUploadUrl(base: string, sessionId: string, kind: PhotoKind, token: string, cake?: number) {
  const url = new URL('/upload/' + sessionId, base)
  if (cake) url.searchParams.set('cake', String(cake))
  if (kind === 'sugar') url.searchParams.set('type', 'foaie-de-zahar')
  if (kind === 'other') url.searchParams.set('type', 'other-products')
  // The fragment is visible to the phone app, never sent in the initial URL.
  url.hash = token
  return url.href
}

export function uploadHeaders(hash: string) {
  const token = /^#(\d{13}\.[\w-]{43})$/.exec(hash)?.[1]
  return token ? { Authorization: 'Upload ' + token } : null
}

export function photoPath(url: string) {
  return new URL(url, 'https://localhost').pathname
}
