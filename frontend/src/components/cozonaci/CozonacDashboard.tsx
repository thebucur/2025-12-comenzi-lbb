import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import api, { orderEditAuthorization } from '../../services/api'
import { formatBucharestDate, getTodayString } from '../../utils/date'
import CozonacAdminPanel, { ShippingStatus } from './CozonacAdminPanel'
import CozonacOrderForm, { CozonacOrderEditor } from './CozonacOrderForm'
import { CancelOrderButton, ConfirmCorrection, FreeHistory, HandoverButton, LabOrderActions, StockAlerts } from './CozonacCorrections'
import CozonacPrint from './CozonacPrint'
import CozonacOverview from './CozonacOverview'
import CozonacItems from './CozonacItems'
import ProtocolBadge from './ProtocolBadge'
import { changeHandover, cozonacError, useCozonacBootstrap, useLabHandover, useOrderSearch, useStockRequest } from './cozonacApi'
import QuickProtocolOrders from './QuickProtocolOrders'
import { groupCozonacSchedule, isLabPickup, MAX_DISPATCH_ORDERS, needsStock, shiftDay, type CozonacScheduleHour } from './schedule'
import type { CozonacBootstrap, CozonacCake, CozonacOrder, CozonacRole } from './types'

const primaryButton = 'btn-active min-h-11 rounded-xl px-5 py-3 text-sm font-bold disabled:opacity-50'
const secondaryButton = 'min-h-11 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-secondary hover:bg-purple-100 disabled:opacity-50'
const scheduleDays = 15
const filterField = 'input-neumorphic mt-1 min-h-11 w-full min-w-0 max-w-full text-base'
const shortDay = (day: string) => formatBucharestDate(day, { day: 'numeric', month: 'short', year: 'numeric' })
const protocolFilters = [
  { value: '', label: 'Toate' },
  { value: 'true', label: 'Doar protocol' },
  { value: 'false', label: 'Fără protocol' },
]

