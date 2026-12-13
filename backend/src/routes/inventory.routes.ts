import { Router } from 'express'
import { authenticate } from '../middleware/auth.middleware'
import { authenticateOrderEditor, requireOrderAdmin } from '../middleware/order-edit-session'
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

router.get('/today', authenticate, getTodayInventory)
router.get('/my-inventories', authenticate, getUserInventories)
router.post('/', authenticate, saveInventory)
router.post('/submit', authenticate, submitInventory)
router.get('/pdf/:id', authenticate, getInventoryPDF)

router.get('/admin/by-date', authenticateOrderEditor, requireOrderAdmin, getInventoriesByDate)
router.get('/admin/pdf/:id', authenticateOrderEditor, requireOrderAdmin, (req, res) => serveInventoryPDF(req, res, true))
router.post('/:id/generate-pdf', authenticateOrderEditor, requireOrderAdmin, generateInventoryPDF)
router.get('/:id', authenticateOrderEditor, requireOrderAdmin, getInventoryById)

export default router



