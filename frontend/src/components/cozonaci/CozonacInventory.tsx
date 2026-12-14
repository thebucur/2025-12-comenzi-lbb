import { lazy, Suspense, useState } from 'react'
import { button, input, primary } from './adminStyles'
import { cozonacError, useStockRequest } from './cozonacApi'
import { stockItems } from './schedule'
import type { CozonacBalance, CozonacItem, CozonacLocation, CozonacProduct } from './types'

const InventoryHistory = lazy(() => import('./InventoryHistory'))
const formatItems = (items: CozonacItem[]) => items.map(item => `${item.quantity} × ${item.name}`).join(' · ')
const normalizeProductName = (name: string) => name.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/gu, ' ')

export default function CozonacInventory({ sites, products, balances, refresh }: {
  sites: CozonacLocation[]
  products: CozonacProduct[]
  balances: CozonacBalance[]
  refresh: () => Promise<void>
}) {
  const [stockLocation, setStockLocation] = useState('lab')
  const [stockAction, setStockAction] = useState<'set' | 'produce'>('set')
  const [adjustments, setAdjustments] = useState<Record<string, string>>({})
  const [customStock, setCustomStock] = useState<{ name: string; size: CozonacProduct['size']; quantity: string }>()
  const [historyOpen, setHistoryOpen] = useState(false)
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const { save, pending } = useStockRequest(true)
  const currentStock = balances.filter(stock => stock.locationId === stockLocation)
  const customName = customStock?.name.trim() ?? ''
  const customQuantity = Number(customStock?.quantity)
  const quantityMinimum = stockAction === 'set' ? 0 : 1
  const alreadyListed = customStock && customName && products.some(product =>
    normalizeProductName(product.name) === normalizeProductName(customName) &&
    (product.size === customStock.size || !product.key.startsWith('custom:')),
  )
  const quantityValid = Boolean(customStock?.quantity.trim()) && Number.isInteger(customQuantity) &&
    customQuantity >= quantityMinimum && customQuantity <= 10000
  const customItem = customStock && customName && !alreadyListed && quantityValid
    ? { name: customName, size: customStock.size, quantity: customQuantity }
    : null
  const inventoryItems = stockItems(products, adjustments, stockAction === 'set')

  async function submit() {
    setBusy(true)
    setMessage('')
    setError('')
    try {
      const items = customItem ? [...inventoryItems, customItem] : inventoryItems
      await save({ locationId: stockLocation, kind: stockAction, items })
      setAdjustments({})
      setCustomStock(undefined)
      setRevision(value => value + 1)
      setMessage('Inventarul a fost actualizat.')
    } catch (reason) {
      setError(cozonacError(reason, 'Nu am primit confirmarea operației.'))
    } finally {
      await refresh()
      setBusy(false)
    }
  }

  return <>
    <fieldset className="min-w-0 space-y-3" disabled={busy || !!pending}>
      <details>
        <summary className="cursor-pointer py-2 font-semibold text-secondary">Stocul la liber din cofetării</summary>
        <ul className="space-y-2 py-2 text-sm">
          {sites.filter(site => site.id !== 'lab').map(site => {
            const rows = balances.filter(stock => stock.locationId === site.id && stock.quantity !== 0)
            return <li key={site.id}><strong>{site.name}</strong> · {rows.length ? formatItems(rows) : '0 disponibile'}</li>
          })}
        </ul>
      </details>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-bold">Locație<select className={input} value={stockLocation} onChange={event => {
          setStockLocation(event.target.value); setStockAction('set'); setAdjustments({}); setCustomStock(undefined)
        }}>
          {sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}
        </select></label>
        <label className="text-sm font-bold">Operațiune<select className={input} value={stockAction} onChange={event => { setStockAction(event.target.value as 'set' | 'produce'); setAdjustments({}) }}>
          <option value="set">Setează stocul fizic</option>{stockLocation === 'lab' && <option value="produce">Adaugă producție</option>}
        </select></label>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {products.map(product => <label key={product.key} className="text-sm font-semibold">{product.name} <span className="font-normal">({currentStock.find(row => row.key === product.key)?.quantity ?? 0})</span><input className={input} type="number" min="0" step="1" value={adjustments[product.key] ?? ''} onChange={event => setAdjustments({ ...adjustments, [product.key]: event.target.value })} /></label>)}
      </div>
      {customStock ? <fieldset className="min-w-0 space-y-3 rounded-xl border border-secondary/15 p-3">
        <legend className="px-1 text-sm font-bold">Sortiment nou</legend>
        <label className="block text-sm font-semibold">Numele sortimentului
          <input className={input} maxLength={100} value={customStock.name} disabled={busy}
            onChange={event => setCustomStock({ ...customStock, name: event.target.value })} />
        </label>
        {alreadyListed && <p className="text-sm text-red-800">Sortimentul există deja. Introdu cantitatea în lista de mai sus.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <div role="group" aria-label="Mărime">
            <p className="mb-1 text-sm font-semibold">Mărime</p>
            <div className="flex flex-wrap gap-2">
              {([{ size: 'large', label: 'Mare' }, { size: 'small', label: 'Mic' }] as const).map(({ size, label }) => (
                <button type="button" key={size} className={customStock.size === size ? primary : button}
                  aria-pressed={customStock.size === size} disabled={busy}
                  onClick={() => setCustomStock({ ...customStock, size })}>{label}</button>
              ))}
            </div>
          </div>
          <label className="text-sm font-semibold">Cantitate sortiment nou
            <input className={input} type="number" inputMode="numeric" min={quantityMinimum} max="10000" step="1"
              value={customStock.quantity} disabled={busy}
              onChange={event => setCustomStock({ ...customStock, quantity: event.target.value })} />
          </label>
        </div>
        {customStock.quantity && !quantityValid && <p className="text-sm text-red-800">Introdu o cantitate între {quantityMinimum} și 10.000.</p>}
        <button type="button" className={button} disabled={busy} onClick={() => setCustomStock(undefined)}>Anulează sortimentul</button>
      </fieldset> : <button type="button" className={button} disabled={busy}
        onClick={() => setCustomStock({ name: '', size: 'large', quantity: '' })}>Adaugă sortiment manual</button>}
    </fieldset>
    {message && <p role="status" className="text-sm font-bold text-emerald-900">{message}</p>}
    {error && <p role="alert" className="text-sm font-bold text-red-800">{error}</p>}
    <button type="button" className={primary} disabled={busy || (!pending && (customStock ? !customItem : !inventoryItems.length))}
      onClick={() => void submit()}>{pending ? 'Reîncearcă aceeași operație' : 'Actualizează inventarul'}</button>
    <details onToggle={event => {
      if (event.currentTarget === event.target) setHistoryOpen(event.currentTarget.open)
    }}>
      <summary className="cursor-pointer py-2 font-semibold text-secondary">Istoric inventar</summary>
      {historyOpen && <Suspense fallback={<p role="status">Se încarcă istoricul…</p>}>
        <InventoryHistory key={stockLocation + revision} locationId={stockLocation} />
      </Suspense>}
    </details>
  </>
}
