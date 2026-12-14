import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { initializeAdmin } from '../services/initial-admin'

const db = new PrismaClient()
initializeAdmin(db, process.argv.includes('--recover-admin'))
  .catch(error => { console.error(error.message); process.exitCode = 1 })
  .finally(() => db.$disconnect())