function WalkInSales({ data, refresh }: { data: CozonacBootstrap; refresh: () => Promise<void> }) {
  const [productKey, setProductKey] = useState('')
  const [physical, setPhysical] = useState<string>()
  const [quantity, setQuantity] = useState('1')
  const [working, setWorking] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const { ownLocationId, catalog, balances } = data
  const localBalances = balances.filter(balance => balance.locationId === ownLocationId)
  const balanceByProduct = new Map(localBalances.map(balance => [balance.key, balance]))
  const products = [...catalog, ...localBalances.filter(balance => !catalog.some(product => product.key === balance.key))]
  const hasDeficit = localBalances.some(balance => balance.quantity < 0)
  const selectedProduct = products.find(product => product.key === productKey) ?? products[0]
  const amount = Number(quantity)
  const selectedBalance = selectedProduct && balanceByProduct.get(selectedProduct.key)
  const current = selectedBalance?.quantity ?? 0
  const counted = Number(physical)
  const validCount = !!physical?.trim() && Number.isInteger(counted) && counted >= 0 && counted <= 10000
  const canUndo = (selectedBalance?.soldSinceSet ?? 0) > 0
  const saleLimit = data.role === 'LABORATORY' ? Math.min(10000, selectedBalance?.quantity ?? 0) : 10000
  const { save, pending } = useStockRequest()
  const disabled = working || !selectedProduct || !!pending

  async function changeStock(kind: 'sell' | 'undo' | 'count', units: number) {
    if (!ownLocationId || !selectedProduct || working || !Number.isSafeInteger(units) || units < (kind === 'count' ? 0 : 1)) return
    setError('')
    setStatus('')
    setWorking(true)
    try {
      await save({
        locationId: ownLocationId,
        kind, ...(kind === 'count' && { expected: current }),
        items: [{ key: selectedProduct.key, name: selectedProduct.name, size: selectedProduct.size, quantity: units }],
      })
      if (kind === 'count') setPhysical(undefined)
      setStatus(kind === 'count' ? 'Stocul fizic a fost actualizat.' : kind === 'sell' ? 'Vânzarea a fost înregistrată.' : 'Vânzarea a fost anulată.')
    } catch (reason) {
      setError(cozonacError(reason, 'Nu am putut înregistra modificarea stocului. Încearcă din nou.'))
    } finally {
      await refresh()
      setWorking(false)
    }
  }

  if (!ownLocationId) return (
    <section className="card-neumorphic space-y-2 p-4 sm:p-6" aria-labelledby="cozonac-stock-title">
      <h2 id="cozonac-stock-title" className="text-xl font-bold">Stoc la liber</h2>
      <p className="text-sm">Contul tău nu are o locație atribuită.</p>
    </section>
  )
  const locationName = data.locations.find(location => location.id === ownLocationId)?.name

  return (
    <section className="card-neumorphic space-y-4 p-4 sm:p-6" aria-labelledby="cozonac-stock-title">
      <div>
        <h2 id="cozonac-stock-title" className="text-xl font-bold">Stoc la liber</h2>
        {locationName && <p className="text-sm text-secondary/80">{locationName}</p>}
      </div>
      {products.length ? (
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">{physical === undefined ? 'Sortiment pentru vânzare' : 'Sortiment pentru inventar'}</legend>
          <div className="flex flex-wrap gap-2">
            {products.map(product => {
              const value = balanceByProduct.get(product.key)?.quantity ?? 0
              const selected = product.key === selectedProduct?.key
              return (
                <button
                  type="button" key={product.key} aria-pressed={selected} disabled={disabled}
                  className={`inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border px-3 py-1.5 text-left text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-700 disabled:opacity-70 ${selected ? 'border-purple-700 bg-purple-100 text-purple-950' : 'border-transparent bg-primary text-secondary hover:bg-purple-50'}`}
                  onClick={() => {
                    setProductKey(product.key)
                    if (physical !== undefined) setPhysical('')
                    setError('')
                    setStatus('')
                  }}
                >
                  <span className="min-w-0 break-words">{product.name}</span>
                  <span className={`shrink-0 rounded-full bg-white px-2 py-0.5 tabular-nums ${value < 0 ? 'text-red-800' : 'text-secondary'}`}>
                    {value}{value < 0 && ' (deficit)'}
                  </span>
                </button>
              )
            })}
          </div>
        </fieldset>
      ) : <p className="text-sm">Niciun sortiment disponibil.</p>}
      {data.role === 'STORE' && hasDeficit && <p role="status" className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-800">Stoc cu deficit. Poți continua să înregistrezi vânzări. Laboratorul poate regla stocul după verificare.</p>}
      {data.role === 'LABORATORY' && amount > saleLimit && amount <= 10000 && (
        <p role="status" className="text-sm font-semibold text-amber-900">Stoc insuficient în laborator. Disponibil: {saleLimit}.</p>
      )}
      {data.role === 'STORE' && selectedProduct && <div>
        <button type="button" className={secondaryButton} disabled={disabled} aria-expanded={physical !== undefined}
          onClick={() => { setPhysical(physical === undefined ? '' : undefined); setStatus(''); setError('') }}>
          {physical === undefined ? 'Introdu stoc' : 'Înapoi la vânzări'}
        </button>
        {physical !== undefined && <form className="mt-3 space-y-3 rounded-xl bg-purple-50 p-3" onSubmit={event => {
          event.preventDefault()
          if (validCount) void changeStock('count', counted)
        }}>
          <p className="[overflow-wrap:anywhere]"><strong>{selectedProduct.name}</strong> · Stoc curent <strong>{current}</strong></p>
          <label className="block font-bold">Stoc introdus
            <input required type="number" inputMode="numeric" min="0" max="10000" step="1" className={filterField}
              disabled={disabled} value={physical} onChange={event => setPhysical(event.target.value)} />
          </label>
          {validCount && <p aria-live="polite">Diferență <strong>{counted > current ? '+' : ''}{counted - current}</strong></p>}
          <button type="submit" className={primaryButton} disabled={disabled || !validCount}>Salvează stocul</button>
        </form>}
      </div>}
      {physical === undefined && <div className="grid items-end gap-3 sm:grid-cols-[auto_1fr]">
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={primaryButton} disabled={disabled || saleLimit < 1} onClick={() => void changeStock('sell', 1)}>+1 Vânzare</button>
          <ConfirmCorrection label="−1 Anulează" disabled={disabled || !canUndo} run={() => changeStock('undo', 1)}>
            <p>Se anulează o bucată din ultima vânzare disponibilă pentru <strong>{selectedProduct?.name}</strong>.</p>
            <p>Stoc la liber · {current} → {current + 1}</p>
          </ConfirmCorrection>
        </div>
        <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
          event.preventDefault()
          if (amount <= saleLimit) void changeStock('sell', amount)
        }}>
          <label className="block w-24 text-sm font-semibold">Cantitate
            <input className={filterField} type="number" inputMode="numeric" min="1" max="10000" step="1" value={quantity} disabled={disabled} onChange={event => setQuantity(event.target.value)} />
          </label>
          <button type="submit" className={secondaryButton} disabled={disabled || !Number.isSafeInteger(amount) || amount < 1 || amount > saleLimit}>Înregistrează vânzarea</button>
        </form>
      </div>}
      {error && <p className="text-sm font-semibold text-red-800" role="alert">{error}</p>}
      {pending && <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
        <p>Nu am primit confirmarea pentru {pending.kind === 'count' ? 'inventar' : pending.kind === 'undo' ? 'anularea vânzării' : 'vânzare'} · {pending.items[0].quantity} × {pending.items[0].name}.</p>
        <button type="button" className={secondaryButton} disabled={working}
          onClick={() => void changeStock(pending.kind === 'count' ? 'count' : pending.kind === 'undo' ? 'undo' : 'sell', pending.items[0].quantity)}>
          Reîncearcă aceeași operație
        </button>
      </div>}
      {status && <p className="text-sm font-semibold text-green-800" role="status">{status}</p>}
      <FreeHistory type="sales" refresh={refresh} version={data.version} />
      <FreeHistory type="counts" refresh={refresh} version={data.version} />
    </section>
  )
}

type RelatedOrders = {
  cakeOrderNumber: number | null
  orders: Array<Pick<CozonacOrder, 'id' | 'number' | 'pickupDay' | 'pickupTime' | 'locationName' | 'method' | 'protocol'>>
}

