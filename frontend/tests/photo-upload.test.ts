import assert from 'node:assert/strict'
import test from 'node:test'
import * as photo from '../src/utils/photoUpload'

const sessionId = '87bb5ef7-f06b-493f-a143-f7b3971f0792'
const token = '1999999999999.' + 'x'.repeat(43)

test('only the QR fragment carries the upload grant and the API gets an explicit scoped header', () => {
  const url = new URL(photo.phoneUploadUrl('https://app.test/', sessionId, 'sugar', token, 3))
  assert.equal(url.pathname, '/upload/' + sessionId)
  assert.equal(url.searchParams.get('cake'), '3')
  assert.equal(url.searchParams.get('type'), 'foaie-de-zahar')
  assert.ok(!url.search.includes(token))
  assert.deepEqual(photo.uploadHeaders(url.hash), { Authorization: 'Upload ' + token })
  assert.equal(photo.uploadHeaders(''), null)
  assert.equal(photo.uploadHeaders('#invalid'), null)
  const other = new URL(photo.phoneUploadUrl('https://app.test', sessionId, 'other', token))
  assert.equal(other.searchParams.get('type'), 'other-products')
  assert.equal(other.searchParams.has('cake'), false)
})

test('rotated access signatures still identify the same pending photo', () => {
  assert.equal(photo.photoPath('/uploads/model.jpg?signature=a'), '/uploads/model.jpg')
  assert.equal(photo.photoPath('https://api.test/uploads/model.jpg?signature=b'), '/uploads/model.jpg')
})

test('LAN QR codes and signed previews use the active port and respect an explicit API host', () => {
  const origin = 'http://localhost:5173'
  assert.equal(photo.lanOrigin(origin, '192.168.10.52'), 'http://192.168.10.52:5173')
  const signed = '/uploads/model.jpg?signature=a'
  assert.equal(photo.resolvePhotoUrl(signed, '/api', origin), origin + signed)
  assert.equal(photo.resolvePhotoUrl(signed, 'https://api.test/api', origin), 'https://api.test' + signed)
})

test('a phone on a LAN without crypto.randomUUID can still initialize the order provider', () => {
  const lan = { getRandomValues: crypto.getRandomValues.bind(crypto) }
  const id = photo.newOrderId(lan)
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.notEqual(photo.newOrderId(lan), id)
})
