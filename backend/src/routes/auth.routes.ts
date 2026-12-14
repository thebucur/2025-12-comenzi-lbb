import { Router } from 'express'
import { login, getGlobalConfig } from '../controllers/auth.controller'
import prisma from '../lib/prisma'
import { authenticateOrderEditor, createSession, requireOrderAdmin } from '../middleware/order-edit-session'

const router = Router()
router.post('/login', login)
router.get('/config', authenticateOrderEditor, getGlobalConfig)
router.post('/logout', authenticateOrderEditor, async (req, res, next) => {
  try {
    // Cascades only to sessions delegated by this login.
    await prisma.authSession.deleteMany({ where: { id: req.session!.id } })
    res.sendStatus(204)
  } catch (error) { next(error) }
})
router.post('/order-entry', authenticateOrderEditor, requireOrderAdmin, async (req, res, next) => {
  try {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: req.user!.id }, select: { id: true, username: true, password: true },
    })
    const orderEditToken = await createSession(user, 'entry', req.session)
    res.json({ userId: user.id, username: user.username, orderEditToken })
  } catch (error) { next(error) }
})

export default router
