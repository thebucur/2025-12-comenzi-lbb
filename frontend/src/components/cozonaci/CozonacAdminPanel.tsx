import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import axios from 'axios'
import api, { orderEditAuthorization } from '../../services/api'
import type { CozonacAdminPanelProps, CozonacItem, CozonacOrder } from './types'
import {
  canPrepare, deliveryDraft, dispatchSchedule, isLabPickup, MAX_DISPATCH_ORDERS, productionPlan, requestId as createRequestId,
  shiftDay, stockItems, sumItems, type Group,
} from './schedule'
import { button, primary, input, categoryCard, categoryHeading, categoryBody, dateLabel } from './adminStyles'
import { changeHandover, openPdf, useCozonacBootstrap } from './cozonacApi'
import CozonacInventory from './CozonacInventory'
import CozonacPrint from './CozonacPrint'
import DispatchSummaryActions from './DispatchSummaryActions'
import { CancelOrderButton, FreeHistory, HandoverButton } from './CozonacCorrections'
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
  { key: 'ready', label: 'Pregătit', color: 'bg-orange-100 text-orange-900' },
  { key: 'pending', label: 'De trimis', color: 'bg-amber-100 text-amber-950' },
  { key: 'sent', label: 'Trimisă', color: 'bg-emerald-100 text-emerald-900' },
  { key: 'printed', label: 'Trimis și printat', color: 'bg-emerald-100 text-emerald-950' },
] as const
function stageKey(order: CozonacOrder) {
  if (order.sentAt) return order.printedAt ? 'printed' : 'sent'
  if (order.deliveredAt) return isLabPickup(order) ? null : 'pending'
  return order.preparedAt ? 'ready' : 'todo'
}
const canAddToDelivery = (order: CozonacOrder) => Boolean(order.sentAt && order.sentFrom === 'lab' && order.dispatchId)

export function ShippingStatus({ order }: { order: CozonacOrder }) {
  const key = stageKey(order)
  const stage = shippingStages.find(item => item.key === key)
  if (!stage) return null
  return <span className={`${pill} ${stage.color}`}>{stage.label}</span>
}

