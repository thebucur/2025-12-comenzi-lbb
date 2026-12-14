import { Request, Response } from 'express'
import prisma from '../lib/prisma'
import bcrypt from 'bcrypt'
import { createSession } from '../middleware/order-edit-session'

export const login = async (req: Request, res: Response) => {
  try {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : ''
    const password = typeof req.body?.password === 'string' ? req.body.password : ''

    if (!username || !password || Buffer.byteLength(password) > 72) {
      return res.status(400).json({ error: 'Username and password are required' })
    }

    const user = await prisma.user.findFirst({
      where: {
        username: {
          equals: username,
          mode: 'insensitive',
        },
      },
    })

    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' })
    }

    const isValidPassword = await bcrypt.compare(password, user.password)
    if (!isValidPassword) {
      return res.status(401).json({ error: 'Invalid credentials' })
    }

    // Admin user must not login from main frontend (wizard) - only via admin panel
    const loginContext = req.body?.loginContext
    const isAdmin = user.username.toLowerCase() === 'admin'
    if (isAdmin && loginContext !== 'admin') {
      return res.status(403).json({
        error: 'Autentificarea utilizatorului admin nu este permisă din aplicația principală.'
      })
    }
    if (loginContext === 'admin' && !isAdmin) {
      return res.status(403).json({ error: 'Panoul de administrare este disponibil administratorului.' })
    }

    if (password === '0000') {
      return res.status(403).json({ error: 'Parola inițială trebuie schimbată de administrator.' })
    }
    await prisma.authSession.deleteMany({ where: { expiresAt: { lte: new Date() } } })
    const orderEditToken = await createSession(user, isAdmin ? 'admin' : 'store')
    const { password: _, ...profile } = user
    res.json({ user: profile, adminAccess: isAdmin, orderEditToken })
  } catch (error) {
    console.error('Error during login:', error)
    res.status(500).json({ error: 'Failed to login' })
  }
}

export const getGlobalConfig = async (req: Request, res: Response) => {
  try {
    // Get all global configs
    const globalConfigs = await prisma.globalConfig.findMany()

    // Build configuration object
    const config: any = {
      sortiment: {},
      decor: {},
      pickupLocations: {},
    }

    globalConfigs.forEach((gc) => {
      if (!config[gc.category]) {
        config[gc.category] = {}
      }
      config[gc.category][gc.key] = gc.value
    })

    res.json(config)
  } catch (error) {
    console.error('Error fetching global config:', error)
    res.status(500).json({ error: 'Failed to fetch configuration' })
  }
}
