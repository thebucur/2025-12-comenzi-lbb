// Run from frontend after npm run build, with Playwright Chromium and WebKit installed.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium, webkit } from 'playwright'

const site = { id: 'lab', name: 'LABORATOR' }
const item = { key: 'nuca', name: 'Nucă', size: 'large' }

for (const engine of [chromium, webkit]) {
  test(`mobile scroll reaches both ends of menus and dialogs in ${engine.name()}`, async t => {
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
    const dispatch = page.locator('#cozonac-dispatch')
    await dispatch.locator(':scope > summary').click()
    const menu = dispatch.getByRole('region', { name: 'Pregătire și expediere' })
    await menu.waitFor()
    if (engine === chromium) {
      // Start both gestures inside the expanded section, away from the page margins.
      const session = await page.context().newCDPSession(page)
      await menu.evaluate(el => el.scrollIntoView({ block: 'start' }))
      for (const direction of [-1, 1]) {
        const start = await page.evaluate(() => scrollY)
        for (let i = 0; i <= 12; i++) {
          await session.send('Input.dispatchTouchEvent', {
            type: i === 0 ? 'touchStart' : 'touchMove',
            touchPoints: [{ x: 180, y: 310 + i * direction * 18 }],
          })
        }
        await page.waitForFunction(([start, direction]) => (start - scrollY) * direction > 100, [start, direction], { timeout: 2500 })
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      }
    }
    const last = page.getByRole('heading', { name: 'Rapoarte', exact: true })
    const first = page.getByRole('heading', { name: 'Cozonaci', exact: true })
    for (const viewport of [{ width: 360, height: 540 }, { width: 812, height: 375 }, { width: 1280, height: 720 }]) {
      await page.setViewportSize(viewport)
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
