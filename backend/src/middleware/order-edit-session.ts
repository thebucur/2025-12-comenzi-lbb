import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { NextFunction, Request, Response } from 'express'
import prisma from '../lib/prisma'

const processKey = randomBytes(32)
const sessionLifetime = 12 * 60 * 60 * 1000

function signature(payload: string, passwordHash: string) {
  return createHmac('sha256', process.env.ORDER_EDIT_SESSION_SECRET || processKey)
    .update(payload)
    .update('.')
    .update(passwordHash)
    .digest()
}

export function canUseLocalTestAdmin(username: string) {
  if (username !== 'TEST-LOCAL' || process.env.NODE_ENV !== 'development' ||
      process.env.LBB_ENABLE_LOCAL_TEST_ADMIN !== 'true' || process.env.HOST !== '127.0.0.1') return false
  try {
    const database = new URL(process.env.DATABASE_URL ?? '')
    return database.protocol === 'postgresql:' && database.hostname === '127.0.0.1' &&
      database.port === '55432' && database.pathname === '/lbb_test' && database.username === 'lbb_local'
  } catch { return false }
}

export function isOrderAdmin(user: Request['user']) {
  return user?.username.toLowerCase() === 'admin' ||
    (user?.localAdmin === true && canUseLocalTestAdmin(user.username))
}

export function issueOrderEditToken(user: { id: string; password: string }, localAdmin = false) {
  const payload = Buffer.from(JSON.stringify({ id: user.id, expiresAt: Date.now() + sessionLifetime, ...(localAdmin && { localAdmin }) })).toString('base64url')
  return `${payload}.${signature(payload, user.password).toString('base64url')}`
}

export async function authenticateOrderEditor(req: Request, res: Response, next: NextFunction) {
  const invalidSession = () => res.status(401).json({ error: 'Sesiunea de editare a expirat. Autentifică-te din nou.' })
  const match = /^Bearer ([\w-]{1,250})\.([\w-]{43})$/.exec(req.headers.authorization ?? '')
  if (!match) return invalidSession()

  try {
    const [, payload, encodedSignature] = match
    const { id, expiresAt, localAdmin } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    if (typeof id !== 'string' || typeof expiresAt !== 'number' || expiresAt <= Date.now()) return invalidSession()
    const user = await prisma.user.findUnique({ where: { id }, select: { id: true, username: true, password: true } })
    if (!user || !timingSafeEqual(Buffer.from(encodedSignature, 'base64url'), signature(payload, user.password))) {
      return invalidSession()
    }
    req.user = { id: user.id, username: user.username, localAdmin: localAdmin === true && canUseLocalTestAdmin(user.username) }
    req.userId = user.id
    next()
  } catch {
    return invalidSession()
  }
}

export function requireOrderAdmin(req: Request, res: Response, next: NextFunction) {
  if (!isOrderAdmin(req.user)) {
    return res.status(403).json({ error: 'Această acțiune este disponibilă administratorului.' })
  }
  next()
}

export async function requireOwnOrder(req: Request, res: Response, next: NextFunction) {
  try {
    const order = await prisma.order.findUnique({ where: { id: req.params.id }, select: { createdByUsername: true } })
    if (!order) return res.status(404).json({ error: 'Comanda nu a fost găsită.' })
    if (!req.user || order.createdByUsername !== req.user.username) {
      return res.status(403).json({ error: 'Poți accesa doar comenzile tale.' })
    }
    next()
  } catch (error) {
    next(error)
  }
}
