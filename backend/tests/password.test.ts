import assert from 'node:assert/strict'
import test from 'node:test'
import { validNewPassword } from '../src/utils/password'

test('administrator and store passwords require eight characters', () => {
  for (const role of ['ADMIN', 'STORE'] as const) {
    assert.equal(validNewPassword(' 1234567 ', role), false)
    assert.equal(validNewPassword('12345678', role), true)
    assert.equal(validNewPassword(undefined, role), false)
  }
})

test('laboratory retains its minimum and bcrypt inputs stay within 72 bytes', () => {
  assert.equal(validNewPassword('a'.repeat(11), 'LABORATORY'), false)
  assert.equal(validNewPassword('a'.repeat(12), 'LABORATORY'), true)
  assert.equal(validNewPassword('ș'.repeat(36), 'ADMIN'), true)
  assert.equal(validNewPassword('ș'.repeat(37), 'ADMIN'), false)
})
