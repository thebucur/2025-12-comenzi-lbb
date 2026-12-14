import { Router } from 'express'
import { authenticate } from '../middleware/auth.middleware'
import { authenticateOrderEditor, requireOrderAdmin, requireOperator } from '../middleware/order-edit-session'
import { 
  getTodayInventory,
  saveInventory,
  submitInventory,
  getInventoriesByDate,
  getInventoryById,
  getInventoryPDF,
  serveInventoryPDF,
  generateInventoryPDF,
  getUserInventories
} from '../controllers/inventory.controller'

const router = Router()

router.get('/today', authenticate, requireOperator, getTodayInventory)
router.get('/my-inventories', authenticate, requireOperator, getUserInventories)
router.post('/', authenticate, requireOperator, saveInventory)
router.post('/submit', authenticate, requireOperator, submitInventory)
router.get('/pdf/:id', authenticate, requireOperator, getInventoryPDF)

router.get('/admin/by-date', authenticateOrderEditor, requireOrderAdmin, getInventoriesByDate)
router.get('/admin/pdf/:id', authenticateOrderEditor, requireOrderAdmin, (req, res) => serveInventoryPDF(req, res, true))
router.post('/:id/generate-pdf', authenticateOrderEditor, requireOrderAdmin, generateInventoryPDF)
router.get('/:id', authenticateOrderEditor, requireOrderAdmin, getInventoryById)

export default router



