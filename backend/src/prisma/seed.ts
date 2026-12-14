import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { initializeAccounts } from '../services/initial-admin'

const db = new PrismaClient()
const recover = process.argv.includes('--recover-admin') ? 'ADMIN' : process.argv.includes('--recover-lab') ? 'LABORATORY' : undefined
initializeAccounts(db, recover)
  .catch(error => { console.error(error.message); process.exitCode = 1 })
  .finally(() => db.$disconnect())
