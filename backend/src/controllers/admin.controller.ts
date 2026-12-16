import { Request, Response } from 'express'
import { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { passwordMinimum, validNewPassword } from '../utils/password'
import { InvalidCakeDetails, normalizeCakeDetails } from '../utils/cakeDetails'
import { normalizeOrderCakes, normalizeOrderFields, requireOrderContent, validateCakeDates } from '../utils/orderValidation'
import { applyOrderPhotoEdits, readPhotoRemovals, stageOrderPhotos, type StagedOrderPhoto } from '../services/edit-order-photos'
import { InvalidOrderPhoto, removeUnreferencedPhotos } from '../services/order-photo-storage'
import { unlink } from 'node:fs/promises'
import path from 'node:path'

import bcrypt from 'bcrypt'

export const getOrderDetails = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const order = await prisma.order.findUnique({
      where: { id },
      include: {
        photos: true,
        cakes: { orderBy: { position: 'asc' } },
        pickedUpBy: {
          select: {
            id: true,
            username: true,
          },
        },
      },
    })

    if (!order) {
      return res.status(404).json({ error: 'Order not found' })
    }

    res.json(order)
  } catch (error) {
    console.error('Error fetching order details:', error)
    res.status(500).json({ error: 'Failed to fetch order details' })
  }
}

export const updateOrder = (req: Request, res: Response) => saveOrder(req, res, false)
export const updateOwnOrder = (req: Request, res: Response) => saveOrder(req, res, true)

async function saveOrder(req: Request, res: Response, ownerOnly: boolean) {
  const stagedPhotos: StagedOrderPhoto[] = []
  let committed = false
  try {
    const { id } = req.params
    let body = req.body as Record<string, unknown>
    if (req.is('multipart/form-data')) {
      try {
        body = JSON.parse(typeof body.changes === 'string' ? body.changes : '')
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid changes')
      } catch {
        return res.status(400).json({ error: 'Datele comenzii sunt invalide.' })
      }
    }

    const order = await prisma.order.findUnique({
      where: { id },
      include: { cakes: { orderBy: { position: 'asc' } }, photos: { select: { id: true, cakeKey: true, isOtherProducts: true } } },
    })
    if (!order) {
      return res.status(404).json({ error: 'Order not found' })
    }
    if (ownerOnly && (!req.user || order.createdById !== req.user.id)) {
      return res.status(403).json({ error: 'Poți edita doar comenzile tale.' })
    }
    const conflict = () => res.status(409).json({ error: 'Comanda a fost modificată între timp. Reîncarcă pagina înainte de a salva.' })
    if (!body || typeof body.expectedUpdatedAt !== 'string' || !body.expectedUpdatedAt) {
      return res.status(400).json({ error: 'Lipsește versiunea comenzii. Reîncarcă pagina înainte de a salva.' })
    }
    if (body.expectedUpdatedAt !== order.updatedAt.toISOString()) return conflict()

    const cakeRows = normalizeOrderCakes(body.cakes === undefined ? order.cakes : body.cakes, order.cakes)
    const primaryDecoration = Array.isArray(body.cakes) ? cakeRows[0]?.details?.decoration : undefined
    const updateData = normalizeOrderFields({ ...order, ...primaryDecoration, ...body }, cakeRows, order.pickupDate)
    validateCakeDates(cakeRows, updateData.pickupDate, order)

    // Keep the first cake in sync with the root fields used by older clients.
    const sharedDecorChanged = ['coating', 'decorType', 'colors', 'decorDetails', 'observations'].some(key => body[key] !== undefined)
    if (sharedDecorChanged && cakeRows.length) {
      cakeRows[0].details = normalizeCakeDetails({ ...cakeRows[0].details, decoration: updateData }, 1)
    }
    const shouldReplaceCakes = body.cakes !== undefined || sharedDecorChanged
    const keptIds = cakeRows.flatMap(cake => cake.id ? [cake.id] : [])
    const deletedKeys = new Set(order.cakes.filter(cake => !keptIds.includes(cake.id)).map(cake => cake.photoKey))
    const removeIds = new Set(readPhotoRemovals(body.removePhotoIds))
    for (const photo of order.photos) {
      if (!photo.isOtherProducts && deletedKeys.has(photo.cakeKey) && (photo.cakeKey || order.cakes.length === 1)) {
        removeIds.add(photo.id)
      }
    }
    const files = Array.isArray(req.files) ? req.files : []
    await stageOrderPhotos(files, keptIds.map(id => ({ id })), stagedPhotos)
    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.order.updateMany({
        where: { id, updatedAt: order.updatedAt },
        data: { ...updateData, updatedAt: new Date(Math.max(Date.now(), order.updatedAt.getTime() + 1)) },
      })
      if (!result.count) return null
      if (shouldReplaceCakes) {
        await tx.orderCake.deleteMany({ where: { orderId: id, id: { notIn: keptIds } } })
        for (const { id: cakeId, details, ...cake } of cakeRows) {
          if (cakeId) await tx.orderCake.update({ where: { id: cakeId }, data: { ...cake, details: details ?? Prisma.DbNull } })
          else await tx.orderCake.create({ data: { ...cake, details, orderId: id } })
        }
      }
      const removed = await applyOrderPhotoEdits(tx, id, [...removeIds], stagedPhotos)
      const saved = await tx.order.findUniqueOrThrow({
        where: { id },
        include: {
          photos: true,
          cakes: { orderBy: { position: 'asc' } },
          pickedUpBy: { select: { id: true, username: true } },
        },
      })
      requireOrderContent(saved)
      return { saved, removed }
    })
    if (!updated) return conflict()
    committed = true
    await removeUnreferencedPhotos(prisma, updated.removed)
    res.json(updated.saved)
  } catch (error) {
    if (error instanceof InvalidCakeDetails || error instanceof InvalidOrderPhoto) return res.status(400).json({ error: error.message })
    console.error('Error updating order:', error)
    res.status(500).json({ error: 'Failed to update order' })
  } finally {
    if (!committed) await removeUnreferencedPhotos(prisma, stagedPhotos)
  }
}

