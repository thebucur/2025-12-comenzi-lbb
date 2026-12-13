import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import api, { orderEditAuthorization } from '../../services/api'
import { formatBucharestDate, getTodayString } from '../../utils/date'
import CozonacAdminPanel, { ShippingStatus } from './CozonacAdminPanel'
import CozonacOrderForm, { cozonacError } from './CozonacOrderForm'
import QuickProtocolOrders from './QuickProtocolOrders'
import { groupCozonacSchedule, type CozonacScheduleHour } from './schedule'
import type { CozonacBootstrap, CozonacCake, CozonacOrder } from './types'

const primaryButton = 'btn-active min-h-11 rounded-xl px-5 py-3 text-sm font-bold disabled:opacity-50'
const secondaryButton = 'min-h-11 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-secondary hover:bg-purple-100 disabled:opacity-50'
const filterField = 'input-neumorphic mt-1 min-h-11 w-full min-w-0 max-w-full text-base'

function useCozonacBootstrap(admin: boolean, from: string, to: string) {
  const [data, setData] = useState<CozonacBootstrap | null>(null)
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  const activeRange = useRef<{ admin: boolean; from: string; to: string } | null>(null)

  const refresh = useCallback(async () => {
    if (!activeRange.current) return
    const { admin, from, to } = activeRange.current
    if (!from || (to && from > to)) return
    controller.current?.abort()
    const request = new AbortController()
    controller.current = request
    try {
      const { data: result } = await api.get<CozonacBootstrap>('/cozonaci/bootstrap', {
        ...orderEditAuthorization(admin),
        params: { from, to: to || undefined },
        signal: request.signal,
      })
      if (!request.signal.aborted) {
        setData(result)
        setError('')
      }
    } catch (reason) {
      if (!request.signal.aborted) setError(cozonacError(reason, 'Nu am putut actualiza datele despre cozonaci.'))
    } finally {
      if (controller.current === request) controller.current = null
    }
  }, [])

  useEffect(() => {
    activeRange.current = { admin, from, to }
    void refresh()
    const timer = window.setInterval(() => {
      if (!controller.current && document.visibilityState === 'visible') void refresh()
    }, 4500)
    return () => {
      window.clearInterval(timer)
      controller.current?.abort()
      activeRange.current = null
    }
  }, [admin, from, to, refresh])

  return { data, error, refresh }
}

