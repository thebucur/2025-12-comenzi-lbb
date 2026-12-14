import { Router } from 'express'
import { authenticateOrderEditor, requireOrderAdmin } from '../middleware/order-edit-session'
import { getReports } from '../controllers/reports.controller'

const router = Router()

router.get('/', authenticateOrderEditor, requireOrderAdmin, getReports)

export default router


