export const listUsers = async (req: Request, res: Response) => {
  try {
    const { includeStaffNames } = req.query
    const users = await prisma.user.findMany({
      select: {
        ...publicUser,
        ...(includeStaffNames === 'true' && { staffNames: true }),
      },
    })
    res.json(users.map(describeUser))
  } catch (error) {
    console.error('Error listing users:', error)
    res.status(500).json({ error: 'Failed to list users' })
  }
}

export const getUserStaffNames = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const user = await prisma.user.findUnique({
      where: { id },
      select: { staffNames: true },
    })
    if (!user) {
      return res.status(404).json({ error: 'User not found' })
    }
    const staffNames = Array.isArray(user.staffNames) ? user.staffNames : (user.staffNames ? [] : [])
    res.json({ staffNames })
  } catch (error) {
    console.error('Error fetching user staff names:', error)
    res.status(500).json({ error: 'Failed to fetch staff names' })
  }
}

export const updateUserStaffNames = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const { staffNames } = req.body

    if (!Array.isArray(staffNames)) {
      return res.status(400).json({ error: 'staffNames must be an array of strings' })
    }

    const validNames = staffNames
      .filter((n: unknown) => typeof n === 'string' && n.trim())
      .map((n: string) => n.trim().toUpperCase())

    await prisma.user.update({
      where: { id },
      data: { staffNames: validNames },
    })

    res.json({ staffNames: validNames })
  } catch (error) {
    console.error('Error updating user staff names:', error)
    res.status(500).json({ error: 'Failed to update staff names' })
  }
}

const publicUser = {
  id: true, username: true, role: true, locationId: true, createdAt: true, updatedAt: true,
  location: { select: { name: true, isDeliveryLocation: true } },
} satisfies Prisma.UserSelect

function describeUser({ location, ...account }: Prisma.UserGetPayload<{ select: typeof publicUser }>) {
  return {
    ...account,
    locationName: location?.name ?? null,
    isDeliveryLocation: account.role !== 'ADMIN' && !!location?.isDeliveryLocation,
  }
}

