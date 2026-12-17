import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import axios from 'axios'
import api, { orderEditAuthorization } from '../../services/api'
import type { CozonacAdminPanelProps, CozonacItem, CozonacOrder } from './types'
import {
  deliveryDraft, dispatchSchedule, isLabPickup, MAX_DISPATCH_ORDERS, productionPlan, requestId as createRequestId,
  stockItems, sumItems, type Group,
} from './schedule'
import { button, primary, input, categoryCard, categoryHeading, categoryBody, dateLabel } from './adminStyles'
import { openPdf } from './cozonacApi'
import CozonacInventory from './CozonacInventory'
import CozonacItems from './CozonacItems'
import { getTodayString } from '../../utils/date'

const CozonacReports = lazy(() => import('./CozonacReports'))
const count = (items: CozonacItem[]) => items.reduce((total, item) => total + item.quantity, 0)
const title = (number: number) => `#${number}C`
const pill = 'inline-flex shrink-0 rounded-full px-2.5 py-1 text-xs font-bold'
const shippingStages = [
  { key: 'todo', label: 'De pregătit', color: 'bg-slate-100 text-slate-800' },
  { key: 'ready', label: 'Pregătit', color: 'bg-orange-100 text-orange-900' },
  { key: 'sent', label: 'Trimis', color: 'bg-emerald-100 text-emerald-900' },
  { key: 'printed', label: 'Trimis și printat', color: 'bg-emerald-100 text-emerald-950' },
] as const
const stageKey = (order: CozonacOrder) => order.sentAt
  ? (order.printedAt ? 'printed' : 'sent')
  : order.preparedAt ? 'ready' : 'todo'
const canAddToDelivery = (order: CozonacOrder) => Boolean(order.sentAt && order.sentFrom === 'lab' && order.dispatchId)

export function ShippingStatus({ order }: { order: CozonacOrder }) {
  const stage = shippingStages.find(item => item.key === stageKey(order))!
  return <span className={`${pill} ${stage.color}`}>{stage.label}</span>
}

