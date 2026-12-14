import { createHash, randomBytes } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import prisma from '../lib/prisma'

const lifetime = 12 * 60 * 60 * 1000
const digest = (value: string) => createHash('sha256').update(value).digest('hex')

export function isOrderAdmin(user: Request['user']) {
  return user?.username.toLowerCase() === 'admin' && !user.entryOnly
}

export async function createSession(user: { id: string; password: string }, scope: 'admin' | 'store' | 'entry',
  parent?: Request['session']) {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = parent?.expiresAt ?? new Date(Date.now() + lifetime)
  await prisma.authSession.create({ data: {
    id: digest(token), scope, userId: user.id, passwordVersion: digest(user.password),
    expiresAt, parentId: parent?.id,
  } })
  return token
}

export async function authenticateOrderEditor(req: Request, res: Response, next: NextFunction) {
  const invalid = () => res.status(401).json({ error: 'Sesiunea a expirat. Autentifică-te din nou.' })
  const token = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization ?? '')?.[1]
  if (!token) return invalid()
  try {
    const session = await prisma.authSession.findUnique({
      where: { id: digest(token) },
      include: { user: { select: { id: true, username: true, password: true } } },
    })
    if (!session || session.expiresAt <= new Date() || session.passwordVersion !== digest(session.user.password)) return invalid()
    const { user, scope, id, expiresAt } = session
    if (scope === 'admin' && user.username.toLowerCase() !== 'admin') return invalid()
    req.session = { id, scope, expiresAt }
    req.user = { id: user.id, username: user.username, entryOnly: scope !== 'admin' }
    req.userId = user.id
    next()
  } catch (error) {
    next(error)
  }
}

export function requireOrderAdmin(req: Request, res: Response, next: NextFunction) {
  if (!isOrderAdmin(req.user)) return res.status(403).json({ error: 'Acțiune rezervată administratorului.' })
  next()
}

export async function requireOwnOrder(req: Request, res: Response, next: NextFunction) {
  try {
    const order = await prisma.order.findUnique({ where: { id: req.params.id }, select: { createdById: true } })
    if (!order) return res.status(404).json({ error: 'Comanda nu a fost găsită.' })
    if (!req.user || order.createdById !== req.user.id) return res.status(403).json({ error: 'Poți accesa doar comenzile tale.' })
    next()
  } catch (error) { next(error) }
}

export function requireOrderAccess(req: Request, res: Response, next: NextFunction) {
  if (isOrderAdmin(req.user)) return next()
  return requireOwnOrder(req, res, next)
}
