import express from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import path from 'path'
import { PrismaClient } from '@prisma/client'
import { initializeAccounts } from './services/initial-admin'
import { checkPrivateFile, privateFiles } from './middleware/private-files'
import prisma from './lib/prisma'
import ordersRoutes from './routes/orders.routes'
import cozonacOverviewRoutes from './routes/cozonac-overview.routes'
import cozonacOrdersRoutes from './routes/cozonac-orders.routes'
import cozonacOperationsRoutes from './routes/cozonac-operations.routes'
import cozonacReportsRoutes from './routes/cozonac-reports.routes'
import { authenticateOrderEditor, requireOperator } from './middleware/order-edit-session'
import uploadRoutes from './routes/upload.routes'
import reportsRoutes from './routes/reports.routes'
import adminRoutes from './routes/admin.routes'
import authRoutes from './routes/auth.routes'
import configRoutes from './routes/config.routes'
import inventoryRoutes from './routes/inventory.routes'
import inventoryProductsRoutes from './routes/inventory-products.routes'
import aiRoutes from './routes/ai.routes'

// Load .env from backend folder — try multiple strategies to ensure it's found
const envCandidates = [
  path.resolve(__dirname, '..', '.env'),
  path.resolve(process.cwd(), '.env'),
]
let envLoaded = false
for (const candidate of envCandidates) {
  const result = dotenv.config({ path: candidate })
  if (!result.error) {
    console.log(`[dotenv] Loaded .env from: ${candidate}`)
    envLoaded = true
    break
  }
}
if (!envLoaded) {
  console.warn('[dotenv] Could not load .env from any candidate path:', envCandidates)
  dotenv.config()
}

// Build marker to verify deployed code version
const BUILD_VERSION = process.env.RAILWAY_GIT_COMMIT_SHA || 'local'
if (process.env.NODE_ENV === 'production' && (process.env.ORDER_EDIT_SESSION_SECRET?.trim().length ?? 0) < 32) {
  throw new Error('ORDER_EDIT_SESSION_SECRET must be configured with at least 32 characters in production.')
}

// Function to automatically seed the database
async function seedDatabase() {
  const prisma = new PrismaClient()
  try {
    console.log('🌱 Starting database seed...')
    
    // Test database connection
    await prisma.$connect()
    console.log('✅ Database connection established')
    
    // Initialize order counter
    await prisma.orderCounter.upsert({
      where: { id: 'global-counter' },
      update: {},
      create: {
        id: 'global-counter',
        lastOrder: 0,
      },
    })
    console.log('✅ Order counter initialized')

    await initializeAccounts(prisma)
    if (!await prisma.location.count({ where: { isDeliveryLocation: true, isProduction: false, canSell: true } })) {
      console.warn('Nicio cofetărie nu este activă pentru ridicare. Configurează locațiile în Administrare.')
    }

    // Seed inventory products if they don't exist
    const categoriesCount = await prisma.inventoryCategory.count()
    if (categoriesCount === 0) {
      console.log('🌱 Seeding inventory products...')
      await seedInventoryProducts(prisma)
      console.log('✅ Inventory products seeded successfully!')
    } else {
      console.log(`✅ Inventory products already exist (${categoriesCount} categories)`)
    }
  } finally {
    await prisma.$disconnect()
  }
}