function OrderAssociations({ order, admin }: { order: CozonacOrder; admin: boolean }) {
  const [related, setRelated] = useState<RelatedOrders>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const request = new AbortController()
    void api.get<RelatedOrders>(`/cozonaci/orders/${encodeURIComponent(order.id)}/related`, {
      ...orderEditAuthorization(admin),
      signal: request.signal,
    }).then(({ data }) => {
      if (!request.signal.aborted) setRelated(data)
    }).catch(reason => {
      if (!request.signal.aborted) setError(cozonacError(reason, 'Nu am putut încărca comenzile asociate.'))
    })
    return () => request.abort()
  }, [admin, attempt, order.id])

  const cakeNumber = related ? related.cakeOrderNumber : order.cakeOrderNumber
  const relatedOrders = related?.orders.filter(item => item.id !== order.id) ?? []
  return (
    <div className="space-y-2 border-t border-primary pt-3">
      {cakeNumber != null && <p className="font-bold text-purple-900">Tort asociat #{cakeNumber}</p>}
      {!related && !error && <p role="status">Se caută comenzile de cozonaci asociate…</p>}
      {error && <div>
        <p className="font-semibold text-red-800" role="alert">{error}</p>
        <button type="button" className={`${secondaryButton} mt-2`} onClick={() => {
          setError('')
          setAttempt(value => value + 1)
        }}>Încearcă din nou</button>
      </div>}
      {related && (relatedOrders.length ? (
        <div>
          <p className="font-semibold">Alte comenzi de cozonaci asociate</p>
          <ul className="mt-1 space-y-1">
            {relatedOrders.map(item => (
              <li key={item.id} className="break-words">
                <strong>#{item.number}C</strong>{item.protocol && <> <ProtocolBadge /></>} · {formatBucharestDate(`${item.pickupDay}T12:00:00`, { day: 'numeric', month: 'long', year: 'numeric' })}
                {' · '}{item.pickupTime || 'Fără oră'} · {item.method === 'delivery' ? 'Livrare' : 'Ridicare'} · {item.locationName}
              </li>
            ))}
          </ul>
        </div>
      ) : <p>Nu sunt alte comenzi de cozonaci asociate.</p>)}
    </div>
  )
}

const isStorePickup = (order: CozonacOrder, ownLocationId: string | null) =>
  order.method === 'pickup' && order.locationId === ownLocationId

function OrderCard({ order, role, ownLocationId, refresh, handingOffHour = false, searchResult = false }: {
  order: CozonacOrder
  role: CozonacRole
  ownLocationId: string | null
  refresh: () => Promise<void>
  handingOffHour?: boolean
  searchResult?: boolean
}) {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [savingProtocol, setSavingProtocol] = useState(false)
  const [protocolError, setProtocolError] = useState('')
  const [opened, setOpened] = useState(false)
  const central = role !== 'STORE'
  const laboratory = role === 'LABORATORY'
  const direct = isLabPickup(order)
  const storePickup = !central && isStorePickup(order, ownLocationId)
  const elsewhere = !central && order.method === 'pickup' && !storePickup
  const status = order.deliveredAt ? 'Predată'
    : order.sentAt ? (storePickup ? 'De predat' : 'Trimisă')
      : storePickup ? 'Din stocul la liber' : order.preparedAt ? 'Pregătită' : 'În așteptare'
  const method = order.method === 'delivery' ? 'Livrare la adresă' : direct ? 'Ridicare din laborator' : 'Ridicare din cofetărie'
  const identityId = `cozonac-${searchResult ? 'result' : 'order'}-${order.id}`

  async function toggleHandover() {
    if (!storePickup || working || handingOffHour) return
    setError('')
    setWorking(true)
    try {
      await changeHandover(order, refresh)
    } catch (reason) {
      setError(cozonacError(reason, 'Nu am putut actualiza predarea. Încearcă din nou.'))
    } finally {
      setWorking(false)
    }
  }

  async function changeProtocol(protocol: boolean) {
    if (!laboratory || savingProtocol) return
    setProtocolError('')
    setSavingProtocol(true)
    try {
      await api.patch(`/cozonaci/orders/${order.id}/protocol`, { protocol }, orderEditAuthorization())
      await refresh()
    } catch (reason) {
      setProtocolError(cozonacError(reason, 'Nu am putut modifica marcajul «Protocol». Încearcă din nou.'))
    } finally {
      setSavingProtocol(false)
    }
  }

  const details = (
    <details className={central ? 'rounded-xl border border-primary bg-white' : 'min-w-0'} onToggle={event => {
      if (event.currentTarget === event.target && event.currentTarget.open) setOpened(true)
    }}>
      <summary className="cursor-pointer rounded-xl px-3 py-3 text-sm marker:text-purple-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-700">
        <span className={`ml-1 inline-flex w-[calc(100%-1.25rem)] min-w-0 flex-wrap items-baseline gap-y-1 align-top ${central ? 'gap-x-3' : 'gap-x-2'}`}>
          <span id={identityId} className="font-bold tabular-nums">{!searchResult && (central || order.pickupTime) && `${order.pickupTime || 'Fără oră'} · `}#{order.number}C</span>
          {order.protocol && <ProtocolBadge />}
          <span className="min-w-0 break-words font-bold">{order.clientName}</span>
          {searchResult ? <time dateTime={order.pickupDay} className="tabular-nums">
            {shortDay(order.pickupDay)}{order.pickupTime && ` · ${order.pickupTime}`}
          </time> : order.items.map(item => <span key={item.key} className="min-w-0 break-words rounded-full bg-purple-100 px-2.5 py-1 text-xs font-bold text-purple-950">{item.quantity} × {item.name}</span>)}
          {order.cakeOrderNumber != null && <span className="text-xs font-bold text-purple-800">+ Tort #{order.cakeOrderNumber}</span>}
          {(central || order.method === 'delivery') && <span>{order.method === 'delivery' ? 'Livrare' : 'Ridicare'}</span>}
          {(searchResult || central || elsewhere) && <span className={elsewhere ? 'min-w-0 break-words text-xs font-bold text-amber-900' : 'min-w-0 break-words'}>{elsewhere ? `Altă locație · ${order.locationName}` : order.locationName}</span>}
          {central ? <>
            <ShippingStatus order={order} />
            {order.deliveredAt && <span className="text-xs font-semibold">{status}</span>}
          </> : (!storePickup || searchResult || order.deliveredAt) && <span className="text-xs font-semibold">{status}</span>}
        </span>
      </summary>
      <div className="space-y-3 border-t border-primary px-3 py-3 text-sm">
        {!searchResult && storePickup && !order.deliveredAt && <p className="font-semibold">{status}</p>}
        <p className="break-words font-semibold">{method}{order.address && ` · ${order.address}`}</p>
        {order.phone && <p className="break-words">Telefon {/^[+\d() .-]+$/.test(order.phone)
          ? <a className="font-semibold text-purple-800 underline" href={`tel:${order.phone.replace(/[(). -]/g, '')}`}>{order.phone}</a>
          : <strong>{order.phone}</strong>}</p>}
        {order.notes && <p className="whitespace-pre-wrap break-words">{order.notes}</p>}
        {order.staffName && <p>Preluată de <strong>{order.staffName}</strong></p>}
        {order.advance != null && <p>Avans <strong>{new Intl.NumberFormat('ro-RO', { style: 'currency', currency: 'RON' }).format(order.advance)}</strong></p>}
        <p className="text-sm">Comanda completă <CozonacItems items={order.items} /></p>
        <CozonacPrint admin={role === 'ADMIN'} title={`Comandă #${order.number}C`} request={{ kind: 'order', id: order.id }} />
        {role !== 'ADMIN' && order.canEdit && (
          <Link className={`${secondaryButton} inline-flex items-center`} to={`/cozonaci?edit=${encodeURIComponent(order.id)}`}>Editează comanda</Link>
        )}
        {role !== 'ADMIN' && order.canEdit && <CancelOrderButton order={order} onCancel={() => refresh()} />}
        {opened && order.cakeOrderId && <OrderAssociations key={order.cakeOrderId} order={order} admin={role === 'ADMIN'} />}
        {laboratory && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-pressed={!!order.protocol} disabled={savingProtocol} className={secondaryButton} onClick={() => void changeProtocol(!order.protocol)}>
              {savingProtocol ? 'Se actualizează…' : order.protocol ? 'Elimină marcajul Protocol' : 'Marchează ca Protocol'}
            </button>
            <LabOrderActions order={order} disabled={handingOffHour} describedBy={identityId} refresh={refresh} />
          </div>
        )}
        {protocolError && <p className="font-semibold text-red-800" role="alert">{protocolError}</p>}
      </div>
    </details>
  )
  if (central) return details

  return (
    <div className={`grid grid-cols-[minmax(0,1fr)_auto] items-start rounded-xl border ${elsewhere ? 'border-amber-400 bg-amber-50' : 'border-primary bg-white'}`}>
      {details}
      {storePickup && (
        <div className="max-w-28 pr-2 py-1.5 sm:max-w-none">
          <HandoverButton order={order} disabled={working || handingOffHour} describedBy={identityId}
            onClick={() => void toggleHandover()} />
        </div>
      )}
      {error && <p className="col-span-2 px-3 pb-3 text-sm font-semibold text-red-800" role="alert">{error}</p>}
    </div>
  )
}