export default function CozonacAdminPanel({ admin, data, refresh, from, to, locationId }: CozonacAdminPanelProps) {
  const { hash } = useLocation()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [groupFeedback, setGroupFeedback] = useState<{ id: string; error: string }>()
  const [groupId, setGroupId] = useState('')
  const [free, setFree] = useState<Record<string, string>>({})
  const [freeDestination, setFreeDestination] = useState('')
  const [freeProductKey, setFreeProductKey] = useState('')
  const [reportsOpen, setReportsOpen] = useState(false)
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
  const { products, productsByKey, demand, lab, deficits } = useMemo(
    () => productionPlan(data.catalog, data.orders, data.balances), [data],
  )
  const today = getTodayString()
  const { groups, hoursByDay, schedulesByLocation, outsidePeriod } = useMemo(() => {
    // The API also returns earlier handovers that still count towards production demand.
    const orders = admin ? [] : data.orders.filter(order => order.pickupDay >= from && order.pickupDay <= to)
    return { ...dispatchSchedule(orders, locationId, today), outsidePeriod: data.orders.length - orders.length }
  }, [admin, data.orders, from, to, locationId, today])
  const freeSite = stores.find(site => site.id === freeDestination)
  const freeProduct = productsByKey.get(freeProductKey)
  const freeGroup: Group | undefined = freeSite ? { id: 'free', locationId: freeSite.id, locationName: freeSite.name, orders: [] } : undefined
  const active = groupId === 'free' ? freeGroup : groups.get(groupId)
  const preparedOrders = active?.orders.filter(order => !order.sentAt && order.preparedAt) ?? []
  const preparedTotals = sumItems(preparedOrders.flatMap(order => order.items))
  const localAvailability = new Map(data.balances.filter(stock => stock.locationId === active?.locationId).map(stock => [stock.key, stock.quantity]))
  const preparedAlreadyDelivered = preparedOrders.some(order => order.deliveredAt)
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
    setFree({})
  }

  async function postWithRequestId(path: string, payload: object) {
    const fingerprint = JSON.stringify([path, payload])
    const requestId = requestKeys.current.get(fingerprint) ?? createRequestId()
    requestKeys.current.set(fingerprint, requestId)
    const { data: result } = await api.post<{ id: string }>(`/cozonaci/${path}`, { ...payload, requestId }, orderEditAuthorization())
    requestKeys.current.delete(fingerprint)
    return result
  }

  async function setPrepared(ids: string[], prepared: boolean) {
    await api.post('/cozonaci/prepared', { ids, prepared }, orderEditAuthorization())
    await refresh()
  }

  async function setShipped(group: Group, shipped: boolean) {
    if (group.orders.some(isLabPickup)) return
    const orders = group.orders.filter(order => Boolean(order.sentAt) !== shipped)
    const ids = orders.map(order => order.id).sort()
    if (shipped) {
      await postWithRequestId('dispatch', { ids, locationId: group.locationId, freeItems: [] })
      selectDeliveryOrders(orders, true)
    } else {
      await api.post('/cozonaci/unship', { ids }, orderEditAuthorization())
      selectDeliveryOrders(orders, false, false)
    }
    await refresh()
  }

  async function send(allocate: boolean) {
    if (!active || active.orders.some(isLabPickup)) return
    const path = allocate ? 'allocate' : 'dispatch'
    const freeItems = allocate ? [] : stockItems(products, free)
    const ids = preparedOrders.map(order => order.id).sort()
    await postWithRequestId(path, { ids, locationId: active.locationId, freeItems })
    if (!allocate && preparedOrders.length) selectDeliveryOrders(preparedOrders, true)
    setFree({})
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
    const preparationOrders = pending.length ? pending : group.orders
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
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
            <input type="checkbox" className="size-4 accent-purple-700" checked={allPrepared} disabled={busy || allShipped}
              ref={node => { if (node) node.indeterminate = somePrepared && !allPrepared }}
              onChange={() => {
                const ids = pending.filter(order => Boolean(order.preparedAt) === allPrepared).map(order => order.id)
                void action(() => setPrepared(ids, !allPrepared), undefined, group.id)
              }} />
            Pregătit
          </label>
          {!direct && <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
            <input type="checkbox" className="size-4 accent-purple-700" checked={allShipped} disabled={busy}
              ref={node => { if (node) node.indeterminate = partlyShipped }}
              onChange={() => void action(() => setShipped(group, !allShipped), undefined, group.id)} />
            Trimis
          </label>}
          {!direct && partlyShipped && <button type="button" className="min-h-11 text-sm font-semibold text-purple-800 underline" disabled={busy}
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
              <strong>{title(order.number)}</strong>
              <span className="min-w-0 break-words">{order.pickupTime || 'Fără oră'} · {order.clientName}</span>
              <CozonacItems items={order.items} />
              <ShippingStatus order={order} />
              {order.deliveredAt && !order.sentAt && <span className={`${pill} bg-amber-100 text-amber-950`}>Predată · de trimis</span>}
              {order.protocol && <span className={`${pill} bg-amber-100 text-amber-950`}>Protocol</span>}
              {!admin && order.canEdit && <Link className="inline-flex min-h-11 items-center font-semibold text-purple-800 underline"
                to={`/cozonaci?edit=${encodeURIComponent(order.id)}`}>Editează comanda</Link>}
            </div>
            {!order.sentAt && <label className="flex min-h-11 items-center gap-2 text-secondary/80">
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
          {direct && <p className="text-sm text-secondary">Confirmă predarea în „Detalii comenzi”. Stocul laboratorului se actualizează la predare.</p>}
          {preparedAlreadyDelivered && <p className="text-sm text-secondary">Cozonacii comenzilor deja predate intră la liber după expediere.</p>}
          {group.locationId !== 'lab' && preparedOrders.length > 0 && <details className="rounded-xl bg-primary/60 p-3">
            <summary className="cursor-pointer text-sm font-semibold">Adaugă cozonaci la liber în lot</summary>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {products.map(product => <label key={product.key} className="text-sm font-semibold">{product.name}
                <input className={input} type="number" min="0" step="1" value={free[product.key] ?? ''}
                  onChange={event => setFree({ ...free, [product.key]: event.target.value })} />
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

      {!admin && <details id="cozonac-dispatch" open={dispatchOpen} className={`${categoryCard} scroll-mt-4`} onToggle={event => {
        if (event.currentTarget === event.target) setDispatchOpen(event.currentTarget.open)
      }}>
        <summary className={categoryHeading}><h2 className="inline">Pregătire și expediere</h2></summary>
        <div className={`${categoryBody} space-y-4`} tabIndex={0} role="region" aria-label="Pregătire și expediere">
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
        <div role="group" aria-label="Grupare expediere" className="flex flex-wrap gap-2">
          <button type="button" className={dispatchView === 'hours' ? primary : button}
            aria-pressed={dispatchView === 'hours'} onClick={() => setDispatchView('hours')}>Pe ore</button>
          <button type="button" className={dispatchView === 'locations' ? primary : button}
            aria-pressed={dispatchView === 'locations'} onClick={() => setDispatchView('locations')}>Pe locații</button>
        </div>
        <p className="text-sm text-secondary/80">
          Pregătirea, expedierea și retragerea se fac pe loturi de cel mult {MAX_DISPATCH_ORDERS} de comenzi. Alege separat fiecare lot.
        </p>
        {outsidePeriod > 0 && <p className="text-sm text-secondary/80">
          Pentru comenzile predate din stoc în afara perioadei selectate, extinde intervalul din filtre.
        </p>}
        {!hoursByDay.length && <p className="text-secondary">Nu sunt comenzi pentru filtrele alese.</p>}
        {dispatchView === 'hours' ? <div className="space-y-5">
          {hoursByDay.map(({ day, hours }) => <section key={day} aria-label={dateLabel(day)} className="space-y-2">
            <h3 className="flex flex-wrap items-center gap-2 font-bold text-secondary">
              <time dateTime={day}>{dateLabel(day)}</time>
              {day === today && <span className={`${pill} bg-purple-100 text-purple-950`}>Astăzi</span>}
            </h3>
            {hours.map(hour => {
              const expanded = openHours.includes(hour.id)
              const contentId = `cozonac-hour-${day}-${hour.key || 'none'}`
              const statuses = new Set(hour.orders.map(stageKey))
              const quantity = count(hour.totals)
              return <div key={hour.id} className="rounded-xl border border-secondary/15 bg-white">
                <div className="flex flex-col gap-1 px-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                  <button type="button" aria-expanded={expanded} aria-controls={contentId}
                    className="flex min-h-12 min-w-0 flex-1 flex-wrap items-center gap-2 rounded-lg py-2 text-left text-purple-950"
                    onClick={() => setOpenHours(current => expanded ? current.filter(id => id !== hour.id) : [...current, hour.id])}>
                    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={`size-3 shrink-0 ${expanded ? 'rotate-90' : ''}`}><path d="m6 3 5 5-5 5" /></svg>
                    <strong className="tabular-nums">{hour.label}</strong>
                    <span className="max-w-full break-words rounded-full bg-purple-100 px-2.5 py-1 text-xs font-bold text-purple-950">{quantity} {quantity === 1 ? 'cozonac' : 'cozonaci'} · toate locațiile</span>
                    {shippingStages.filter(stage => statuses.has(stage.key)).map(stage => <span key={stage.key} className={`${pill} ${stage.color}`}>{stage.label}</span>)}
                    {hour.orders.some(order => order.deliveredAt && !order.sentAt) && <span className={`${pill} bg-amber-100 text-amber-950`}>Predate · de trimis</span>}
                    <span className="min-w-0 basis-full pl-5 text-sm font-medium text-secondary/80"><CozonacItems items={hour.totals} /></span>
                  </button>
                </div>
                <div hidden={!expanded} id={contentId} className="space-y-2 border-t border-secondary/10 p-2 sm:p-3">
                  {expanded && hour.locations.map(group => renderGroup(group, group.locationName))}
                </div>
                {feedback(hour.id)}
              </div>
            })}
          </section>)}
        </div> : <div className="space-y-5">
          {[...schedulesByLocation].sort(([, a], [, b]) => a.name.localeCompare(b.name, 'ro')).map(([id, site]) => (
            <section key={id} aria-label={site.name} className="space-y-3 rounded-xl border border-secondary/15 p-3">
              <div>
                <h3 className="font-bold text-secondary">{site.name}</h3>
                <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-secondary/80">{site.pending.length
                  ? <><span>De trimis</span><CozonacItems items={sumItems(site.pending.flatMap(order => order.items))} /></>
                  : 'Nicio expediere în așteptare'}</p>
              </div>
              {[...site.days].map(([day, shifts]) => <div key={day} className="space-y-2">
                <h4 className="text-sm font-bold text-purple-950"><time dateTime={day}>{dateLabel(day)}</time></h4>
                {shifts.map(({ group, label }) => renderGroup(group, label, true))}
              </div>)}
            </section>
          ))}
        </div>}
        {stores.length > 0 && <details className="rounded-xl border border-secondary/15 p-3">
          <summary className="cursor-pointer text-sm font-bold text-secondary">Trimite un lot doar la liber</summary>
          <div className="mt-3 space-y-3">
            <div role="group" aria-label="Cofetărie" className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {stores.map(site => {
                const activeSite = groupId === 'free' && freeDestination === site.id
                return <button key={site.id} type="button" aria-pressed={activeSite} disabled={busy}
                  className={`${activeSite ? 'btn-active' : 'btn-neumorphic text-secondary'} min-h-20 break-words rounded-2xl px-3 py-4 font-bold disabled:opacity-50`}
                  onClick={() => {
                    if (activeSite) return
                    setFreeDestination(site.id)
                    setGroupId('free')
                    setFree({})
                    setFreeProductKey('')
                  }}>{site.name}</button>
              })}
            </div>
            {groupId === 'free' && freeSite && <>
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
              <div className="flex flex-wrap items-center gap-3">
                <button className={primary} disabled={busy || !stockItems(products, free).length} onClick={() => void action(() => send(false), 'Lotul la liber a fost trimis.')}>Trimite lotul la liber</button>
                <strong className="text-sm text-secondary">Total {count(stockItems(products, free))} buc.</strong>
              </div>
              <p className="text-sm text-secondary/80">După trimitere, lotul intră automat în următoarea fișă generată pentru această cofetărie.</p>
              {feedback('free')}
            </>}
          </div>
        </details>}
        </div>
      </details>}

      <details className={categoryCard}>
        <summary className={categoryHeading}><h2 className="inline">Necesar de producție</h2></summary>
        <div className={categoryBody} tabIndex={0} role="region" aria-label="Necesar de producție">
        <div className="grid gap-3 md:grid-cols-2">
          {(['large', 'small'] as const).map(size => {
            const rows = products.filter(product => product.size === size).map(product => ({ ...product, needed: demand.get(product.key) ?? 0, stock: lab.get(product.key) ?? 0 })).filter(row => row.needed || row.stock)
            const missing = rows.reduce((total, row) => total + Math.max(0, row.needed - row.stock), 0)
            const surplus = rows.reduce((total, row) => total + Math.max(0, row.stock - row.needed), 0)
            return <div key={size} className="rounded-xl border border-secondary/15 p-3">
              <h3 className="font-bold text-secondary">Cozonaci {size === 'large' ? 'mari' : 'mici'}</h3>
              <p className="mt-1 flex flex-wrap gap-x-4 text-sm font-semibold"><span className="text-red-800">Rămas de produs {missing}</span><span className="text-emerald-800">La liber {surplus}</span></p>
              <div className="mt-2 divide-y divide-secondary/10">
                {rows.map(row => <div key={row.key} className="flex flex-wrap justify-between gap-1 py-2 text-sm"><span>{row.name} · {row.stock} în laborator · {row.needed} necesari</span><strong className={row.stock < row.needed ? 'text-red-800' : 'text-emerald-800'}>{row.stock < row.needed ? `${row.stock - row.needed} · Rămas de produs` : `${row.stock - row.needed} · La liber`}</strong></div>)}
              </div>
            </div>
          })}
        </div>
        </div>
      </details>

      <details className={categoryCard}>
        <summary className={categoryHeading}><h2 className="inline">Inventar și stoc la liber</h2></summary>
        <div className={`${categoryBody} space-y-3`} tabIndex={0} role="region" aria-label="Inventar și stoc la liber">
          <CozonacInventory admin={admin} sites={sites} products={products} balances={data.balances} refresh={refresh} />
        </div>
      </details>

      <details className={categoryCard} onToggle={event => {
        if (event.currentTarget === event.target) setReportsOpen(event.currentTarget.open)
      }}>
        <summary className={categoryHeading}><h2 className="inline">Rapoarte</h2></summary>
        <div className={`${categoryBody} space-y-4`} tabIndex={0} role="region" aria-label="Rapoarte">
          {reportsOpen && <Suspense fallback={<p role="status">Se încarcă rapoartele…</p>}>
            <CozonacReports admin={admin} from={from} to={to} sites={sites} />
          </Suspense>}
        </div>
      </details>
    </div>
  )
}
