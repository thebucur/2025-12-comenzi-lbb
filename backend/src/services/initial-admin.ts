import bcrypt from 'bcrypt'
import type { PrismaClient } from '@prisma/client'
import { passwordMinimum, validNewPassword } from '../utils/password'

type Account = 'ADMIN' | 'LABORATORY'

async function ensureAccount(db: PrismaClient, role: Account, recover: boolean) {
  const username = role === 'ADMIN' ? 'admin' : 'LABORATOR'
  const variable = role === 'ADMIN' ? 'LBB_INITIAL_ADMIN_PASSWORD' : 'LBB_INITIAL_LAB_PASSWORD'
  const existing = await db.user.findFirst({ where: { username: { equals: username, mode: 'insensitive' } } })
  if (existing && (existing.role !== role || existing.locationId !== 'lab')) {
    throw new Error('Rol sau locație incorectă pentru ' + username)
  }
  if (existing && !recover) {
    if (await bcrypt.compare('0000', existing.password)) console.warn('Schimbă parola inițială pentru ' + username)
    return
  }
  const input = process.env[variable]
  if (!input && !recover && role === 'LABORATORY') {
    console.warn('Lipsește LABORATOR. Configurează LBB_INITIAL_LAB_PASSWORD pentru inițializare.')
    return
  }
  if (!validNewPassword(input, role)) {
    throw new Error(`Setează ${variable} (minimum ${passwordMinimum(role)} caractere, maximum 72 de octeți).`)
  }
  const password = await bcrypt.hash(input, 12)
  if (existing) {
    await db.$transaction([
      db.authSession.deleteMany({ where: { userId: existing.id } }),
      db.user.update({ where: { id: existing.id }, data: { password } }),
    ])
  } else {
    await db.user.upsert({ where: { username }, update: {}, create: { username, password, role, locationId: 'lab' } })
  }
}

// Normal startup never rotates credentials. Recovery targets one account only.
export async function initializeAccounts(db: PrismaClient, recover?: Account) {
  if (recover) return ensureAccount(db, recover, true)
  await ensureAccount(db, 'ADMIN', false)
  await ensureAccount(db, 'LABORATORY', false)
}
