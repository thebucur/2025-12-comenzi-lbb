import { lazy, Suspense, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react'
import { Link, useLocation } from 'react-router-dom'
import axios from 'axios'
import api, { orderEditAuthorization } from '../../services/api'
import type { CozonacAdminPanelProps, CozonacItem, CozonacOrder } from './types'
import {
  dispatchSchedule, isLabPickup, needsStock, MAX_DISPATCH_ORDERS, productionPlan, requestId as createRequestId,
  shiftDay, stockItems, sumItems, type Group,
} from './schedule'
import { button, primary, input, categoryCard, categoryHeading, categoryBody, dateLabel } from './adminStyles'
import { useLabHandover, useCozonacBootstrap } from './cozonacApi'
import CozonacInventory from './CozonacInventory'
import CozonacPrint from './CozonacPrint'
import DeliverySheetEditor from './DeliverySheetEditor'
import DispatchSummaryActions from './DispatchSummaryActions'
import DispatchLocation from './DispatchLocation'
import DispatchHourToggle from './DispatchHourToggle'
import { CancelOrderButton, FreeHistory, LabOrderActions } from './CozonacCorrections'
import CozonacOverview from './CozonacOverview'
import CozonacItems from './CozonacItems'

const dispatchTabs = [
  { id: 'upcoming', label: 'Azi și următoarele zile' },
  { id: 'past', label: 'Zile anterioare' },
] as const

const CozonacReports = lazy(() => import('./CozonacReports'))
const count = (items: CozonacItem[]) => items.reduce((total, item) => total + item.quantity, 0)
const title = (number: number) => `#${number}C`
const pill = 'inline-flex shrink-0 rounded-full px-2.5 py-1 text-xs font-bold'
const shippingStages = [
  { key: 'todo', label: 'De pregătit', color: 'bg-slate-100 text-slate-800' },
  { key: 'ready', label: 'Pregătită', color: 'bg-orange-100 text-orange-900' },
  { key: 'sent', label: 'Trimisă', color: 'bg-emerald-100 text-emerald-900' },
  { key: 'printed', label: 'Trimisă cu fișă', color: 'bg-emerald-100 text-emerald-950' },
] as const
function stageKey(order: CozonacOrder) {
  if (order.sentAt) return order.printedAt ? 'printed' : 'sent'
  if (order.deliveredAt) return null
  return order.preparedAt ? 'ready' : 'todo'
}

export function ShippingStatus({ order }: { order: CozonacOrder }) {
  const key = stageKey(order)
  const stage = shippingStages.find(item => item.key === key)
  if (!stage) return null
  return <span className={`${pill} ${stage.color}`}>{stage.label}</span>
}

export default function CozonacAdminPanel({ admin, data, refresh: refreshDashboard, today, from, to, locationId, children }: PropsWithChildren<CozonacAdminPanelProps>) {
  const { hash } = useLocation()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [groupFeedback, setGroupFeedback] = useState<{ id: string; error: string }>()
  const [groupId, setGroupId] = useState('')
  const [extras, setExtras] = useState<Record<string, string>>({})
  const [free, setFree] = useState<Record<string, string>>({})
  const [freeOpen, setFreeOpen] = useState(false)
  const [freeDestination, setFreeDestination] = useState('')
  const [freeProductKey, setFreeProductKey] = useState('')
  const [productionOpen, setProductionOpen] = useState(false)
  const [reportsOpen, setReportsOpen] = useState(false)
  const [tab, setTab] = useState<typeof dispatchTabs[number]['id']>('upcoming')
  const [historyCursor, setHistoryCursor] = useState('')
  const [openDays, setOpenDays] = useState<Record<string, boolean>>({})
  const [openHours, setOpenHours] = useState<string[]>([])
  const [dispatchView, setDispatchView] = useState<'hours' | 'locations'>('locations')
  const [dispatchOpen, setDispatchOpen] = useState(hash === '#cozonac-dispatch')
  const requestKeys = useRef(new Map<string, string>())

  useEffect(() => {
    if (hash === '#cozonac-dispatch') setDispatchOpen(true)
  }, [hash])

  const sites = data.locations
  // Use the entire location list so filters and days keep the same colors.
  const siteHues = useMemo(() => new Map(sites.map(site => site.id).sort()
    .map((id, index) => [id, (210 + index * 137.508) % 360])), [sites])
  const stores = sites.filter(site => site.id !== 'lab')
  const { products, productsByKey, lab, deficits } = useMemo(
    () => productionPlan(data.catalog, data.orders, data.balances), [data],
  )
  const validRange = !!from && !!to && from <= to
  const past = tab === 'past'
  const yesterday = shiftDay(today, -1)
  const history = useCozonacBootstrap(false, past && dispatchOpen && !admin && validRange ? historyCursor || yesterday : '', yesterday, true)
  const nextDay = history.data?.nextDay
  async function refresh() {
    await Promise.all([refreshDashboard(), history.refresh()])
  }

  const { groups, hoursByDay } = useMemo(() => {
    // The main dashboard normally starts today. Load older orders only on demand,
    // keeping historical demand out of the selected production period.
    const source = past ? history.data?.orders ?? [] : data.orders
    const orders = admin ? [] : source.filter(order => past
      ? order.pickupDay < today
      : order.pickupDay >= today && order.pickupDay >= from && order.pickupDay <= to)
    return dispatchSchedule(orders, locationId, today)
  }, [admin, data.orders, history.data, past, from, to, locationId, today])
  const freeSite = stores.find(site => site.id === freeDestination)
  const freeProduct = productsByKey.get(freeProductKey)
  const freeLot = stockItems(products, free)
  const shortages = freeLot.flatMap(({ key, name, quantity }) => {
    const stock = lab.get(key) ?? 0
    return stock < quantity ? [{ key, name, stock, quantity, balance: stock - quantity }] : []
  })
  const handover = useLabHandover()
  const active = groups.get(groupId)
  const activeOrders = active?.orders.filter(needsStock) ?? []
  const activeTotals = sumItems(activeOrders.flatMap(order => order.items))
  const localAvailability = new Map(data.balances.filter(stock => stock.locationId === active?.locationId).map(stock => [stock.key, stock.quantity]))
  const canAllocate = Boolean(active && active.locationId !== 'lab' && activeOrders.length && activeTotals.every(item => (localAvailability.get(item.key) ?? 0) >= item.quantity))

  async function action(run: () => Promise<void>, success?: string, actionGroup?: string) {
    setBusy(true)
    setError('')
    setMessage('')
    setGroupFeedback(undefined)
    try { await run(); if (success) setMessage(success) }
    catch (failure) {
      const payload = axios.isAxiosError(failure) ? failure.response?.data : null
      const reason = payload?.error || 'Acțiunea nu s-a putut finaliza. Încearcă din nou.'
      if (actionGroup) setGroupFeedback({ id: actionGroup, error: reason })
      else setError(reason)
    } finally { setBusy(false) }
  }

  function chooseGroup(group: Group) {
    setGroupId(group.id === groupId ? '' : group.id)
    setExtras({})
  }

  async function postWithRequestId(path: string, payload: object, confirmedDeficits?: Record<string, number>) {
    const fingerprint = JSON.stringify([path, payload])
    const requestId = requestKeys.current.get(fingerprint) ?? createRequestId()
    requestKeys.current.set(fingerprint, requestId)
    const { data: result } = await api.post<{ id: string }>(`/cozonaci/${path}`, { ...payload, requestId, confirmedDeficits }, orderEditAuthorization())
    requestKeys.current.delete(fingerprint)
    return result
  }

  async function sendFreeLot() {
    if (!freeSite || !freeLot.length) return
    const confirmed = Object.fromEntries(shortages.map(row => [row.key, row.balance]))
    try {
      await postWithRequestId('dispatch', { ids: [], locationId: freeSite.id, freeItems: freeLot }, confirmed)
      setFree({})
    } finally {
      await refresh()
    }
  }

  async function send(allocate: boolean) {
    if (!active || !activeOrders.length) return
    const freeItems = allocate || active.locationId === 'lab' ? [] : stockItems(products, extras)
    const quantity = count(activeTotals) + count(freeItems)
    const destination = allocate ? 'Aloci din stocul local' : 'Predai lotul'
    if (!window.confirm(destination + ' · ' + active.locationName + ' · ' + activeOrders.length +
      ' comenzi · ' + quantity + ' buc.?\n' + activeOrders.map(order => title(order.number)).join(', '))) return
    try {
      await handover(activeOrders, { allocate, freeItems })
      setExtras({})
    } finally { await refresh() }
  }

  function feedback(id: string) {
    if (groupFeedback?.id !== id) return null
    return <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-900">{groupFeedback.error}</p>
  }

  function renderOrder(order: CozonacOrder, byLocation = false) {
    const direct = isLabPickup(order)
    const pending = needsStock(order)
    const actions = <LabOrderActions order={order} disabled={busy} describedBy={`dispatch-order-${order.id}`} refresh={refresh} />
    return <div key={order.id} role="group" aria-label={`Comanda ${title(order.number)}`}
      className="space-y-2 rounded-xl border border-secondary/10 p-2 text-sm text-secondary">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <strong id={`dispatch-order-${order.id}`}>{title(order.number)}</strong>
          <strong>{order.pickupTime || 'Fără oră'}</strong>
          <span className="min-w-0 break-words">{order.clientName}</span>
          {byLocation && order.locationId === 'lab' && <span className="text-xs font-semibold">{direct ? 'Ridicare din laborator' : 'Curier'}</span>}
          {order.protocol && <span className={`${pill} bg-amber-100 text-amber-950`}>Protocol</span>}
          {order.sentToPrint && <span className={`${pill} bg-purple-100 text-purple-950`}>Printată</span>}
          {(!byLocation || order.preparedAt || order.sentAt) && <ShippingStatus order={order} />}
          {order.deliveredAt && <span role="status" className={`${pill} bg-emerald-100 text-emerald-900`}>Predată</span>}
        </div>
        {pending && <div className="max-w-[45%] shrink-0 text-right">{actions}</div>}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <CozonacItems items={order.items} />
        {!pending && actions}
        <CozonacPrint admin={admin} title={`Comandă #${order.number}C`} request={{ kind: 'order', id: order.id }} onPrinted={refresh} />
        {!admin && order.canEdit && pending && <CancelOrderButton order={order} onCancel={() => refresh()} />}
        {!admin && order.canEdit && <Link className="inline-flex min-h-11 items-center font-semibold text-purple-800 underline"
          to={`/cozonaci?edit=${encodeURIComponent(order.id)}`}>Editează comanda</Link>}
      </div>
    </div>
  }

  function renderGroup(group: Group, label: string, byLocation = false) {
    const direct = isLabPickup(group.orders[0])
    if (group.locationId === 'lab') label += direct ? ' · Ridicare din laborator' : ' · Curier'
    if (group.batch) label += ` · ${group.batch} · ${group.orders.length} ${group.orders.length === 1 ? 'comandă' : 'comenzi'}`
    const expanded = groupId === group.id
    const pending = group.orders.filter(needsStock)
    const contents = sumItems((byLocation && pending.length ? pending : group.orders).flatMap(order => order.items))
    const detailsId = `detalii-expediere-${group.id}`

    return <div key={group.id} role="group" aria-label={`${direct ? 'Pregătire' : 'Expediere'} ${label}`} className="space-y-2 rounded-xl border border-secondary/15 bg-white px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <button type="button" className="flex min-h-11 min-w-0 flex-[1_1_18rem] flex-wrap items-baseline gap-x-3 gap-y-1 py-1 text-left text-sm text-secondary" aria-expanded={expanded}
          aria-controls={detailsId} onClick={() => chooseGroup(group)}>
          <strong>{label}</strong>
          {byLocation && <span className="text-xs font-semibold text-secondary/80">{pending.length ? pending.length + ' de pregătit' : 'Lot finalizat'}</span>}
          <CozonacItems items={contents} />
        </button>
      </div>
      {feedback(group.id)}
      <div id={detailsId} hidden={!expanded} className="space-y-2 border-t border-secondary/10 pt-2">
        {expanded && <>
          {!byLocation && group.orders.map(order => renderOrder(order))}
          {group.locationId !== 'lab' && pending.length > 0 && <details className="rounded-xl bg-primary/60 p-3">
            <summary className="cursor-pointer text-sm font-semibold">Adaugă cozonaci la liber în lot</summary>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {products.map(product => <label key={product.key} className="text-sm font-semibold">{product.name}
                <input className={input} type="number" min="0" step="1" value={extras[product.key] ?? ''}
                  onChange={event => setExtras({ ...extras, [product.key]: event.target.value })} />
              </label>)}
            </div>
          </details>}
          {pending.length > 0 && <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={busy}
              onClick={() => void action(() => send(false), undefined, group.id)}>Predă lotul · {pending.length}</button>
            {group.locationId !== 'lab' && <button type="button" className={button} disabled={busy || !canAllocate}
              onClick={() => void action(() => send(true), undefined, group.id)}>Alocă din stocul local</button>}
          </div>}
        </>}
      </div>
    </div>
  }

  return (
    <div className="space-y-5">
      {message && <p role="status" className="rounded-xl bg-emerald-50 p-3 font-semibold text-emerald-900">{message}</p>}
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 font-semibold text-red-900">{error}</p>}
      {deficits.length > 0 && <section className="rounded-xl border border-red-300 bg-red-50 p-4 text-red-950">
        <h2 className="font-bold">Stoc de verificat</h2>
        {deficits.map(row => <p key={`${row.locationId}/${row.key}`}>{sites.find(site => site.id === row.locationId)?.name ?? row.locationId} · {row.name} · {Math.abs(row.quantity)} buc. peste stoc</p>)}
      </section>}

      {children && <div id="cozonac-order-search" className={`${categoryCard} scroll-mt-4 space-y-3`}>{children}</div>}
      {!admin && <details id="cozonac-dispatch" hidden={!validRange} open={dispatchOpen} className={`${categoryCard} scroll-mt-4`} onToggle={event => {
        if (event.currentTarget === event.target) setDispatchOpen(event.currentTarget.open)
      }}>
        <summary className={categoryHeading}><h2 className="inline">Pregătire și expediere</h2></summary>
        <div className={`${categoryBody} space-y-4`} tabIndex={0} role="region" aria-label="Pregătire și expediere">
        {stores.length > 0 && <div>
          <button type="button" className={primary} aria-expanded={freeOpen} aria-controls="cozonac-free-lot"
            onClick={() => setFreeOpen(open => !open)}>Trimite lot la liber</button>
          <div id="cozonac-free-lot" hidden={!freeOpen} className="mt-3 space-y-3 rounded-xl border border-secondary/15 p-3">
            <div role="group" aria-label="Cofetărie" className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {stores.map(site => {
                const activeSite = freeDestination === site.id
                return <button key={site.id} type="button" aria-pressed={activeSite} disabled={busy}
                  className={`${activeSite ? 'btn-active' : 'btn-neumorphic text-secondary'} min-h-20 break-words rounded-2xl px-3 py-4 font-bold disabled:opacity-50`}
                  onClick={() => {
                    if (activeSite) return
                    setFreeDestination(site.id)
                    setFree({})
                    setFreeProductKey('')
                  }}>{site.name}</button>
              })}
            </div>
            {freeSite && <>
              <div role="group" aria-label="Sortimente" className="flex flex-wrap gap-2">
                {products.map(product => <button key={product.key} type="button" aria-pressed={freeProductKey === product.key} disabled={busy}
                  className={`${freeProductKey === product.key ? 'btn-active' : 'bg-purple-100 text-purple-950'} min-h-11 max-w-full break-words rounded-full px-4 py-2 font-bold`}
                  onClick={() => setFreeProductKey(product.key)}>
                  {product.name}{Number(free[product.key]) > 0 ? ` · ${free[product.key]}` : ''}
                </button>)}
              </div>
              {freeProduct && <label className="block max-w-56 text-sm font-bold">
                Cantitate {freeProduct.name}
                <input className={input} type="number" min="0" step="1" inputMode="numeric" disabled={busy}
                  value={free[freeProduct.key] ?? ''} onChange={event => setFree({ ...free, [freeProduct.key]: event.target.value })} />
              </label>}
              {shortages.length > 0 && <div role="alert" id="cozonac-free-warning" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                <strong>Stoc insuficient în Laborator</strong>
                {shortages.map(row => <p key={row.key}>
                  <strong>{row.name}</strong> · Stoc {row.stock} · Se trimit {row.quantity} · Sold după expediere <strong>{row.balance} buc.</strong>
                </p>)}
              </div>}
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" className={primary} disabled={busy || !freeLot.length}
                  aria-describedby={shortages.length ? 'cozonac-free-warning' : undefined}
                  onClick={() => void action(sendFreeLot, 'Lotul la liber a fost trimis.', 'free')}>
                  {shortages.length ? 'Confirmă expedierea' : 'Trimite lotul la liber'}
                </button>
                <strong className="text-sm text-secondary">Total {count(freeLot)} buc.</strong>
              </div>
              <p className="text-sm text-secondary/80">După trimitere, lotul intră automat în următoarea fișă generată pentru această cofetărie.</p>
              {feedback('free')}
            </>}
          </div>
        </div>}
        <FreeHistory type="lots" refresh={refresh} version={data.version} />
        <DeliverySheetEditor stores={stores} products={products} lots={data.freeShipments} refresh={refresh} />
        <div role="tablist" aria-label="Zile de expediere" className="flex border-b border-secondary/15">
          {dispatchTabs.map(({ id, label }) => <button key={id} type="button" role="tab" id={`tab-${id}`}
            aria-controls="dispatch-days" aria-selected={tab === id} tabIndex={tab === id ? 0 : -1}
            className={`min-h-12 border-b-2 px-3 py-2 text-sm font-bold ${tab === id ? 'border-purple-700 text-purple-900' : 'border-transparent text-secondary/80'}`}
            onClick={() => setTab(id)} onKeyDown={event => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
              event.preventDefault()
              const next = past ? 'upcoming' : 'past'
              setTab(next)
              document.getElementById(`tab-${next}`)?.focus()
            }}>{label}</button>)}
        </div>
        <div role="group" aria-label="Grupare expediere" className="flex flex-wrap gap-2">
          <button type="button" className={dispatchView === 'locations' ? primary : button}
            aria-pressed={dispatchView === 'locations'} onClick={() => setDispatchView('locations')}>Pe locații</button>
          <button type="button" className={dispatchView === 'hours' ? primary : button}
            aria-pressed={dispatchView === 'hours'} onClick={() => setDispatchView('hours')}>Pe ore</button>
        </div>
        {dispatchView === 'hours' && <p className="text-sm text-secondary/80">
          „Predă lotul” include doar comenzile din „De pregătit”, maximum {MAX_DISPATCH_ORDERS} de comenzi.
        </p>}
        <div id="dispatch-days" role="tabpanel" aria-labelledby={`tab-${tab}`} className="space-y-3">
          {past && history.error && <p role="alert" className="text-red-900">{history.error}</p>}
          {past && !history.data && !history.error && <p role="status">Se încarcă zilele anterioare…</p>}
          {!hoursByDay.length && (!past || history.data) && <p className="text-secondary">Nu sunt comenzi pentru filtrele alese.</p>}
          {hoursByDay.map(({ day, hours, sites, total, remaining, orderCount }) => {
            const open = openDays[day] ?? day === today
            return <section key={day} aria-label={dateLabel(day)} className="rounded-xl border border-secondary/15 bg-primary/60">
              <h3>
                <button type="button" aria-expanded={open} aria-controls={`dispatch-${day}`}
                  className="flex min-h-12 w-full flex-wrap items-center gap-2 rounded-xl p-3 text-left font-bold text-secondary"
                  onClick={() => setOpenDays(current => ({ ...current, [day]: !open }))}>
                  <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={`size-3 shrink-0 ${open ? 'rotate-90' : ''}`}><path d="m6 3 5 5-5 5" /></svg>
                  <time dateTime={day}>{dateLabel(day)}</time>
                  {day === today && <span className={`${pill} bg-purple-100 text-purple-950`}>Astăzi</span>}
                  <span className="text-sm font-medium">{orderCount} {orderCount === 1 ? 'comandă' : 'comenzi'} · {total} {total === 1 ? 'cozonac' : 'cozonaci'}</span>
                  <span className={`${pill} ${remaining ? 'bg-orange-100 text-orange-900' : 'bg-emerald-100 text-emerald-900'}`}>
                    {remaining ? `${remaining} de pregătit` : 'Necesar acoperit'}
                  </span>
                </button>
              </h3>
              <div id={`dispatch-${day}`} hidden={!open} className="space-y-2 border-t border-secondary/10 p-2 sm:p-3">
                {open && <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-1">
                  <div>
                    <h4 className="font-bold text-secondary">Centralizare pe zi</h4>
                    <p className="text-sm text-secondary/80">Toate locațiile, pe intervale orare</p>
                  </div>
                  <DispatchSummaryActions selection={{ scope: 'day', day }} onPrinted={refresh} />
                </div>}
                {open && (dispatchView === 'hours' ? hours.map(hour => {
                  const expanded = openHours.includes(hour.id)
                  const contentId = `cozonac-hour-${day}-${hour.key || 'none'}`
                  const statuses = new Set(hour.orders.map(stageKey))
                  const quantity = count(hour.totals)
                  return <div key={hour.id} className="rounded-xl border border-secondary/15 bg-white">
                    <div className="flex flex-col gap-1 px-3 pb-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:pb-0">
                      <DispatchHourToggle expanded={expanded} contentId={contentId} label={hour.label}
                        quantity={quantity} orderCount={hour.orderCount} items={hour.totals}
                        onToggle={() => setOpenHours(current => expanded ? current.filter(id => id !== hour.id) : [...current, hour.id])}>
                        {shippingStages.filter(stage => statuses.has(stage.key)).map(stage => <span key={stage.key} className={`${pill} ${stage.color}`}>{stage.label}</span>)}
                        {hour.orders.some(order => order.deliveredAt) && <span className={`${pill} bg-emerald-100 text-emerald-900`}>Predate</span>}
                        {!expanded && <span className="min-w-0 truncate text-xs font-semibold">
                          {[...new Set(hour.locations.map(group => group.locationName))].join(' · ')}
                        </span>}
                      </DispatchHourToggle>
                      <DispatchSummaryActions selection={{ scope: 'hour', day, hour: hour.key || 'none' }} onPrinted={refresh} />
                    </div>
                    <div hidden={!expanded} id={contentId} className="space-y-2 border-t border-secondary/10 p-2 sm:p-3">
                      {expanded && hour.locations.map(group => renderGroup(group, group.locationName))}
                    </div>
                    {feedback(hour.id)}
                  </div>
                }) : sites.map(site => (
                  <DispatchLocation key={site.id} site={site} hue={siteHues.get(site.id) ?? 210}
                    summary={<DispatchSummaryActions selection={{ scope: 'location', day, locationId: site.id }} locationName={site.name} onPrinted={refresh} />}
                    renderOrder={order => renderOrder(order, true)}
                    renderBatches={() => site.shifts.map(({ group, label }) => renderGroup(group, label, true))} />
                )))}
              </div>
            </section>
          })}
          {past && nextDay && <button type="button" className={button} onClick={() => setHistoryCursor(nextDay)}>
            Încarcă zile mai vechi
          </button>}
        </div>
        </div>
      </details>}

      <details className={categoryCard} onToggle={event => {
        if (event.currentTarget === event.target) setProductionOpen(event.currentTarget.open)
      }}>
        <summary className={categoryHeading}><h2 className="inline">Necesar de producție</h2></summary>
        <div className={categoryBody} role="region" aria-label="Necesar de producție">
          <CozonacOverview admin={admin} kind="production" today={today} active={productionOpen} />
        </div>
      </details>

      <details className={categoryCard}>
        <summary className={categoryHeading}><h2 className="inline">Inventar și stoc la liber</h2></summary>
        <div className={`${categoryBody} space-y-3`} tabIndex={0} role="region" aria-label="Inventar și stoc la liber">
          <CozonacInventory admin={admin} sites={sites} products={products} balances={data.balances} refresh={refresh} />
        </div>
      </details>

      <details className={categoryCard} hidden={!validRange} onToggle={event => {
        if (event.currentTarget === event.target) setReportsOpen(event.currentTarget.open)
      }}>
        <summary className={categoryHeading}><h2 className="inline">Rapoarte</h2></summary>
        <div className={`${categoryBody} space-y-4`} tabIndex={0} role="region" aria-label="Rapoarte">
          {validRange && reportsOpen && <Suspense fallback={<p role="status">Se încarcă rapoartele…</p>}>
            <CozonacReports admin={admin} today={today} from={from} to={to} sites={sites} locationId={locationId} />
          </Suspense>}
        </div>
      </details>
    </div>
  )
}
