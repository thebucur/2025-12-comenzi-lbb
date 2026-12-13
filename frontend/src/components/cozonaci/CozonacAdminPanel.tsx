import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import axios from 'axios'
import api, { orderEditAuthorization } from '../../services/api'
import type { CozonacAdminPanelProps, CozonacItem, CozonacMovement, CozonacOrder, CozonacProduct } from './types'
import { cozonacHourLabel, cozonacOrderHour, groupCozonacSchedule } from './schedule'
import { formatBucharestDate, getTodayString } from '../../utils/date'

const button = 'btn-neumorphic rounded-xl px-4 py-2.5 text-sm font-bold text-secondary disabled:opacity-50'
const primary = 'btn-active rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-50'
const input = 'input-neumorphic w-full rounded-xl px-3 py-2 text-secondary'
const categoryCard = 'card-neumorphic w-full p-3 sm:p-5'
const categoryHeading = 'min-h-12 cursor-pointer rounded-lg py-3 text-lg leading-6 font-bold text-secondary focus-visible:outline focus-visible:outline-purple-700'
const categoryBody = 'h-[min(32rem,65dvh)] overflow-auto border-t border-secondary/10 px-1 py-3 focus-visible:outline focus-visible:outline-purple-700'
const timestamp = new Intl.DateTimeFormat('ro-RO', { timeZone: 'Europe/Bucharest', dateStyle: 'long', timeStyle: 'short' })
const auth = () => orderEditAuthorization(true)
const formatItems = (items: CozonacItem[]) => items.map(item => `${item.quantity} × ${item.name}`).join(' · ')
const normalizeProductName = (name: string) => name.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/gu, ' ')
const count = (items: CozonacItem[]) => items.reduce((total, item) => total + item.quantity, 0)
const title = (number: number) => `#${number}C`
const dateLabel = (day: string) => formatBucharestDate(`${day}T12:00:00`, { day: 'numeric', month: 'long', year: 'numeric' })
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

function sumItems(items: CozonacItem[]) {
  const grouped = new Map<string, CozonacItem>()
  for (const item of items) grouped.set(item.key, { ...item, quantity: (grouped.get(item.key)?.quantity ?? 0) + item.quantity })
  return [...grouped.values()]
}