function CancelledOrder({ order, admin }: { order: CozonacOrder; admin: boolean }) {
  return <details className="rounded-xl border border-red-100 bg-red-50 p-3">
    <summary className="cursor-pointer break-words">
      <strong>#{order.number}C · Anulată</strong> · {order.clientName} · {shortDay(order.pickupDay)} · {order.locationName}
      {order.protocol && <> <ProtocolBadge /></>}
      <span className="block"><CozonacItems items={order.items} /></span>
    </summary>
    <p className="break-words">{order.pickupTime} {order.notes}</p>
    <CozonacPrint admin={admin} title={'Comandă anulată #' + order.number + 'C'} request={{ kind: 'order', id: order.id }} />
  </details>
}

function OrderSearchResults({ search, data, refresh }: {
  search: ReturnType<typeof useOrderSearch>; data: CozonacBootstrap; refresh: () => Promise<void>
}) {
  return <section id="cozonac-search-results" aria-label="Rezultate căutare" className="space-y-2" aria-busy={search.loading}>
    {search.results?.orders.map(order => order.cancelledAt
      ? <CancelledOrder key={order.id} order={order} admin={data.admin} />
      : <OrderCard key={order.id} order={order} role={data.role} ownLocationId={data.ownLocationId}
          refresh={refresh} searchResult />)}
    {search.loading && <p role="status" className="text-sm">Se caută comenzile…</p>}
    {search.error ? <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-800">
      {search.error}
      <button type="button" className={secondaryButton} onClick={() => void search.refresh()}>Încearcă din nou</button>
    </div> : search.results?.orders.length === 0 && <p role="status" className="py-2 text-sm">
      Nu am găsit comenzi pentru căutarea și filtrul ales
    </p>}
    {search.results?.next && <button type="button" disabled={search.loading} className={secondaryButton}
      onClick={() => void search.more()}>Arată mai multe comenzi</button>}
  </section>
}

