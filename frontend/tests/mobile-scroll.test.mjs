// Run from frontend after npm run build, with Playwright Chromium and WebKit installed.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium, webkit } from 'playwright'

const site = { id: 'lab', name: 'LABORATOR' }
const item = { key: 'nuca', name: 'Nucă', size: 'large' }

for (const engine of [chromium, webkit]) {
  test(`mobile scroll reaches menus, order actions and dialogs in ${engine.name()}`, async t => {
    const browser = await engine.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({
      isMobile: true, hasTouch: true, viewport: { width: 360, height: 640 }, serviceWorkers: 'block',
    })
    await page.addInitScript(() => localStorage.setItem('lbb:order-session', JSON.stringify({
      orderEditToken: 'test', user: { id: 'u', role: 'LABORATORY', locationId: 'lab', username: 'LABORATOR' },
    })))
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.pathname.endsWith('/cozonaci/overview')) {
        const { from, to, kind, mode, days } = Object.fromEntries(url.searchParams)
        const rows = Array.from({ length: 14 }, (_, i) => ({
          key: String(i), name: i ? 'Sortiment ' + i : 'Cozonac cu nuci, ciocolată, scorțișoară și portocale confiate',
          values: [i + 1],
        }))
        return route.fulfill({ json: {
          from, to, kind, mode, days: days?.split(',') ?? [], cursor: 'next', version: 'v1',
          groups: [{ label: kind === 'daily' ? '20 decembrie' : 'Cozonaci mari', totals: [105], rows }],
        } })
      }
      if (url.pathname.endsWith('/cozonaci/orders/1/edit')) {
        return route.fulfill({ json: {
          id: '1', number: 2, method: 'pickup', clientName: 'Test', locationId: site.id,
          pickupDay: '2026-12-24', pickupTime: '10:00', items: [{ ...item, quantity: 1 }],
        } })
      }
      if (url.pathname.endsWith('/cozonaci/bootstrap')) {
        const pickupDay = url.searchParams.get('from')
        const orders = Array.from({ length: 10 }, (_, i) => ({
          id: String(i), number: i + 1, method: 'pickup', clientName: 'Test',
          locationId: site.id, locationName: site.name, pickupDay, pickupTime: `${10 + i}:00`,
          items: [{ ...item, quantity: 1 }],
        }))
        return route.fulfill({ json: {
          role: 'LABORATORY', ownLocationId: site.id, locations: [site], orders,
          catalog: [item], balances: [], freeShipments: [], staffNames: [], version: 'v1',
        } })
      }
      if (url.origin !== 'http://localhost') return route.abort()
      if (route.request().isNavigationRequest()) return route.fulfill({ path: 'dist/index.html' })
      if (url.pathname.startsWith('/assets/')) return route.fulfill({ path: 'dist' + url.pathname })
      return route.abort()
    })
    await page.goto('http://localhost/cozonaci')
    const daily = page.locator('#cozonac-daily')
    await daily.locator('dd').first().waitFor()
    assert.equal(await daily.locator('dl').count(), 1)
    assert.equal(await daily.locator('dt strong').count(), 14)
    assert.ok(await daily.locator('dt').first().evaluate(el => el.clientHeight > 30 && el.scrollWidth <= el.clientWidth))
    const right = await daily.locator('dd').evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().right))
    assert.ok(right[0] <= 360 && right.every(x => Math.abs(x - right[0]) < 1))
    const production = page.getByRole('heading', { name: 'Necesar de producție' })
    await production.click()
    const plan = page.getByRole('region', { name: 'Necesar de producție' })
    await plan.locator('dd').first().waitFor()
    await plan.evaluate(el => { el.scrollIntoView({ block: 'start' }); window.scrollBy(0, 120) })
    assert.ok(await production.evaluate(el => Math.abs(el.closest('summary').getBoundingClientRect().top) < 2))
    assert.ok(await plan.evaluate(el => el.scrollHeight <= el.clientHeight + 1))
    await production.click()
    const search = page.getByRole('searchbox', { name: 'Caută după număr sau nume client' })
    const protocol = page.getByRole('group', { name: 'Filtru Protocol' })
    await search.waitFor()
    const field = await search.boundingBox()
    assert.ok((await protocol.boundingBox()).y >= field.y + field.height)
    const dispatch = page.locator('#cozonac-dispatch')
    await dispatch.locator(':scope > summary').click()
    const menu = dispatch.getByRole('region', { name: 'Pregătire și expediere' })
    await menu.waitFor()
    const location = menu.getByRole('button', { name: /LABORATOR.*10 de predat/ })
    await location.click()
    await menu.getByRole('button', { name: /De pregătit.*10/, expanded: true }).waitFor()
    assert.ok(await location.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth))
    const session = engine === chromium ? await page.context().newCDPSession(page) : null
    async function swipe(direction) {
      for (let i = 0; i <= 12; i++) {
        await session.send('Input.dispatchTouchEvent', {
          type: i === 0 ? 'touchStart' : 'touchMove',
          touchPoints: [{ x: 180, y: 310 + i * direction * 18 }],
        })
      }
    }
    if (session) {
      // Start both gestures inside the expanded section, away from the page margins.
      await menu.evaluate(el => el.scrollIntoView({ block: 'start' }))
      for (const direction of [-1, 1]) {
        const start = await page.evaluate(() => scrollY)
        await swipe(direction)
        await page.waitForFunction(([start, direction]) => (start - scrollY) * direction > 100, [start, direction], { timeout: 2500 })
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      }
    }
    const last = page.getByRole('heading', { name: 'Rapoarte', exact: true })
    const first = page.getByRole('heading', { name: 'Cozonaci', exact: true })
    for (const viewport of [{ width: 360, height: 540 }, { width: 812, height: 375 }, { width: 1280, height: 720 }]) {
      await page.setViewportSize(viewport)
      // Let WebKit finish reflowing the expanded order cards after rotation.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      assert.ok(await menu.evaluate(el => el.clientHeight >= el.scrollHeight - 1), 'nested vertical scroller')
      const top = await dispatch.evaluate(el => {
        el.scrollIntoView({ block: 'start' })
        window.scrollBy(0, 120)
        return el.querySelector('summary').getBoundingClientRect().top
      })
      assert.ok(Math.abs(top) < 2, 'the section title and collapse control must stay at the top')
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      assert.ok(await last.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight && el.getBoundingClientRect().top >= 0))
      await page.evaluate(() => window.scrollTo(0, 0))
      assert.ok(await first.evaluate(el => el.getBoundingClientRect().top >= 0 && el.getBoundingClientRect().bottom <= innerHeight))
    }
    for (const [query, label] of [['new=1', 'Salvează comanda'], ['edit=1', 'Salvează modificările']]) {
      await page.goto('http://localhost/cozonaci?' + query)
      const save = page.getByRole('button', { name: label, exact: true })
      await save.waitFor()
      // Simulate an Android navigation bar overlay with no reported safe-area inset.
      await page.addStyleTag({ content: 'body::after { content: ""; position: fixed; inset: auto 0 0; height: 64px; z-index: 9999; background: black }' })
      for (const viewport of [{ width: 360, height: 640 }, { width: 320, height: 480 }, { width: 812, height: 375 }]) {
        await page.setViewportSize(viewport)
        const notes = page.getByLabel('Observații (opțional)')
        await notes.fill('Test')
        await notes.blur()
        if (session && viewport.width === 360) {
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight - innerHeight - 130))
          await swipe(-1)
          await page.waitForFunction(() => scrollY + innerHeight >= document.documentElement.scrollHeight - 1, null, { timeout: 2500 })
          await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        } else {
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
        }
        for (const button of [save, page.getByRole('button', { name: 'Anulează', exact: true })]) {
          const gap = await button.evaluate(el => {
            const rect = el.getBoundingClientRect()
            return rect.top >= 0 ? visualViewport.height - rect.bottom : -1
          })
          assert.ok(gap >= 72, `${label} at ${viewport.width}px: only ${gap}px below action`)
        }
        await save.tap({ trial: true, timeout: 2500 })
      }
    }
    await page.goto('http://localhost/?step=1&flow=cake')
    await page.getByRole('button', { name: /Setări/ }).click({ timeout: 5000 })
    const heading = page.getByRole('heading', { name: 'Gestionare nume personal' })
    const close = page.getByRole('button', { name: 'Închide', exact: true })
    await heading.waitFor()
    const modal = heading.locator('..')
    for (const viewport of [{ width: 360, height: 540 }, { width: 812, height: 375 }]) {
      await page.setViewportSize(viewport)
      assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth), 'form wider than dialog')
      await modal.evaluate(el => el.scrollTo(0, el.scrollHeight))
      assert.ok(await close.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight), 'close button clipped')
      await modal.evaluate(el => el.scrollTo(0, 0))
      assert.ok(await heading.evaluate(el => el.getBoundingClientRect().top >= 0), 'heading clipped')
    }
  })
}