function InventoryHistory({ locationId, updatedAt }: { locationId: string; updatedAt?: string }) {
  const [history, setHistory] = useState<{ movements: CozonacMovement[]; next: string | null }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [openingId, setOpeningId] = useState<string>()
  const fetchPage = useCallback((after?: string, signal?: AbortSignal) => api.get<{ movements: CozonacMovement[]; next: string | null }>('/cozonaci/inventory-history', {
    ...auth(), params: { locationId, after }, signal,
  }), [locationId])

  useEffect(() => {
    const controller = new AbortController()
    void fetchPage(undefined, controller.signal).then(({ data: result }) => {
      if (!controller.signal.aborted) { setHistory(result); setError('') }
    }).catch(() => { if (!controller.signal.aborted) setError('Istoricul nu s-a putut încărca.') })
    return () => controller.abort()
  }, [fetchPage, updatedAt])

  async function older() {
    if (!history?.next) return
    setBusy(true)
    try {
      const { data: result } = await fetchPage(history.next)
      setHistory(current => ({ movements: [...(current?.movements ?? []), ...result.movements], next: result.next }))
      setError('')
    } catch { setError('Pagina următoare nu s-a putut încărca.') }
    finally { setBusy(false) }
  }

  async function inventoryPdf(movement: CozonacMovement, preview: boolean) {
    const viewer = preview ? window.open('', '_blank') : null
    if (viewer) viewer.opener = null
    setOpeningId(movement.id)
    setError('')
    try {
      const { data: file, headers } = await api.get<Blob>(`/cozonaci/reports/inventory/${encodeURIComponent(movement.id)}`, {
        ...auth(), responseType: 'blob',
      })
      const filename = /filename="([^"]+)"/i.exec(String(headers['content-disposition'] ?? ''))?.[1] ?? 'istoric-inventar.pdf'
      const url = URL.createObjectURL(file)
      if (viewer && !viewer.closed) {
        viewer.location.replace(url)
      } else {
        downloadPdf(url, filename)
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 120_000)
    } catch {
      viewer?.close()
      setError('Documentul de inventar nu s-a putut deschide. Încearcă din nou.')
    } finally { setOpeningId(undefined) }
  }

  const last = history?.movements[0]
  return <>
    {last && <p className="text-sm text-secondary">Ultima salvare {timestamp.format(new Date(last.createdAt))}</p>}
    <details>
      <summary className="cursor-pointer py-2 font-semibold text-secondary">Istoric inventar</summary>
      {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
      {history && !last && <p className="text-sm">Nicio actualizare înregistrată.</p>}
      {last && <ul className="divide-y divide-secondary/10 text-sm">
        {history.movements.map(movement => (
          <li key={movement.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div>
              <time dateTime={movement.createdAt} className="block font-bold">{timestamp.format(new Date(movement.createdAt))}</time>
              <span>{movement.kind === 'set' ? 'Stoc fizic' : 'Producție adăugată'}</span>
            </div>
            <div className="flex gap-2">
              <button type="button" className={button} disabled={Boolean(openingId)}
                onClick={() => void inventoryPdf(movement, true)}>Vezi PDF</button>
              <button type="button" className={button} disabled={Boolean(openingId)}
                onClick={() => void inventoryPdf(movement, false)}>Descarcă PDF</button>
            </div>
          </li>
        ))}
      </ul>}
      {history?.next && <button className={`${button} mt-2`} disabled={busy} onClick={() => void older()}>Arată salvări mai vechi</button>}
    </details>
  </>
}

async function openPdf(path: string, payload?: object) {
  const config = { ...auth(), responseType: 'blob' as const }
  const { data } = payload ? await api.post<Blob>(path, payload, config) : await api.get<Blob>(path, config)
  const url = URL.createObjectURL(data)
  const key = path.split('/').at(-1)?.slice(0, 8)
  const filename = path.includes('summary') ? 'sumar-cozonaci.pdf'
    : path.includes('/hour/') ? `raport-interval-cozonaci-${key}.pdf` : `fisa-livrare-${key}.pdf`
  downloadPdf(url, filename)
  window.setTimeout(() => URL.revokeObjectURL(url), 120_000)
}

function downloadPdf(url: string, filename: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
}

type Group = { id: string; locationId: string; locationName: string; orders: CozonacOrder[] }
type LocationSchedule = {
  name: string
  days: Map<string, { group: Group; label: string }[]>
  pending: CozonacOrder[]
}

export default function CozonacAdminPanel({ data, refresh, from, to, locationId }: CozonacAdminPanelProps) {
  const { hash } = useLocation()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [groupFeedback, setGroupFeedback] = useState<{ id: string; error: string }>()
  const [groupId, setGroupId] = useState('')
  const [free, setFree] = useState<Record<string, string>>({})
  const [freeDestination, setFreeDestination] = useState('')
  const [freeProductKey, setFreeProductKey] = useState('')
  const [stockLocation, setStockLocation] = useState('lab')
  const [stockAction, setStockAction] = useState<'set' | 'produce'>('set')
  const [adjustments, setAdjustments] = useState<Record<string, string>>({})
  const [customStock, setCustomStock] = useState<{ name: string; size: CozonacProduct['size']; quantity: string }>()
  const [printLocations, setPrintLocations] = useState<string[]>([])
  const [printHours, setPrintHours] = useState<string[]>([])
  const [reportFrom, setReportFrom] = useState<string>()
  const [reportTo, setReportTo] = useState<string>()
  const [reportArchive, setReportArchive] = useState<'shipment' | 'hour-report'>('shipment')
  const [reportLimit, setReportLimit] = useState(6)
  const [openHours, setOpenHours] = useState<string[]>([])
  const [dispatchView, setDispatchView] = useState<'hours' | 'locations'>('hours')
  const [deliverySelection, setDeliverySelection] = useState<Record<string, string>>({})
  const [removedDeliveryIds, setRemovedDeliveryIds] = useState<Set<string>>(() => new Set())
  const [generatedSheets, setGeneratedSheets] = useState<{ id: string; locationId: string }[]>([])
  const [dispatchOpen, setDispatchOpen] = useState(hash === '#cozonac-dispatch')
  const [includeOrders, setIncludeOrders] = useState(true)
  const [includeTotals, setIncludeTotals] = useState(true)
  const requestKeys = useRef(new Map<string, string>())

  useEffect(() => {
    if (hash === '#cozonac-dispatch') setDispatchOpen(true)
  }, [hash])

  const sites = [{ id: 'lab', name: 'Laborator' }, ...data.locations.filter(site => site.id !== 'lab')]
  const stores = sites.filter(site => site.id !== 'lab')
  const productsByKey = new Map<string, CozonacProduct>()
  for (const entry of [...data.catalog, ...data.orders.flatMap(order => order.items), ...data.balances]) productsByKey.set(entry.key, entry)
  const products = [...productsByKey.values()]
  const remaining = data.orders.filter(order => !order.sentAt)
  const demand = new Map(sumItems(remaining.flatMap(order => order.items)).map(item => [item.key, item.quantity]))
  const lab = new Map(data.balances.filter(stock => stock.locationId === 'lab').map(stock => [stock.key, stock.quantity]))
  const deficits = data.balances.filter(stock => stock.quantity < 0 && stock.locationId !== 'lab')
  const today = getTodayString()
  const itemsByHour = new Map<string, CozonacItem[]>()
  for (const order of data.orders) {
    const key = `${order.pickupDay}/${cozonacOrderHour(order.pickupTime)}`
    const items = itemsByHour.get(key) ?? []
    items.push(...order.items)
    itemsByHour.set(key, items)
  }
  const days = groupCozonacSchedule(data.orders.filter(order => !locationId || order.locationId === locationId), undefined, today)
  const groups = new Map<string, Group>()
  const hoursByDay = days.map(({ day, hours }) => ({
    day, hours: hours.map(hour => {
      const id = `${day}/${hour.key}`
      const locations = new Map<string, Group>()
      for (const order of hour.orders) {
        const groupId = `${id}/${order.locationId}`
        const group = locations.get(order.locationId) ?? { id: groupId, locationId: order.locationId, locationName: order.locationName, orders: [] }
        group.orders.push(order)
        locations.set(order.locationId, group)
        groups.set(groupId, group)
      }
      return { ...hour, id, totals: sumItems(itemsByHour.get(id) ?? []),
        locations: [...locations.values()].sort((a, b) => a.locationName.localeCompare(b.locationName, 'ro')) }
    }),
  }))
  const schedulesByLocation = new Map<string, LocationSchedule>()
  for (const { day, hours } of hoursByDay) {
    for (const hour of hours) {
      for (const group of hour.locations) {
        const schedule: LocationSchedule = schedulesByLocation.get(group.locationId) ?? { name: group.locationName, days: new Map(), pending: [] }
        const shifts = schedule.days.get(day) ?? []
        shifts.push({ group, label: hour.label })
        schedule.days.set(day, shifts)
        schedule.pending.push(...group.orders.filter(order => !order.sentAt))
        schedulesByLocation.set(group.locationId, schedule)
      }
    }
  }
  const freeSite = stores.find(site => site.id === freeDestination)
  const freeProduct = productsByKey.get(freeProductKey)
  const freeGroup: Group | undefined = freeSite ? { id: 'free', locationId: freeSite.id, locationName: freeSite.name, orders: [] } : undefined
  const active = groupId === 'free' ? freeGroup : groups.get(groupId)
  const preparedOrders = active?.orders.filter(order => !order.sentAt && order.preparedAt) ?? []
  const preparedTotals = sumItems(preparedOrders.flatMap(order => order.items))
  const localAvailability = new Map(data.balances.filter(stock => stock.locationId === active?.locationId).map(stock => [stock.key, stock.quantity]))
  const preparedAlreadyDelivered = preparedOrders.some(order => order.deliveredAt)
  const canAllocate = Boolean(active && active.locationId !== 'lab' && preparedOrders.length && !preparedAlreadyDelivered && preparedTotals.every(item => (localAvailability.get(item.key) ?? 0) >= item.quantity))
  const currentStock = data.balances.filter(stock => stock.locationId === stockLocation)
  const currentHistory = data.movements.filter(movement => movement.locationId === stockLocation)
  const lastInventorySave = currentHistory.find(movement => movement.kind === 'set' || movement.kind === 'produce')

  const toItems = (values: Record<string, string>, allowZero = false) => products.flatMap(product => {
    const raw = values[product.key]
    const quantity = Number(raw)
    return raw !== undefined && raw.trim() && Number.isInteger(quantity) && (allowZero ? quantity >= 0 : quantity > 0)
      ? [{ ...product, quantity }] : []
  })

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
  const inventoryItems = toItems(adjustments, stockAction === 'set')
  const deliverySheets = data.dispatches.filter(batch => batch.snapshot.type === 'delivery-sheet')
  const individualShipments = data.dispatches.filter(batch => batch.snapshot.type === 'shipment')
  const archive = reportArchive === 'shipment' ? deliverySheets : data.dispatches.filter(batch => batch.snapshot.type === 'hour-report')
  const attachedFreeLots = new Set(deliverySheets.flatMap(batch => batch.snapshot.freeShipmentIds ?? []))
  const deliveryGroups = new Map<string, string[]>()
  for (const [id, location] of Object.entries(deliverySelection)) {
    const orders = deliveryGroups.get(location) ?? []
    orders.push(id)
    deliveryGroups.set(location, orders)
  }
  const pendingFreeLots = individualShipments.filter(batch => batch.snapshot.freeItems.length > 0 && !attachedFreeLots.has(batch.id))
  if (!deliveryGroups.size) {
    for (const batch of pendingFreeLots) deliveryGroups.set(batch.locationId, [])
  }
  const freeLotsForDelivery = pendingFreeLots.filter(batch => deliveryGroups.has(batch.locationId)).length
  const deliveryCount = Object.keys(deliverySelection).length
  const summaryFrom = reportFrom ?? from
  const summaryTo = reportTo ?? to
  const invalidSummaryRange = Boolean(summaryFrom && summaryTo && summaryFrom > summaryTo)

  function chooseArchive(next: typeof reportArchive) {
    setReportArchive(next)
    setReportLimit(6)
  }

  async function generateDeliverySheet() {
    const created: typeof generatedSheets = []
    const failures: string[] = []
    for (const [locationId, ids] of deliveryGroups) {
      try {
        const { id } = await postWithRequestId('reports/delivery', { locationId, ids: [...ids].sort() })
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
      try { await openPdf(`/cozonaci/reports/delivery/${created[0].id}`) }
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
    const requestId = requestKeys.current.get(fingerprint) ?? crypto.randomUUID()
    requestKeys.current.set(fingerprint, requestId)
    const { data: result } = await api.post<{ id: string }>(`/cozonaci/${path}`, { ...payload, requestId }, auth())
    requestKeys.current.delete(fingerprint)
    return result
  }

  async function setPrepared(ids: string[], prepared: boolean) {
    await api.post('/cozonaci/prepared', { ids, prepared }, auth())
    await refresh()
  }

  async function setShipped(group: Group, shipped: boolean) {
    const orders = group.orders.filter(order => Boolean(order.sentAt) !== shipped)
    const ids = orders.map(order => order.id).sort()
    if (shipped) {
      await postWithRequestId('dispatch', { ids, locationId: group.locationId, freeItems: [] })
      selectDeliveryOrders(orders, true)
    } else {
      await api.post('/cozonaci/unship', { ids }, auth())
      selectDeliveryOrders(orders, false, false)
    }
    await refresh()
  }

  async function send(allocate: boolean) {
    if (!active) return
    const path = allocate ? 'allocate' : 'dispatch'
    const freeItems = allocate ? [] : toItems(free)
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

    return <div key={group.id} role="group" aria-label={`Expediere ${label}`} className="space-y-2 rounded-xl border border-secondary/15 bg-white px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <button type="button" className="min-h-11 flex-1 text-left text-sm font-bold text-secondary" aria-expanded={expanded}
          aria-controls={detailsId} onClick={() => chooseGroup(group)}>
          {label}
          <span className="ml-2 font-normal">{formatItems(contents)}</span>
          {byLocation && <span className="ml-2 text-xs text-secondary/80">{pending.length ? 'De trimis' : 'Toate trimise'}</span>}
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
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
            <input type="checkbox" className="size-4 accent-purple-700" checked={allShipped} disabled={busy}
              ref={node => { if (node) node.indeterminate = partlyShipped }}
              onChange={() => void action(() => setShipped(group, !allShipped), undefined, group.id)} />
            Trimis
          </label>
          {partlyShipped && <button type="button" className="min-h-11 text-sm font-semibold text-purple-800 underline" disabled={busy}
            onClick={() => void action(() => setShipped(group, false), undefined, group.id)}>Retrage trimiterea</button>}
        </div>
      </div>
      {deliverySelectionButton(group.orders)}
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
              <span className="min-w-0 break-words">{order.pickupTime || 'Fără oră'} · {order.clientName} · {formatItems(order.items)}</span>
              <ShippingStatus order={order} />
              {order.deliveredAt && !order.sentAt && <span className={`${pill} bg-amber-100 text-amber-950`}>Predată · de trimis</span>}
              {order.protocol && <span className={`${pill} bg-amber-100 text-amber-950`}>Protocol</span>}
            </div>
            {!order.sentAt && <label className="flex min-h-11 items-center gap-2 text-secondary/80">
              <input type="checkbox" className="size-4 accent-purple-700" disabled={busy} checked={Boolean(order.preparedAt)}
                onChange={event => {
                  const prepared = event.target.checked
                  void action(() => setPrepared([order.id], prepared), undefined, group.id)
                }} />
              Pregătit
            </label>}
            {canAddToDelivery(order) && (
              <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
                    <input type="checkbox" className="size-4 accent-purple-700"
                      checked={Boolean(deliverySelection[order.id])}
                      disabled={busy}
                      onChange={event => selectDeliveryOrders([order], event.target.checked)} />
                    Adaugă în fișa de livrare
              </label>
            )}
          </div>)}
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
          {pending.length > 0 && <div className="flex flex-wrap gap-2">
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

      <details id="cozonac-dispatch" open={dispatchOpen} className={`${categoryCard} scroll-mt-4`} onToggle={event => {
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
          </p>}
          {feedback('delivery')}
          {generatedSheets.length > 0 && <ul className="flex flex-wrap gap-2">
            {generatedSheets.map(sheet => <li key={sheet.id}>
              <button type="button" className={button} disabled={busy} onClick={() => void action(
                () => openPdf(`/cozonaci/reports/delivery/${sheet.id}`), undefined, 'delivery',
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
                    <span className="basis-full break-words pl-5 text-sm font-medium text-secondary/80">{formatItems(hour.totals)}</span>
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
                <p className="text-sm text-secondary/80">{site.pending.length
                  ? `De trimis · ${formatItems(sumItems(site.pending.flatMap(order => order.items)))}`
                  : 'Toate comenzile au fost trimise'}</p>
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
                <button className={primary} disabled={busy || !toItems(free).length} onClick={() => void action(() => send(false), 'Lotul la liber a fost trimis.')}>Trimite lotul la liber</button>
                <strong className="text-sm text-secondary">Total {count(toItems(free))} buc.</strong>
              </div>
              <p className="text-sm text-secondary/80">După trimitere, lotul intră automat în următoarea fișă generată pentru această cofetărie.</p>
              {feedback('free')}
            </>}
          </div>
        </details>}
        </div>
      </details>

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
        <details>
          <summary className="cursor-pointer py-2 font-semibold text-secondary">Stocul la liber din cofetării</summary>
          <ul className="space-y-2 py-2 text-sm">
            {sites.filter(site => site.id !== 'lab').map(site => {
              const rows = data.balances.filter(stock => stock.locationId === site.id && stock.quantity !== 0)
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
        <button type="button" className={primary} disabled={busy || (customStock ? !customItem : !inventoryItems.length)} onClick={() => void action(async () => {
          const items = customItem ? [...inventoryItems, customItem] : inventoryItems
          await api.post('/cozonaci/stock', { locationId: stockLocation, kind: stockAction, items }, auth())
          setAdjustments({})
          setCustomStock(undefined)
          await refresh()
        }, 'Inventarul a fost actualizat.')}>Actualizează inventarul</button>
        <InventoryHistory key={stockLocation} locationId={stockLocation} updatedAt={lastInventorySave?.createdAt} />
        </div>
      </details>

      <details className={categoryCard}>
        <summary className={categoryHeading}><h2 className="inline">Rapoarte</h2></summary>
        <div className={`${categoryBody} space-y-4`} tabIndex={0} role="region" aria-label="Rapoarte">
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-bold">Perioada sumarului</legend>
          <label className="block min-w-0 text-sm font-semibold">De la
            <input type="date" className={`${input} mt-1 min-h-11 min-w-0`} value={summaryFrom}
              onChange={event => setReportFrom(event.target.value)} />
          </label>
          <label className="block min-w-0 text-sm font-semibold">Până la
            <input type="date" className={`${input} mt-1 min-h-11 min-w-0`} value={summaryTo}
              onChange={event => setReportTo(event.target.value)} />
          </label>
        </fieldset>
        {invalidSummaryRange && <p role="alert" className="text-sm text-red-800">Data de început trebuie să fie înaintea datei de sfârșit.</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-secondary">{summaryFrom ? dateLabel(summaryFrom) : 'Oricând'} – {summaryTo ? dateLabel(summaryTo) : 'oricând'}</p>
          <button type="button" className={primary} disabled={busy || invalidSummaryRange || (!includeOrders && !includeTotals)}
            onClick={() => void action(() => openPdf('/cozonaci/reports/summary', {
              from: summaryFrom, to: summaryTo, locationIds: printLocations, hours: printHours.map(hour => hour ? Number(hour) : null),
              includeOrders, includeTotals,
            }), undefined, 'reports')}>Descarcă sumarul PDF</button>
        </div>
        <details className="rounded-xl border border-secondary/15 p-3">
          <summary className="cursor-pointer font-semibold">Filtre pentru sumar</summary>
          <div className="mt-3 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <fieldset className="rounded-xl border border-secondary/15 p-3 text-sm"><legend className="px-2 font-bold">Locații</legend>
            {sites.map(site => <label key={site.id} className="flex gap-2 py-1"><input type="checkbox" checked={printLocations.includes(site.id)} onChange={event => setPrintLocations(event.target.checked ? [...printLocations, site.id] : printLocations.filter(id => id !== site.id))} />{site.name}</label>)}
          </fieldset>
          <fieldset className="rounded-xl border border-secondary/15 p-3 text-sm"><legend className="px-2 font-bold">Intervale</legend>
            {[...new Set(data.orders.map(order => cozonacOrderHour(order.pickupTime)))].sort((a, b) => (a || '24').localeCompare(b || '24')).map(hour => <label key={hour} className="flex gap-2 py-1"><input type="checkbox" checked={printHours.includes(hour)} onChange={event => setPrintHours(event.target.checked ? [...printHours, hour] : printHours.filter(value => value !== hour))} />{cozonacHourLabel(hour)}</label>)}
          </fieldset>
        </div>
        <p className="text-sm text-secondary">Selecția goală include toate locațiile sau toate intervalele.</p>
        <div className="flex flex-wrap gap-4 text-sm font-semibold"><label><input type="checkbox" checked={includeOrders} onChange={event => setIncludeOrders(event.target.checked)} /> Lista comenzilor</label><label><input type="checkbox" checked={includeTotals} onChange={event => setIncludeTotals(event.target.checked)} /> Totaluri pe sortiment</label></div>
          </div>
        </details>
        {feedback('reports')}
        <div className="flex flex-wrap gap-2 border-t border-secondary/10 pt-3" role="group" aria-label="Tipul documentului">
          <button type="button" className={reportArchive === 'shipment' ? primary : button}
            aria-pressed={reportArchive === 'shipment'} onClick={() => chooseArchive('shipment')}>Fișe de livrare</button>
          <button type="button" className={reportArchive === 'hour-report' ? primary : button}
            aria-pressed={reportArchive === 'hour-report'} onClick={() => chooseArchive('hour-report')}>Rapoarte pe ore</button>
        </div>
        <div className="space-y-2">
          {!archive.length && <p className="text-sm text-secondary/80">{reportArchive === 'shipment' ? 'Nu sunt loturi expediate.' : 'Nu sunt rapoarte pe ore.'}</p>}
          {archive.slice(0, reportLimit).map(batch => {
            const hourReport = batch.snapshot.type === 'hour-report'
            const firstOrder = batch.snapshot.orders[0]
            const label = hourReport && firstOrder
              ? `${dateLabel(firstOrder.pickupDay)} · ${cozonacHourLabel(cozonacOrderHour(firstOrder.pickupTime))}`
              : batch.locationName
            return <div key={batch.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-secondary/10 pb-2 text-sm">
              <span>{label} · {timestamp.format(new Date(batch.createdAt))}</span>
              <button type="button" className={button} disabled={busy}
                onClick={() => void action(() => openPdf(`/cozonaci/reports/${hourReport ? 'hour' : 'delivery'}/${batch.id}`), undefined, 'reports')}>
                {hourReport ? 'Descarcă raportul' : 'Descarcă fișa'}
              </button>
            </div>
          })}
          {reportLimit < archive.length && <button type="button" className={button} onClick={() => setReportLimit(limit => limit + 6)}>Arată mai multe</button>}
        </div>
        {reportArchive === 'shipment' && individualShipments.length > 0 && <details className="border-t border-secondary/10 pt-2">
          <summary className="cursor-pointer text-sm font-semibold">Rapoarte de lot individuale</summary>
          <ul className="divide-y divide-secondary/10 text-sm">
            {individualShipments.map(batch => <li key={batch.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>{batch.locationName} · {timestamp.format(new Date(batch.createdAt))}</span>
              <button type="button" className={button} disabled={busy}
                onClick={() => void action(() => openPdf(`/cozonaci/reports/dispatch/${batch.id}`), undefined, 'reports')}>Descarcă raportul lotului</button>
            </li>)}
          </ul>
        </details>}
        </div>
      </details>
    </div>
  )
}