function HourDetails({ hour, role, ownLocationId, refresh }: {
  hour: CozonacScheduleHour
  role: CozonacRole
  ownLocationId: string | null
  refresh: () => Promise<void>
}) {
  const [opened, setOpened] = useState(false)
  const [handingOff, setHandingOff] = useState(false)
  const [error, setError] = useState('')
  const pickups = hour.orders.filter(order => order.method === 'pickup' &&
    (role === 'LABORATORY' || (role === 'STORE' && order.locationId === ownLocationId)))
  const handover = useLabHandover()
  const pending = pickups.filter(order => role === 'LABORATORY' ? needsStock(order) : !order.deliveredAt)
  const useBatches = role === 'LABORATORY' && pending.length > MAX_DISPATCH_ORDERS
  const allDelivered = pickups.length > 0 && !pending.length

  async function deliverHour() {
    if (!pending.length || handingOff || useBatches) return
    if (role === 'LABORATORY' && !window.confirm(`Predai toate cele ${pending.length} comenzi pentru ${pending[0].locationName} · ${hour.label}?`)) return
    setError('')
    setHandingOff(true)
    try {
      if (role === 'LABORATORY') await handover(pending)
      else await api.post('/cozonaci/deliver-batch', { ids: pending.map(order => order.id) }, orderEditAuthorization())
    } catch (reason) {
      setError(cozonacError(reason, 'Nu am putut preda toate comenzile. Încearcă din nou.'))
    } finally {
      await refresh()
      setHandingOff(false)
    }
  }

  return <details className="rounded-xl border border-secondary/15 bg-white" onToggle={event => {
    if (event.currentTarget === event.target && event.currentTarget.open) setOpened(true)
  }}>
    <summary className="cursor-pointer rounded-xl p-2.5 text-purple-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-700 sm:p-3">
      <span className="ml-1 inline-flex min-w-0 max-w-[calc(100%-1.75rem)] flex-wrap items-center gap-1.5 align-middle sm:gap-x-3">
        <strong className="tabular-nums">{hour.label}</strong>
        {allDelivered && <span className="rounded-full bg-green-50 px-3 py-1 text-sm font-bold text-green-900">
          {role === 'LABORATORY' ? '✓ Ridicări trimise sau predate' : '✓ Toate ridicările predate'}
        </span>}
        {hour.assortments.map(assortment => (
          <span key={assortment.key} className="min-w-0 break-words rounded-full bg-purple-100 px-2 py-1 text-xs font-bold sm:px-3 sm:text-sm">
            {assortment.total} × {assortment.name}
          </span>
        ))}
      </span>
    </summary>
    {opened && <div className="space-y-2 border-t border-secondary/10 p-2 sm:p-3">
      {hour.assortments.length > 0 && <div className="flex flex-wrap items-center gap-1.5 text-xs text-secondary/80">
        <strong className="mr-1">Trimise sau predate / total</strong>
        {hour.assortments.map(assortment => <span key={assortment.key}
          className="max-w-full break-words rounded-full bg-purple-50 px-2 py-1 font-semibold">
          <strong>{assortment.name}</strong> {assortment.total - assortment.remaining}/{assortment.total}
        </span>)}
      </div>}
      {pickups.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-1">
          {useBatches && <p>Folosește loturile din „Pregătire și expediere” pentru mai mult de {MAX_DISPATCH_ORDERS} de comenzi.</p>}
          {pending.length > 0 && !useBatches && <button type="button" className={primaryButton}
            disabled={handingOff} onClick={() => void deliverHour()}>
            {handingOff ? 'Se predau…' : 'Predă toate'}{role === 'LABORATORY' && ` · ${pending[0].locationName} (${pending.length})`}
          </button>}
          {error && <p className="w-full text-sm font-semibold text-red-800" role="alert">{error}</p>}
        </div>
      )}
      {hour.orders.map(order => <OrderCard key={order.id} order={order} role={role} ownLocationId={ownLocationId} refresh={refresh} handingOffHour={handingOff} />)}
    </div>}
  </details>
}

