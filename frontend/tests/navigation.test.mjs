import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { fileURLToPath } from 'node:url'

// Exercise the real routers and storage events without a server or a database.
const origin = 'http://127.0.0.1'
const accounts = [
  { id: 'a', username: 'admin', role: 'ADMIN', locationId: 'lab', locationName: 'Atelier' },
  { id: 'l', username: 'LABORATOR', role: 'LABORATORY', locationId: 'lab', locationName: 'Atelier' },
  { id: 's', username: 'TEST-LOCAL', role: 'STORE', locationId: 'shop', locationName: 'Centru' },
].map(user => ({ ...user, isDeliveryLocation: !!user.locationId, createdAt: '2026-12-01', staffNames: [] }))
let browser
let scripts
before(async () => {
  const { outputFiles } = await build({
    absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
    entryPoints: ['src/main.tsx', 'src/admin-main.tsx'], outdir: 'dist', write: false,
    bundle: true, minify: true, jsx: 'automatic', loader: { '.css': 'empty' },
    define: { 'import.meta.env': JSON.stringify({ DEV: true }) },
  })
  scripts = new Map(outputFiles.map(file => [file.path.endsWith('admin-main.js'), file.text]))
  browser = await chromium.launch()
})
after(async () => browser?.close())

async function fixture(t) {
  const context = await browser.newContext()
  t.after(() => context.close())
  context.setDefaultTimeout(4000)
  await context.route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin) return route.abort()
    if (request.isNavigationRequest()) {
      return route.fulfill({ contentType: 'text/html', body: '<meta charset="utf-8"><div id="root"></div><script src="/app.js"></script>' })
    }
    if (url.pathname === '/app.js') {
      const admin = new URL(request.frame().url()).pathname.startsWith('/admin')
      return route.fulfill({ contentType: 'text/javascript', body: scripts.get(admin) })
    }
    if (url.pathname === '/api/auth/login') {
      // Include deliberately mismatched roles to test the client-side guard.
      const { username, loginContext } = request.postDataJSON()
      const user = accounts.find(account => account.username === username) ?? accounts[0]
      return route.fulfill({ json: { user, adminAccess: loginContext === 'admin', orderEditToken: user.id } })
    }
    if (url.pathname === '/api/admin/users') return route.fulfill({ json: [
      ...accounts, { ...accounts[2], id: 'other', username: 'Vest', locationName: 'Vest', locationId: 'west', isDeliveryLocation: false },
    ] })
    if (url.pathname === '/api/orders/delivery-locations') {
      return route.fulfill({ json: { locations: ['Atelier', 'Centru'], ownLocationName: 'Centru' } })
    }
    if (url.pathname === '/api/orders' || url.pathname === '/api/cozonaci/ordinary') return route.fulfill({ json: [] })
    if (url.pathname === '/api/cozonaci/bootstrap') return route.fulfill({ status: 204 })
    return route.fulfill({ json: {} })
  })
  return context
}

async function login(page, path, username) {
  await page.goto(origin + path)
  await page.locator('input[type=text]').fill(username)
  await page.locator('input[type=password]').fill('fixture')
  await page.locator('button[type=submit]').click()
}

test('old delegated and untyped tokens cannot open the wizard', async t => {
  const page = await (await fixture(t)).newPage()
  await page.addInitScript(() => {
    localStorage.setItem('adminOrderEditToken', 'old-admin')
    localStorage.setItem('orderEditToken', 'old-store')
    sessionStorage.setItem('lbb:order-entry', JSON.stringify({ username: 'admin', userId: 'a', orderEditToken: 'delegated' }))
  })
  await page.goto(origin + '/')
  await page.locator('h1,h2').first().waitFor()
  assert.equal(page.url(), origin + '/login')
  assert.equal(await page.evaluate(() => sessionStorage.getItem('lbb:order-entry')), null)
})

test('login rejects an ADMIN profile in the wizard and a LABORATORY profile in admin', async t => {
  const page = await (await fixture(t)).newPage()
  for (const [path, user] of [['/login', 'administrator'], ['/admin', 'LABORATOR']]) {
    await login(page, path, user)
    await page.locator('button[type=submit]:enabled, h2, a').first().waitFor()
    assert.equal(page.url(), origin + path)
    assert.equal(await page.locator('input[type=password]').count(), 1)
  }
})

