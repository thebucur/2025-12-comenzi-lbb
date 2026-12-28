// Run with node --test tests/cozonaci-ui.mjs from frontend, with Playwright Chromium installed.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'

let browser, bundle
before(async () => {
  const result = await build({
    stdin: {
      resolveDir: import.meta.dirname, loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client'
        import { BrowserRouter } from 'react-router-dom'
        import Dashboard from '../src/components/cozonaci/CozonacDashboard'
        import History from '../src/components/cozonaci/CozonacOrderHistory'
        import { storeSession } from '../src/services/session'
        storeSession(true, { adminAccess: true, orderEditToken: 'admin-token', user: {
          id: 'a', username: 'admin', role: 'ADMIN', locationId: null,
        } })
        storeSession(false, { adminAccess: false, orderEditToken: 'normal-token', user: {
          id: 'u', username: 'user', role: window.userRole, locationId: window.locationId,
        } })
        createRoot(document.querySelector('main')).render(
          <BrowserRouter>{location.pathname === '/my-orders' ? <History expanded /> : <Dashboard admin={location.pathname === '/admin'} />}</BrowserRouter>
        )`,
    },
    write: false, bundle: true, jsx: 'automatic', define: { 'import.meta.env': '{"DEV":true}' },
  })
  bundle = result.outputFiles[0].text
  browser = await chromium.launch()
})
after(async () => browser?.close())

async function dashboard(t, role, query = '', fixture = {}) {
  const page = await browser.newPage(fixture.context)
  if (fixture.time) await page.clock.install({ time: fixture.time })
  t.after(() => page.close())
  page.setDefaultTimeout(2500)
  const admin = role === 'ADMIN'
  const ownLocationId = admin ? null : role === 'STORE' ? 'shop' : 'lab'
  const locations = [{ id: 'lab', name: 'LABORATOR' }, { id: 'shop', name: 'NORD' }]
  const product = { key: 'nuca', name: 'Nucă', size: 'large' }
  const requests = []
  await page.route('**/*', route => {
    const req = route.request()
    const url = new URL(req.url())
    if (req.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    requests.push({ path: url.pathname, method: req.method(), params: url.searchParams, token: req.headers().authorization, body: req.postDataJSON() })
    const response = fixture.respond?.(requests.at(-1))
    if (response) return route.fulfill({ json: response })
    if (url.pathname.endsWith('/reports/sent-summary') && req.postDataJSON().format !== 'pdf') {
      return route.fulfill({ json: { ...req.postDataJSON(), version: 'v1', locations: [], rows: [], total: 0, protocol: 0 } })
    }
    if (url.pathname.endsWith('/dispatch-summary') || url.pathname.endsWith('/reports/delivery/preview') ||
      url.pathname.endsWith('/reports/sent-summary') || url.pathname.endsWith('/reports/summary')) {
      return route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.4\n%%EOF',
        headers: { 'x-report-version': 'preview-' + url.searchParams.get('scope'), 'access-control-expose-headers': 'X-Report-Version' } })
    }
    if (url.pathname.endsWith('/overview')) {
      const { from, to, kind, days, mode } = Object.fromEntries(url.searchParams)
      const selected = days?.split(',') ?? []
      const values = kind === 'daily' || mode === 'ordered' ? [100] : [17]
      return route.fulfill({ json: {
        from, to, kind, mode, days: selected, version: 'v1', cursor: 'next',
        columns: mode === 'remaining' ? ['De produs'] : ['Comandate'],
        groups: (kind === 'production' ? ['Cozonaci mari'] : selected.length ? selected : ['Total general']).map(label => ({
          label, totals: values, rows: [{ key: 'manual', name: 'Cozonac cu mere și scorțișoară', values }],
        })),
      } })
    }
    if (url.pathname.endsWith('/print')) {
      if (req.postDataJSON().kind === 'production') return route.fulfill({ status: 422, json: { error: 'Adresa de print nu este configurată corect.' } })
      return route.fulfill({ json: { emailSent: true } })
    }
    const editable = url.pathname.match(/\/orders\/(\d+)\/edit$/)
    if (editable) return route.fulfill({ json: {
      id: editable[1], number: Number(editable[1]) + 1, method: 'pickup', locationId: 'lab', locationName: 'LABORATOR',
      pickupDay: '2026-12-24', pickupTime: '10:00', phone: '0700000000', clientName: 'Ana', staffName: 'Ioana',
      advance: 12.5, notes: 'Text', cakeOrderId: 'cake', cakeOrderNumber: 24, updatedAt: '2026-12-17T10:00:00.000Z',
      protocol: editable[1] === '0',
      deliveredAt: editable[1] === '3' ? '2026-12-24' : null,
      items: [{ ...product, quantity: 1 }, { key: 'custom:small:mar', name: 'Măr', size: 'small', quantity: 2 }],
    } })
    if (url.pathname.endsWith('/orders/0') && req.method() === 'PATCH') {
      return route.fulfill({ json: { ...req.postDataJSON(), number: 1, id: '0' } })
    }
    if (url.pathname.endsWith('/orders/bulk')) return route.fulfill({ json: { orders: [{ number: 7 }] } })
    if (!url.pathname.endsWith('/bootstrap')) return route.fulfill({ json: { movements: [], reports: [], next: null } })
    const pickupDay = url.searchParams.get('from')
    const orders = ['lab', 'lab', 'shop', 'lab'].map((locationId, i) => ({
      id: String(i), number: i + 1, method: i === 1 ? 'delivery' : 'pickup', clientName: 'Client ' + i,
      canEdit: role === 'LABORATORY' || (role === 'STORE' && i === 0), protocol: i === 0,
      locationId, locationName: locationId === 'lab' ? 'LABORATOR' : 'NORD', pickupDay, pickupTime: '10:00',
      items: [{ ...product, quantity: 1 }], deliveredAt: i === 3 ? pickupDay : null,
    }))
    const data = {
      admin, role, ownLocationId, locations, orders, catalog: [product], freeShipments: [], version: 'v1',
      balances: locations.map(({ id }, i) => ({ ...product, locationId: id, quantity: 12 + i, soldSinceSet: 1 })),
    }
    return route.fulfill({ json: fixture.bootstrap?.(data, url.searchParams) ?? data })
  })
  await page.goto('https://cozonaci.test/' + (fixture.history ? 'my-orders' : admin ? 'admin' : 'cozonaci') + query)
  await page.evaluate(([userRole, locationId]) => {
    window.userRole = userRole
    window.locationId = locationId
  }, [admin ? 'STORE' : role, ownLocationId])
  await page.addScriptTag({ content: bundle })
  await page.locator(fixture.history ? '#istoric-cozonaci' : 'section:visible').first().waitFor()
  return { page, requests }
}

test('sent report shows protocol pieces per assortment, validates dates and exports only the displayed period', async t => {
  const { page, requests } = await dashboard(t, 'LABORATORY', '', {
    time: new Date('2026-12-23T09:00:00Z'), context: { viewport: { width: 360, height: 800 } },
    respond: ({ path, body }) => {
      if (path.endsWith('/reports/sent-summary') && !body.format && body.from !== body.to) {
        const shop = { id: 'shop', name: 'NORD', total: 33, protocol: 7, rows: [
          { key: 'ncsr', name: 'NCSR', total: 20, protocol: 7 },
          { key: 'custom:large:mar', name: 'Cozonac cu mere și scorțișoară', total: 13, protocol: 0 },
        ] }
        const lab = { id: 'lab', name: 'LABORATOR · Curier', total: 6, protocol: 1, rows: [
          { key: 'ncsr', name: 'NCSR', total: 6, protocol: 1 },
        ] }
        const selected = [shop, lab].filter(site => !body.locationIds.length || body.locationIds.includes(site.id))
        const totals = selected.length === 1 ? selected[0] : {
          total: 39, protocol: 8, rows: [{ ...shop.rows[0], total: 26, protocol: 8 }, shop.rows[1]],
        }
        return { ...body, ...totals, version: 'current', locations: selected }
      }
    },
  })
  await page.getByText('Filtre', { exact: true }).click()
  await page.locator('#cozonac-schedule-filters select').selectOption('shop')
  await page.getByText('Rapoarte', { exact: true }).click()
  const reports = page.getByRole('region', { name: 'Rapoarte', exact: true })
  await reports.getByText('Sumar cozonaci', { exact: true }).waitFor()
  assert.doesNotMatch(await reports.innerText(), /Lista comenzilor|Intervale|Filtre pentru sumar/)
  await reports.getByLabel('De la', { exact: true }).fill('2026-12-01')
  await reports.getByLabel('Până la', { exact: true }).fill('2026-12-23')
  const [summary] = await Promise.all([page.waitForEvent('download'), reports.getByText('Descarcă sumarul PDF').click()])
  assert.equal(summary.suggestedFilename(), 'sumar-cozonaci.pdf')
  assert.deepEqual(requests.find(req => req.path.endsWith('/reports/summary')).body, {
    from: '2026-12-01', to: '2026-12-23', locationIds: ['shop'], includeOrders: false, includeTotals: true,
  })
  await reports.getByText('Expedieri efective din laborator').click()
  const report = page.getByRole('region', { name: 'Cozonaci trimiși' })
  await report.getByText('Nu sunt expedieri în perioada aleasă.').waitFor()
  await report.getByText('Ultimele 7 zile').click()
  await report.getByRole('table').waitFor()
  assert.deepEqual(await report.locator('tbody td').allTextContents(), ['20', '7', '13', '0'])
  assert.deepEqual(await report.locator('tfoot td').allTextContents(), ['33', '7'])
  assert.doesNotMatch(await report.innerText(), /Client|Lista comenzilor/)
  await reports.getByText('Locații · NORD').click()
  await reports.getByRole('button', { name: 'Toate locațiile', exact: true }).click()
  await report.getByRole('table', { name: 'Total general' }).waitFor()
  assert.deepEqual(await report.locator('caption').allTextContents(), ['Total general', 'NORD', 'LABORATOR · Curier'])
  assert.deepEqual(await report.locator('tfoot td').allTextContents(), ['39', '8', '33', '7', '6', '1'])
  await reports.getByLabel('LABORATOR', { exact: true }).check()
  await report.getByRole('table', { name: 'LABORATOR · Curier' }).waitFor()
  assert.deepEqual(await report.locator('tbody td').allTextContents(), ['6', '1'])
  await report.getByLabel('De la', { exact: true }).fill('2026-12-24')
  await report.getByRole('alert').waitFor()
  assert.equal(await report.getByRole('table').count(), 0)
  await report.getByLabel('De la', { exact: true }).fill('2026-12-01')
  const [file] = await Promise.all([page.waitForEvent('download'), report.getByText('Descarcă PDF').click()])
  assert.equal(file.suggestedFilename(), 'cozonaci-trimisi-2026-12-01-2026-12-23.pdf')
  const calls = requests.filter(req => req.path.endsWith('/reports/sent-summary'))
  assert.equal(calls.every(req => req.token === 'Bearer normal-token'), true)
  assert.deepEqual(calls.at(-1).body, { from: '2026-12-01', to: '2026-12-23', locationIds: ['lab'], version: 'current', format: 'pdf' })
  await page.route('**/reports/sent-summary', route => route.request().postDataJSON().format === 'pdf'
    ? route.fulfill({ status: 409, json: { error: 'Changed' } }) : route.fallback())
  await report.getByText('Descarcă PDF').click()
  await report.getByText(/Cantitățile s-au schimbat/).waitFor()
  assert.equal(await report.getByRole('table').count(), 0)
  await report.getByText('Actualizează raportul', { exact: true }).click()
  await report.getByRole('table').waitFor()
})

test('daily selection, general total and production have independent periods and confirm each print', async t => {
  const { page, requests } = await dashboard(t, 'LABORATORY', '', { time: new Date('2026-12-19T10:00:00Z') })
  const daily = page.getByRole('region', { name: 'Situație pe zile' })
  const dates = daily.locator('button time')
  assert.deepEqual(await dates.evaluateAll(nodes => nodes.map(n => n.dateTime)),
    [19, 20, 21, 22, 23].map(n => '2026-12-' + n))
  await daily.getByText(/100 cozonaci comandați/).waitFor()
  assert.doesNotMatch(await daily.innerText(), /trimise|de trimis/i)
  await daily.locator('summary').first().click()
  assert.equal(await daily.locator('dl').first().isVisible(), false)
  await daily.locator('summary').first().click()
  await dates.nth(2).click()
  await daily.getByRole('heading', { name: /2026-12-21/ }).waitFor()
  assert.equal(await daily.locator('dl').count(), 2)
  await page.getByText('Filtre', { exact: true }).click()
  await page.locator('#cozonac-schedule-filters select').selectOption('shop')
  await page.getByRole('button', { name: 'Doar azi' }).click()
  assert.equal(await daily.locator('dl').count(), 2)
  const prints = () => requests.filter(req => req.path.endsWith('/print'))
  const confirm = async (label, outcome) => {
    await page.getByRole('button', { name: label, exact: true }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Trimite', exact: true }).click()
    await dialog.getByText(outcome).waitFor()
    await dialog.getByRole('button', { name: 'Închide' }).click()
  }
  const success = 'PDF-ul a fost trimis la adresa de print.'
  await confirm('Printează situația', success)
  assert.deepEqual(prints()[0].body.days, ['2026-12-19', '2026-12-21'])
  await confirm('Printează ziua', success)
  assert.equal(prints().at(-1).body.printDay, '2026-12-19')
  await daily.getByText('Perioadă personalizată').click()
  await daily.getByLabel('Data de sfârșit').fill('2026-12-30')
  await daily.getByLabel('Data de început').fill('2026-12-28')
  await daily.getByRole('button', { name: 'Total general' }).click()
  await daily.getByRole('heading', { name: /Total general/ }).waitFor()
  await confirm('Printează situația', success)
  assert.deepEqual(prints().at(-1).body, { kind: 'daily', from: '2026-12-28', to: '2026-12-30', days: [], version: 'v1' })
  await page.getByText('Necesar de producție', { exact: true }).click()
  const production = page.getByRole('region', { name: 'Necesar de producție' })
  assert.equal(await production.getByLabel('Data de început').inputValue(), '2026-12-19')
  assert.equal(await production.getByLabel('Data de sfârșit').inputValue(), '2026-12-25')
  await production.getByLabel('Data de sfârșit').fill('2026-12-26')
  await production.locator('strong').filter({ hasText: 'Cozonac cu mere și scorțișoară' }).waitFor()
  await confirm('Printează necesarul', 'Adresa de print nu este configurată corect.')
  assert.equal(prints().at(-1).body.to, '2026-12-26')
  assert.equal(prints().at(-1).body.mode, 'remaining')
  await production.getByRole('button', { name: 'Total comandat' }).click()
  await production.locator('dd').filter({ hasText: '100' }).waitFor()
  await confirm('Printează necesarul', 'Adresa de print nu este configurată corect.')
  assert.equal(prints().at(-1).body.mode, 'ordered')
  assert.equal(prints().at(-1).body.to, '2026-12-26')
  await page.getByText('Detalii comenzi').click()
  const list = page.locator('#cozonac-schedule-details')
  await list.locator('summary').first().click()
  await list.locator('summary').filter({ hasText: 'NORD' }).click()
  await list.getByText('10:00–11:00').click()
  await list.locator('summary').filter({ hasText: 'Client 2' }).click()
  await confirm('Printează comanda', success)
  assert.deepEqual(prints().at(-1).body, { kind: 'order', id: '2' })
})

test('mobile order search opens historical rows and preserves the selected day, location and hour', async t => {
  const historical = {
    id: 'old', number: 42, clientName: 'Ana Ionescu', locationName: 'LABORATOR', locationId: 'lab',
    pickupDay: '2021-12-19', pickupTime: '11:30', method: 'pickup', protocol: true, deliveredAt: '2021-12-19',
    notes: 'Ambalaj cadou', items: [{ key: 'nc', name: 'NC', quantity: 2 }],
  }
  const { page, requests } = await dashboard(t, 'LABORATORY', '', {
    context: { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true },
    respond: ({ path, params }) => {
      if (!path.endsWith('/search')) return
      const { q, protocol } = Object.fromEntries(params)
      const orders = q === '#42C' || ((!q || q === 'Ionescu') && protocol === 'true') ? [historical] : []
      return { orders, next: null }
    },
  })
  const button = name => page.getByRole('button', { name, exact: true })
  await button('Detalii comenzi').click()
  await button('Doar azi').click()
  await button('Filtre').click()
  const site = page.locator('#cozonac-schedule-filters select')
  await site.selectOption('shop')
  const schedule = page.locator('#cozonac-schedule-details')
  await schedule.locator('summary').first().click()
  await schedule.locator('summary').filter({ hasText: 'NORD' }).click()
  await schedule.getByText('10:00–11:00').click()
  const field = page.getByRole('searchbox', { name: 'Caută după număr sau nume client' })
  const results = page.getByRole('region', { name: 'Rezultate căutare' })
  await field.fill('#42C')
  const row = results.locator('summary').filter({ hasText: '#42C' })
  await row.waitFor()
  assert.match(await row.innerText(), /Protocol[\s\S]*Ana Ionescu[\s\S]*2021[\s\S]*LABORATOR[\s\S]*Predată/)
  assert.equal(await schedule.isVisible(), false)
  await field.fill('Ionescu')
  await button('Doar protocol').click()
  await row.click()
  await results.getByText('Ambalaj cadou').waitFor()
  assert.match(await results.innerText(), /2 ×\s*NC/)
  await button('Elimină marcajul Protocol').waitFor()
  const last = requests.filter(req => req.path.endsWith('/search')).at(-1)
  assert.deepEqual(Object.fromEntries(last.params), { q: 'Ionescu', protocol: 'true' })
  assert.equal(last.token, 'Bearer normal-token')
  await field.fill('')
  await row.waitFor()
  await button('Fără protocol').click()
  await results.getByText('Nu am găsit comenzi pentru căutarea și filtrul ales').waitFor()
  await button('Toate').click()
  await schedule.getByText('Client 2', { exact: true }).waitFor()
  assert.equal(await site.inputValue(), 'shop')
  assert.equal(await button('Doar azi').getAttribute('aria-pressed'), 'true')
})

test('free shipment above the days warns for each deficit and can be confirmed', async t => {
  const ncsr = { key: 'ncsr', name: 'NCSR', size: 'large' }
  const { page, requests } = await dashboard(t, 'LABORATORY', '#cozonac-dispatch', {
    context: { viewport: { width: 390, height: 844 } },
    bootstrap: data => ({ ...data, orders: [], catalog: [ncsr, ...data.catalog],
      balances: [{ ...ncsr, locationId: 'lab', quantity: 3 }] }),
  })
  const panel = page.locator('#cozonac-dispatch')
  const open = panel.getByRole('button', { name: 'Trimite lot la liber', exact: true })
  await open.waitFor()
  assert.equal(await panel.locator('button').first().textContent(), 'Trimite lot la liber')
  await open.click()
  await panel.getByRole('button', { name: 'NORD' }).click()
  await panel.getByRole('button', { name: 'NCSR' }).click()
  await panel.getByLabel('Cantitate NCSR').fill('3')
  assert.equal(await panel.getByRole('alert').count(), 0)
  await panel.getByLabel('Cantitate NCSR').fill('5')
  await panel.getByRole('button', { name: 'Nucă' }).click()
  await panel.getByLabel('Cantitate Nucă').fill('1')
  const alert = panel.getByRole('alert')
  assert.match(await alert.innerText(), /NCSR.*-2 buc/)
  assert.match(await alert.innerText(), /Nucă.*-1 buc/)
  await panel.getByLabel('Cantitate Nucă').fill('0')
  assert.doesNotMatch(await alert.innerText(), /Nucă/)
  const dispatches = () => requests.filter(req => req.path.endsWith('/dispatch'))
  assert.equal(dispatches().length, 0)
  await panel.getByRole('button', { name: 'Confirmă expedierea' }).click()
  await page.getByText('Lotul la liber a fost trimis.').waitFor()
  assert.equal(dispatches().length, 1)
  const { requestId, ...body } = dispatches()[0].body
  assert.ok(requestId)
  assert.deepEqual(body, { locationId: 'shop', ids: [], freeItems: [{ ...ncsr, quantity: 5 }], confirmedDeficits: { ncsr: -2 } })
})

test('free sheets edit product rows per shop, preview and save without changing stock or orders', async t => {
  const nut = { key: 'nuca', name: 'Nucă', size: 'large' }
  const lot = { id: 'existing', locationId: 'shop', items: [{ ...nut, quantity: 3 }] }
  let saved = false
  const { page, requests } = await dashboard(t, 'LABORATORY', '#cozonac-dispatch', {
    context: { viewport: { width: 360, height: 800 } },
    bootstrap: data => ({ ...data, locations: [...data.locations, { id: 'south', name: 'SUD' }],
      freeShipments: saved ? [] : [lot] }),
    respond: ({ path }) => {
      if (path.endsWith('/reports/delivery')) {
        saved = true
        return { id: 'sheet-1' }
      }
    },
  })
  const sheet = page.locator('details').filter({ has: page.locator(':scope > summary', { hasText: 'Fișă de livrare' }) })
  const click = name => sheet.getByRole('button', { name, exact: true }).click()
  await sheet.locator('summary').click()
  const destination = sheet.getByLabel('Destinație')
  await destination.selectOption('shop')
  await sheet.getByText('3 buc.', { exact: true }).first().waitFor()
  await click('Editează Nucă')
  await sheet.getByRole('spinbutton').fill('7')
  await click('Scade cantitatea')
  await click('Salvează rândul')
  await click('+ Adaugă produs')
  await sheet.getByRole('combobox', { name: 'Sortiment', exact: true }).selectOption('manual')
  await sheet.getByLabel('Denumire sortiment').fill('Măr')
  await sheet.getByLabel('Mărime').selectOption('small')
  await click('Crește cantitatea')
  await click('Adaugă')
  await sheet.getByText('8 buc.', { exact: true }).waitFor()
  await destination.selectOption('south')
  await sheet.getByText('0 buc.', { exact: true }).waitFor()
  await click('+ Adaugă produs')
  await sheet.getByRole('combobox', { name: 'Sortiment', exact: true }).selectOption('nuca')
  await click('Adaugă')
  await click('Elimină Nucă')
  assert.equal(await sheet.getByRole('button', { name: 'Generează fișa' }).isDisabled(), true)
  await destination.selectOption('shop')
  await sheet.getByText('8 buc.', { exact: true }).waitFor()
  assert.ok(requests.every(req => req.method === 'GET'))
  const [preview] = await Promise.all([page.waitForEvent('popup'), click('Vezi PDF')])
  await preview.close()
  await click('Generează fișa')
  const dialog = page.getByRole('dialog')
  assert.match(await dialog.innerText(), /NORD · 8 buc/)
  assert.equal(saved, false)
  await dialog.getByText('Confirmă generarea').click()
  await sheet.getByText('Descarcă fișa').waitFor()
  await sheet.getByText('0 buc.', { exact: true }).waitFor()
  const writes = requests.filter(req => req.method !== 'GET')
  assert.deepEqual(writes.map(r => r.path.split('/cozonaci/')[1]), ['reports/delivery/preview', 'reports/delivery'])
  assert.deepEqual(writes[1].body, writes[0].body)
  const { requestId, ...payload } = writes[1].body
  assert.ok(requestId)
  assert.deepEqual(payload, { locationId: 'shop', freeShipmentIds: ['existing'], freeItems: [
    { ...nut, quantity: 6 }, { key: 'custom:small:mar', name: 'Măr', size: 'small', quantity: 2 },
  ] })
})

test('a saved free sheet warns when lots change and merges duplicate products before submission', async t => {
  const nut = { key: 'nuca', name: 'Nucă', size: 'large' }
  const lots = [{ id: 'one', locationId: 'shop', items: [{ ...nut, quantity: 3 }] }]
  const { page, requests } = await dashboard(t, 'LABORATORY', '#cozonac-dispatch', {
    bootstrap: data => ({ ...data, freeShipments: lots }),
  })
  const sheet = page.locator('details').filter({ has: page.locator(':scope > summary', { hasText: 'Fișă de livrare' }) })
  async function open() {
    await sheet.locator('summary').click()
    await sheet.getByLabel('Destinație').selectOption('shop')
  }
  await open()
  await sheet.getByText('+ Adaugă produs').click()
  await sheet.getByRole('combobox', { name: 'Sortiment', exact: true }).selectOption('nuca')
  await sheet.getByRole('button', { name: 'Adaugă', exact: true }).click()
  await sheet.getByText('4 buc.', { exact: true }).first().waitFor()
  assert.equal(await sheet.getByRole('button', { name: 'Editează Nucă' }).count(), 1)
  lots.push({ id: 'two', locationId: 'shop', items: [{ ...nut, quantity: 5 }] })
  await page.reload()
  await page.evaluate(() => { window.userRole = 'LABORATORY'; window.locationId = 'lab' })
  await page.addScriptTag({ content: bundle })
  await open()
  await sheet.getByRole('alert').waitFor()
  assert.equal(await sheet.getByRole('button', { name: 'Generează fișa' }).isDisabled(), true)
  await sheet.getByText('Păstrează lista mea').click()
  await sheet.getByText('4 buc.', { exact: true }).first().waitFor()
  assert.equal(await sheet.getByRole('button', { name: 'Generează fișa' }).isEnabled(), true)
  assert.ok(requests.every(req => req.method === 'GET'))
})

test('dispatch summaries open a PDF and print the previewed selection without shipping or marking orders', async t => {
  const { page, requests } = await dashboard(t, 'LABORATORY', '#cozonac-dispatch', {
    time: new Date('2026-12-22T09:00:00Z'), context: { viewport: { width: 360, height: 720 } },
  })
  const panel = page.locator('#cozonac-dispatch')
  const day = '2026-12-22'
  async function check(detail, selection) {
    const title = 'Centralizare · 22 decembrie 2026 · ' + detail
    const group = panel.getByRole('group', { name: title, exact: true })
    const [viewer] = await Promise.all([
      page.waitForEvent('popup'), group.getByRole('button', { name: 'Vezi PDF' }).click(),
    ])
    await group.getByRole('button', { name: 'Vezi PDF' }).waitFor()
    const preview = requests.filter(req => req.path.endsWith('/dispatch-summary')).at(-1)
    assert.equal(preview.method, 'GET')
    assert.deepEqual(Object.fromEntries(preview.params), { day, ...selection })
    assert.equal(preview.token, 'Bearer normal-token')
    await viewer.close()
    const count = requests.filter(req => req.method === 'POST').length
    await group.getByRole('button', { name: 'Printează', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: title })
    assert.equal(requests.filter(req => req.method === 'POST').length, count)
    await dialog.getByRole('button', { name: 'Trimite' }).click()
    await dialog.getByText('PDF-ul a fost trimis la adresa de print.').waitFor()
    await dialog.getByRole('button', { name: 'Închide' }).click()
    const print = requests.filter(req => req.method === 'POST').at(-1)
    assert.match(print.path, /\/cozonaci\/print$/)
    assert.deepEqual(print.body, { kind: 'dispatch-summary', day, ...selection, version: 'preview-' + selection.scope })
  }
  await check('Toate locațiile', { scope: 'day' })
  await panel.getByRole('button', { name: 'Pe ore' }).click()
  await check('10:00–11:00', { scope: 'hour', hour: '10' })
  await panel.getByRole('button', { name: 'Pe locații' }).click()
  await panel.getByRole('button', { name: /^NORD/ }).click()
  await check('NORD', { scope: 'location', locationId: 'shop' })
  assert.equal(requests.filter(req => req.method !== 'GET').length, 3)
})

test('compact hour shows full counts and a separate assortment panel, then refreshes print receipts', async t => {
  let mailed = false
  const { page } = await dashboard(t, 'LABORATORY', '#cozonac-dispatch', {
    context: { viewport: { width: 360, height: 720 } },
    bootstrap: data => ({ ...data, orders: data.orders.map((order, i) => ({
      ...order, sentToPrint: mailed && i === 2,
      items: [...order.items, { key: 'custom:large:test', quantity: 6, name: 'Cozonac cu scorțișoară și portocală confiată' }],
    })) }),
    respond: ({ path }) => {
      if (path.endsWith('/print')) {
        mailed = true
        return { emailSent: true }
      }
    },
  })
  await page.addStyleTag({ content: '.whitespace-nowrap { white-space: nowrap; display:block; overflow:hidden; width:215px }' })
  const panel = page.locator('#cozonac-dispatch')
  await panel.getByRole('button', { name: 'Pe ore' }).click()
  const toggle = panel.getByRole('button', { name: /^10:00–11:00/ })
  assert.match(await toggle.innerText(), /28 cozonaci.*4 comenzi/)
  await panel.getByRole('button', { name: /Toate sortimentele/ }).click()
  const dialog = page.getByRole('dialog')
  assert.match(await dialog.innerText(), /24 ×\s*Cozonac cu scorțișoară și portocală confiată/)
  await page.keyboard.press('Escape')
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  await toggle.click()
  await panel.getByRole('button', { name: /NORD/ }).click()
  const row = panel.getByRole('group', { name: 'Comanda #3C' })
  const badge = row.getByText('Printată', { exact: true })
  assert.equal(await badge.count(), 0)
  await row.getByRole('button', { name: 'Printează comanda' }).click()
  await dialog.getByRole('button', { name: 'Trimite' }).click()
  await dialog.getByRole('button', { name: 'Închide' }).click()
  await badge.waitFor()
})

test('both dispatch views keep pending and printed orders under their Romanian calendar day across midnight', async t => {
  const { page } = await dashboard(t, 'LABORATORY', '#cozonac-dispatch', {
    time: new Date('2026-12-18T21:59:40Z'), context: { timezoneId: 'America/New_York' },
    bootstrap: (data, params) => ({ ...data, orders: [20, 17, 18, 19, 16].map(day => ({
      ...data.orders[2], id: String(day), number: day, pickupDay: '2026-12-' + day,
      preparedAt: day === 18 ? 'ready' : null, sentAt: day === 17 ? 'sent' : null, printedAt: day === 17 ? 'printed' : null,
    })).filter(order => (params.has('dispatchHistory') || order.pickupDay >= params.get('from')) && order.pickupDay <= params.get('to')) }),
  })
  const panel = page.locator('#cozonac-dispatch')
  const dates = () => panel.locator('h3 time').evaluateAll(nodes => nodes.map(node => node.dateTime))
  const past = panel.getByRole('tab', { name: 'Zile anterioare' })
  const upcoming = panel.getByRole('tab', { name: 'Azi și următoarele zile' })
  await panel.getByRole('button', { name: 'Pe ore' }).click()
  const day = number => panel.getByRole('button', { name: new RegExp(number + ' decembrie') })
  await day(18).waitFor()
  assert.equal(await upcoming.getAttribute('aria-selected'), 'true')
  assert.deepEqual(await dates(), ['2026-12-18', '2026-12-19', '2026-12-20'])
  await day(18).click()
  assert.match(await day(18).innerText(), /1 comandă · 1 cozonac/)
  assert.equal(await panel.getByText('10:00–11:00').count(), 0)
  await past.click()
  await day(17).waitFor()
  assert.deepEqual(await dates(), ['2026-12-17', '2026-12-16'])
  await day(17).click()
  await panel.getByText('NORD', { exact: true }).filter({ visible: true }).waitFor()
  await panel.getByText('10:00–11:00').click()
  await panel.getByRole('button', { name: /NORD/ }).click()
  const archived = panel.getByRole('group', { name: 'Comanda #17C' })
  assert.match(await archived.innerText(), /Trimisă cu fișă/)
  assert.equal(await archived.getByText('Printată', { exact: true }).count(), 0)
  await day(17).click()
  await upcoming.click()
  await page.clock.fastForward(35000)
  await panel.getByRole('button', { name: /19 decembrie.*Astăzi/ }).waitFor()
  assert.deepEqual(await dates(), ['2026-12-19', '2026-12-20'])
  await past.click()
  await day(18).waitFor()
  assert.deepEqual(await dates(), ['2026-12-18', '2026-12-17', '2026-12-16'])
  await panel.getByRole('button', { name: 'Pe locații' }).click()
  await day(18).click()
  await panel.getByRole('button', { name: /^NORD/ }).click()
  assert.match(await panel.getByRole('group', { name: 'Comanda #18C' }).innerText(), /Pregătit/)
})

test('admin deep links cannot open editing, production, dispatch or handover controls', async t => {
  const { page, requests } = await dashboard(t, 'ADMIN', '?new=1&cake=abc&protocol=1&edit=0')
  assert.equal(await page.locator('form').count(), 0)
  assert.equal(requests.some(req => req.path.endsWith('/cakes')), false)
  assert.equal(requests.some(req => req.path.endsWith('/edit')), false)
  assert.equal(await page.locator('#cozonac-dispatch').count(), 0)
  assert.match(await page.locator('#cozonac-orders-panel').innerText(), /4 comenzi.*4 cozonaci/)
  await page.getByText('Detalii comenzi').click()
  await page.locator('#cozonac-schedule-details summary').first().click()
  await page.locator('#cozonac-schedule-details summary').filter({ hasText: 'LABORATOR' }).click()
  await page.locator('#cozonac-schedule-details').getByText('10:00–11:00').first().click()
  await page.getByText('Inventar și stoc la liber', { exact: true }).click()
  const text = await page.locator('body').textContent()
  assert.match(text, /12 × Nucă/)
  assert.match(text, /13 × Nucă/)
  assert.doesNotMatch(text, /Marchează ca|Predă|Actualizează inventarul|Adaugă producție|Vânzare/)
  await page.getByText('Istoric inventar', { exact: true }).click()
  await page.getByText('Nicio actualizare înregistrată.').waitFor()
  await page.getByText('Rapoarte', { exact: true }).click()
  await page.getByText('Nu sunt documente în arhivă.').waitFor()
  assert.ok(requests.every(req => req.token === 'Bearer admin-token'))
})

test('lab uses the regular session for production and groups handovers by pickup location', async t => {
  const { page, requests } = await dashboard(t, 'LABORATORY')
  assert.equal(await page.locator('#cozonac-dispatch').count(), 1)
  await page.getByText('Pregătire și expediere', { exact: true }).click()
  await page.locator('#cozonac-dispatch').getByRole('button', { name: 'Pe ore' }).click()
  await page.locator('#cozonac-dispatch').getByText('10:00–11:00').click()
  const pickup = page.locator('#cozonac-dispatch [role=group]').filter({ hasText: /Ridicare din laborator/i }).last()
  assert.equal(await pickup.getByRole('checkbox').count(), 0)
  await pickup.getByRole('button').first().click()
  assert.doesNotMatch(await pickup.innerText(), /Trimite|Alocă|Adaugă în fișă/)
  await Promise.all([
    page.waitForRequest(req => req.url().includes('bootstrap')),
    pickup.getByRole('button', { name: 'Predă', exact: true }).click(),
  ])
  assert.deepEqual(requests.find(req => req.path.endsWith('/deliver'))?.body, { id: '0', labPickupOnly: true })
  await page.getByText('Detalii comenzi').click()
  const schedule = page.locator('#cozonac-schedule-details')
  await schedule.locator('summary').first().click()
  await schedule.locator('summary').filter({ hasText: 'LABORATOR' }).click()
  await schedule.getByText('10:00–11:00').first().click()
  const done = schedule.locator('summary').filter({ hasText: 'Client 3' })
  assert.match(await done.textContent(), /Predată/)
  assert.doesNotMatch(await done.textContent(), /de trimis|De pregătit/)
  page.once('dialog', dialog => dialog.accept())
  await Promise.all([
    page.waitForRequest(req => req.url().includes('bootstrap')),
    schedule.getByRole('button', { name: /Predă toate.*LABORATOR/ }).click(),
  ])
  assert.deepEqual(requests.filter(req => req.path.endsWith('/deliver')).map(req => req.body),
    [{ id: '0', labPickupOnly: true }, { id: '0', labPickupOnly: true }])
  assert.ok(requests.every(req => req.token === 'Bearer normal-token'))
})

test('location groups use saved state, keep closed counts current and move orders only on success', async t => {
  const state = { preparedAt: null, sentAt: null, sentFrom: 'lab', dispatchId: 'trip' }
  const { page, requests } = await dashboard(t, 'LABORATORY', '#cozonac-dispatch', {
    bootstrap: data => ({ ...data, orders: [
      { ...data.orders[2], ...state },
      { ...data.orders[2], number: 4, id: 'ready', preparedAt: 'ready' },
      { ...data.orders[2], number: 5, id: 'sent', preparedAt: 'ready', sentAt: 'sent' },
      { ...data.orders[2], number: 6, id: 'delivered', preparedAt: 'ready', deliveredAt: 'delivered' },
    ] }),
    respond: ({ path }) => {
      if (path.endsWith('/dispatch')) state.sentAt = 'sent'
      if (path.endsWith('/unship')) state.sentAt = null
    },
  })
  const panel = page.locator('#cozonac-dispatch')
  await panel.getByRole('button', { name: 'Pe locații', pressed: true }).waitFor()
  await panel.getByRole('button', { name: /NORD.*2 de expediat/, expanded: false }).click()
  const group = name => panel.getByRole('group', { name, exact: true })
  const header = (name, count, expanded) => group(name).getByRole('button', { name: new RegExp(name + '.*' + count), expanded })
  const row = name => group(name).getByRole('group', { name: 'Comanda #3C' })
  const todo = 'De pregătit', done = 'Trimise / Predate'
  await header(todo, 2, true).waitFor()
  await header(done, 2, false).waitFor()
  await group(todo).getByText('Pregătită', { exact: true }).waitFor()
  assert.equal(await panel.getByText('De trimis', { exact: true }).count(), 0)
  assert.equal(await panel.getByRole('checkbox').count(), 0)
  assert.ok(requests.every(req => req.method === 'GET'))

  const handover = row(todo).getByRole('button', { name: 'Predă', exact: true })
  await page.route('**/cozonaci/dispatch', route => route.fulfill({ status: 409, json: { error: 'Salvare refuzată' } }), { times: 1 })
  await handover.click()
  await row(todo).getByText('Salvare refuzată').waitFor()
  await header(done, 2, false).waitFor()
  await handover.click()
  await header(done, 3, false).click()
  await header(todo, 1, true).waitFor()
  await panel.getByRole('button', { name: /NORD.*1 de expediat/, expanded: true }).waitFor()
  await row(done).getByText('Trimisă', { exact: true }).waitFor()
  assert.equal(await row(done).getByRole('button', { name: 'Predă', exact: true }).count(), 0)
  await row(done).getByRole('button', { name: 'Retrage trimiterea' }).click()
  const confirmation = page.getByRole('dialog')
  assert.match(await confirmation.innerText(), /revin în laborator/)
  assert.equal(requests.some(req => req.path.endsWith('/unship')), false)
  await confirmation.getByRole('button', { name: 'Confirmă' }).click()
  await row(todo).waitFor()
  await header(done, 2, true).waitFor()
  await panel.getByRole('button', { name: /NORD.*2 de expediat/, expanded: true }).click()
  assert.equal(await row(todo).isVisible(), false)
  assert.deepEqual(requests.find(req => req.path.endsWith('/unship')).body, { ids: ['2'], dispatchId: 'trip', deliveredAt: null })
  assert.ok(!requests.some(req => req.path.endsWith('/deliver') || req.path.endsWith('/prepared')))
})

test('search dispatches to the shop and keeps customer handover separate', async t => {
  const state = { deliveredAt: null, sentAt: null }
  const at = '2026-12-24T10:00:00.000Z'
  const { page, requests } = await dashboard(t, 'LABORATORY', '#cozonac-dispatch', {
    bootstrap: data => ({ ...data, orders: [
      { ...data.orders[2], ...state }, { ...data.orders[2], id: 'other', number: 5 },
    ] }),
    respond: ({ path }) => {
      if (path.endsWith('/deliver')) state.deliveredAt = at
      if (path.endsWith('/dispatch')) state.sentAt = at
      if (path.endsWith('/undeliver')) state.deliveredAt = null
      if (path.endsWith('/search')) return { orders: [{
        id: '2', number: 3, method: 'pickup', clientName: 'Client 2', locationName: 'NORD', locationId: 'shop',
        pickupDay: '2026-12-24', pickupTime: '10:00', items: [{ key: 'nuca', name: 'Nucă', quantity: 1 }], ...state,
      }], next: null }
    },
  })
  await page.getByRole('searchbox').fill('#3C')
  const result = page.locator('#cozonac-search-results summary')
  await result.waitFor()
  const panel = page.locator('#cozonac-dispatch')
  await panel.getByRole('button', { name: /^NORD/ }).click()
  const row = panel.getByRole('group', { name: 'Comanda #3C', exact: true })
  await result.click()
  await page.locator('#cozonac-search-results').getByRole('button', { name: 'Predă', exact: true }).click()
  await panel.getByRole('button', { name: /Trimise . Predate.*1/, expanded: false }).click()
  await row.getByText('Trimisă', { exact: true }).waitFor()
  await result.getByText('Trimisă', { exact: true }).waitFor()
  assert.equal(await result.getByText('Predată', { exact: true }).count(), 0)
  assert.equal(state.deliveredAt, null)
  const { requestId, ...body } = requests.find(req => req.path.endsWith('/dispatch')).body
  assert.ok(requestId)
  assert.deepEqual(body, { ids: ['2'], locationId: 'shop', freeItems: [], pendingOnly: true })
  assert.ok(!requests.some(req => req.path.endsWith('/deliver')))
})

test('direct counter pickup and courier use distinct operations, undo restores direct pickup', async t => {
  const states = [{ deliveredAt: null }, { sentAt: null }]
  const { page, requests } = await dashboard(t, 'LABORATORY', '#cozonac-dispatch', {
    bootstrap: data => ({ ...data, orders: data.orders.slice(0, 2).map((order, i) => ({ ...order, ...states[i] })) }),
    respond: ({ path }) => {
      if (path.endsWith('/deliver')) states[0].deliveredAt = 'at'
      if (path.endsWith('/dispatch')) states[1].sentAt = 'at'
      if (path.endsWith('/undeliver')) states[0].deliveredAt = null
    },
  })
  const panel = page.locator('#dispatch-days')
  await panel.getByRole('button', { name: /^LABORATOR/ }).click()
  const row = number => panel.getByRole('group', { name: 'Comanda #' + number + 'C' })
  const deliver = number => row(number).getByRole('button', { name: 'Predă', exact: true }).click()
  await deliver(1)
  await panel.getByRole('button', { name: /Trimise . Predate.*1/, expanded: false }).waitFor()
  await deliver(2)
  await panel.getByRole('button', { name: /Trimise . Predate.*2/, expanded: false }).click()
  await row(1).getByText('Predată', { exact: true }).waitFor()
  await row(2).getByText('Trimisă', { exact: true }).waitFor()
  await row(1).getByRole('button', { name: 'Anulează predarea' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmă' }).click()
  await row(1).getByRole('button', { name: 'Predă', exact: true }).waitFor()
  assert.deepEqual(requests.filter(r => r.method === 'POST').map(r => r.path.split('/').pop()), ['deliver', 'dispatch', 'undeliver'])
  assert.deepEqual(requests.find(r => r.path.endsWith('/dispatch')).body.ids, ['1'])
  assert.deepEqual(requests.find(r => r.path.endsWith('/undeliver')).body, { id: '0', deliveredAt: 'at' })
})

test('a laboratory batch confirms only pending shop orders, including previously prepared ones', async t => {
  const { page, requests } = await dashboard(t, 'LABORATORY', '#cozonac-dispatch', {
    bootstrap: data => ({ ...data, orders: [
      data.orders[2],
      { ...data.orders[2], number: 4, id: 'ready', preparedAt: 'at' },
      { ...data.orders[2], number: 5, id: 'sent', sentAt: 'at' },
      { ...data.orders[2], number: 6, id: 'picked-up', deliveredAt: 'at' },
    ] }),
  })
  const days = page.locator('#dispatch-days')
  await days.getByRole('button', { name: /^NORD/ }).click()
  await days.getByText('Acțiuni pe loturi orare').click()
  await days.getByRole('button', { name: /08:00|10:00/ }).click()
  const send = days.getByRole('button', { name: 'Predă lotul · 2' })
  page.once('dialog', dialog => dialog.dismiss())
  await send.click()
  assert.ok(requests.every(req => req.method === 'GET'))
  page.once('dialog', dialog => dialog.accept())
  await Promise.all([page.waitForRequest(req => req.url().endsWith('/dispatch')), send.click()])
  const { requestId, ...body } = requests.find(req => req.path.endsWith('/dispatch')).body
  assert.ok(requestId)
  assert.deepEqual(body, { ids: ['2', 'ready'], locationId: 'shop', freeItems: [], pendingOnly: true })
})

test('store history labels only protocol orders before expanding them', async t => {
  const order = { id: 'a', number: 7, clientName: 'Ana', pickupDay: '2026-12-24', items: [], protocol: true }
  const { page } = await dashboard(t, 'STORE', '', {
    history: true,
    respond: ({ path }) => path.endsWith('/my-orders') && {
      orders: [order, { ...order, id: 'b', number: 8, protocol: false }], next: null,
    },
  })
  const rows = page.locator('#istoric-cozonaci details > summary')
  await rows.last().waitFor()
  assert.equal(await rows.getByText('Protocol', { exact: true }).count(), 1)
  assert.match(await rows.first().innerText(), /#7C.*Protocol/)
})

test('store sees protocol on pickup and linked orders without laboratory controls', async t => {
  const { page } = await dashboard(t, 'STORE', '', {
    context: { viewport: { width: 360, height: 640 } },
    bootstrap: data => ({ ...data, orders: [{ ...data.orders[2], protocol: true, cakeOrderId: 'cake', cakeOrderNumber: 24 }] }),
    respond: ({ path }) => path.endsWith('/related') && { cakeOrderNumber: 24, orders: [
      { id: 'other', number: 8, pickupDay: '2026-12-24', locationName: 'NORD', method: 'pickup', protocol: true },
    ] },
  })
  const schedule = page.locator('#cozonac-schedule-details')
  await schedule.locator('summary').first().click()
  await schedule.getByText('NORD', { exact: true }).click()
  await schedule.getByText('10:00–11:00').click()
  const row = schedule.locator('summary').filter({ hasText: '#3C' })
  await row.waitFor()
  assert.match(await row.innerText(), /#3C[\s\S]*Protocol[\s\S]*Client 2/)
  await row.click()
  await schedule.locator('li').filter({ hasText: '#8C' }).getByText('Protocol', { exact: true }).waitFor()
  assert.equal(await schedule.getByRole('button', { name: /Protocol/ }).count(), 0)
})

test('store edits its own order for another location and keeps the original associations', async t => {
  const { page, requests } = await dashboard(t, 'STORE')
  const schedule = page.locator('#cozonac-schedule-details')
  await schedule.locator('summary').first().click()
  await schedule.locator('summary').filter({ hasText: 'LABORATOR' }).click()
  await schedule.getByText('10:00–11:00').first().click()
  await schedule.locator('summary').filter({ hasText: 'Client 0' }).click()
  assert.equal(await schedule.getByText('Editează comanda').count(), 1)
  await schedule.getByText('Editează comanda').click()
  await page.getByText('Editează comanda #1C').waitFor()
  assert.equal(await page.getByLabel('Numele persoanei').inputValue(), 'Ioana')
  assert.equal(await page.getByLabel('Numele clientului').inputValue(), 'Ana')
  assert.ok(await page.getByRole('region', { name: 'Detalii client' }).getByText('Protocol', { exact: true }).isVisible())
  assert.equal(await page.getByRole('checkbox', { name: 'Protocol' }).count(), 0)
  await page.getByLabel('Numele clientului').fill('Maria')
  await page.getByRole('button', { name: /Nucă/ }).click()
  await page.getByRole('button', { name: '3 bucăți' }).click()
  await page.getByText('Salvează modificările').click()
  await page.getByText(/Comanda #1C a fost actualizată/).waitFor()
  const edits = requests.filter(req => req.method !== 'GET')
  assert.equal(edits.length, 1)
  assert.equal(edits[0].method, 'PATCH')
  assert.match(edits[0].path, /\/orders\/0$/)
  const { body } = edits[0]
  assert.equal(body.clientName, 'Maria')
  assert.equal(body.cakeOrderId, 'cake')
  assert.equal(body.advance, 12.5)
  assert.equal(body.updatedAt, '2026-12-17T10:00:00.000Z')
  assert.equal(body.requestId, undefined)
  assert.equal(body.protocol, undefined)
  assert.deepEqual(body.items, [{ key: 'nuca', quantity: 3 }, { name: 'Măr', size: 'small', quantity: 2 }])
})

test('laboratory can correct a completed order without changing its stock or destination', async t => {
  const { page } = await dashboard(t, 'LABORATORY', '?edit=3')
  await page.getByText('Editează comanda #4C').waitFor()
  assert.ok(await page.getByRole('button', { name: /Nucă/ }).isDisabled())
  assert.ok(await page.getByLabel('Data predării').isDisabled())
  assert.ok(await page.getByLabel('Numele clientului').isEditable())
  assert.ok(await page.getByRole('checkbox', { name: 'Protocol' }).isEnabled())
})

test('stores can select the lab for pickup without gaining protocol access', async t => {
  const { page } = await dashboard(t, 'STORE', '?new=1')
  assert.equal(await page.getByRole('button', { name: 'LABORATOR', exact: true }).count(), 1)
  assert.equal(await page.getByRole('checkbox', { name: 'Protocol' }).count(), 0)
})

test('lab sets shop stock, adds central production and can access read-only history and reports', async t => {
  const { page, requests } = await dashboard(t, 'LABORATORY')
  await page.getByText('Inventar și stoc la liber', { exact: true }).click()
  const inventory = page.getByRole('region', { name: 'Inventar și stoc la liber' })
  for (const [locationId, action] of [['shop', 'set'], ['lab', 'produce']]) {
    await inventory.getByLabel('Locație').selectOption(locationId)
    await inventory.getByLabel('Operațiune').selectOption(action)
    await inventory.getByRole('spinbutton').fill('5')
    await Promise.all([
      page.waitForRequest(req => req.url().includes('bootstrap')),
      inventory.getByText('Actualizează inventarul').click(),
    ])
  }
  assert.deepEqual(requests.filter(req => req.path.endsWith('/stock')).map(({ body }) =>
    [body.locationId, body.kind, body.items[0].quantity]), [['shop', 'set', 5], ['lab', 'produce', 5]])
  await page.getByText('Istoric inventar', { exact: true }).click()
  await page.getByText('Nicio actualizare înregistrată.').waitFor()
  await page.getByText('Rapoarte', { exact: true }).click()
  await page.getByText('Nu sunt documente în arhivă.').waitFor()
  assert.ok(requests.every(req => req.token === 'Bearer normal-token'))
})

test('lab sells and reverses only against central stock, even with a shop selected', async t => {
  const { page, requests } = await dashboard(t, 'LABORATORY')
  await page.getByText('Filtre', { exact: true }).click()
  await page.locator('#cozonac-schedule-filters select').selectOption('shop')
  await page.getByRole('button', { name: 'Stoc la liber' }).click()
  const stock = page.locator('#cozonac-stock-panel')
  assert.match(await stock.innerText(), /LABORATOR/)
  assert.doesNotMatch(await stock.innerText(), /NORD/)
  await stock.getByLabel('Cantitate').fill('13')
  assert.equal(await stock.getByText('Înregistrează vânzarea').isDisabled(), true)
  for (const name of ['+1 Vânzare', '−1 Anulează']) {
    await Promise.all([
      page.waitForRequest(req => req.url().includes('bootstrap')),
      stock.getByRole('button', { name }).click().then(async () => {
        if (name === '−1 Anulează') await page.getByRole('dialog').getByText('Confirmă').click()
      }),
    ])
  }
  assert.deepEqual(requests.filter(req => req.path.endsWith('/stock')).map(({ body }) =>
    [body.locationId, body.kind]), [['lab', 'sell'], ['lab', 'undo']])
  assert.ok(requests.every(req => req.token === 'Bearer normal-token'))
})

test('a quick protocol order may be picked up directly at the lab', async t => {
  const { page, requests } = await dashboard(t, 'LABORATORY', '?protocol=1')
  await page.getByRole('button', { name: 'Ridicare' }).click()
  await page.getByLabel('Locație ridicare').selectOption('lab')
  await page.getByLabel('Nume client').fill('Protocol')
  await page.getByRole('button', { name: 'Nucă' }).click()
  await page.getByRole('button', { name: 'Salvează comanda protocol' }).click()
  await page.getByText('Comenzi salvate: #7C').waitFor()
  const [order] = requests.find(req => req.path.endsWith('/orders/bulk')).body.orders
  assert.deepEqual([order.locationId, order.method, order.protocol], ['lab', 'pickup', true])
  assert.ok(requests.every(req => req.token === 'Bearer normal-token'))
})

test('store batch handover remains limited to its own pickups and sale/undo use its own location', async t => {
  const { page, requests } = await dashboard(t, 'STORE', '?protocol=1')
  await page.locator('#cozonac-schedule-details summary').first().click()
  const store = page.locator('#cozonac-schedule-details details').filter({ has: page.locator(':scope > summary', { hasText: 'NORD' }) })
  await store.locator('summary').first().click()
  await store.getByText('10:00–11:00').click()
  await Promise.all([
    page.waitForRequest(req => req.url().includes('bootstrap')),
    page.getByRole('button', { name: 'Predă toate' }).click(),
  ])
  assert.deepEqual(requests.find(req => req.path.endsWith('/deliver-batch')).body, { ids: ['2'] })
  await page.getByRole('button', { name: 'Stoc la liber' }).click()
  for (const name of ['+1 Vânzare', '−1 Anulează']) {
    await Promise.all([
      page.waitForRequest(req => req.url().includes('bootstrap')),
      page.getByRole('button', { name }).click().then(async () => {
        if (name === '−1 Anulează') await page.getByRole('dialog').getByText('Confirmă').click()
      }),
    ])
  }
  assert.deepEqual(requests.filter(req => req.path.endsWith('/stock')).map(({ body }) =>
    [body.locationId, body.kind]), [['shop', 'sell'], ['shop', 'undo']])
  assert.ok(requests.every(req => req.token === 'Bearer normal-token'))
})

test('15 calendar days by default, today only, editable dates and collapsed location totals', async t => {
  const { page, requests } = await dashboard(t, 'LABORATORY')
  const range = () => requests.filter(req => req.path.endsWith('/bootstrap')).at(-1).params
  const days = () => (Date.parse(range().get('to')) - Date.parse(range().get('from'))) / 86400000 + 1
  const today = range().get('from')
  assert.equal(days(), 15)
  const change = action => Promise.all([page.waitForResponse('**/bootstrap?*'), action()])
  await change(() => page.getByRole('button', { name: 'Doar azi' }).click())
  assert.equal(range().get('from'), today)
  assert.equal(range().get('to'), today)
  await change(() => page.getByRole('button', { name: '15 zile de azi' }).click())
  assert.equal(days(), 15)
  await change(() => page.getByRole('button', { name: 'Următoarele 15 zile' }).click())
  assert.equal(Date.parse(range().get('from')) - Date.parse(today), 15 * 86400000)
  await change(() => page.getByRole('button', { name: 'Precedentele 15 zile' }).click())
  assert.equal(range().get('from'), today)
  await page.getByText('Filtre', { exact: true }).click()
  const end = new Date(Date.parse(today) + 2 * 86400000).toISOString().slice(0, 10)
  await change(() => page.locator('#cozonac-schedule-filters input[type=date]').last().fill(end))
  assert.equal(days(), 3)
  await page.getByText('Detalii comenzi').click()
  const day = page.locator('#cozonac-schedule-details > details').first()
  await day.locator('summary').first().click()
  const sites = day.locator(':scope > div > details > summary')
  assert.equal(await sites.count(), 2)
  assert.match(await sites.first().innerText(), /LABORATOR[\s\S]*3 în total[\s\S]*3 × Nucă/)
  assert.match(await sites.last().innerText(), /NORD[\s\S]*1 în total[\s\S]*1 × Nucă/)
  assert.equal(await day.getByText('10:00–11:00').first().isVisible(), false)
  await page.locator('#cozonac-schedule-filters select').selectOption('shop')
  assert.equal(await sites.count(), 1)
  assert.match(await sites.first().innerText(), /NORD/)
})

test('store previews physical stock including zero and confirms the remaining sale from history', async t => {
  let quantity = 8
  let reversed = false
  const saleItem = { key: 'nuca', size: 'large', name: 'Nucă', quantity: 3 }
  const { page, requests } = await dashboard(t, 'STORE', '', {
    context: { viewport: { width: 360, height: 640 } },
    bootstrap: data => ({ ...data, balances: [{ ...saleItem, locationId: 'shop', quantity }], version: String(quantity) }),
    respond: ({ path, body }) => {
      if (path.endsWith('/stock')) {
        quantity = body.items[0].quantity
        return {}
      }
      if (path.endsWith('/sales/s/cancel')) {
        reversed = true
        quantity += 2
        return {}
      }
      if (path.endsWith('/free-history')) return { movements: [{
        id: 's', items: [saleItem], remaining: reversed ? [] : [{ ...saleItem, quantity: 2 }],
        createdAt: '2026-12-19T10:00:00Z', correctedAt: '2026-12-19T11:00:00Z',
      }] }
    },
  })
  await page.getByRole('button', { name: 'Stoc la liber' }).click()
  const stock = page.locator('#cozonac-stock-panel')
  for (const [before, after] of [[8, 10], [10, 0]]) {
    await stock.getByText('Introdu stoc').click()
    await stock.getByLabel('Stoc introdus').fill(String(after))
    assert.ok((await stock.innerText()).includes('Stoc curent ' + before))
    assert.ok((await stock.innerText()).includes('Diferență ' + (after ? '+2' : '-10')))
    await stock.getByText('Salvează stocul').click()
    await stock.getByRole('button', { name: /Nucă/ }).getByText(String(after), { exact: true }).waitFor()
    const { body } = requests.filter(req => req.path.endsWith('/stock')).at(-1)
    assert.deepEqual([body.kind, body.locationId, body.expected, body.items[0].quantity], ['count', 'shop', before, after])
  }
  await stock.getByText('Istoric vânzări la liber').click()
  await stock.getByRole('button', { name: 'Anulează vânzarea' }).click()
  const dialog = page.getByRole('dialog')
  assert.match(await dialog.innerText(), /Stoc la liber \+2/)
  assert.equal(reversed, false)
  await dialog.getByText('Confirmă').click()
  await stock.getByText(/Vânzare anulată/).waitFor()
  assert.equal(quantity, 2)
})

test('lab closes an adjustment and can confirm a lot reversal with both deltas', async t => {
  let closed = false
  let cancelled = false
  const item = { key: 'ncsr', name: 'NCSR', size: 'large', quantity: 10 }
  const createdAt = '2026-12-19T10:00:00Z'
  const { page } = await dashboard(t, 'LABORATORY', '#cozonac-dispatch', {
    bootstrap: data => ({ ...data, stockAlerts: closed ? [] : [{ id: 'a', createdAt, locationId: 'shop', items: [item], difference: 2 }] }),
    respond: ({ path }) => {
      if (path.endsWith('/stock-alerts/a/close')) { closed = true; return {} }
      if (path.endsWith('/dispatch/d/cancel-free')) { cancelled = true; return {} }
      if (path.endsWith('/free-history')) return { movements: [{
        id: 'd', locationName: 'NORD', createdAt, items: [item], cancelledAt: cancelled ? createdAt : null,
      }] }
    },
  })
  assert.match(await page.getByText(/NORD ·/).filter({ hasText: 'diferență' }).innerText(), /8 → 10 · diferență \+2/)
  const close = page.getByRole('button', { name: 'Închide atenționarea' })
  await close.click()
  await close.waitFor({ state: 'hidden' })
  await page.getByText('Istoric loturi la liber').click()
  await page.getByRole('button', { name: 'Anulează lotul' }).click()
  const dialog = page.getByRole('dialog')
  assert.match(await dialog.innerText(), /Laborator \+10 · NORD −10/)
  await dialog.getByText('Confirmă').click()
  await page.getByText(/Lot anulat/).waitFor()
})
