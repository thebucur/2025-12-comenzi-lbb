import { Router } from 'express'
import { authenticateOrderEditor, requireOrderAdmin } from '../middleware/order-edit-session'
import {
  getGlobalConfigs,
  upsertGlobalConfig,
  deleteGlobalConfig,
  addItemToConfig,
  deleteItemFromConfig,
  updateItemInConfig,
} from '../controllers/config.controller'

const router = Router()

router.use(authenticateOrderEditor, requireOrderAdmin)

router.get('/global', getGlobalConfigs)
router.post('/global', upsertGlobalConfig)
router.put('/global/:id', upsertGlobalConfig)
router.delete('/global/:id', deleteGlobalConfig)
router.post('/global/:id/items', addItemToConfig)
router.post('/global/:id/items/delete', deleteItemFromConfig)
router.put('/global/:id/items', updateItemInConfig)

export default router

