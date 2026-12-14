import test from 'node:test'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcrypt'
import { randomUUID } from 'node:crypto'

const base = process.env.LBB_TEST_API
const db = process.env.DATABASE_URL
test('sessions, orders and files are scoped to the current user', { skip: !base }, async t => {
  assert.ok(base && /^http:\/\/127\.0\.0\.1:\d+\/api$/.test(base))
  assert.ok(db && /^postgresql:\/\/[^/]+@127\.0\.0\.1:\d+\/lbb_verify\w*(\?|$)/.test(db))
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const call = (path: string, token?: string, data?: object, method = data ? 'POST' : 'GET') =>
    fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, body: data && JSON.stringify(data) })
  const password = randomUUID()
  const hash = await bcrypt.hash(password, 4)
  const actors = ['admin', 'SHOP-A', 'SHOP-B']
  for (const username of actors) {
    await prisma.user.upsert({ where: { username }, update: { password: hash }, create: { username, password: hash, location: { create: { name: username, isDeliveryLocation: true } } } })
  }
  const login = async (username: string) => {
    const res = await call('/auth/login', undefined, { username, password, loginContext: username === 'admin' ? 'admin' : 'store' })
    assert.equal(res.status, 200)
    return (await res.json()).orderEditToken as string
  }
  const [admin, shop, other] = await Promise.all(actors.map(login))
  assert.equal((await call('/orders/my-orders', 'SHOP-A')).status, 401)
  const created = await call('/orders', shop, {
    idempotencyKey: randomUUID(), clientName: 'Test', createdByUsername: 'SHOP-B', pickupDate: '2099-01-03',
    phoneNumber: '0700000000', deliveryMethod: 'ridicare', location: 'SHOP-A', staffName: 'Test', otherProducts: 'Test'
  })
  assert.equal(created.status, 201)
  const order = await created.json()
  assert.equal(order.createdByUsername, 'SHOP-A')
  const path = '/orders/' + order.id
  for (const route of [path, path + '/pdf', path + '/generate-pdf']) {
    const payload = route.endsWith('generate-pdf') ? { sendEmail: false } : undefined
    assert.equal((await call(route, undefined, payload)).status, 401)
    assert.equal((await call(route, other, payload)).status, 403)
  }
  assert.equal((await call(path, admin)).status, 200)
  assert.equal((await call(path, shop)).status, 200)
  assert.equal((await call('/admin/users', shop)).status, 403)
  const version = order.updatedAt
  const pdf = await call(path + '/pdf', shop)
  assert.equal(pdf.status, 200)
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF')
  assert.equal((await (await call(path, shop)).json()).updatedAt, version)
  const generated = await call(path + '/generate-pdf', shop, { sendEmail: false })
  assert.equal(generated.status, 200)
  const archived = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
  assert.ok(archived.pdfPath)
  assert.equal(archived.updatedAt.toISOString(), version)
  const update = () => call('/admin' + path, admin, { expectedUpdatedAt: version, clientName: 'Șerban' }, 'PUT')
  assert.equal((await update()).status, 200)
  assert.equal((await update()).status, 409)
  const adminUser = await prisma.user.findUniqueOrThrow({ where: { username: 'admin' } })
  const adminPath = '/admin/users/' + adminUser.id
  assert.equal((await call(adminPath, admin, { username: 'NOT-ADMIN' }, 'PUT')).status, 400)
  assert.equal((await call(adminPath, admin, { password: '0000' }, 'PUT')).status, 400)
  assert.equal((await call(adminPath, admin, undefined, 'DELETE')).status, 400)
  assert.equal((await call('/auth/order-entry', admin, {})).status, 404)
  assert.equal((await call('/orders', admin, {})).status, 403)
  assert.equal((await call('/orders/my-orders', admin)).status, 403)
  assert.equal((await call('/auth/login', undefined, { username: 'admin', password })).status, 403)
  const users = await (await call('/admin/users', admin)).json()
  const lab = users.find((row: any) => row.role === 'LABORATORY')
  assert.equal(lab.locationId, 'lab')
  assert.ok(lab.isDeliveryLocation)
  assert.equal(users.find((row: any) => row.role === 'ADMIN').locationId, 'lab')
  for (const patch of [{ password: randomUUID() }, { role: 'STORE' }, { locationId: null }]) {
    assert.equal((await call('/admin/users/' + lab.id, admin, patch, 'PUT')).status, 403)
  }
  assert.equal((await call('/admin/users/' + lab.id, admin, undefined, 'DELETE')).status, 400)
  const fresh = { username: randomUUID(), password, isDeliveryLocation: true }
  assert.equal((await call('/admin/users', admin, { ...fresh, role: 'LABORATORY' })).status, 403)
  const added = await call('/admin/users', admin, fresh)
  assert.equal(added.status, 201)
  const newShop = await added.json()
  assert.equal(newShop.role, 'STORE')
  assert.notEqual(newShop.locationId, newShop.id)
  assert.equal(newShop.locationName, fresh.username)
  assert.equal((await call('/admin/users/' + newShop.id, admin, undefined, 'DELETE')).status, 200)
  assert.equal((await call('/auth/logout', admin, {})).status, 204)
  assert.equal((await call('/admin/session', admin)).status, 401)
  assert.equal((await call(path, shop)).status, 200)
  await prisma.user.update({ where: { username: 'SHOP-A' }, data: { password: await bcrypt.hash(randomUUID(), 4) } })
  assert.equal((await call(path, shop)).status, 401)
})
