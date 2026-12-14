import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { RequestHandler } from 'express'
import prisma from '../lib/prisma'

const fallback = randomBytes(32)
const sign = (path: string, expires: number, session: string) =>
  createHmac('sha256', process.env.ORDER_EDIT_SESSION_SECRET || fallback)
    .update(JSON.stringify([path, expires, session])).digest('base64url')
const image = /^\/uploads\/[\w.-]+\.(?:png|jpe?g|webp|gif|tiff?|avif|heic)$/i

// Browsers cannot set Bearer headers on <img>. Restrict each link to one
// authorized file and session. Round expiry so polling keeps stable URLs.
export const privateFiles: RequestHandler = (req, res, next) => {
  const send = res.json.bind(res)
  res.json = (value: unknown) => {
    const session = req.session?.id ?? ''
    const until = Math.ceil(Date.now() / 300_000) * 300_000 + 900_000
    function project(item: unknown) {
      if (!item || typeof item !== 'object') return
      if (Array.isArray(item)) { item.forEach(project); return }
      const row = item as Record<string, unknown>
      delete row.requestHash
      if (typeof row.url === 'string' && image.test(row.url)) {
        const signature = sign(row.url, until, session)
        row.url += `?expires=${until}&session=${session}&signature=${signature}`
        delete row.path
      }
      for (const key of ['photos', 'otherProductPhotos', 'otherProductsPhotos', 'foaieDeZahar', 'photo', 'orders']) {
        if (row[key]) project(row[key])
      }
    }
    if (res.statusCode < 300) project(value)
    return send(value)
  }
  next()
}

export const checkPrivateFile: RequestHandler = async (req, res, next) => {
  const file = '/uploads' + req.path
  const { signature, session, expires } = req.query
  if (!image.test(file) || typeof signature !== 'string' || typeof session !== 'string' ||
      typeof expires !== 'string' || !/^\d{13}$/.test(expires) || Number(expires) <= Date.now()) return res.sendStatus(403)
  const expected = Buffer.from(sign(file, Number(expires), session))
  const provided = Buffer.from(signature)
  if (provided.length !== expected.length || !timingSafeEqual(expected, provided)) return res.sendStatus(403)
  try {
    if (session) {
      const current = await prisma.authSession.findUnique({ where: { id: session }, select: {
        expiresAt: true, passwordVersion: true, user: { select: { password: true } },
      } })
      if (!current || current.expiresAt <= new Date() ||
        current.passwordVersion !== createHash('sha256').update(current.user.password).digest('hex')) return res.sendStatus(403)
    }
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' })
    next()
  } catch (error) { next(error) }
}