function userError(res: Response, error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') return res.status(409).json({ error: 'Numele de utilizator există deja.' })
    if (error.code === 'P2025') return res.status(404).json({ error: 'Contul nu a fost găsit.' })
  }
  return res.status(500).json({ error: 'Modificarea contului a eșuat.' })
}

export const createUser = (req: Request, res: Response) => saveUser(req, res)
export const updateUser = (req: Request, res: Response) => saveUser(req, res, req.params.id)

async function saveUser(req: Request, res: Response, id?: string) {
  try {
    const existing = id ? await prisma.user.findUnique({ where: { id }, select: publicUser }) : null
    if (id && !existing) return res.status(404).json({ error: 'Contul nu a fost găsit.' })
    const { username = existing?.username, password, isDeliveryLocation } = req.body ?? {}
    const name = typeof username === 'string' ? username.trim() : ''
    if (existing?.role === 'LABORATORY' || req.body?.role !== undefined || req.body?.locationId !== undefined) {
      return res.status(403).json({ error: 'Rolurile și contul LABORATOR sunt protejate.' })
    }
    const admin = existing?.role === 'ADMIN'
    if (!name || name.includes('\0') || (admin ? name !== existing?.username :
      ['admin', 'laborator'].includes(name.toLowerCase()))) {
      return res.status(400).json({ error: 'Nume de utilizator invalid sau rezervat.' })
    }
    const changePassword = !existing || (password !== undefined && password !== '')
    const role = existing?.role ?? 'STORE'
    if (changePassword && !validNewPassword(password, role)) {
      return res.status(400).json({ error: `Parola trebuie să aibă minimum ${passwordMinimum(role)} caractere și maximum 72 de octeți.` })
    }
    const hash = changePassword ? await bcrypt.hash(password, 12) : undefined
    if (!id && hash) {
      const user = await prisma.user.create({
        data: {
          username: name, password: hash, role: 'STORE',
          location: { create: { name, isDeliveryLocation: isDeliveryLocation === true } },
        },
        select: publicUser,
      })
      return res.status(201).json(describeUser(user))
    }
    // A login rename leaves the physical location and its stock intact.
    const user = await prisma.user.update({
      where: { id },
      data: {
        username: name, password: hash,
        ...(!admin && existing?.locationId && typeof isDeliveryLocation === 'boolean' &&
          { location: { update: { isDeliveryLocation } } }),
      },
      select: publicUser,
    })
    return res.json(describeUser(user))
  } catch (error) { return userError(res, error) }
}

export const deleteUser = async (req: Request, res: Response) => {
  try {
    const deleted = await prisma.$transaction(async tx => {
      const shop = await tx.user.findFirst({ where: { id: req.params.id, role: 'STORE' }, select: { locationId: true } })
      if (!shop) return false
      await tx.user.delete({ where: { id: req.params.id } })
      if (shop.locationId) {
        await tx.location.updateMany({
          where: { id: shop.locationId, users: { none: {} } }, data: { isDeliveryLocation: false },
        })
      }
      return true
    })
    if (!deleted) return res.status(400).json({ error: 'Contul nu poate fi șters.' })
    res.json({ success: true })
  } catch (error) { return userError(res, error) }
}

