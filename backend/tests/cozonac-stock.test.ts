import assert from 'node:assert/strict'
import test from 'node:test'
import { deriveCozonacBalance } from '../src/utils/cozonacStock'

test('continues recording sales from negative stock and permits undoing recorded sales', () => {
  const deficit = deriveCozonacBalance({ quantity: 2, soldSinceSet: 0 }, 'sell', 5)
  const next = deriveCozonacBalance(deficit, 'sell', 4)
  assert.deepEqual(next, { quantity: -7, soldSinceSet: 9 })
  assert.deepEqual(deriveCozonacBalance(next, 'undo', 2), { quantity: -5, soldSinceSet: 7 })
  assert.throws(() => deriveCozonacBalance(next, 'undo', 10), /Cantitatea de anulat/)
  assert.throws(() => deriveCozonacBalance(next, 'allocate', 1), /Stoc insuficient/)
})

test('shipment reversals adjust available stock without changing recorded sales', () => {
  const balance = { quantity: 1, soldSinceSet: 3 }
  assert.deepEqual(deriveCozonacBalance(balance, 'unship-lab-return', 5), { quantity: 6, soldSinceSet: 3 })
  assert.deepEqual(deriveCozonacBalance(balance, 'unship-store-debit', 5), { quantity: -4, soldSinceSet: 3 })
  assert.deepEqual(deriveCozonacBalance(balance, 'unship-local-release', 5), { quantity: 6, soldSinceSet: 3 })
})