export default function CozonacDashboard({ admin = false }: { admin?: boolean }) {
  const [params, setParams] = useSearchParams()
  const { hash } = useLocation()
  const [today, setToday] = useState(getTodayString)
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(() => shiftDay(from, scheduleDays - 1))
  const [staffView, setStaffView] = useState<'orders' | 'stock'>('orders')
  const [showFilters, setShowFilters] = useState(false)
  const [query, setQuery] = useState('')
  const [protocolFilter, setProtocolFilter] = useState('')
  const [orderPanel, setOrderPanel] = useState<'daily' | 'details' | null>(hash === '#cozonac-dispatch' ? null : 'daily')
  const showDaily = orderPanel === 'daily'
  const showOrderDetails = orderPanel === 'details'
  const [locationId, setLocationId] = useState('')
  const [status, setStatus] = useState('')
  const [cakeResult, setCakeResult] = useState<{ id: string; cake?: CozonacCake; error?: string }>()
  const [cakeRetry, setCakeRetry] = useState(0)
  const createButton = useRef<HTMLButtonElement>(null)
  const { data, error, refresh } = useCozonacBootstrap(admin, from, to)
  const role = admin ? 'ADMIN' : data?.role
  const laboratory = role === 'LABORATORY'
  const store = role === 'STORE'
  const showSearch = laboratory || store || showOrderDetails
  const searching = showSearch && Boolean(query.trim() || protocolFilter)
  const search = useOrderSearch(admin, searching ? query.trim() : '', searching ? protocolFilter : '')
  async function refreshOrders() {
    await Promise.all([refresh(), searching && search.refresh()])
  }
  const central = admin || laboratory
  const operator = laboratory || store
  const editId = operator ? params.get('edit') : null
  const cakeId = operator && !editId ? params.get('cake') : null
  const formOpen = operator && (params.get('new') === '1' || !!cakeId || !!editId)
  const quickProtocol = laboratory && params.get('protocol') === '1' && !formOpen
  const showDispatch = laboratory && !formOpen && !quickProtocol && hash === '#cozonac-dispatch'

  useEffect(() => {
    if (!showDispatch) return
    setStaffView('orders')
    const frame = requestAnimationFrame(() => document.getElementById('cozonac-order-search')?.scrollIntoView())
    return () => cancelAnimationFrame(frame)
  }, [showDispatch])

  useEffect(() => {
    if (!cakeId) return
    const controller = new AbortController()
    void api.get<CozonacCake[]>('/cozonaci/cakes', {
      ...orderEditAuthorization(admin),
      params: { id: cakeId },
      signal: controller.signal,
    }).then(({ data: matches }) => {
      if (controller.signal.aborted) return
      const cake = matches.find(match => match.id === cakeId)
      setCakeResult(cake ? { id: cakeId, cake } : { id: cakeId, error: 'Comanda de tort nu este disponibilă pentru asociere.' })
    }).catch(reason => {
      if (!controller.signal.aborted) {
        setCakeResult({ id: cakeId, error: cozonacError(reason, 'Nu am putut încărca datele comenzii de tort.') })
      }
    })
    return () => controller.abort()
  }, [admin, cakeId, cakeRetry])

  useEffect(() => {
    // A bootstrap poll can return 204 all night. Advance the calendar independently.
    const updateDay = () => {
      const next = getTodayString()
      if (next === today) return
      setToday(next)
      if (from === today && (to === today || to === shiftDay(today, scheduleDays - 1))) {
        setFrom(next)
        setTo(to === today ? next : shiftDay(next, scheduleDays - 1))
      }
    }
    // Both Bucharest offsets are whole hours. Check at the boundary, including DST changes.
    let timer: number
    const checkHour = () => {
      updateDay()
      timer = window.setTimeout(checkHour, 3_600_000 - Date.now() % 3_600_000)
    }
    checkHour()
    document.addEventListener('visibilitychange', updateDay)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', updateDay)
    }
  }, [today, from, to])
  const { days, orderCount } = useMemo(() => {
    if (!from || !to || from > to) return { days: [], orderCount: 0 }
    const visibleOrders = data?.orders.filter(order =>
      order.pickupDay >= from && order.pickupDay <= to && (!locationId || order.locationId === locationId),
    ) ?? []
    return {
      days: groupCozonacSchedule(visibleOrders, central ? null : data?.ownLocationId ?? undefined, today),
      orderCount: visibleOrders.length,
    }
  }, [central, data, from, to, locationId, today])

  function formMode(open: boolean) {
    const updated = new URLSearchParams(params)
    updated.delete('cake')
    updated.delete('edit')
    if (open) updated.set('new', '1')
    else updated.delete('new')
    setParams(updated, { replace: true })
    if (!open) window.requestAnimationFrame(() => createButton.current?.focus())
  }

  function saved(order: CozonacOrder) {
    setStatus(`Comanda #${order.number}C a fost ${editId ? 'actualizată' : 'salvată'}.`)
    setStaffView('orders')
    if (editId && searching) {
      void refreshOrders()
      formMode(false)
      return
    }
    if (!from || !to || order.pickupDay < from || order.pickupDay > to) {
      showPeriod(order.pickupDay)
    } else {
      void refresh()
    }
    if (locationId && locationId !== order.locationId) setLocationId('')
    formMode(false)
  }

  const linked = cakeResult?.id === cakeId ? cakeResult : undefined
  const invalidRange = !from || !to || from > to
  function showPeriod(start: string, length = scheduleDays) {
    setFrom(start)
    setTo(shiftDay(start, length - 1))
  }
  const canShowTotals = central || !!data?.ownLocationId
  const remaining = days.reduce((sum, day) => sum + day.remaining, 0)
  const total = days.reduce((sum, day) => sum + day.total, 0)
  const searchPanel = data && showSearch && <>
    <div role="search" aria-label="Căutare comenzi de cozonaci" className="grid items-end gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
      <label className="min-w-0 text-sm font-semibold">Caută după număr sau nume client
        <input type="search" enterKeyHint="search" autoComplete="off" maxLength={300} className={filterField}
          onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }}
          placeholder="Ex. #42C sau Ionescu" value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <div role="group" aria-label="Filtru Protocol" className="grid grid-cols-[auto_1fr_1fr] gap-1 rounded-xl bg-primary p-1">
        {protocolFilters.map(({ value, label }) => <button type="button" key={value} aria-pressed={protocolFilter === value}
          className={`min-h-11 rounded-lg px-2 text-sm font-bold md:px-4 ${protocolFilter === value ? 'bg-purple-800 text-white' : 'text-secondary hover:bg-white'}`}
          onClick={() => setProtocolFilter(value)}>{label}</button>)}
      </div>
    </div>
    {laboratory && searching && <p className="text-sm text-secondary/80">Rezultate din toate perioadele și locațiile accesibile</p>}
    {searching && <OrderSearchResults key={JSON.stringify([query.trim(), protocolFilter])}
      search={search} data={data} refresh={refreshOrders} />}
  </>
  const Surface = admin ? 'section' : 'main'

  return (
    <Surface className="mx-auto w-full max-w-6xl space-y-5 px-3 py-4 text-secondary sm:px-6 sm:py-6">
      {!admin && <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Cozonaci</h1>
        <div className="flex flex-wrap gap-2">
          <Link className={`${secondaryButton} inline-flex items-center`} to="/">Înapoi la comenzi</Link>
          {laboratory && !formOpen && !quickProtocol && (
            <Link className={`${secondaryButton} inline-flex items-center`} to="/cozonaci?protocol=1">Comenzi protocol rapide</Link>
          )}
          {operator && !formOpen && !quickProtocol && (
            <button ref={createButton} type="button" className={primaryButton} onClick={() => {
              setStatus('')
              formMode(true)
            }}>Comandă nouă de cozonaci</button>
          )}
        </div>
      </header>}
      {status && !formOpen && <p className="rounded-xl bg-green-50 p-3 text-sm font-semibold text-green-800" role="status">
        {status}{!admin && <> <Link to="/my-orders#istoric-cozonaci" className="underline">Vezi istoricul comenzilor</Link></>}
      </p>}
      {error && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-800" role="alert">
          <p>{error}</p>
          <button type="button" className={secondaryButton} onClick={() => void refresh()}>Reîncarcă datele</button>
        </div>
      )}
      {!data && !error && <p role="status">Se încarcă datele despre cozonaci…</p>}
      {data && quickProtocol && <QuickProtocolOrders data={data} initialDay={from} refresh={refresh} onClose={() => {
        const updated = new URLSearchParams(params)
        updated.delete('protocol')
        setParams(updated, { replace: true })
      }} />}
      {data && editId && <CozonacOrderEditor key={editId} id={editId} data={data} onCancel={() => formMode(false)} onSaved={saved} />}
      {data && formOpen && !editId && (
        linked?.error ? (
          <div className="card-neumorphic space-y-3 p-4 sm:p-6">
            <p className="font-semibold text-red-800" role="alert">{linked.error}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={secondaryButton} onClick={() => {
                setCakeResult(undefined)
                setCakeRetry(value => value + 1)
              }}>Încearcă din nou</button>
              <button type="button" className={primaryButton} onClick={() => formMode(true)}>Continuă fără tort asociat</button>
              <button type="button" className={secondaryButton} onClick={() => formMode(false)}>Anulează</button>
            </div>
          </div>
        ) : cakeId && !linked ? (
          <div className="card-neumorphic flex flex-wrap items-center justify-between gap-3 p-4 sm:p-6">
            <p role="status">Se încarcă datele comenzii de tort…</p>
            <button type="button" className={secondaryButton} onClick={() => formMode(false)}>Anulează</button>
          </div>
        ) : (
          <CozonacOrderForm
            key={cakeId ?? 'new'}
            data={data}
            cake={linked?.cake}
            onCancel={() => formMode(false)}
            onSaved={saved}
          />
        )
      )}

      {data && !formOpen && !quickProtocol && (
        <>
          {laboratory && <StockAlerts data={data} refresh={refresh} />}
          {operator && <>
            <nav className="grid grid-cols-2 gap-2 sm:flex" aria-label="Secțiuni cozonaci">
              <button type="button" aria-pressed={staffView === 'orders'} aria-controls="cozonac-orders-panel"
                className={staffView === 'orders' ? primaryButton : secondaryButton} onClick={() => setStaffView('orders')}>Comenzi</button>
              <button type="button" aria-pressed={staffView === 'stock'} aria-controls="cozonac-stock-panel"
                className={staffView === 'stock' ? primaryButton : secondaryButton} onClick={() => setStaffView('stock')}>Stoc la liber</button>
            </nav>
            <div id="cozonac-stock-panel" hidden={staffView !== 'stock'}><WalkInSales data={data} refresh={refresh} /></div>
          </>}
          <section id="cozonac-orders-panel" hidden={operator && staffView !== 'orders'} className="card-neumorphic space-y-4 p-4 sm:p-6"
            aria-label={central ? 'Filtre și detalii cozonaci' : undefined} aria-labelledby={central ? undefined : 'cozonac-orders-title'}>
            <div className="cozonac-heading flex flex-wrap items-center justify-between gap-2 py-2">
              {admin && searching && <div>
                <h2 className="text-xl font-bold">Rezultate căutare</h2>
                <p className="text-sm text-secondary/80">Toate perioadele și locațiile accesibile</p>
              </div>}
              {central && (laboratory || !searching) && !invalidRange && <div>
                <h2 className="text-xl font-bold">{orderCount} {orderCount === 1 ? 'comandă' : 'comenzi'} · {total} {total === 1 ? 'cozonac' : 'cozonaci'}</h2>
                {!showDaily && <p className="text-sm text-secondary/80">{remaining} de pregătit</p>}
                <p className="text-xs font-semibold text-secondary/80">{shortDay(from)}{to !== from && ` – ${shortDay(to)}`}</p>
              </div>}
              {store && <div>
                <h2 id="cozonac-orders-title" className="text-xl font-bold">Programul comenzilor</h2>
                {searching ? <p className="text-sm text-secondary/80">Toate comenzile accesibile, inclusiv din istoric</p>
                  : data.ownLocationId && <p className="text-sm text-secondary/80">Totaluri pentru {data.locations.find(location => location.id === data.ownLocationId)?.name ?? 'cofetăria ta'}.</p>}
              </div>}
              <div className="grid min-w-0 grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                {central && <button type="button" className="cozonac-toggle" aria-expanded={showDaily} aria-controls="cozonac-daily"
                  onClick={() => setOrderPanel(showDaily ? null : 'daily')}>Situație pe zile</button>}
                {central && <button type="button" className="cozonac-toggle" aria-expanded={showOrderDetails}
                  aria-controls={searching ? 'cozonac-search-results' : 'cozonac-schedule-details'}
                  onClick={() => setOrderPanel(showOrderDetails ? null : 'details')}>Detalii comenzi</button>}
              </div>
            </div>
            {central && <section id="cozonac-daily" aria-label="Situație pe zile" hidden={!showDaily}>
              <CozonacOverview admin={admin} kind="daily" today={today} active={showDaily && staffView === 'orders'} />
            </section>}
            {!laboratory && searchPanel}
            <div hidden={searching && !laboratory} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-secondary/10 pt-3">
              {central && <h3 className="font-bold">Lista comenzilor</h3>}
              <button type="button" className={secondaryButton} aria-expanded={showFilters} aria-controls="cozonac-schedule-filters"
                  onClick={() => setShowFilters(value => !value)}>Filtre</button>
            </div>
            <div className="grid grid-cols-2 items-center gap-2 text-sm sm:flex sm:flex-wrap" role="group" aria-label="Perioada comenzilor">
              {!invalidRange && <strong className="col-span-2 mr-2">{shortDay(from)}{to !== from && ` – ${shortDay(to)}`}</strong>}
              <button type="button" className={from === today && to === today ? primaryButton : secondaryButton}
                aria-pressed={from === today && to === today} onClick={() => showPeriod(getTodayString(), 1)}>Doar azi</button>
              <button type="button" className={secondaryButton}
                onClick={() => showPeriod(getTodayString())}>{scheduleDays} zile de azi</button>
              <button type="button" className={secondaryButton} disabled={invalidRange}
                aria-label={`Precedentele ${scheduleDays} zile`} onClick={() => showPeriod(shiftDay(from, -scheduleDays))}>← {scheduleDays} zile</button>
              <button type="button" className={secondaryButton} disabled={invalidRange}
                aria-label={`Următoarele ${scheduleDays} zile`} onClick={() => showPeriod(shiftDay(to, 1))}>{scheduleDays} zile →</button>
            </div>
            <div id="cozonac-schedule-filters" hidden={!showFilters}>
              <div className={`grid gap-3 ${central ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                <label className="min-w-0 text-sm font-semibold">De la
                  <input type="date" className={filterField} value={from} onChange={event => {
                    setFrom(event.target.value)
                    if (event.target.value && (!to || event.target.value > to)) setTo(shiftDay(event.target.value, scheduleDays - 1))
                  }} />
                </label>
                <label className="min-w-0 text-sm font-semibold">Până la
                  <input type="date" min={from} className={filterField} value={to} onChange={event => setTo(event.target.value)} />
                </label>
                {central && (
                  <label className="min-w-0 text-sm font-semibold">Locația
                    <select className={filterField} value={locationId} onChange={event => setLocationId(event.target.value)}>
                      <option value="">Toate locațiile</option>
                      {data.locations.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}
                    </select>
                  </label>
                )}
              </div>
            </div>
            {invalidRange && <p className="text-sm text-red-800" role="alert">Alege un interval de date valid.</p>}
            <div id="cozonac-schedule-details" className="space-y-3" hidden={central && (!showOrderDetails || searching)}>
            {!invalidRange && store && canShowTotals && (
              <p className="flex items-center gap-2 text-sm font-semibold">
                <strong className="rounded-full bg-purple-100 px-3 py-1 text-base tabular-nums text-purple-950">{remaining}</strong>
                {remaining === 1 ? 'cozonac rămas de trimis' : 'cozonaci rămași de trimis'}
              </p>
            )}
            {!invalidRange && data.cancelledOrders?.filter(order => (!locationId || order.locationId === locationId)
              && order.pickupDay >= from && order.pickupDay <= to).map(order => (
              <CancelledOrder key={order.id} order={order} admin={admin} />
            ))}
            {!invalidRange && days.length === 0 && <p className="py-2 text-sm">Nu sunt comenzi active de cozonaci în perioada selectată.</p>}
            {days.map(({ day, remaining, total, locations }) => (
              <details key={day} className="rounded-xl border border-secondary/15 bg-primary/60">
                <summary className="cursor-pointer rounded-xl p-3 font-bold text-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-700">
                  <span className="ml-1 inline-flex min-w-0 max-w-[calc(100%-1.75rem)] flex-wrap items-baseline gap-x-3 gap-y-1 align-middle">
                    <time dateTime={day} className="first-letter:uppercase">{formatBucharestDate(`${day}T12:00:00`, { day: 'numeric', month: 'long', year: 'numeric' })}</time>
                    {day === today && <span className="rounded-full bg-purple-100 px-2 py-0.5 text-xs font-bold text-purple-950">Astăzi</span>}
                    {canShowTotals && <span className="rounded-full bg-purple-100 px-2 py-0.5 text-xs font-semibold text-purple-950">
                      {remaining > 0 ? `${remaining} ${central ? remaining === 1 ? 'rămas' : 'rămași' : 'de trimis'}` : `${total} în total`}
                    </span>}
                  </span>
                </summary>
                <div className="space-y-2 border-t border-secondary/10 p-2 sm:p-3">
                  {locations.map(site => (
                    <details key={site.id} className="rounded-xl border border-secondary/10 bg-white">
                      <summary className="cursor-pointer rounded-xl p-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-700">
                        <span className="ml-1 inline-flex max-w-[calc(100%-1.75rem)] flex-wrap items-center gap-2 align-middle">
                          <strong className="break-words">{site.name}</strong>
                          {site.assortments.length > 0 && <>
                            <span className="rounded-full bg-purple-900 px-2.5 py-1 text-xs font-bold tabular-nums text-white">
                              {site.total} în total
                            </span>
                            {site.assortments.map(item => (
                              <span key={item.key} className="max-w-full break-words rounded-full bg-purple-100 px-2 py-1 text-xs font-bold text-purple-950">
                                {item.total} × {item.name}
                              </span>
                            ))}
                          </>}
                        </span>
                      </summary>
                      <div className="space-y-2 border-t border-secondary/10 p-2">
                        {site.hours.map(hour => <HourDetails key={hour.key} hour={hour} role={admin ? 'ADMIN' : data.role}
                          ownLocationId={data.ownLocationId} refresh={refresh} />)}
                      </div>
                    </details>
                  ))}
                </div>
              </details>
            ))}
            </div>
            </div>
          </section>
        </>
      )}
      {central && data && <div hidden={formOpen || quickProtocol || (laboratory && staffView === 'stock')}>
        <CozonacAdminPanel admin={admin} data={data} refresh={refreshOrders} today={today} from={from} to={to} locationId={locationId}>
          {laboratory && !formOpen && !quickProtocol && searchPanel}
        </CozonacAdminPanel>
      </div>}
    </Surface>
  )
}