// Inventory products seeding function
async function seedInventoryProducts(prismaClient: PrismaClient) {
  const INVENTORY_CATEGORIES = [
    {
      name: 'PRODUSE LA BUCATA',
      units: ['buc.', 'g.', 'tv'],
      defaultUnit: 'buc.',
      products: [
        'Amandina', 'Ora 12', 'Ecler frisca', 'Ecler vanilie farta', 'Ecler fistic',
        'Ecler cafea', 'Ecler ciocolata', 'Ecler caramel sarat', 'Savarine', 'Blanche',
        'Kremsnit', 'Extraordinar', 'Mousse X3', 'Mousse fructe de padure', 'Tiramisu cupa',
        'Mura', 'Mousse Snyx / felie', 'Visine pe tocuri', 'Mambo', 'Paris Brest',
        'Pavlova', 'Cannolo siciliani', 'Mini tort amandina', 'Mini tort inima',
        'Mousse fistic', 'Mousse Rocher', 'Pina Colada', 'Pearl', 'Mousse Kaffa',
      ],
    },
    {
      name: 'PRODUSE KG',
      units: ['tv', 'plt', 'rand'],
      defaultUnit: 'tv',
      products: [
        'Saratele', 'Placinta cu mere dulce', 'Placinta cu branza', 'Gobs', 'Turtite cu stafide',
        'Pricomigdale', 'Cornulete', 'Cracker vanzare', 'Cracker cafea', 'Minichoux',
        'Mini eclere', 'Mini eclere cu fistic', 'Mini Paris Brest', 'Minitarte', 'Raffaella',
        'Caramel', 'Meringue', 'Ardealul', 'Tavalita', 'Rulouri vanilie',
        'Rulouri ciocolata', 'Praj cu branza si lam', 'Linzer', 'Alba ca zapada', 'Dubai',
        'Dubai fara zahar', 'Rulada Dubai', 'Mini Excellent', 'Mini Rocher', 'Mix fructe',
      ],
    },
    {
      name: 'TORTURI SI TARTE',
      units: ['felie', 'buc.'],
      defaultUnit: 'felie',
      products: [
        'Tort belcolade intreg', 'Tort belcolade feliat', 'Tort fructe de padure', 'Tort mousse X3',
        'Tort de zmeure', 'Tort de mure', 'Tort Ness feliat', 'Tort amarena',
        'Tort fara zahar', 'Tort padurea neagra', 'Tort Snyx', 'Tort Oreo',
        'Tarta cu branza', 'Bavareza cu portocale', 'Tort de biscuiti', 'Tort Mambo',
        'Tort fistic, ciocolata, zmeure', 'Tort Ferrero Rocher', 'Cinnamon clasic',
        'Cinnamon fistic', 'Cinnamon cafea',
      ],
    },
    {
      name: 'PATISERIE',
      units: ['tv', 'plt'],
      defaultUnit: 'tv',
      products: [
        'Pateuri cu branza', 'Strudele cu mere', 'Rulouri cu branza', 'Mini pateuri',
        'Mini ciuperci', 'Mini carne', 'Cozonac', 'Pasca', 'Croissant zmeure', 'Croissant fistic',
      ],
    },
    {
      name: 'ALTELE',
      units: ['buc.', 'g.'],
      defaultUnit: 'buc.',
      products: ['Alune', 'Mucenici', 'Cozonac fara zahar'],
    },
    {
      name: 'POST',
      units: ['tv', 'plt', 'rand'],
      defaultUnit: 'tv',
      products: [
        'Minciunele', 'Placinta cu dovleac', 'Placinta cu mere', 'Negresa',
        'Baclava', 'Sarailie', 'Sarailie fara zahar', 'Salam de biscuiti',
      ],
    },
  ]

  for (let i = 0; i < INVENTORY_CATEGORIES.length; i++) {
    const categoryData = INVENTORY_CATEGORIES[i]
    
    const category = await prismaClient.inventoryCategory.create({
      data: {
        name: categoryData.name,
        units: categoryData.units,
        defaultUnit: categoryData.defaultUnit,
        displayOrder: i,
      },
    })

    // Create products for this category
    for (let j = 0; j < categoryData.products.length; j++) {
      await prismaClient.inventoryProduct.create({
        data: {
          categoryId: category.id,
          name: categoryData.products[j],
          displayOrder: j,
        },
      })
    }

    console.log(`✅ Created category "${category.name}" with ${categoryData.products.length} products`)
  }
}

const app = express()
const PORT = parseInt(process.env.PORT || '5000', 10)
const HOST = process.env.HOST || '0.0.0.0' // Listen on all network interfaces for mobile access

if (process.env.GMAIL_CLIENT_ID && process.env.GMAIL_REFRESH_TOKEN) {
  console.log('[Email] Gmail OAuth2 configurat')
} else {
  console.warn('[Email] Gmail OAuth2 NECONFIGURAT — setează GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN în .env')
}

// Middleware
// Enhanced CORS configuration for mobile devices and Railway deployment
const allowedOrigins = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3000',
  'http://localhost:5000',
  // Allow all Railway frontend domains
  /^https:\/\/.*\.up\.railway\.app$/,
  /^https:\/\/.*\.railway\.app$/,
  // Allow railway.com for admin panel
  'https://railway.com',
]

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (like mobile apps, Postman, or curl)
    if (!origin) {
      return callback(null, true)
    }
    
    // Check if origin matches allowed patterns
    const isAllowed = allowedOrigins.some(allowed => {
      if (typeof allowed === 'string') {
        return origin === allowed
      } else if (allowed instanceof RegExp) {
        return allowed.test(origin)
      }
      return false
    })
    
    if (isAllowed) {
      callback(null, true)
    } else {
      // In development, allow all origins
      if (process.env.NODE_ENV !== 'production') {
        callback(null, true)
      } else {
        console.warn(`CORS blocked origin: ${origin}`)
        callback(new Error('Not allowed by CORS'))
      }
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  exposedHeaders: ['Content-Length', 'Content-Disposition', 'X-Foo', 'X-Bar'],
  maxAge: 86400, // 24 hours
}))

// Increase body size limit for file uploads
app.use(express.json({ limit: '2mb' }))
app.use(express.urlencoded({ extended: true, limit: '2mb' }))

// Use Railway persistent volume for production, local directory for development
const STORAGE_BASE = process.env.STORAGE_BASE || process.env.RAILWAY_VOLUME_MOUNT_PATH || process.cwd()
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(STORAGE_BASE, 'uploads')
const PDF_DIR = process.env.PDF_DIR || path.join(STORAGE_BASE, 'pdfs')