function StoreStock({ data, refresh }: { data: CozonacBootstrap; refresh: () => Promise<void> }) {
  const [productKey, setProductKey] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [working, setWorking] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const { ownLocationId, catalog, balances } = data
  const storeBalances = balances.filter(balance => balance.locationId === ownLocationId)
  const balanceByProduct = new Map(storeBalances.map(balance => [balance.key, balance]))
  const products = [...catalog, ...storeBalances.filter(balance => !catalog.some(product => product.key === balance.key))]
  const hasDeficit = storeBalances.some(balance => balance.quantity < 0)
  const selectedProduct = products.find(product => product.key === productKey) ?? products[0]
  const amount = Number(quantity)
  const selectedBalance = selectedProduct && balanceByProduct.get(selectedProduct.key)
  const canUndo = selectedBalance ? selectedBalance.soldSinceSet !== 0 : false
  const disabled = working || !selectedProduct

  async function changeStock(kind: 'sell' | 'undo', units: number) {
    if (!selectedProduct || disabled || !Number.isSafeInteger(units) || units < 1) return
    setError('')
    setStatus('')
    setWorking(true)
    try {
      await api.post('/cozonaci/stock', {
        locationId: ownLocationId,
        kind,
        items: [{ key: selectedProduct.key, name: selectedProduct.name, size: selectedProduct.size, quantity: units }],
      }, orderEditAuthorization())
      setStatus(kind === 'sell' ? 'Vânzarea a fost înregistrată.' : 'Vânzarea a fost anulată.')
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
      <p className="text-sm">Contul tău nu are o cofetărie atribuită.</p>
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
          <legend className="mb-2 text-sm font-semibold">Sortiment pentru vânzare</legend>
          <div className="flex flex-wrap gap-2">
            {products.map(product => {
              const value = balanceByProduct.get(product.key)?.quantity ?? 0
              const selected = product.key === selectedProduct?.key
              return (
                <button
                  type="button" key={product.key} aria-pressed={selected} disabled={working}
                  className={`inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border px-3 py-1.5 text-left text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-700 disabled:opacity-70 ${selected ? 'border-purple-700 bg-purple-100 text-purple-950' : 'border-transparent bg-primary text-secondary hover:bg-purple-50'}`}
                  onClick={() => {
                    setProductKey(product.key)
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
      {hasDeficit && <p role="status" className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-800">Stoc cu deficit. Poți continua să înregistrezi vânzări. Administratorul poate regla stocul după verificare.</p>}
      <div className="grid items-end gap-3 sm:grid-cols-[auto_1fr]">
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={primaryButton} disabled={disabled} onClick={() => void changeStock('sell', 1)}>+1 Vânzare</button>
          <button type="button" className={secondaryButton} disabled={disabled || !canUndo} onClick={() => void changeStock('undo', 1)}>−1 Anulează</button>
        </div>
        <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
          event.preventDefault()
          if (amount <= 10000) void changeStock('sell', amount)
        }}>
          <label className="block w-24 text-sm font-semibold">Cantitate
            <input className={filterField} type="number" inputMode="numeric" min="1" max="10000" step="1" value={quantity} disabled={disabled} onChange={event => setQuantity(event.target.value)} />
          </label>
          <button type="submit" className={secondaryButton} disabled={disabled || !Number.isSafeInteger(amount) || amount < 1 || amount > 10000}>Înregistrează vânzarea</button>
        </form>
      </div>
      {error && <p className="text-sm font-semibold text-red-800" role="alert">{error}</p>}
      {status && <p className="text-sm font-semibold text-green-800" role="status">{status}</p>}
    </section>
  )
}

type RelatedOrders = {
  cakeOrderNumber: number | null
  orders: Array<Pick<CozonacOrder, 'id' | 'number' | 'pickupDay' | 'pickupTime' | 'locationName' | 'method'>>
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
                <strong>#{item.number}C</strong> · {formatBucharestDate(`${item.pickupDay}T12:00:00`, { day: 'numeric', month: 'long', year: 'numeric' })}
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

function OrderCard({ order, admin, ownLocationId, refresh, handingOffHour = false }: {
  order: CozonacOrder
  admin: boolean
  ownLocationId: string | null
  refresh: () => Promise<void>
  handingOffHour?: boolean
}) {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [savingProtocol, setSavingProtocol] = useState(false)
  const [protocolError, setProtocolError] = useState('')
  const [opened, setOpened] = useState(false)
  const storePickup = isStorePickup(order, ownLocationId)
  const elsewhere = !admin && order.method === 'pickup' && !storePickup
  const canDeliver = !order.deliveredAt && (storePickup || admin && (order.method === 'pickup' || !!order.sentAt))
  const status = order.deliveredAt ? (order.method === 'delivery' ? 'Livrată' : admin && !order.sentAt ? 'Predată · de trimis' : 'Predată')
    : order.sentAt ? (!admin && storePickup ? 'De predat' : 'Trimisă')
      : storePickup ? 'Din stocul la liber' : order.preparedAt ? 'Pregătită' : 'În așteptare'
  const method = order.method === 'delivery' ? 'Livrare la adresă' : 'Ridicare din cofetărie'
  const identityId = `cozonac-order-${order.id}`

  async function deliver() {
    if (!canDeliver || working || handingOffHour) return
    setError('')
    setWorking(true)
    try {
      await api.post('/cozonaci/deliver', { id: order.id }, orderEditAuthorization(admin))
    } catch (reason) {
      setError(cozonacError(reason, 'Nu am putut confirma predarea. Încearcă din nou.'))
    } finally {
      await refresh()
      setWorking(false)
    }
  }

  async function changeProtocol(protocol: boolean) {
    if (!admin || savingProtocol) return
    setProtocolError('')
    setSavingProtocol(true)
    try {
      await api.patch(`/cozonaci/orders/${order.id}/protocol`, { protocol }, orderEditAuthorization(true))
      await refresh()
    } catch (reason) {
      setProtocolError(cozonacError(reason, 'Nu am putut modifica marcajul «Protocol». Încearcă din nou.'))
    } finally {
      setSavingProtocol(false)
    }
  }

  const details = (
    <details className={admin ? 'rounded-xl border border-primary bg-white' : 'min-w-0'} onToggle={event => {
      if (event.currentTarget === event.target && event.currentTarget.open) setOpened(true)
    }}>
      <summary className="cursor-pointer rounded-xl px-3 py-3 text-sm marker:text-purple-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-700">
        <span className={`ml-1 inline-flex w-[calc(100%-1.25rem)] min-w-0 flex-wrap items-baseline gap-y-1 align-top ${admin ? 'gap-x-3' : 'gap-x-2'}`}>
          <span id={identityId} className="font-bold tabular-nums">{(admin || order.pickupTime) && `${order.pickupTime || 'Fără oră'} · `}#{order.number}C</span>
          <span className="min-w-0 break-words font-bold">{order.clientName}</span>
          {admin && order.items.map(item => <span key={item.key} className="min-w-0 break-words rounded-full bg-purple-100 px-2.5 py-1 text-xs font-bold text-purple-950">{item.quantity} × {item.name}</span>)}
          {order.cakeOrderNumber != null && <span className="text-xs font-bold text-purple-800">+ Tort #{order.cakeOrderNumber}</span>}
          {order.protocol && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-950">Protocol</span>}
          {(admin || order.method === 'delivery') && <span>{order.method === 'delivery' ? 'Livrare' : 'Ridicare'}</span>}
          {(admin || elsewhere) && <span className={elsewhere ? 'min-w-0 break-words text-xs font-bold text-amber-900' : 'min-w-0 break-words'}>{elsewhere ? `Altă cofetărie · ${order.locationName}` : order.locationName}</span>}
          {admin ? <>
            <ShippingStatus order={order} />
            {order.deliveredAt && <span className="text-xs font-semibold">{status}</span>}
          </> : !storePickup && <span className="text-xs font-semibold">{status}</span>}
        </span>
      </summary>
      <div className="space-y-3 border-t border-primary px-3 py-3 text-sm">
        {!admin && storePickup && !order.deliveredAt && <p className="font-semibold">{status}</p>}
        <p className="break-words font-semibold">{method}{order.address && ` · ${order.address}`}</p>
        {order.phone && <p className="break-words">Telefon {/^[+\d() .-]+$/.test(order.phone)
          ? <a className="font-semibold text-purple-800 underline" href={`tel:${order.phone.replace(/[(). -]/g, '')}`}>{order.phone}</a>
          : <strong>{order.phone}</strong>}</p>}
        {order.notes && <p className="whitespace-pre-wrap break-words">{order.notes}</p>}
        {order.staffName && <p>Preluată de <strong>{order.staffName}</strong></p>}
        {order.advance != null && <p>Avans <strong>{new Intl.NumberFormat('ro-RO', { style: 'currency', currency: 'RON' }).format(order.advance)}</strong></p>}
        <p className="break-words text-sm">Comanda completă: {order.items.map(item => item.quantity + ' × ' + item.name).join(' · ')}</p>
        {opened && order.cakeOrderId && <OrderAssociations key={order.cakeOrderId} order={order} admin={admin} />}
        {admin && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-pressed={!!order.protocol} disabled={savingProtocol} className={secondaryButton} onClick={() => void changeProtocol(!order.protocol)}>
              {savingProtocol ? 'Se actualizează…' : order.protocol ? 'Elimină marcajul Protocol' : 'Marchează ca Protocol'}
            </button>
            {canDeliver && (
              <button type="button" className={primaryButton} disabled={working} onClick={() => void deliver()}>
                {working ? 'Se confirmă…' : order.method === 'delivery' ? 'Marchează ca livrată' : 'Marchează ca predată'}
              </button>
            )}
          </div>
        )}
        {admin && error && <p className="font-semibold text-red-800" role="alert">{error}</p>}
        {protocolError && <p className="font-semibold text-red-800" role="alert">{protocolError}</p>}
      </div>
    </details>
  )
  if (admin) return details

  return (
    <div className={`grid grid-cols-[minmax(0,1fr)_auto] items-start rounded-xl border ${elsewhere ? 'border-amber-400 bg-amber-50' : 'border-primary bg-white'}`}>
      {details}
      {storePickup && (
        <div className="pr-2 pt-1.5">
          {order.deliveredAt ? (
            <span className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-green-50 px-2.5 text-xs font-bold text-green-900">
              <span aria-hidden="true">✓</span> Predată
            </span>
          ) : canDeliver && (
            <button type="button" className="btn-active min-h-11 rounded-xl px-3 py-2 text-sm font-bold disabled:opacity-50" aria-describedby={identityId}
              disabled={working || handingOffHour} onClick={() => void deliver()}>
              {working ? 'Se predă…' : 'Predă'}
            </button>
          )}
        </div>
      )}
      {error && <p className="col-span-2 px-3 pb-3 text-sm font-semibold text-red-800" role="alert">{error}</p>}
    </div>
  )
}

function HourDetails({ hour, admin, ownLocationId, refresh }: {
  hour: CozonacScheduleHour
  admin: boolean
  ownLocationId: string | null
  refresh: () => Promise<void>
}) {
  const [opened, setOpened] = useState(false)
  const [handingOff, setHandingOff] = useState(false)
  const [error, setError] = useState('')
  const storePickups = admin ? [] : hour.orders.filter(order => isStorePickup(order, ownLocationId))
  const pending = storePickups.filter(order => !order.deliveredAt)
  const allDelivered = storePickups.length > 0 && pending.length === 0

  async function deliverHour() {
    if (!pending.length || handingOff) return
    setError('')
    setHandingOff(true)
    try {
      await api.post('/cozonaci/deliver-batch', { ids: pending.map(order => order.id) }, orderEditAuthorization())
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
      <span className="ml-1 inline-flex min-w-0 max-w-[calc(100%-1rem)] flex-wrap items-center gap-1.5 align-middle sm:gap-x-3">
        <strong className="tabular-nums">{hour.label}</strong>
        {allDelivered && <span className="rounded-full bg-green-50 px-3 py-1 text-sm font-bold text-green-900">✓ Toate predate</span>}
        {hour.assortments.map(assortment => (
          <span key={assortment.key} className="min-w-0 break-words rounded-full bg-purple-100 px-2 py-1 text-xs font-bold sm:px-3 sm:text-sm">
            {assortment.total} × {assortment.name}
          </span>
        ))}
      </span>
    </summary>
    {opened && <div className="space-y-2 border-t border-secondary/10 p-2 sm:p-3">
      {hour.assortments.length > 0 && <div className="flex flex-wrap items-center gap-1.5 text-xs text-secondary/80">
        <strong className="mr-1">Trimise / total</strong>
        {hour.assortments.map(assortment => <span key={assortment.key}
          className="max-w-full break-words rounded-full bg-purple-50 px-2 py-1 font-semibold">
          {assortment.name} {assortment.total - assortment.remaining}/{assortment.total}
        </span>)}
      </div>}
      {storePickups.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-1">
          <button type="button" className={allDelivered ? 'min-h-11 rounded-xl bg-green-50 px-3 py-2 text-sm font-bold text-green-900' : primaryButton}
            disabled={allDelivered || handingOff} onClick={() => void deliverHour()}>
            {allDelivered ? '✓ Toate predate' : handingOff ? 'Se predau…' : 'Predă toate'}
          </button>
          {error && <p className="w-full text-sm font-semibold text-red-800" role="alert">{error}</p>}
        </div>
      )}
      {hour.orders.map(order => <OrderCard key={order.id} order={order} admin={admin} ownLocationId={ownLocationId} refresh={refresh} handingOffHour={handingOff} />)}
    </div>}
  </details>
}

export default function CozonacDashboard({ admin = false }: { admin?: boolean }) {
  const [params, setParams] = useSearchParams()
  const { hash } = useLocation()
  const cakeId = params.get('cake')
  const newOrder = params.get('new') === '1' || !!cakeId
  const quickProtocol = admin && params.get('protocol') === '1' && !newOrder
  const [from, setFrom] = useState(getTodayString)
  const [to, setTo] = useState('')
  const [staffView, setStaffView] = useState<'orders' | 'stock'>('orders')
  const [showFilters, setShowFilters] = useState(false)
  const [showAdminOrderDetails, setShowAdminOrderDetails] = useState(false)
  const [locationId, setLocationId] = useState('')
  const [status, setStatus] = useState('')
  const [cakeResult, setCakeResult] = useState<{ id: string; cake?: CozonacCake; error?: string }>()
  const [cakeRetry, setCakeRetry] = useState(0)
  const createButton = useRef<HTMLButtonElement>(null)
  const { data, error, refresh } = useCozonacBootstrap(admin, from, to)
  const showDispatch = admin && !!data && !newOrder && !quickProtocol && hash === '#cozonac-dispatch'

  useEffect(() => {
    if (showDispatch) document.getElementById('cozonac-dispatch')?.scrollIntoView()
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

  const today = getTodayString()
  const days = useMemo(() => {
    if (!from || (to && from > to)) return []
    const visibleOrders = data?.orders.filter(order =>
      order.pickupDay >= from && (!to || order.pickupDay <= to) && (!locationId || order.locationId === locationId),
    ) ?? []
    return groupCozonacSchedule(visibleOrders, admin ? null : data?.ownLocationId ?? undefined, today)
  }, [admin, data, from, to, locationId, today])

  function formMode(open: boolean) {
    const updated = new URLSearchParams(params)
    updated.delete('cake')
    if (open) updated.set('new', '1')
    else updated.delete('new')
    setParams(updated, { replace: true })
    if (!open) window.requestAnimationFrame(() => createButton.current?.focus())
  }

  function saved(order: CozonacOrder) {
    setStatus(`Comanda #${order.number}C a fost salvată.`)
    if (!admin) setStaffView('orders')
    if (order.pickupDay < from || (to && order.pickupDay > to)) {
      setFrom(order.pickupDay)
      if (to) setTo(order.pickupDay)
    } else {
      void refresh()
    }
    if (locationId && locationId !== order.locationId) setLocationId('')
    formMode(false)
  }

  const linked = cakeResult?.id === cakeId ? cakeResult : undefined
  const invalidRange = !from || (!!to && from > to)
  const canShowTotals = admin || !!data?.ownLocationId
  const remaining = days.reduce((sum, day) => sum + day.remaining, 0)
  const Surface = admin ? 'section' : 'main'

  return (
    <Surface className="mx-auto w-full max-w-6xl space-y-5 px-3 py-4 text-secondary sm:px-6 sm:py-6">
      {!admin && <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Cozonaci</h1>
        <div className="flex flex-wrap gap-2">
          <Link className={`${secondaryButton} inline-flex items-center`} to="/">Înapoi la comenzi</Link>
          {!newOrder && !quickProtocol && (
            <button ref={createButton} type="button" className={primaryButton} onClick={() => {
              setStatus('')
              formMode(true)
            }}>Comandă nouă de cozonaci</button>
          )}
        </div>
      </header>}
      {status && <p className="rounded-xl bg-green-50 p-3 text-sm font-semibold text-green-800" role="status">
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
      {data && newOrder && (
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
            admin={admin}
            data={data}
            cake={linked?.cake}
            onCancel={() => formMode(false)}
            onSaved={saved}
          />
        )
      )}

      {data && !newOrder && !quickProtocol && (
        <>
          {!admin && <>
            <nav className="grid grid-cols-2 gap-2 sm:flex" aria-label="Secțiuni cozonaci">
              <button type="button" aria-pressed={staffView === 'orders'} aria-controls="cozonac-orders-panel"
                className={staffView === 'orders' ? primaryButton : secondaryButton} onClick={() => setStaffView('orders')}>Comenzi</button>
              <button type="button" aria-pressed={staffView === 'stock'} aria-controls="cozonac-stock-panel"
                className={staffView === 'stock' ? primaryButton : secondaryButton} onClick={() => setStaffView('stock')}>Stoc la liber</button>
            </nav>
            <div id="cozonac-stock-panel" hidden={staffView !== 'stock'}><StoreStock data={data} refresh={refresh} /></div>
          </>}
          <section id="cozonac-orders-panel" hidden={!admin && staffView !== 'orders'} className="card-neumorphic space-y-4 p-4 sm:p-6"
            aria-label={admin ? 'Filtre și detalii cozonaci' : undefined} aria-labelledby={admin ? undefined : 'cozonac-orders-title'}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {!admin && <div>
                <h2 id="cozonac-orders-title" className="text-xl font-bold">Programul comenzilor</h2>
                {data.ownLocationId && <p className="text-sm text-secondary/80">Totaluri pentru {data.locations.find(location => location.id === data.ownLocationId)?.name ?? 'cofetăria ta'}.</p>}
              </div>}
              <div className="flex flex-wrap gap-2">
                {admin && <button type="button" className={secondaryButton} aria-expanded={showAdminOrderDetails} aria-controls="cozonac-schedule-details"
                  onClick={() => setShowAdminOrderDetails(value => !value)}>Detalii comenzi</button>}
                <button type="button" className={secondaryButton} aria-expanded={showFilters} aria-controls="cozonac-schedule-filters"
                  onClick={() => setShowFilters(value => !value)}>Filtre</button>
              </div>
            </div>
            <div id="cozonac-schedule-filters" hidden={!showFilters}>
              <div className={`grid gap-3 ${admin ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                <label className="min-w-0 text-sm font-semibold">De la
                  <input type="date" className={filterField} value={from} onChange={event => {
                    setFrom(event.target.value)
                    if (to && event.target.value > to) setTo(event.target.value)
                  }} />
                </label>
                <label className="min-w-0 text-sm font-semibold">Până la (opțional)
                  <input type="date" min={from} className={filterField} value={to} onChange={event => setTo(event.target.value)} />
                </label>
                {admin && (
                  <label className="min-w-0 text-sm font-semibold">Cofetăria
                    <select className={filterField} value={locationId} onChange={event => setLocationId(event.target.value)}>
                      <option value="">Toate cofetăriile</option>
                      {data.locations.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}
                    </select>
                  </label>
                )}
              </div>
            </div>
            {invalidRange && <p className="text-sm text-red-800" role="alert">Alege un interval de date valid.</p>}
            <div id="cozonac-schedule-details" className="space-y-3" hidden={admin && !showAdminOrderDetails}>
            {!invalidRange && canShowTotals && (
              <p className="flex items-center gap-2 text-sm font-semibold">
                <strong className="rounded-full bg-purple-100 px-3 py-1 text-base tabular-nums text-purple-950">{remaining}</strong>
                {remaining === 1 ? 'cozonac rămas de trimis' : 'cozonaci rămași de trimis'}
              </p>
            )}
            {!invalidRange && days.length === 0 && <p className="py-2 text-sm">Nu sunt comenzi de cozonaci în perioada selectată.</p>}
            {days.map(({ day, remaining, total, hours }) => (
              <details key={day} className="rounded-xl border border-secondary/15 bg-primary/60">
                <summary className="cursor-pointer rounded-xl p-3 font-bold text-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-700">
                  <span className="ml-1 inline-flex min-w-0 max-w-[calc(100%-1rem)] flex-wrap items-baseline gap-x-3 gap-y-1 align-middle">
                    <time dateTime={day} className="first-letter:uppercase">{formatBucharestDate(`${day}T12:00:00`, { day: 'numeric', month: 'long', year: 'numeric' })}</time>
                    {day === today && <span className="rounded-full bg-purple-100 px-2 py-0.5 text-xs font-bold text-purple-950">Astăzi</span>}
                    {canShowTotals && <span className="rounded-full bg-purple-100 px-2 py-0.5 text-xs font-semibold text-purple-950">
                      {remaining > 0 ? `${remaining} de trimis` : `${total} în total`}
                    </span>}
                  </span>
                </summary>
                <div className="space-y-2 border-t border-secondary/10 p-2 sm:p-3">
                  {hours.map(hour => <HourDetails key={hour.key} hour={hour} admin={admin} ownLocationId={data.ownLocationId} refresh={refresh} />)}
                </div>
              </details>
            ))}
            </div>
          </section>
        </>
      )}
      {admin && data && <div hidden={newOrder || quickProtocol || invalidRange}><CozonacAdminPanel data={data} refresh={refresh} from={from} to={to} locationId={locationId} /></div>}
    </Surface>
  )
}
