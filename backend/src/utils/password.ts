import type { UserRole } from '@prisma/client'

export function passwordMinimum(role: UserRole) {
  return role === 'LABORATORY' ? 12 : 8
}

export function validNewPassword(value: unknown, role: UserRole): value is string {
  return typeof value === 'string' && Array.from(value.trim()).length >= passwordMinimum(role)
    && Buffer.byteLength(value) <= 72
}