test('store navigation cannot access admin or protocol even for local test accounts', async t => {
  const page = await (await fixture(t)).newPage()
  await login(page, '/login', 'TEST-LOCAL')
  await page.getByText('Comandă nouă').waitFor()
  assert.equal(await page.locator('a[href^="/admin"], a[href*="protocol"]').count(), 0)
  await page.getByText('Cozonaci de Crăciun').click()
  assert.equal(page.url(), origin + '/cozonaci?new=1')
})

test('ordinary pickup includes the laboratory and defaults to the assigned location after a login rename', async t => {
  const page = await (await fixture(t)).newPage()
  await login(page, '/login', 'TEST-LOCAL')
  await page.getByText('Tort', { exact: true }).click()
  await page.getByText(/Ridicare din cofetărie/).waitFor()
  assert.match(await page.getByRole('button', { name: /Ridicare din cofetărie/ }).innerText(), /laborator/i)
  await page.getByRole('button', { name: /Ridicare din cofetărie/ }).click()
  await page.getByRole('button', { name: 'Centru', pressed: true }).waitFor()
})

test('ordinary pickup still offers LABORATOR with legacy fallback locations', async t => {
  const page = await (await fixture(t)).newPage()
  await page.route('**/api/orders/delivery-locations', route => route.fulfill({ status: 503 }))
  await page.route('**/api/auth/config', route => route.fulfill({ json: { pickupLocations: { locations: ['Centru'] } } }))
  await login(page, '/login', 'TEST-LOCAL')
  await page.getByText('Alte produse', { exact: true }).click()
  await page.getByText(/Se afișează lista locală/).waitFor()
  await page.getByRole('button', { name: 'Centru', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'LABORATOR', exact: true }).count(), 1)
})

for (const [path, username] of [
  ['/admin/operatiuni?tab=cozonaci', 'admin'],
  ['/cozonaci?protocol=1', 'LABORATOR'],
  ['/cozonaci?new=1', 'TEST-LOCAL'],
]) {
  test(`sign-in preserves the requested ${path} link`, async t => {
    const page = await (await fixture(t)).newPage()
    await login(page, path, username)
    await page.locator('input[type=password]').waitFor({ state: 'detached' })
    await page.locator('h1,h2').first().waitFor()
    assert.equal(page.url(), origin + path)
  })
}

test('laboratory and admin work in separate tabs and logging out of admin preserves the laboratory', async t => {
  const context = await fixture(t)
  const lab = await context.newPage()
  const admin = await context.newPage()
  await login(lab, '/login', 'LABORATOR')
  await lab.getByText('Comandă nouă').waitFor()
  await login(admin, '/admin', 'admin')
  await admin.getByText(/Utilizatori/).first().waitFor()
  const protocol = lab.locator('a[href="/cozonaci?protocol=1"]')
  assert.equal(await protocol.count(), 1)
  const bootstrap = lab.waitForRequest('**/api/cozonaci/bootstrap?*')
  await protocol.click()
  assert.equal((await bootstrap).headers().authorization, 'Bearer l')
  const logout = admin.waitForRequest('**/api/auth/logout')
  await admin.getByText(/Deconectare/).first().click()
  assert.equal((await logout).headers().authorization, 'Bearer a')
  await admin.locator('input[type=password]').waitFor()
  await lab.goto(origin + '/')
  await lab.getByText('Comandă nouă').waitFor()
  assert.equal(await lab.locator('a[href="/cozonaci?protocol=1"]').count(), 1)
})

test('operations have no order-entry controls, including via old admin links', async t => {
  const page = await (await fixture(t)).newPage()
  await login(page, '/admin', 'admin')
  await page.getByText(/Utilizatori/).first().waitFor()
  const bootstrap = page.waitForRequest('**/api/cozonaci/bootstrap?*')
  await page.goto(origin + '/admin/operatiuni?tab=cozonaci&new=1&protocol=1')
  assert.equal((await bootstrap).headers().authorization, 'Bearer a')
  assert.equal(await page.getByText(/Preluare comenzi|Preluare cozonaci|Comenzi protocol rapide/).count(), 0)
  assert.equal(page.url(), origin + '/admin/operatiuni?tab=cozonaci')
  await page.goto(origin + '/')
  await page.locator('input[type=password]').waitFor()
})