export default function CozonacAdminPanel({ admin, data, refresh: refreshDashboard, today, from, to, locationId }: CozonacAdminPanelProps) {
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
  const [dispatchView, setDispatchView] = useState<'hours' | 'locations'>('hours')
  const [deliverySelection, setDeliverySelection] = useState<Record<string, string>>({})
  const [removedDeliveryIds, setRemovedDeliveryIds] = useState<Set<string>>(() => new Set())
  const [generatedSheets, setGeneratedSheets] = useState<{ id: string; locationId: string }[]>([])
  const [dispatchOpen, setDispatchOpen] = useState(hash === '#cozonac-dispatch')
  const requestKeys = useRef(new Map<string, string>())

  useEffect(() => {
    if (hash === '#cozonac-dispatch') setDispatchOpen(true)
  }, [hash])

  const sites = data.locations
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
  const active = groups.get(groupId)
  const preparedOrders = active?.orders.filter(order => !order.sentAt && order.preparedAt) ?? []
  const preparedTotals = sumItems(preparedOrders.flatMap(order => order.items))
  const localAvailability = new Map(data.balances.filter(stock => stock.locationId === active?.locationId).map(stock => [stock.key, stock.quantity]))
  const preparedAlreadyDelivered = active?.locationId !== 'lab' && preparedOrders.some(order => order.deliveredAt)
  const canAllocate = Boolean(active && active.locationId !== 'lab' && preparedOrders.length && !preparedAlreadyDelivered && preparedTotals.every(item => (localAvailability.get(item.key) ?? 0) >= item.quantity))
  const deliveryGroups = deliveryDraft(deliverySelection, data.freeShipments)
  const freeLotsForDelivery = [...deliveryGroups.values()].reduce((count, group) => count + group.freeShipmentIds.length, 0)
  const deliveryCount = Object.keys(deliverySelection).length

  async function generateDeliverySheet() {
    const created: typeof generatedSheets = []
    const failures: string[] = []
    for (const [locationId, { ids, freeShipmentIds }] of deliveryGroups) {
      try {
        const { id } = await postWithRequestId('reports/delivery', { locationId, ids: [...ids].sort(), freeShipmentIds })
        created.push({ id, locationId })
        setDeliverySelection(current => {
          const next = { ...current }
          for (const orderId of ids) delete next[orderId]
          return next
        })
      } catch (reason) {
        const message = axios.isAxiosError(reason) ? reason.response?.data?.error : null
        failures.push(message || 'O fișă nu s-a putut genera. Încearcă din nou.')
      }
    }
    setGeneratedSheets(created)
    await refresh()
    if (created.length === 1) {
      try { await openPdf(`/cozonaci/reports/delivery/${created[0].id}`, admin) }
      catch { failures.push('Fișa a fost salvată. O poți descărca mai jos.') }
    }
    if (failures.length) setGroupFeedback({ id: 'delivery', error: failures.join(' ') })
  }

  function selectDeliveryOrders(orders: CozonacOrder[], selected: boolean, rememberRemoval = true) {
    setDeliverySelection(current => {
      const next = { ...current }
      for (const order of orders) {
        if (selected) next[order.id] = order.locationId
        else delete next[order.id]
      }
      return next
    })
    setRemovedDeliveryIds(current => {
      const next = new Set(current)
      for (const order of orders) {
        if (!selected && rememberRemoval) next.add(order.id)
        else next.delete(order.id)
      }
      return next
    })
  }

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

  async function setPrepared(ids: string[], prepared: boolean) {
    await api.post('/cozonaci/prepared', { ids, prepared }, orderEditAuthorization())
    await refresh()
  }

  async function setShipped(group: Group, shipped: boolean) {
    const orders = group.orders.filter(order => Boolean(order.sentAt) !== shipped)
    if (!orders.length) return
    const ids = orders.map(order => order.id).sort()
    if (shipped) {
      const direct = isLabPickup(orders[0])
      await postWithRequestId(direct ? 'allocate' : 'dispatch', { ids, locationId: group.locationId, freeItems: [] })
      if (!direct) selectDeliveryOrders(orders, true)
    } else {
      const adjustments = orders.map(order => {
        const destination = order.sentFrom === 'lab'
          ? 'Laborator +' + (order.deliveredAt && order.method === 'pickup' ? ' / ' + order.locationName + ' −' : '')
          : order.deliveredAt ? 'Stoc neschimbat' : order.locationName + ' +'
        return '#' + order.number + 'C · ' + destination + ' · ' + order.items.map(item => item.quantity + ' × ' + item.name).join(', ')
      })
      if (!window.confirm('Retragi trimiterea?\n' + adjustments.join('\n'))) return
      await api.post('/cozonaci/unship', { ids }, orderEditAuthorization())
      selectDeliveryOrders(orders, false, false)
    }
    await refresh()
  }

  async function send(allocate: boolean) {
    if (!active || active.orders.some(isLabPickup)) return
    const path = allocate ? 'allocate' : 'dispatch'
    const freeItems = allocate ? [] : stockItems(products, extras)
    const ids = preparedOrders.map(order => order.id).sort()
    await postWithRequestId(path, { ids, locationId: active.locationId, freeItems })
    if (!allocate && preparedOrders.length) selectDeliveryOrders(preparedOrders, true)
    setExtras({})
    await refresh()
  }

  function feedback(id: string) {
    if (groupFeedback?.id !== id) return null
    return <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-900">{groupFeedback.error}</p>
  }

  function deliverySelectionButton(orders: CozonacOrder[]) {
    const sent = orders.filter(canAddToDelivery)
    const selected = sent.filter(order => deliverySelection[order.id])
    const removable = selected.length > 0
    const targets = removable ? selected : sent.filter(order => !order.printedAt && removedDeliveryIds.has(order.id))
    if (!targets.length) return null
    return <button type="button" className={removable ? button : primary} disabled={busy}
      onClick={() => selectDeliveryOrders(targets, !removable)}>
      {removable ? 'Scoate din fișă' : 'Adaugă înapoi în fișă'}
    </button>
  }

  function renderGroup(group: Group, label: string, byLocation = false) {
    const direct = isLabPickup(group.orders[0])
    if (group.locationId === 'lab') label += direct ? ' · Ridicare din laborator' : ' · Curier'
    if (group.batch) label += ` · ${group.batch} · ${group.orders.length} ${group.orders.length === 1 ? 'comandă' : 'comenzi'}`
    const expanded = groupId === group.id
    const pending = group.orders.filter(order => !order.sentAt)
    const deliverySelected = group.orders.filter(order => deliverySelection[order.id]).length
    const preparationOrders = pending.length ? pending.filter(canPrepare) : group.orders
    const allPrepared = preparationOrders.every(order => order.preparedAt)
    const somePrepared = preparationOrders.some(order => order.preparedAt)
    const allShipped = pending.length === 0
    const partlyShipped = !allShipped && pending.length < group.orders.length
    const contents = sumItems((byLocation && pending.length ? pending : group.orders).flatMap(order => order.items))
    const detailsId = `detalii-expediere-${group.id}`

    return <div key={group.id} role="group" aria-label={`${direct ? 'Pregătire' : 'Expediere'} ${label}`} className="space-y-2 rounded-xl border border-secondary/15 bg-white px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <button type="button" className="flex min-h-11 min-w-0 flex-[1_1_18rem] flex-wrap items-baseline gap-x-3 gap-y-1 py-1 text-left text-sm text-secondary" aria-expanded={expanded}
          aria-controls={detailsId} onClick={() => chooseGroup(group)}>
          <strong>{label}</strong>
          {byLocation && !direct && <span className="text-xs font-semibold text-secondary/80">{pending.length ? 'De trimis' : 'Toate trimise'}</span>}
          <CozonacItems items={contents} />
        </button>
        <div className="flex flex-wrap items-center gap-x-4">
          {preparationOrders.length > 0 && <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
            <input type="checkbox" className="size-4 accent-purple-700" checked={allPrepared} disabled={busy || allShipped}
              ref={node => { if (node) node.indeterminate = somePrepared && !allPrepared }}
              onChange={() => {
                const ids = preparationOrders.filter(order => Boolean(order.preparedAt) === allPrepared).map(order => order.id)
                void action(() => setPrepared(ids, !allPrepared), undefined, group.id)
              }} />
            Pregătit
          </label>}
          {!direct && <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
            <input type="checkbox" className="size-4 accent-purple-700" checked={allShipped} disabled={busy}
              ref={node => { if (node) node.indeterminate = partlyShipped }}
              onChange={() => void action(() => setShipped(group, !allShipped), undefined, group.id)} />
            Trimis
          </label>}
          {!direct && (partlyShipped || allShipped) && <button type="button" className="min-h-11 text-sm font-semibold text-purple-800 underline" disabled={busy}
            onClick={() => void action(() => setShipped(group, false), undefined, group.id)}>Retrage trimiterea</button>}
        </div>
      </div>
      {!direct && deliverySelectionButton(group.orders)}
      {deliverySelected > 0 && <p role="status" className="text-xs font-semibold text-emerald-800">
        {deliverySelected === 1 ? '1 comandă adăugată în fișă' : `${deliverySelected} comenzi adăugate în fișă`}
      </p>}
      {feedback(group.id)}
      <div id={detailsId} hidden={!expanded} className="space-y-2 border-t border-secondary/10 pt-2">
        {expanded && <>
          {group.orders.map(order => <div key={order.id} role="group" aria-label={`Comanda ${title(order.number)}`}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-secondary/10 p-2 text-sm text-secondary">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <strong id={`dispatch-order-${order.id}`}>{title(order.number)}</strong>
              <span className="min-w-0 break-words">{order.pickupTime || 'Fără oră'} · {order.clientName}</span>
              <CozonacItems items={order.items} />
              {(!order.sentAt || order.printedAt) && <ShippingStatus order={order} />}
              {order.deliveredAt && <span role="status" className={`${pill} bg-emerald-100 text-emerald-900`}>Predată</span>}
              <HandoverButton order={order} disabled={busy} describedBy={`dispatch-order-${order.id}`}
                onClick={() => void action(() => changeHandover(order, refresh), undefined, group.id)} />
              {(!direct || order.deliveredAt || order.sentAt) && <label className="flex min-h-11 items-center gap-2 font-semibold">
                <input type="checkbox" className="size-4 accent-purple-700" checked={Boolean(order.sentAt)}
                  disabled={busy} aria-describedby={`dispatch-order-${order.id}`}
                  onChange={() => void action(() => setShipped({ ...group, orders: [order] }, !order.sentAt), undefined, group.id)} />
                Trimisă
              </label>}
              <CozonacPrint admin={admin} title={`Comandă #${order.number}C`} request={{ kind: 'order', id: order.id }} />
              {!admin && order.canEdit && <CancelOrderButton order={order} onCancel={() => refresh()} />}
              {order.protocol && <span className={`${pill} bg-amber-100 text-amber-950`}>Protocol</span>}
              {!admin && order.canEdit && <Link className="inline-flex min-h-11 items-center font-semibold text-purple-800 underline"
                to={`/cozonaci?edit=${encodeURIComponent(order.id)}`}>Editează comanda</Link>}
            </div>
            {canPrepare(order) && <label className="flex min-h-11 items-center gap-2 text-secondary/80">
              <input type="checkbox" className="size-4 accent-purple-700" disabled={busy} checked={Boolean(order.preparedAt)}
                onChange={event => {
                  const prepared = event.target.checked
                  void action(() => setPrepared([order.id], prepared), undefined, group.id)
                }} />
              Pregătit
            </label>}
            {!direct && canAddToDelivery(order) && (
              <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
                    <input type="checkbox" className="size-4 accent-purple-700"
                      checked={Boolean(deliverySelection[order.id])}
                      disabled={busy}
                      onChange={event => selectDeliveryOrders([order], event.target.checked)} />
                    Adaugă în fișa de livrare
              </label>
            )}
          </div>)}
          {direct && <p className="text-sm text-secondary">Stocul scade la predare. Dacă bifezi „Trimisă”, cantitatea rămâne rezervată și după anularea predării.</p>}
          {preparedAlreadyDelivered && <p className="text-sm text-secondary">Cozonacii comenzilor deja predate intră la liber după expediere.</p>}
          {group.locationId !== 'lab' && preparedOrders.length > 0 && <details className="rounded-xl bg-primary/60 p-3">
            <summary className="cursor-pointer text-sm font-semibold">Adaugă cozonaci la liber în lot</summary>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {products.map(product => <label key={product.key} className="text-sm font-semibold">{product.name}
                <input className={input} type="number" min="0" step="1" value={extras[product.key] ?? ''}
                  onChange={event => setExtras({ ...extras, [product.key]: event.target.value })} />
              </label>)}
            </div>
          </details>}
          {!direct && pending.length > 0 && <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={busy || !preparedOrders.length}
              onClick={() => void action(() => send(false), 'Lotul a fost trimis.', group.id)}>Trimite comenzile pregătite</button>
            {group.locationId !== 'lab' && <button type="button" className={button} disabled={busy || !canAllocate}
              onClick={() => void action(() => send(true), 'Comenzile sunt acoperite din stocul local.', group.id)}>Alocă din stocul local</button>}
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
        <section className="space-y-2 rounded-xl border border-secondary/15 bg-white p-3" aria-labelledby="delivery-draft-title">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="delivery-draft-title" className="font-bold text-secondary">Fișă de livrare</h3>
            {deliveryCount > 0 && <button type="button" className="min-h-10 text-sm font-semibold text-purple-800 underline"
              onClick={() => {
                setRemovedDeliveryIds(current => new Set([...current, ...Object.keys(deliverySelection)]))
                setDeliverySelection({})
              }} disabled={busy}>Golește selecția</button>}
          </div>
          <p className="text-sm text-secondary/80">
            Comenzile marcate ca trimise intră automat în selecție. Poți ajusta selecția înainte de generare. Loturile la liber fără fișă se includ automat.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <button type="button" className={primary} disabled={busy || !deliveryGroups.size}
              onClick={() => void action(generateDeliverySheet, undefined, 'delivery')}>Generează fișa de livrare</button>
          </div>
          {deliveryGroups.size > 0 && <p className="text-sm font-semibold text-secondary" role="status">
            <span>{deliveryCount === 1 ? '1 comandă selectată' : `${deliveryCount} comenzi selectate`}</span>
            {freeLotsForDelivery > 0 && <span> · {freeLotsForDelivery === 1 ? '1 lot la liber' : `${freeLotsForDelivery} loturi la liber`}</span>}
            {deliveryGroups.size > 1 && <span> · {deliveryGroups.size} destinații</span>}
            {freeLotsForDelivery > 0 && [...deliveryGroups].map(([siteId, { freeShipmentIds }]) => freeShipmentIds.length > 0 &&
              <span key={siteId} className="block text-xs">{sites.find(site => site.id === siteId)?.name ?? siteId} · {freeShipmentIds.length} {freeShipmentIds.length === 1 ? 'lot la liber' : 'loturi la liber'}</span>)}
          </p>}
          {feedback('delivery')}
          {generatedSheets.length > 0 && <ul className="flex flex-wrap gap-2">
            {generatedSheets.map(sheet => <li key={sheet.id}>
              <button type="button" className={button} disabled={busy} onClick={() => void action(
                () => openPdf(`/cozonaci/reports/delivery/${sheet.id}`, admin), undefined, 'delivery',
              )}>Descarcă fișa · {sites.find(site => site.id === sheet.locationId)?.name ?? 'Destinație'}</button>
            </li>)}
          </ul>}
        </section>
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
          <button type="button" className={dispatchView === 'hours' ? primary : button}
            aria-pressed={dispatchView === 'hours'} onClick={() => setDispatchView('hours')}>Pe ore</button>
          <button type="button" className={dispatchView === 'locations' ? primary : button}
            aria-pressed={dispatchView === 'locations'} onClick={() => setDispatchView('locations')}>Pe locații</button>
        </div>
        <p className="text-sm text-secondary/80">
          Pregătirea, expedierea și retragerea se fac pe loturi de cel mult {MAX_DISPATCH_ORDERS} de comenzi. Alege separat fiecare lot.
        </p>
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
                    {remaining ? `${remaining} de trimis sau de predat` : 'Necesar acoperit'}
                  </span>
                </button>
              </h3>
              <div id={`dispatch-${day}`} hidden={!open} className="space-y-2 border-t border-secondary/10 p-2 sm:p-3">
                {open && <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-1">
                  <div>
                    <h4 className="font-bold text-secondary">Centralizare pe zi</h4>
                    <p className="text-sm text-secondary/80">Toate locațiile, pe intervale orare</p>
                  </div>
                  <DispatchSummaryActions selection={{ scope: 'day', day }} />
                </div>}
                {open && (dispatchView === 'hours' ? hours.map(hour => {
                  const expanded = openHours.includes(hour.id)
                  const contentId = `cozonac-hour-${day}-${hour.key || 'none'}`
                  const statuses = new Set(hour.orders.map(stageKey))
                  const quantity = count(hour.totals)
                  return <div key={hour.id} className="rounded-xl border border-secondary/15 bg-white">
                    <div className="flex flex-col gap-1 px-3 pb-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:pb-0">
                      <button type="button" aria-expanded={expanded} aria-controls={contentId}
                        className="flex min-h-12 min-w-0 flex-1 flex-wrap items-center gap-2 rounded-lg py-2 text-left text-purple-950"
                        onClick={() => setOpenHours(current => expanded ? current.filter(id => id !== hour.id) : [...current, hour.id])}>
                        <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={`size-3 shrink-0 ${expanded ? 'rotate-90' : ''}`}><path d="m6 3 5 5-5 5" /></svg>
                        <strong className="tabular-nums">{hour.label}</strong>
                        <span className="max-w-full break-words rounded-full bg-purple-100 px-2.5 py-1 text-xs font-bold text-purple-950">{quantity} {quantity === 1 ? 'cozonac' : 'cozonaci'} · toate locațiile</span>
                        {shippingStages.filter(stage => statuses.has(stage.key)).map(stage => <span key={stage.key} className={`${pill} ${stage.color}`}>{stage.label}</span>)}
                        {hour.orders.some(order => order.deliveredAt) && <span className={`${pill} bg-emerald-100 text-emerald-900`}>Predate</span>}
                        {!expanded && <span className="min-w-0 basis-full break-words pl-5 text-sm font-semibold">
                          {[...new Set(hour.locations.map(group => group.locationName))].join(' · ')}
                        </span>}
                        <span className="min-w-0 basis-full pl-5 text-sm font-medium text-secondary/80"><CozonacItems items={hour.totals} /></span>
                      </button>
                      <DispatchSummaryActions selection={{ scope: 'hour', day, hour: hour.key || 'none' }} />
                    </div>
                    <div hidden={!expanded} id={contentId} className="space-y-2 border-t border-secondary/10 p-2 sm:p-3">
                      {expanded && hour.locations.map(group => renderGroup(group, group.locationName))}
                    </div>
                    {feedback(hour.id)}
                  </div>
                }) : sites.map(site => (
                  <section key={site.id} aria-label={site.name} className="space-y-2 rounded-xl border border-secondary/15 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="break-words font-bold text-secondary">{site.name}</h4>
                      <DispatchSummaryActions selection={{ scope: 'location', day, locationId: site.id }} locationName={site.name} />
                    </div>
                    <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-secondary/80">{site.pending.length
                      ? <><span>De trimis</span><CozonacItems items={sumItems(site.pending.flatMap(order => order.items))} /></>
                      : 'Nicio expediere în așteptare'}</p>
                    {site.shifts.map(({ group, label }) => renderGroup(group, label, true))}
                  </section>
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
            <CozonacReports admin={admin} from={from} to={to} sites={sites} />
          </Suspense>}
        </div>
      </details>
    </div>
  )
}
