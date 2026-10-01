import assert from 'node:assert/strict'
import test from 'node:test'

import {
  formatPhoneDisplay,
  getPhoneValidationError,
  isCompletePhoneNumber,
  normalizePhoneDigits,
} from '../src/utils/phone.ts'

for (const value of [
  '+40 727 113 143',
  '+40727113143',
  '40 727 113 143',
  '0040 727 113 143',
  '\u200e+40\u00a0727\u202f113\u00a0143\u200e',
]) {
  test(`normalizes Romanian international number ${JSON.stringify(value)}`, () => {
    assert.equal(normalizePhoneDigits(value), '0727113143')
    assert.equal(isCompletePhoneNumber(value), true)
    assert.equal(getPhoneValidationError(value), null)
    assert.equal(formatPhoneDisplay(value), '0727113143')
  })
}

test('preserves national numbers and strips their separators', () => {
  assert.equal(normalizePhoneDigits('0727113143'), '0727113143')
  assert.equal(normalizePhoneDigits('0727 113 143'), '0727113143')
  assert.equal(normalizePhoneDigits('0727-113-143'), '0727113143')
})

test('allows empty optional phone numbers and partial typing', () => {
  assert.equal(normalizePhoneDigits(''), '')
  assert.equal(isCompletePhoneNumber(''), true)
  assert.equal(getPhoneValidationError(''), null)
  assert.equal(normalizePhoneDigits('07'), '07')
  assert.equal(isCompletePhoneNumber('07'), false)
})

test('keeps invalid or foreign numbers invalid', () => {
  for (const value of ['+40 727 113 14', '+40 727 113 1439', '+40 227 113 143', '+44 727 113 143']) {
    assert.equal(isCompletePhoneNumber(value), false, value)
    assert.notEqual(getPhoneValidationError(value), null, value)
  }
})

test('preserves display compatibility with legacy eight-digit phone numbers', () => {
  assert.equal(formatPhoneDisplay('27113143'), '0727113143')
})