// Log storage paths on startup
console.log('📁 Storage configuration:')
console.log(`   STORAGE_BASE: ${STORAGE_BASE}`)
console.log(`   UPLOAD_DIR: ${UPLOAD_DIR}`)
console.log(`   PDF_DIR: ${PDF_DIR}`)

app.use('/uploads', checkPrivateFile, express.static(UPLOAD_DIR, { dotfiles: 'deny', index: false, redirect: false }))
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
})
app.use(['/api/orders', '/api/admin/orders', '/api/upload'], privateFiles)

// Health/version endpoint to verify deployed backend build
app.get('/api/version', (_req, res) => {
  res.json({ version: BUILD_VERSION })
})

// Routes
app.use('/api/orders', ordersRoutes)
app.use('/api/cozonaci', authenticateOrderEditor, cozonacOverviewRoutes, cozonacOrdersRoutes, cozonacOperationsRoutes, cozonacReportsRoutes)
app.use('/api/upload', uploadRoutes)
app.use('/api/reports', reportsRoutes)
app.use('/api/admin', adminRoutes)
app.use('/api/auth', authRoutes)
app.use('/api/config', configRoutes)
app.use('/api/inventory', inventoryRoutes)
app.use('/api/inventory-products', inventoryProductsRoutes)
app.use('/api/ai', authenticateOrderEditor, requireOperator, aiRoutes)

app.get('/', (_req, res) => res.json({ message: 'Cake Ordering API' }))

// Health check with database status
app.get('/health', async (req, res) => {
  const healthStatus: any = {
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    memory: {
      used: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
      total: Math.round(process.memoryUsage().heapTotal / 1024 / 1024),
      percentage: Math.round((process.memoryUsage().heapUsed / process.memoryUsage().heapTotal) * 100),
    },
  }

  // Check database connection
  try {
    await prisma.$queryRaw`SELECT 1`
    healthStatus.database = { status: 'connected', error: null }
  } catch (error) {
    healthStatus.database = { 
      status: 'disconnected', 
      error: 'Database unavailable'
    }
    healthStatus.status = 'degraded'
    return res.status(503).json(healthStatus)
  }

  res.json(healthStatus)
})

// Database-specific health check
app.get('/health/db', async (req, res) => {
  try {
    const startTime = Date.now()
    await prisma.$queryRaw`SELECT 1`
    const responseTime = Date.now() - startTime
    
    res.json({
      status: 'ok',
      responseTime: `${responseTime}ms`,
      timestamp: new Date().toISOString(),
      database: 'connected',
    })
  } catch (error) {
    res.status(503).json({
      status: 'error',
      error: 'Database unavailable',
      timestamp: new Date().toISOString(),
      database: 'disconnected',
    })
  }
})

app.use(((error, _req, res, next) => {
  if (res.headersSent) return next(error)
  const status = error.status === 413 ? 413 : error.status === 400 ? 400 : 500
  console.error('Request failed', status, error.code ?? error.name)
  res.status(status).json({ error: status === 500 ? 'Eroare internă.' : 'Cerere invalidă.' })
}) as express.ErrorRequestHandler)
app.use((_req, res) => { res.status(404).json({ error: 'Not Found' }) })

// Initialize database (seed) before starting server
seedDatabase().then(() => {
  startServer()
}).catch((error) => {
  console.error('Database initialization failed:', error.message)
  process.exit(1)
})

function startServer() {
  const server = app.listen(PORT, HOST, () => {
    console.log(`🚀 Server running on http://${HOST}:${PORT}`)
    if (HOST === '0.0.0.0') {
      console.log(`Server is accessible from your local network`)
      console.log(`To find your local IP, run: ipconfig | findstr IPv4 (Windows) or ifconfig (Mac/Linux)`)
    }
  })

  // Graceful shutdown handler
  const gracefulShutdown = async (signal: string) => {
    console.log(`\n${signal} received. Shutting down gracefully...`)
    
    server.close(() => {
      console.log('HTTP server closed')
      
      // Disconnect Prisma
      import('./lib/prisma').then(({ default: prisma }) => {
        prisma.$disconnect()
          .then(() => {
            console.log('Database connection closed')
            process.exit(0)
          })
          .catch((error) => {
            console.error('Error closing database connection:', error)
            process.exit(1)
          })
      })
    })
    
    // Force shutdown after 10 seconds
    setTimeout(() => {
      console.error('Forced shutdown after timeout')
      process.exit(1)
    }, 10000)
  }

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'))
  process.on('SIGINT', () => gracefulShutdown('SIGINT'))
  
  // Handle uncaught errors
  process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled Rejection at:', promise, 'reason:', reason)
  })

  process.on('uncaughtException', (error) => {
    console.error('Uncaught Exception:', error)
    gracefulShutdown('uncaughtException')
  })
}

