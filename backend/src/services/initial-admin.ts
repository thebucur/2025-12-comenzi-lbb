import bcrypt from 'bcrypt'
import type { PrismaClient } from '@prisma/client'

// Seeding never changes an existing account. An explicit recovery command is
// required to rotate the admin password on older installations.
export async function initializeAdmin(db: PrismaClient, recover = false) {
  const existing = await db.user.findFirst({ where: { username: { equals: 'admin', mode: 'insensitive' } } })
  if (existing && !recover) {
    if (await bcrypt.compare('0000', existing.password)) {
      console.warn('Contul admin are parola inițială. Folosește comanda admin:recover înainte de lansare.')
    }
    return
  }
  const input = process.env.LBB_INITIAL_ADMIN_PASSWORD
  if (!input || input.trim().length < 12 || Buffer.byteLength(input) > 72) {
    throw new Error('Setează LBB_INITIAL_ADMIN_PASSWORD (minimum 12 caractere, maximum 72 de octeți).')
  }
  const password = await bcrypt.hash(input, 12)
  if (existing) {
    await db.$transaction([
      db.authSession.deleteMany({ where: { userId: existing.id } }),
      db.user.update({ where: { id: existing.id }, data: { password } }),
    ])
  } else {
    await db.user.upsert({ where: { username: 'admin' }, update: {}, create: { username: 'admin', password } })
  }
}