test('user management shows locations, locks the laboratory, and edits only the admin password', async t => {
  const page = await (await fixture(t)).newPage()
  await login(page, '/admin', 'admin')
  await page.getByText(/Utilizatori/).first().click()
  await page.getByRole('heading', { name: 'LABORATOR', exact: true }).waitFor()
  const card = name => page.locator('.card-neumorphic').filter({ has: page.getByRole('heading', { name, exact: true }) }).last()
  assert.match(await card('LABORATOR').innerText(), /Atelier/)
  assert.equal(await card('LABORATOR').getByRole('button').count(), 0)
  assert.match(await card('TEST-LOCAL').innerText(), /Centru/)
  assert.match(await card('TEST-LOCAL').innerText(), /Cofetărie/)
  assert.equal(await card('TEST-LOCAL').getByRole('button').count(), 2)
  assert.match(await card('Vest').innerText(), /ridicare inactivă/i)
  assert.match(await card('admin').innerText(), /Atelier · Stoc în regim de consultare/)
  assert.equal(await card('admin').getByRole('button').count(), 1)
  await card('admin').getByRole('button').click()
  assert.equal(await page.locator('input[type=text]:enabled, #isDeliveryLocation:enabled').count(), 0)
  await page.locator('input[type=password]').fill('new-password')
  const update = page.waitForRequest('**/api/admin/users/a')
  await page.getByText(/Salvează/).last().click()
  assert.deepEqual((await update).postDataJSON(), { password: 'new-password' })
})

test('a store login rename keeps the assigned physical location and its pickup setting', async t => {
  const page = await (await fixture(t)).newPage()
  await login(page, '/admin', 'admin')
  await page.getByText(/Utilizatori/).first().click()
  await page.getByRole('button', { name: /Editează/ }).first().click()
  await page.locator('input[type=text]').fill('Centru-2')
  assert.equal(await page.getByLabel(/Apare în lista/).isChecked(), true)
  const update = page.waitForRequest('**/api/admin/users/s')
  await page.getByText(/Salvează/).last().click()
  assert.deepEqual((await update).postDataJSON(), { username: 'Centru-2', isDeliveryLocation: true })
})

test('new stores can opt into pickup without submitting a role or location override', async t => {
  const page = await (await fixture(t)).newPage()
  await login(page, '/admin', 'admin')
  await page.getByText(/Utilizatori/).first().click()
  await page.getByRole('button', { name: /Adaugă cofetărie/ }).click()
  await page.locator('input[type=text]').fill('Nord')
  await page.locator('input[type=password]').fill('new-password')
  await page.getByLabel(/Apare în lista/).check()
  const create = page.waitForRequest('**/api/admin/users')
  await page.getByText(/Salvează/).last().click()
  assert.deepEqual((await create).postDataJSON(), {
    username: 'Nord', password: 'new-password', isDeliveryLocation: true,
  })
})

