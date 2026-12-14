import type { Request } from 'express'

export type AuthRequest = Request

declare global {
  namespace Express {
    interface Request {
      userId?: string
      user?: { id: string; username: string; entryOnly?: boolean }
      session?: { id: string; scope: string; expiresAt: Date }
    }
  }
}

export { authenticateOrderEditor as authenticate } from './order-edit-session'
