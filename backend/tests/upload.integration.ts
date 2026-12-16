import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcrypt'
import sharp from 'sharp'

const api = process.env.LBB_TEST_API
const db = process.env.DATABASE_URL

test('simultaneous QR uploads respect each limit, cancellation and order linking', { skip: !api }, async t => {
  assert.ok(api && /^http:\/\/127\.0\.0\.1:\d+\/api$/.test(api))
  assert.ok(db && /^postgresql:\/\/[^/]+@127\.0\.0\.1:\d+\/lbb_verify\w*(\?|$)/.test(db))
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const username = 'QR-' + randomUUID()
  const password = randomUUID()
  await prisma.user.create({ data: { username, password: await bcrypt.hash(password, 4), location: { create: { name: username, isDeliveryLocation: true } } } })
  const post = (path: string, value: object, auth?: string, method = 'POST') =>
    fetch(api + path, { method, headers: { 'Content-Type': 'application/json', ...(auth && { Authorization: auth }) }, body: JSON.stringify(value) })
  const login = await post('/auth/login', { username, password, loginContext: 'store' })
  assert.equal(login.status, 200)
  const staff = 'Bearer ' + (await login.json()).orderEditToken
  const cake = randomUUID()
  const other = randomUUID()
  const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'blue' } }).png().toBuffer()
  const qr = async (id: string, kind: string) => {
    const response = await post('/upload/' + id + '/qr', { kind }, staff)
    assert.equal(response.status, 200)
    return 'Upload ' + (await response.json()).token
  }
  const upload = (id: string, kind: string, grant: string) => {
    const form = new FormData()
    form.append('photo', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'cake.html')
    const suffix = kind === 'sugar' ? '/foaie-de-zahar' : kind === 'other' ? '?otherProducts=true' : ''
    return fetch(api + '/upload/' + id + suffix, { method: 'POST', headers: { Authorization: grant }, body: form })
  }
  for (const [id, kind, limit] of [[cake, 'model', 3], [cake, 'sugar', 1], [other, 'other', 2]] as const) {
    const grant = await qr(id, kind)
    for (let i = 1; i < limit; i++) assert.equal((await upload(id, kind, grant)).status, 200)
    const concurrent = await Promise.all([upload(id, kind, grant), upload(id, kind, grant)])
    assert.deepEqual(concurrent.map(response => response.status).sort(), [200, 400])
  }
  const grant = await qr(cake, 'model')
  assert.equal((await upload(other, 'model', grant)).status, 401)
  assert.equal((await upload(cake, 'sugar', grant)).status, 401)
  const delivery = { deliveryMethod: 'ridicare', location: 'NORD', pickupDate: '2099-12-25', pickupTime: '15:30' }
  const decoration = { coating: 'Frișcă', decorType: 'Simplu' }
  const response = await post('/orders', {
    idempotencyKey: randomUUID(), clientName: 'Test', pickupDate: '2099-12-24', phoneNumber: '0700000000',
    deliveryMethod: 'ridicare', location: username, staffName: 'Test', coating: 'Frișcă', decorType: 'Simplu',
    otherProducts: ['Pachet', '', ...Array.from({ length: 210 }, (_, i) => 'PRODUS' + String(i).padStart(3, '0')), '"Mesaj final"'].join('\n'),
    cakes: [
      { cakeType: 'Vanilie', weight: '1 KG', position: 1, photoKey: cake, details: { decoration, excludedIngredients: ['fără nuci'] } },
      { cakeType: 'Cacao', weight: '1 KG', position: 2, details: { delivery, decoration, excludedIngredients: ['cocos'] } },
    ], uploadSessionId: other,
  }, staff)
  assert.equal(response.status, 201)
  const order = await response.json()
  assert.equal(order.photos.length, 6)
  assert.ok(order.otherProducts.includes('PRODUS209'))
  assert.equal((await upload(cake, 'model', grant)).status, 409)
  const sugar = order.photos.find((p: { isFoaieDeZahar: boolean }) => p.isFoaieDeZahar)
  assert.equal(sugar.cakeKey, cake)
  const url = new URL(sugar.url, api)
  assert.equal(url.origin, new URL(api).origin)
  const original = await fetch(url)
  assert.equal(original.status, 200)
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), png)
  assert.deepEqual(order.cakes[0].details.excludedIngredients, ['nuci'])
  const saved = await post('/orders/' + order.id, {
    expectedUpdatedAt: order.updatedAt, removePhotoIds: [sugar.id],
    cakes: [{ id: order.cakes[0].id }, { id: order.cakes[1].id, excludedIngredients: ['migdale'] }],
  }, staff, 'PUT')
  assert.equal(saved.status, 200)
  const updated = await saved.json()
  assert.equal(updated.photos.length, 5)
  assert.equal(updated.cakes[0].photoKey, cake)
  assert.deepEqual(updated.cakes[0].details.excludedIngredients, ['nuci'])
  assert.deepEqual(updated.cakes[1].details.excludedIngredients, ['migdale'])
  assert.deepEqual(updated.cakes[1].details.delivery, { ...delivery, address: null })
  assert.equal((await post('/orders/' + order.id + '/generate-pdf', { sendEmail: false }, staff)).status, 200)
  assert.notEqual((await fetch(url)).status, 200)
  const cancelled = randomUUID()
  const ticket = await qr(cancelled, 'other')
  assert.equal((await upload(cancelled, 'other', ticket)).status, 200)
  assert.equal((await post('/upload/' + cancelled, {}, staff, 'DELETE')).status, 204)
  assert.equal((await upload(cancelled, 'other', ticket)).status, 409)
  assert.equal(await prisma.uploadPhoto.count({ where: { uploadSessionId: cancelled } }), 0)
})