test('resuming a cake defaults to two tiers, accepts no tier and confirms missing exclusions before sending', async t => {
  const page = await (await fixture(t)).newPage()
  await page.route('**/api/upload/*/photos', route => route.fulfill({
    json: { photos: [], otherProductPhotos: [], foaieDeZahar: null },
  }))
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const submissions = []
  await page.route('**/api/orders', route => {
    submissions.push(route.request().postDataJSON())
    return route.fulfill({ json: { id: 'one', orderNumber: 321 } })
  })
  const click = text => page.getByText(text, { exact: true }).first().click()
  const next = () => page.getByRole('button', { name: /URMĂTORUL/ }).first().click()
  await login(page, '/login', 'TEST-LOCAL')
  await page.getByText('Comandă nouă').waitFor()
  await page.goto(origin + '/?step=4')
  await page.getByText(/Verifică înainte de a continua/).waitFor()
  await page.waitForURL(/step=1/)
  await page.getByRole('button', { name: /Ridicare din cofetărie/ }).click()
  await click('ALINA')
  await page.getByPlaceholder('Introduceți numele clientului...').fill('Test')
  await page.locator('input[type=date]').fill('2099-12-24')
  await next()
  await click('MOUSSE DE VANILIE')
  await click('3 KG')
  await page.getByRole('button', { name: '2 ETAJE', pressed: true }).waitFor()
  const tierChoices = page.getByRole('button', { name: /^(FĂRĂ ETAJ|\d+ ETAJE)$/ })
  assert.deepEqual((await tierChoices.allTextContents()).slice(0, 2), ['FĂRĂ ETAJ', '2 ETAJE'])
  await click('FĂRĂ ETAJ')
  await page.getByRole('button', { name: 'FĂRĂ ETAJ', pressed: true }).waitFor()
  await page.getByRole('button', { name: /ROTUND/ }).click()
  await click('+ Fără ingredient')
  await page.getByLabel('Ingredient de exclus 1').fill('nuci')
  await next()
  await click('FRIȘCĂ')
  await click('SIMPLU')
  await page.getByPlaceholder(/Descrieți decorațiunile/).fill('Fără nuci și alune')
  await page.getByPlaceholder(/Notați orice alte/).fill('Fara cocos')
  await next()
  await page.getByText('Fără etaj', { exact: true }).waitFor()
  await page.getByText(/TRIMITE COMANDA/).click()
  const confirm = page.getByRole('button', { name: /Trimite comanda oricum/ })
  await confirm.waitFor()
  assert.match(await confirm.innerText(), /fără alune/)
  assert.match(await confirm.innerText(), /fără cocos/)
  assert.doesNotMatch(await confirm.innerText(), /fără nuci/)
  assert.equal(submissions.length, 0)
  await Promise.all([page.waitForResponse(origin + '/api/orders'), confirm.click()])
  assert.equal(submissions.length, 1)
  assert.deepEqual(submissions[0].cakes[0].details.excludedIngredients, ['nuci'])
  assert.equal(submissions[0].cakes[0].floors, '0')
  assert.ok(submissions[0].cakes[0].photoKey)
  assert.deepEqual(errors, [])
})

test('owners can download separately, cancel a reprint, send once and see unconfirmed email failures', async t => {
  const page = await (await fixture(t)).newPage()
  const order = {
    id: 'cake', orderNumber: 42, createdById: 's', createdAt: '2026-12-01', pickupDate: '2026-12-24',
    cakes: [], photos: [], colors: [], hasPastry: true, clientName: 'Test', phoneNumber: '0700000000',
  }
  const sent = []
  await page.route('**/api/orders/cake', route => route.fulfill({ json: order }))
  await page.route('**/api/orders/cake/print', route => route.fulfill({ contentType: 'application/pdf', body: '%PDF-test' }))
  await page.route('**/api/orders/cake/generate-pdf', async route => {
    const req = route.request()
    sent.push([req.method(), req.headers().authorization, req.postDataJSON()])
    return route.fulfill({ json: sent.length === 1 ? { emailSent: true } : { success: true } })
  })
  await login(page, '/login', 'TEST-LOCAL')
  await page.getByText('Comandă nouă').waitFor()
  await page.goto(origin + '/my-orders/cake')
  const button = name => page.getByRole('button', { name, exact: true })
  const reprint = button('Retipărește comanda')
  await Promise.all([page.waitForEvent('download'), button('Descarcă PDF').click()])
  await reprint.click()
  await page.getByRole('dialog').getByText(/patiserie/).waitFor()
  await button('Anulează').click()
  assert.equal(sent.length, 0)
  await reprint.click()
  await button('Trimite').click()
  await page.getByText(/trimisă la adresa de print/).waitFor()
  assert.deepEqual(sent, [['POST', 'Bearer s', { sendEmail: true, reprint: true }]])
  await button('Închide').click()
  await reprint.click()
  await button('Trimite').click()
  await page.getByText(/Trimiterea nu a fost confirmată/).waitFor()
  assert.equal(sent.length, 2)
})
