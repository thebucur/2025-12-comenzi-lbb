import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import express from 'express'
import { google } from 'googleapis'
import { cozonacUser } from './cozonac-fixtures'

test('live cozonac totals, stock, print snapshots and order access', async t => {
  const product = { key: 'ncsr', name: 'NCSR', size: 'large' }
  const manual = { key: 'custom:small:mar', name: 'Măr și scorțișoară', size: 'small' }
  const date = '2026-12-19'
  const tomorrow = '2026-12-20'
  const order = (id: string, quantity: number, sent: boolean, locationId = 'shop', pickupDay = date, item = product) => ({
    id, number: Number(id), clientName: 'Test', createdById: 'owner', method: 'pickup', locationId, locationName: 'Test',
    pickupDay, pickupTime: sent ? '11:00' : '13:00', deliveredAt: null as Date | null, sentAt: sent ? new Date() : null,
    updatedAt: new Date(), cancelledAt: null as Date | null,
    items: [{ ...item, quantity }],
  })
  const orders = [
    order('1', 80, true), order('2', 10, false, 'other-shop'), order('3', 10, false),
    order('4', 6, false, 'lab', tomorrow, manual), order('5', 50, false, 'shop', '2026-12-18'),
  ]
  orders[3].deliveredAt = new Date()
  const stock = [{ ...product, quantity: 3 }, { ...manual, quantity: -2 }]
  let recipientEmail = 'printer@example.invalid'
  const receipts: { messageId: string; kind: string; orderId: string }[] = []
  const tx = {
    cozonacPrintReceipt: { createMany: async ({ data }: any) => receipts.push(...data) },
    cozonacOrder: {
      findMany: async ({ where: { pickupDay, pickupTime, locationId, cancelledAt } }: any) => orders.filter(row =>
        (cancelledAt !== null || !row.cancelledAt) && (!locationId || row.locationId === locationId) &&
        (pickupTime === undefined || (pickupTime === '' ? !row.pickupTime : row.pickupTime.startsWith(pickupTime.startsWith))) &&
        (typeof pickupDay === 'string' ? row.pickupDay === pickupDay : pickupDay.in
          ? pickupDay.in.includes(row.pickupDay) : row.pickupDay >= pickupDay.gte && row.pickupDay <= pickupDay.lte)),
      findUnique: async ({ where }: any) => orders.find(row => row.id === where.id),
    },
    cozonacBalance: { findMany: async () => stock },
    globalConfig: { findUnique: async () => ({ value: { recipientEmail } }) },
  }
  const singleton = globalThis as typeof globalThis & { prisma: unknown }
  const previous = singleton.prisma
  const env = process.env
  process.env = { ...env, GMAIL_SENDER: 'test@example.invalid', GMAIL_CLIENT_ID: 'test', GMAIL_CLIENT_SECRET: 'test', GMAIL_REFRESH_TOKEN: 'test' }
  singleton.prisma = { ...tx, $connect: async () => {}, $disconnect: async () => {}, $transaction: (fn: any) => fn(tx) }
  t.after(() => { singleton.prisma = previous; process.env = env })
  const messages: string[] = []
  let fail = false
  t.mock.method(google, 'gmail', () => ({ users: { messages: { send: async ({ requestBody }: any) => {
    if (fail) throw new Error('Rejected')
    messages.push(Buffer.from(requestBody.raw, 'base64url').toString())
    return { data: { id: 'mail-' + messages.length } }
  } } } }))
  const { default: router } = await import('../src/routes/cozonac-overview.routes')
  const app = express().use(express.json()).use((req, _res, next) => {
    req.user = cozonacUser(req.header('x-test-user')!)
    next()
  }).use(router)
  app.post('/dispatch', (_req, res) => { orders[1].sentAt = new Date(); res.json({}) })
  app.post('/orders', (_req, res) => { orders.push(order('6', 5, false, 'other-shop')); res.json({}) })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const request = (path: string, body?: object, user = 'laboratory') =>
    fetch('http://127.0.0.1:' + (server.address() as AddressInfo).port + path, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { 'x-test-user': user, 'Content-Type': 'application/json' },
    })
  const range = '&from=' + date + '&to=' + tomorrow
  const daily = '/overview?kind=daily' + range
  const day = daily + '&days=' + date
  assert.equal((await request(day, undefined, 'shop')).status, 403)
  assert.equal((await request(daily + '&days=2026-12-21')).status, 400)
  const first = await (await request(day)).json()
  assert.deepEqual(first.groups[0].totals, [100])
  const waiting = request(day + '&cursor=' + first.cursor + '&version=' + first.version)
  await request('/dispatch', {})
  const second = await (await waiting).json()
  assert.deepEqual(second, { cursor: second.cursor, version: first.version })
  assert.notEqual(second.cursor, first.cursor)
  await request('/orders', {})
  const third = await (await request(day)).json()
  assert.deepEqual(third.groups[0].totals, [105])
  const both = await (await request(day + ',' + tomorrow)).json()
  assert.deepEqual(both.groups.map((g: any) => g.totals), [[105], [6]])
  assert.equal(both.groups[1].rows[0].name, manual.name)
  const total = await (await request(daily)).json()
  assert.deepEqual(total.groups[0].totals, [111])
  const plan = await (await request('/overview?kind=production' + range)).json()
  assert.deepEqual(plan.groups.map((g: any) => g.totals), [[12], [2]])
  const gross = await (await request('/overview?kind=production&mode=ordered' + range)).json()
  assert.deepEqual(gross.groups.map((g: any) => g.totals), [[105], [6]])
  assert.equal((await request('/print', { ...both, printDay: '2026-12-22' })).status, 400)
  assert.equal((await request('/print', first)).status, 409)
  assert.equal((await request('/print', both, 'shop')).status, 403)
  const printOrder = { kind: 'order', id: '1' }
  assert.equal((await request('/print', printOrder, 'other-shop')).status, 404)
  assert.equal(messages.length, 0)
  for (const payload of [{ ...both, printDay: tomorrow }, both, total, plan, gross, printOrder]) {
    const response = await request('/print', { ...payload, recipientEmail: 'ignore@example.invalid' }, payload === printOrder ? 'shop' : 'admin')
    assert.deepEqual(await response.json(), { emailSent: true })
  }
  assert.equal(messages.length, 6)
  const included = (mail: number) => receipts.filter(row => row.messageId === 'mail-' + mail).map(row => row.orderId)
  assert.deepEqual(included(1), ['4'])
  assert.deepEqual(included(2), ['1', '2', '3', '4', '6'])
  assert.deepEqual(included(4), [])
  assert.deepEqual(included(5), ['1', '2', '3', '4', '6'])
  assert.deepEqual(included(6), ['1'])
  for (const message of messages) {
    assert.match(message, /To: printer@example\.invalid/)
    assert.doesNotMatch(message, /ignore@example/)
    assert.match(message, /filename="[^"]+\.pdf"\r\n\r\nJVBER/)
  }
  // Check the actual MIME attachments when Poppler is installed.
  if (!spawnSync('pdftotext', ['-v']).error) {
    const texts = messages.map(message => {
      const file = Buffer.from(message.split(/filename="[^"]+\.pdf"\r\n\r\n/)[1].split(/\r?\n--/)[0], 'base64')
      const pdf = spawnSync('pdftotext', ['-layout', '-', '-'], { input: file })
      assert.equal(pdf.status, 0)
      return pdf.stdout.toString()
    })
    for (const text of texts.slice(0, 3)) assert.doesNotMatch(text, /trimise|de trimis/i)
    assert.match(texts[0], /Măr și scorțișoară\s+6/)
    assert.doesNotMatch(texts[0], /NCSR/)
    assert.match(texts[1], /NCSR\s+105/)
    assert.match(texts[1], /Măr și scorțișoară\s+6/)
    assert.match(texts[2], /Total general[\s\S]+Total\s+111/)
    assert.match(texts[3], /Necesar rămas[\s\S]+ora României[\s\S]+NCSR\s+12/)
    assert.match(texts[4], /Total comandat[\s\S]+NCSR\s+105/)
    assert.match(texts[5], /#1C[\s\S]+NCSR\s+80/)
    assert.match(texts[5], /19 decembrie 2026 · 11:00\s+Ridicare din Test/)
  }
  recipientEmail = 'invalid'
  assert.equal((await request('/print', plan)).status, 422)
  recipientEmail = 'printer@example.invalid'
  fail = true
  const prior = receipts.length
  assert.equal((await request('/print', printOrder)).status, 502)
  assert.equal(receipts.length, prior)
  assert.equal(messages.length, 6)

  // A shipped order is already covered. A courier handover covers the other
  // ten units even without a shipment, leaving five units minus three on hand.
  orders[0].deliveredAt = new Date()
  orders[2].method = 'delivery'
  orders[2].locationId = 'lab'
  orders[2].deliveredAt = new Date()
  const afterHandover = await (await request('/overview?kind=production' + range)).json()
  assert.deepEqual(afterHandover.groups[0].totals, [2])
  const afterGross = await (await request('/overview?kind=production&mode=ordered' + range)).json()
  assert.deepEqual(afterGross.groups[0].totals, [105])

  await t.test('dispatch summaries preview and email the same read-only PDF for each scope', async () => {
    fail = false
    orders.push({ ...order('7', 4, false, 'shop', date, manual), pickupTime: '13:30' },
      { ...order('8', 1, false), pickupTime: '' },
      { ...order('9', 90, false), cancelledAt: new Date() })
    const before = structuredClone(orders)
    const path = '/dispatch-summary?day=' + date
    const base = { kind: 'dispatch-summary', day: date, scope: 'day' }
    for (const role of ['shop', 'admin']) {
      assert.equal((await request(path + '&scope=day', undefined, role)).status, 403)
      assert.equal((await request('/print', base, role)).status, 403)
    }
    for (const invalid of ['hour', 'hour&hour=24', 'location', 'day&locationId=shop', 'unknown']) {
      assert.equal((await request(path + '&scope=' + invalid)).status, 400)
    }
    assert.equal((await request(path + '&scope=hour&hour=08')).status, 404)
    assert.equal((await request('/print', { ...base, version: 'outdated' })).status, 409)
    assert.equal(messages.length, 6)
    for (const selection of [
      { scope: 'day' }, { scope: 'hour', hour: '13' }, { scope: 'location', locationId: 'shop' }, { scope: 'hour', hour: 'none' },
    ]) {
      const count = messages.length
      const previousReceipts = receipts.length
      const response = await request(path + '&' + new URLSearchParams(Object.entries(selection)))
      assert.equal(response.status, 200)
      assert.match(response.headers.get('content-disposition')!, /^inline;/)
      assert.equal(response.headers.get('content-type'), 'application/pdf')
      const version = response.headers.get('x-report-version')
      assert.ok(version)
      const pdf = Buffer.from(await response.arrayBuffer())
      assert.equal(messages.length, count)
      assert.equal(receipts.length, previousReceipts)
      const print = await request('/print', { ...base, ...selection, version })
      assert.equal(print.status, 200)
      assert.equal(messages.length, count + 1)
      assert.deepEqual(included(count + 1), selection.scope === 'day' ? ['1', '2', '3', '6', '7', '8']
        : selection.scope === 'location' ? ['1', '7', '8'] : selection.hour === 'none' ? ['8'] : ['2', '3', '6', '7'])
      const mime = messages[count]
      assert.match(mime, /To: printer@example\.invalid/)
      const file = Buffer.from(mime.split(/filename="[^"]+\.pdf"\r\n\r\n/)[1].split(/\r?\n--/)[0], 'base64')
      assert.deepEqual(file, pdf)
      const extracted = spawnSync('pdftotext', ['-layout', '-', '-'], { input: pdf })
      if (extracted.error) continue
      assert.equal(extracted.status, 0)
      const text = extracted.stdout.toString()
      assert.match(text, /19 decembrie 2026/)
      assert.doesNotMatch(text, /#\d|comandă|predată/i)
      if (selection.hour === 'none') {
        assert.match(text, /Fără oră\s+1 bucată\s+NCSR\s+1/)
        assert.doesNotMatch(text, /:00/)
        continue
      }
      if (selection.scope === 'location') {
        assert.match(text, /Test[\s\S]+13:00–14:00\s+4 bucăți\s+Măr și scorțișoară\s+4/)
      } else {
        assert.doesNotMatch(text, /Test/)
        assert.match(text, /13:00–14:00\s+29 bucăți\s+NCSR\s+25\s+Măr și scorțișoară\s+4/)
      }
      if (selection.scope === 'hour') assert.doesNotMatch(text, /11:00|Fără oră/)
      else assert.match(text, /11:00–12:00\s+80 bucăți[\s\S]*13:00–14:00[\s\S]*Fără oră/)
    }
    assert.deepEqual(orders, before)
  })

  await t.test('a long location summary repeats its headers and never splits a manual product row', async t => {
    if (spawnSync('pdftotext', ['-v']).error) return t.skip('Poppler unavailable')
    const items = Array.from({ length: 32 }, (_, i) => ({
      ...manual, key: 'custom:small:produs-' + i, quantity: i + 1,
      name: 'Sortiment ' + i + ' cu nucă, ciocolată, portocală confiată și cremă de migdale ' + i,
    }))
    orders.push({ ...order('10', 1, false, 'long'), items, locationName: 'CARAIMAN', pickupTime: '23:30' })
    const response = await request('/dispatch-summary?day=' + date + '&scope=location&locationId=long')
    const pdf = Buffer.from(await response.arrayBuffer())
    const text = spawnSync('pdftotext', ['-layout', '-', '-'], { input: pdf }).stdout.toString()
    const pages = text.split('\f').filter(page => page.trim())
    assert.ok(pages.length > 1)
    for (const [index, page] of pages.entries()) {
      assert.match(page, /CARAIMAN\s+19 decembrie 2026\s+23:00–00:00/)
      assert.match(page, /528 bucăți/)
      if (index) assert.match(page, /continuare/)
      assert.match(page, /Sortiment/)
      assert.equal(page.match(/Sortiment/g)?.length, page.match(/migdale/g)?.length)
    }
    for (let i = 0; i < items.length; i++) {
      const page = pages.find(page => page.includes('Sortiment ' + i + ' cu'))
      assert.ok(page?.includes('migdale ' + i))
    }
  })

  await t.test('courier print keeps the address and shows an explicit missing time', async t => {
    if (spawnSync('pdftotext', ['-v']).error) return t.skip('Poppler unavailable')
    Object.assign(orders[2], { address: 'Strada Exemplu 12', pickupTime: '' })
    const sent = await request('/print', { kind: 'order', id: '3' })
    assert.equal(sent.status, 200)
    const file = Buffer.from(messages.at(-1)!.split(/filename="[^"]+\.pdf"\r\n\r\n/)[1].split(/\r?\n--/)[0], 'base64')
    const text = spawnSync('pdftotext', ['-layout', '-', '-'], { input: file }).stdout.toString()
    assert.match(text, /19 decembrie 2026 · Fără oră\s+Livrare la adresă[\s\S]+Strada Exemplu 12/)
    assert.doesNotMatch(text, /Ridicare din/)
  })
})
