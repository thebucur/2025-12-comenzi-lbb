import { Router } from 'express'
import { authenticateOrderEditor, requireOrderAdmin } from '../middleware/order-edit-session'
import { uploadOrderPhotos } from '../middleware/upload.middleware'
import { 
  getOrderDetails,
  updateOrder,
  listUsers,
  createUser,
  updateUser,
  deleteUser,
  getUserStaffNames,
  updateUserStaffNames,
  downloadFoaieDeZahar,
  fixFoaieDeZaharFlags,
  listUploadsFiles,
  deleteOrders
} from '../controllers/admin.controller'

const router = Router()

router.use(authenticateOrderEditor, requireOrderAdmin)

router.get('/session', (_req, res) => res.set('Cache-Control', 'no-store').sendStatus(204))
router.put('/orders/:id', uploadOrderPhotos, updateOrder)

router.get('/orders/:id', getOrderDetails)
router.get('/orders/:id/foaie-de-zahar', downloadFoaieDeZahar)
router.delete('/orders', deleteOrders)
router.get('/uploads/files', listUploadsFiles)
router.post('/fix-foaie-de-zahar-flags', fixFoaieDeZaharFlags)
router.get('/users', listUsers)
router.get('/users/:id/staff-names', getUserStaffNames)
router.put('/users/:id/staff-names', updateUserStaffNames)
router.post('/users', createUser)
router.put('/users/:id', updateUser)
router.delete('/users/:id', deleteUser)

export default router

