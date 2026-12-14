import { Router } from 'express'
import { login, getGlobalConfig } from '../controllers/auth.controller'
import prisma from '../lib/prisma'
import { authenticateOrderEditor } from '../middleware/order-edit-session'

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
export default router
