import { Router } from 'express'
import { login, getGlobalConfig, seedAdmin } from '../controllers/auth.controller'
import prisma from '../lib/prisma'
import { authenticateOrderEditor, issueOrderEditToken, requireOrderAdmin } from '../middleware/order-edit-session'

const router = Router()

router.post('/login', login)
router.get('/config', getGlobalConfig)
router.post('/order-entry', authenticateOrderEditor, requireOrderAdmin, async (req, res, next) => {
  try {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: req.user!.id },
      select: { id: true, username: true, password: true },
    })
    res.set('Cache-Control', 'no-store').json({
      userId: user.id,
      username: user.username,
      orderEditToken: issueOrderEditToken(user),
    })
  } catch (error) { next(error) }
})
router.post('/seed-admin', (req, res) => {
  if (process.env.NODE_ENV !== 'development' || !req.socket.localAddress?.match(/^(127\.0\.0\.1|::ffff:127\.0\.0\.1|::1)$/)) {
    return res.sendStatus(404)
  }
  return seedAdmin(req, res)
})

// Test route to verify auth routes are working
router.get('/test', (req, res) => {
  res.json({ message: 'Auth routes are working', timestamp: new Date().toISOString() })
})

export default router


