export const downloadFoaieDeZahar = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const order = await prisma.order.findUnique({
      where: { id },
      include: {
        photos: true,
      },
    })

    if (!order) {
      return res.status(404).json({ error: 'Order not found' })
    }

    console.log(`Looking for foaie de zahar for order ${order.orderNumber} (id: ${id})`, {
      totalPhotos: order.photos.length,
      photos: order.photos.map(p => ({
        id: p.id,
        url: p.url,
        path: p.path,
        isFoaieDeZahar: (p as any).isFoaieDeZahar,
      })),
    })

    const photoId = typeof req.query.photoId === 'string' ? req.query.photoId : undefined
    const candidates = photoId ? order.photos.filter(photo => photo.id === photoId) : order.photos
    let foaieDeZaharPhoto = candidates.find(photo => photo.isFoaieDeZahar)

    // If not found, try to find by filename pattern in path or URL
    if (!foaieDeZaharPhoto) {
      console.log('No photo with isFoaieDeZahar flag found, trying filename pattern match')
      foaieDeZaharPhoto = candidates.find(photo => {
        const pathMatch = photo.path?.toLowerCase().includes('foaie-de-zahar')
        const urlMatch = photo.url?.toLowerCase().includes('foaie-de-zahar')
        return pathMatch || urlMatch
      })
    }

    if (!foaieDeZaharPhoto) {
      console.error(`Foaie de zahar photo not found for order ${order.orderNumber}`, {
        orderId: id,
        orderNumber: order.orderNumber,
        availablePhotos: order.photos.map(p => ({
          id: p.id,
          url: p.url,
          path: p.path,
          isFoaieDeZahar: (p as any).isFoaieDeZahar,
        })),
      })
      return res.status(404).json({ 
        error: 'Foaie de zahar photo not found for this order',
        orderNumber: order.orderNumber,
        availablePhotosCount: order.photos.length,
      })
    }

    if (!foaieDeZaharPhoto.path) {
      console.error(`Photo path missing for order ${order.orderNumber}`, {
        photoId: foaieDeZaharPhoto.id,
        url: foaieDeZaharPhoto.url,
      })
      return res.status(404).json({ error: 'Photo file path not found' })
    }

    const fs = require('fs')
    const path = require('path')
    // Use Railway persistent volume for production, local directory for development
    const STORAGE_BASE = process.env.STORAGE_BASE || process.env.RAILWAY_VOLUME_MOUNT_PATH || process.cwd()
    const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(STORAGE_BASE, 'uploads')
    
    // Try multiple path resolution strategies
    let filePath = foaieDeZaharPhoto.path
    let resolvedPath: string | null = null

    // Strategy 1: Use path as-is if it exists
    if (filePath && fs.existsSync(filePath)) {
      resolvedPath = filePath
      console.log(`File found at original path: ${filePath}`)
    } else {
      // Strategy 2: Try constructing from URL (extract filename and use UPLOAD_DIR)
      if (foaieDeZaharPhoto.url) {
        const urlPath = foaieDeZaharPhoto.url.replace(/^\/uploads\//, '')
        const pathFromUrl = path.join(UPLOAD_DIR, urlPath)
        if (fs.existsSync(pathFromUrl)) {
          resolvedPath = pathFromUrl
          console.log(`File found using URL path: ${pathFromUrl}`)
        }
      }
      
      // Strategy 3: If path is absolute (Railway path like /app/backend/uploads/...), try as-is
      if (!resolvedPath && filePath && path.isAbsolute(filePath)) {
        // On Railway, the path might be correct but process.cwd() might be different
        // Try the path as-is first
        if (fs.existsSync(filePath)) {
          resolvedPath = filePath
          console.log(`File found at absolute Railway path: ${filePath}`)
        } else {
          // Try constructing from UPLOAD_DIR + filename
          const filename = path.basename(filePath)
          const pathFromUploadDir = path.join(UPLOAD_DIR, filename)
          if (fs.existsSync(pathFromUploadDir)) {
            resolvedPath = pathFromUploadDir
            console.log(`File found at UPLOAD_DIR: ${pathFromUploadDir}`)
          }
        }
      }
      
      // Strategy 4: Try relative to process.cwd()
      if (!resolvedPath && filePath) {
        const relativePath = path.isAbsolute(filePath)
          ? path.join(process.cwd(), path.basename(filePath))
          : path.join(process.cwd(), filePath)
        if (fs.existsSync(relativePath)) {
          resolvedPath = relativePath
          console.log(`File found at relative path: ${relativePath}`)
        }
      }
    }

    if (!resolvedPath) {
      // Final fallback: Try to serve via static route redirect
      // This handles cases where files might be accessible via /uploads but path resolution failed
      if (foaieDeZaharPhoto.url && foaieDeZaharPhoto.url.startsWith('/uploads/')) {
        console.log(`File not found via direct path, trying static route redirect for order ${order.orderNumber}`)
        console.log(`Redirecting to: ${foaieDeZaharPhoto.url}`)
        
        // Try to check if file exists via static route by attempting to read it
        const urlFilename = foaieDeZaharPhoto.url.replace(/^\/uploads\//, '')
        const staticPath = path.join(UPLOAD_DIR, urlFilename)
        
        // One more attempt with the exact filename from URL
        if (fs.existsSync(staticPath)) {
          resolvedPath = staticPath
          console.log(`File found via static route path: ${staticPath}`)
        } else {
          // List available files in uploads directory for debugging (first 10)
          try {
            const uploadFiles = fs.readdirSync(UPLOAD_DIR).slice(0, 10)
            console.log(`Available files in uploads (first 10):`, uploadFiles)
          } catch (err) {
            console.log(`Could not read uploads directory: ${err}`)
          }
          
          console.error(`Photo file not found on disk for order ${order.orderNumber}`, {
            originalPath: filePath,
            url: foaieDeZaharPhoto.url,
            uploadDir: UPLOAD_DIR,
            cwd: process.cwd(),
            staticPath: staticPath,
            triedPaths: [
              filePath,
              foaieDeZaharPhoto.url ? path.join(UPLOAD_DIR, foaieDeZaharPhoto.url.replace(/^\/uploads\//, '')) : null,
              filePath ? path.join(UPLOAD_DIR, path.basename(filePath)) : null,
              staticPath,
            ].filter(Boolean),
          })
          
          // Return 404 with detailed error
          return res.status(404).json({ 
            error: 'Photo file not found on disk',
            message: `The file for order ${order.orderNumber} does not exist on the server. The file may have been deleted or never uploaded to Railway.`,
            path: filePath,
            url: foaieDeZaharPhoto.url,
            uploadDir: UPLOAD_DIR,
            orderNumber: order.orderNumber,
          })
        }
      } else {
        console.error(`Photo file not found on disk for order ${order.orderNumber}`, {
          originalPath: filePath,
          url: foaieDeZaharPhoto.url,
          uploadDir: UPLOAD_DIR,
          cwd: process.cwd(),
          triedPaths: [
            filePath,
            foaieDeZaharPhoto.url ? path.join(UPLOAD_DIR, foaieDeZaharPhoto.url.replace(/^\/uploads\//, '')) : null,
            filePath ? path.join(UPLOAD_DIR, path.basename(filePath)) : null,
          ].filter(Boolean),
        })
        return res.status(404).json({ 
          error: 'Photo file not found on disk',
          path: filePath,
          url: foaieDeZaharPhoto.url,
          uploadDir: UPLOAD_DIR,
        })
      }
    }

    // Send file
    if (!resolvedPath) {
      return res.status(404).json({ 
        error: 'Photo file not found on disk',
        path: filePath,
        url: foaieDeZaharPhoto.url,
        uploadDir: UPLOAD_DIR,
      })
    }

    console.log(`Sending foaie de zahar file for order ${order.orderNumber}: ${resolvedPath}`)
    res.download(resolvedPath, `foaie-de-zahar-order-${order.orderNumber}${path.extname(resolvedPath)}`)
  } catch (error) {
    console.error('Error downloading foaie de zahar photo:', error)
    res.status(500).json({ error: 'Failed to download foaie de zahar photo' })
  }
}

export const listUploadsFiles = async (req: Request, res: Response) => {
  try {
    const fs = require('fs')
    const path = require('path')
    // Use Railway persistent volume for production, local directory for development
    const STORAGE_BASE = process.env.STORAGE_BASE || process.env.RAILWAY_VOLUME_MOUNT_PATH || process.cwd()
    const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(STORAGE_BASE, 'uploads')
    
    let files: string[] = []
    try {
      if (fs.existsSync(UPLOAD_DIR)) {
        files = fs.readdirSync(UPLOAD_DIR)
      }
    } catch (error) {
      console.error('Error reading uploads directory:', error)
    }
    
    // Filter for foaie-de-zahar files
    const foaieDeZaharFiles = files.filter(f => f.toLowerCase().includes('foaie-de-zahar'))
    
    res.json({
      uploadDir: UPLOAD_DIR,
      totalFiles: files.length,
      foaieDeZaharFiles: foaieDeZaharFiles,
      allFiles: files.slice(0, 50), // First 50 files
    })
  } catch (error) {
    console.error('Error listing uploads files:', error)
    res.status(500).json({ error: 'Failed to list uploads files' })
  }
}

export const fixFoaieDeZaharFlags = async (req: Request, res: Response) => {
  try {
    const { orderNumber } = req.query
    
    // Build where clause
    const whereClause: any = {}
    if (orderNumber) {
      whereClause.orderNumber = parseInt(orderNumber as string)
    }

    // Find all orders (or specific order if orderNumber provided)
    const orders = await prisma.order.findMany({
      where: whereClause,
      include: {
        photos: true,
      },
    })

    let fixedCount = 0
    const results: any[] = []

    for (const order of orders) {
      for (const photo of order.photos) {
        // Check if photo has "foaie-de-zahar" in filename but flag is not set
        const hasFoaieDeZaharInName = 
          photo.path?.toLowerCase().includes('foaie-de-zahar') ||
          photo.url?.toLowerCase().includes('foaie-de-zahar')
        
        const isFlagSet = (photo as any).isFoaieDeZahar === true

        if (hasFoaieDeZaharInName && !isFlagSet) {
          try {
            await prisma.photo.update({
              where: { id: photo.id },
              data: { isFoaieDeZahar: true },
            })
            fixedCount++
            results.push({
              orderNumber: order.orderNumber,
              orderId: order.id,
              photoId: photo.id,
              action: 'fixed',
            })
            console.log(`Fixed foaie de zahar flag for order ${order.orderNumber}, photo ${photo.id}`)
          } catch (error) {
            console.error(`Error fixing photo ${photo.id} for order ${order.orderNumber}:`, error)
            results.push({
              orderNumber: order.orderNumber,
              orderId: order.id,
              photoId: photo.id,
              action: 'error',
              error: error instanceof Error ? error.message : 'Unknown error',
            })
          }
        }
      }
    }

    res.json({
      message: `Fixed ${fixedCount} photo(s)`,
      fixedCount,
      totalOrdersChecked: orders.length,
      results,
    })
  } catch (error) {
    console.error('Error fixing foaie de zahar flags:', error)
    res.status(500).json({ error: 'Failed to fix foaie de zahar flags' })
  }
}

export const deleteOrders = async (req: Request, res: Response) => {
  try {
    const { orderIds } = req.body ?? {}
    if (!Array.isArray(orderIds) || !orderIds.length || orderIds.some(id => typeof id !== 'string' || !id)) {
      return res.status(400).json({ error: 'orderIds must be a non-empty array of IDs' })
    }

    const orders = await prisma.$transaction(async tx => {
      // Serialize against edits so staged photos cannot be committed between
      // collecting file references and the cascading order delete.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Order" WHERE id IN (${Prisma.join(orderIds)}) ORDER BY id FOR UPDATE
      `
      if (!locked.length) return []
      const where = { id: { in: locked.map(order => order.id) } }
      const rows = await tx.order.findMany({
        where, select: { pdfPath: true, photos: { select: { url: true, path: true } } },
      })
      await tx.uploadPhoto.deleteMany({ where: { linkedPhoto: { orderId: where.id } } })
      await tx.order.deleteMany({ where })
      return rows
    })
    if (!orders.length) return res.status(404).json({ error: 'No orders found with the provided IDs' })

    const files = await removeUnreferencedPhotos(prisma, orders.flatMap(order => order.photos))
    const base = process.env.STORAGE_BASE || process.env.RAILWAY_VOLUME_MOUNT_PATH || process.cwd()
    const pdfDir = path.resolve(process.env.PDF_DIR || path.join(base, 'pdfs'))
    for (const { pdfPath } of orders) {
      if (!pdfPath || path.dirname(path.resolve(pdfPath)) !== pdfDir || !/\.pdf$/i.test(pdfPath)) continue
      try {
        if (await prisma.order.findFirst({ where: { pdfPath }, select: { id: true } })) continue
        await unlink(pdfPath)
        files.deletedFiles++
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') files.failedFiles++
      }
    }
    res.json({ success: true, deletedOrders: orders.length, ...files })
  } catch (error) {
    console.error('Error deleting orders:', error)
    res.status(500).json({ error: 'Failed to delete orders' })
  }
}
