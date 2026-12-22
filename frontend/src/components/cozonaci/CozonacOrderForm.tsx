import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { cozonacError } from './cozonacApi'
import ProtocolBadge from './ProtocolBadge'
import { requestId as createRequestId } from './schedule'
import SavedOrderNotice, { conflictingOrder, type SavedOrder } from './SavedOrderNotice'
import api, { orderEditAuthorization } from '../../services/api'
import { getTodayString } from '../../utils/date'
import { isValidPhoneDigits } from '../../utils/phone'
import OrderTimeFields, { halfHourMinutes, normalizeOrderTime } from '../OrderTimeFields'
import { OrderMethodCards, OrderPickupCards } from '../OrderReceivingCards'
import type { CozonacBootstrap, CozonacCake, CozonacMethod, CozonacOrder, EditableCozonacOrder } from './types'

type Props = {
  data: CozonacBootstrap
  cake?: CozonacCake
  onCancel: () => void
  onSaved: (order: CozonacOrder) => void
}

const fieldClass = 'input-neumorphic mt-1 min-h-11 w-full min-w-0 max-w-full text-base'
const secondaryButton = 'min-h-11 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-secondary hover:bg-purple-100 disabled:opacity-50'
const labLocationId = 'lab'

function cakeFields(cake: CozonacCake, data: CozonacBootstrap) {
  const matchedLocation = data.locations.find(location =>
    location.id === cake.location || location.name.localeCompare(cake.location?.trim() ?? '', 'ro', { sensitivity: 'base' }) === 0,
  )
  const method: CozonacMethod = cake.deliveryMethod === 'livrare' ? 'delivery' : 'pickup'
  const cakeTime = normalizeOrderTime(cake.pickupTime)
  return {
    clientName: cake.clientName,
    phone: cake.phoneNumber ?? '',
    pickupTime: halfHourMinutes.includes(cakeTime.slice(3)) ? cakeTime : '',
    locationId: matchedLocation?.id ?? data.ownLocationId ?? '',
    method,
    address: method === 'delivery' ? cake.address ?? '' : '',
  }
}

export function CozonacOrderEditor({ id, ...props }: Props & { id: string }) {
  const [order, setOrder] = useState<EditableCozonacOrder>()
  const [error, setError] = useState('')
  useEffect(() => {
    const request = new AbortController()
    void api.get<EditableCozonacOrder>(`/cozonaci/orders/${encodeURIComponent(id)}/edit`, {
      ...orderEditAuthorization(), signal: request.signal,
    }).then(({ data }) => {
      if (!request.signal.aborted) setOrder(data)
    }).catch(reason => {
      if (!request.signal.aborted) setError(cozonacError(reason, 'Nu am putut încărca această comandă.'))
    })
    return () => request.abort()
  }, [id])
  if (order) return <CozonacOrderForm {...props} editing={order} />
  return <section className="space-y-3">
    {error ? <p role="alert" className="text-red-800">{error}</p> : <p role="status">Se încarcă comanda…</p>}
    <button type="button" className={secondaryButton} onClick={props.onCancel}>Anulează</button>
  </section>
}

export default function CozonacOrderForm({ data, cake, editing, onCancel, onSaved }: Props & { editing?: EditableCozonacOrder }) {
  const laboratory = data.role === 'LABORATORY'
  const locked = !!(editing?.sentAt || editing?.dispatchId || editing?.deliveredAt || editing?.printedAt)
  const [draft, setDraft] = useState(() => ({
    locationId: editing?.locationId ?? data.ownLocationId ?? '',
    method: editing?.method ?? (laboratory ? 'delivery' : 'pickup') as CozonacMethod,
    address: editing?.address ?? '',
    clientName: editing?.clientName ?? '',
    phone: editing?.phone ?? '',
    pickupDay: editing?.pickupDay ?? '',
    pickupTime: editing?.pickupTime ?? '',
    notes: editing?.notes ?? '',
    staffName: editing?.staffName ?? '',
    advance: editing?.advance?.toString() ?? '',
    ...(cake ? cakeFields(cake, data) : {}),
  }))
  const [requestId] = useState(createRequestId)
  const [conflict, setConflict] = useState<SavedOrder>()
  const [protocol, setProtocol] = useState(editing?.protocol ?? false)
  const [manualStaff, setManualStaff] = useState(!!editing?.staffName && !data.staffNames?.includes(editing.staffName))
  const isSameDay = draft.pickupDay === getTodayString()
  const phoneOptional = protocol && draft.method === 'pickup'
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    Object.fromEntries((editing?.items ?? []).map(item => [item.key, String(item.quantity)])))
  const [activeProductKey, setActiveProductKey] = useState('')
  const quantityPanel = useRef<HTMLDivElement>(null)
  const activeProduct = data.catalog.find(product => product.key === activeProductKey)
  const activeQuantity = Number(quantities[activeProductKey] || 0)
  const pickupLocations = data.locations
  const products = [...data.catalog]
  const fisticIndex = products.findIndex(product => product.key === 'fistic')
  const sugarFreeIndex = products.findIndex(product => product.key === 'fara-zahar')
  if (fisticIndex >= 0 && sugarFreeIndex >= 0) {
    const fistic = products[fisticIndex]
    products[fisticIndex] = products[sugarFreeIndex]
    products[sugarFreeIndex] = fistic
  }
  const [customProducts, setCustomProducts] = useState(() => (editing?.items ?? [])
    .filter(item => !data.catalog.some(product => product.key === item.key))
    .map(({ name, size, quantity }, id) => ({ id, name, size, quantity: String(quantity) })))
  const customId = useRef(customProducts.length)
  const [linked, setLinked] = useState<Pick<CozonacCake, 'id' | 'orderNumber'> | null>(
    editing?.cakeOrderId && editing.cakeOrderNumber != null
      ? { id: editing.cakeOrderId, orderNumber: editing.cakeOrderNumber } : cake ?? null)
  const [matches, setMatches] = useState<CozonacCake[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const searchController = useRef<AbortController | null>(null)
  const title = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    title.current?.focus()
    return () => searchController.current?.abort()
  }, [])

  useEffect(() => {
    if (!activeProductKey) return
    quantityPanel.current?.scrollIntoView({ block: 'nearest' })
  }, [activeProductKey])

  function setQuantity(value: string) {
    setQuantities(current => ({ ...current, [activeProductKey]: value }))
  }

  function stepQuantity(delta: number) {
    setQuantities(current => {
      const quantity = Number(current[activeProductKey] || 0)
      return { ...current, [activeProductKey]: String(Math.min(10000, Math.max(0, quantity + delta))) }
    })
  }

  function setField<Key extends keyof typeof draft>(key: Key, value: (typeof draft)[Key]) {
    if (key === 'clientName' || key === 'phone') {
      searchController.current?.abort()
      setSearching(false)
      setSearchError('')
      setMatches(null)
    }
    setDraft(current => ({ ...current, [key]: value }))
  }

  const searchCakes = useCallback(async (phone: string, name: string, automatic = false) => {
    if (!phone && !name) {
      setSearchError('Completează numele sau telefonul clientului pentru a căuta comanda de tort.')
      return
    }
    const controller = new AbortController()
    searchController.current?.abort()
    searchController.current = controller
    setSearchError('')
    setMatches(null)
    setSearching(true)
    try {
      const { data: results } = await api.get<CozonacCake[]>('/cozonaci/cakes', {
        ...orderEditAuthorization(),
        params: { phone: phone || undefined, name: name || undefined },
        signal: controller.signal,
      })
      if (!controller.signal.aborted) setMatches(automatic && !results.length ? null : results)
    } catch (reason) {
      if (!controller.signal.aborted && !automatic) setSearchError(cozonacError(reason, 'Nu am putut căuta comenzile de tort. Încearcă din nou.'))
    } finally {
      if (!controller.signal.aborted) setSearching(false)
    }
  }, [])

  useEffect(() => {
    if (editing || linked || !isValidPhoneDigits(draft.phone)) return
    const timer = window.setTimeout(() => { void searchCakes(draft.phone.trim(), '', true) }, 450)
    return () => window.clearTimeout(timer)
  }, [draft.phone, editing, linked, searchCakes])

  function linkCake(value: CozonacCake) {
    setLinked(value)
    setMatches(null)
    if (!editing) setDraft(current => ({ ...current, ...cakeFields(value, data) }))
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (saving || conflict) return
    setError('')
    const catalogItems = data.catalog.flatMap(({ key }) => {
      const quantity = Number(quantities[key] ?? 0)
      return quantity > 0 ? [{ key, quantity }] : []
    })
    const manualItems = customProducts.map(({ name, size, quantity }) => ({ name: name.trim(), size, quantity: Number(quantity) }))
    const items = [...catalogItems, ...manualItems]
    if (!items.length) {
      setError('Adaugă cel puțin un cozonac la comandă.')
      return
    }
    if (manualItems.some(item => !item.name) || items.some(item => !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10000)) {
      setError('Verifică numele sortimentelor și cantitățile, între 1 și 10000.')
      return
    }
    if (!draft.clientName.trim() || (draft.method === 'delivery' && !draft.address.trim())) {
      setError(draft.method === 'delivery' ? 'Completează datele clientului și adresa de livrare.' : 'Completează numele clientului.')
      return
    }
    if (!phoneOptional && !draft.phone.trim()) {
      setError('Completează telefonul.')
      return
    }
    if (draft.method === 'pickup' && draft.locationId !== editing?.locationId && !pickupLocations.some(location => location.id === draft.locationId)) {
      setError('Alege locația pentru ridicare.')
      return
    }
    setSaving(true)
    try {
      const payload = {
        ...draft,
        locationId: draft.method === 'delivery' ? labLocationId : draft.locationId,
        clientName: draft.clientName.trim(),
        phone: draft.phone.trim(),
        address: draft.method === 'delivery' ? draft.address.trim() : null,
        notes: draft.notes.trim(),
        staffName: draft.staffName.trim() || null,
        advance: draft.advance === '' ? null : Number(draft.advance),
        ...(laboratory ? { protocol } : {}),
        cakeOrderId: linked?.id ?? null,
        items,
      }
      const { data: order } = editing
        ? await api.patch<CozonacOrder>(`/cozonaci/orders/${encodeURIComponent(editing.id)}`,
          { ...payload, updatedAt: editing.updatedAt }, orderEditAuthorization())
        : await api.post<CozonacOrder>('/cozonaci/orders', { ...payload, requestId }, orderEditAuthorization())
      onSaved(order)
    } catch (reason) {
      setConflict(conflictingOrder(reason))
      setError(cozonacError(reason, 'Nu am putut salva comanda. Încearcă din nou.'))
    } finally {
      setSaving(false)
    }
  }

  function customField(id: number, patch: Partial<Pick<(typeof customProducts)[number], 'name' | 'quantity'>>) {
    setCustomProducts(current => current.map(product => product.id === id ? { ...product, ...patch } : product))
  }

  return (
    <section className="mx-auto max-w-6xl">
      <h2 ref={title} tabIndex={-1} className="mb-8 text-center text-3xl font-bold text-gradient focus:outline-none sm:mb-12 sm:text-4xl">
        {editing ? `Editează comanda #${editing.number}C` : 'Comandă nouă de cozonaci'}
      </h2>
      <form className="space-y-6 sm:space-y-8" onSubmit={submit}>
        {locked ? <p className="rounded-xl bg-amber-100 p-3 text-sm text-amber-950">Comanda a fost expediată sau predată. Produsele și datele de predare sunt blocate.</p>
          : editing?.preparedAt && <p className="rounded-xl bg-amber-100 p-3 text-sm text-amber-950">Dacă schimbi produsele, metoda, locația, data sau ora, comanda trebuie marcată din nou ca pregătită.</p>}
        <fieldset disabled={saving || !!conflict} className="min-w-0 space-y-6 sm:space-y-8">
          <fieldset disabled={locked} className="min-w-0 space-y-6 sm:space-y-8 disabled:opacity-70">
            <OrderMethodCards value={draft.method} onChange={method => setField('method', method)} />

            {draft.method === 'pickup' ? (
              <OrderPickupCards locations={pickupLocations} value={draft.locationId} onChange={location => setField('locationId', location)}>
                {pickupLocations.length === 0 && <p className="mt-4 text-sm text-secondary/80">Nu sunt locații disponibile pentru ridicare.</p>}
              </OrderPickupCards>
            ) : (
              <div className="card-neumorphic">
                <label className="mb-6 block text-xl font-bold text-secondary" htmlFor="cozonac-address"><span aria-hidden="true">📍 </span>Adresa de livrare</label>
                <textarea id="cozonac-address" required maxLength={500} className={`${fieldClass} min-h-[120px]`} rows={4}
                  autoComplete="street-address" value={draft.address} onChange={event => setField('address', event.target.value)} />
              </div>
            )}
          </fieldset>
          <fieldset className="card-neumorphic min-w-0" aria-label="Preluată de">
            <h3 className="mb-6 text-xl font-bold text-secondary"><span aria-hidden="true">👤 </span>Preluată de</h3>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              {(data.staffNames ?? []).map(name => (
                <button key={name} type="button" aria-pressed={!manualStaff && draft.staffName === name}
                  className={`min-w-0 break-words rounded-2xl p-6 font-bold ${!manualStaff && draft.staffName === name ? 'btn-active scale-105' : 'btn-neumorphic'}`}
                  onClick={() => {
                    setManualStaff(false)
                    setField('staffName', draft.staffName === name && !manualStaff ? '' : name)
                  }}>{name}</button>
              ))}
              <button type="button" aria-pressed={manualStaff} className={`rounded-2xl p-6 font-bold ${manualStaff ? 'btn-active scale-105' : 'btn-neumorphic'}`}
                onClick={() => { setManualStaff(!manualStaff); setField('staffName', '') }}>Alt nume</button>
            </div>
            {manualStaff && <label className="mt-4 block font-semibold">Numele persoanei
              <input className={fieldClass} maxLength={100} value={draft.staffName} onChange={event => setField('staffName', event.target.value)} />
            </label>}
          </fieldset>

          <section aria-label="Detalii client" className="card-neumorphic space-y-6">
            <h3 className="text-xl font-bold text-secondary"><span aria-hidden="true">ℹ️ </span>Detalii client {!laboratory && protocol && <ProtocolBadge />}</h3>
            <label className="block font-bold">Numele clientului
              <input required maxLength={150} className={fieldClass} autoComplete="name" value={draft.clientName} onChange={event => setField('clientName', event.target.value)} />
            </label>
            <label className="block font-bold">Telefon{phoneOptional && ' (opțional)'}
              <input required={!phoneOptional} maxLength={120} className={fieldClass} type="tel" autoComplete="tel" value={draft.phone} onChange={event => setField('phone', event.target.value)} />
            </label>

            <div className="rounded-xl bg-purple-50 p-3">
              {linked ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="break-words text-sm font-bold text-purple-900">Tort asociat #{linked.orderNumber}</p>
                  <button type="button" className={secondaryButton} onClick={() => setLinked(null)}>Elimină asocierea</button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-secondary">Asociere opțională cu o comandă de tort</p>
                  <button type="button" className={secondaryButton} onClick={() => void searchCakes(draft.phone.trim(), draft.clientName.trim())} disabled={searching}>
                    {searching ? 'Se caută…' : 'Caută comanda de tort'}
                  </button>
                </div>
              )}
              {searchError && <p className="mt-2 text-sm text-red-800" role="alert">{searchError}</p>}
              {matches && (
                matches.length ? (
                  <ul className="mt-2 divide-y divide-purple-200">
                    {matches.map(result => (
                      <li key={result.id}>
                        <button type="button" className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 px-1 py-2 text-left text-sm hover:bg-purple-100" onClick={() => linkCake(result)}>
                          <span className="min-w-0 break-words"><strong>Tort #{result.orderNumber}</strong> · {result.clientName}</span>
                          <span className="tabular-nums">{[result.pickupDate?.slice(0, 10), result.pickupTime?.slice(0, 5)].filter(Boolean).join(' · ')}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : <p className="mt-2 text-sm" role="status">Nu există comenzi de tort pentru datele introduse.</p>
              )}
            </div>

            <fieldset disabled={locked} className="grid min-w-0 gap-4 sm:grid-cols-2 disabled:opacity-70">
              <label className="min-w-0 font-bold">Data predării
                <input required type="date" className={fieldClass} value={draft.pickupDay}
                  aria-describedby={isSameDay ? 'cozonac-same-day-warning' : undefined}
                  onChange={event => setField('pickupDay', event.target.value)} />
              </label>
              <OrderTimeFields label="Ora predării" className={fieldClass} minutes={halfHourMinutes} value={draft.pickupTime}
                onChange={value => setField('pickupTime', value)} />
              {isSameDay && <p id="cozonac-same-day-warning" role="status"
                className="rounded-xl bg-amber-100 px-3 py-2 text-sm font-semibold text-amber-950 sm:col-span-2">
                Comanda este pentru astăzi. Verifică disponibilitatea în laborator.
              </p>}
            </fieldset>
            <label className="block font-bold"><span aria-hidden="true">💰 </span>Avans (opțional)
              <input type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.00 RON" className={fieldClass}
                value={draft.advance} onChange={event => setField('advance', event.target.value)} />
            </label>
            {laboratory && (
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-purple-50 px-3 text-sm font-bold text-purple-900">
                <input type="checkbox" className="h-5 w-5 accent-purple-700" checked={protocol} onChange={event => setProtocol(event.target.checked)} />
                Protocol
              </label>
            )}
          </section>

          <fieldset disabled={locked} className="card-neumorphic min-w-0 disabled:opacity-70" aria-label="Sortimente">
            <h3 className="mb-6 text-xl font-bold text-secondary">Sortimente</h3>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
              {products.map(product => {
                const quantity = Number(quantities[product.key] || 0)
                const selected = activeProductKey === product.key
                return <button key={product.key} type="button" aria-pressed={selected}
                  className={`min-w-0 break-words rounded-2xl p-4 text-sm font-semibold transition-all duration-300 ${selected ? 'btn-active scale-105' : 'btn-neumorphic hover:scale-102'}`}
                  onClick={() => setActiveProductKey(product.key)}>
                  {product.name}
                  {quantity > 0 && <span className="ml-1 inline-block rounded-full bg-purple-100 px-2 py-0.5 text-xs text-purple-950">{quantity} buc.</span>}
                </button>
              })}
            </div>
            {activeProduct && <div ref={quantityPanel} className="mt-4 space-y-3 rounded-2xl bg-purple-50 p-3 sm:p-4"
              role="group" aria-labelledby="cozonac-quantity-label">
              <h3 id="cozonac-quantity-label" className="font-bold text-secondary">Număr de bucăți · {activeProduct.name}</h3>
              <div className="grid max-w-lg grid-cols-5 gap-2 sm:gap-4">
                {[1, 2, 3, 4, 5].map(quantity => <button key={quantity} type="button" aria-label={`${quantity} ${quantity === 1 ? 'bucată' : 'bucăți'}`}
                  aria-pressed={activeQuantity === quantity}
                  className={`min-h-11 rounded-full font-bold sm:px-7 sm:py-4 ${activeQuantity === quantity ? 'btn-active' : 'btn-neumorphic'}`}
                  onClick={() => setQuantity(String(quantity))}>{quantity}</button>)}
              </div>
              <div className="flex max-w-md items-center gap-2">
                <button type="button" aria-label="Scade o bucată" disabled={activeQuantity <= 0}
                  className={`${secondaryButton} shrink-0 text-lg`} onClick={() => stepQuantity(-1)}>−</button>
                <input type="number" inputMode="numeric" min="0" max="10000" step="1" aria-label={`Cantitate ${activeProduct.name}`}
                  className="input-neumorphic min-h-11 min-w-0 flex-1 text-center text-base font-bold tabular-nums" placeholder="0"
                  value={quantities[activeProduct.key] ?? ''} onChange={event => {
                    if (/^\d{0,5}$/.test(event.target.value)) setQuantity(event.target.value)
                  }} />
                <button type="button" aria-label="Adaugă o bucată" disabled={activeQuantity >= 10000}
                  className={`${secondaryButton} shrink-0 text-lg`} onClick={() => stepQuantity(1)}>+</button>
              </div>
            </div>}
            {customProducts.map((product, index) => (
              <div key={product.id} className="mt-3 grid items-end gap-2 rounded-xl bg-purple-50 p-3 sm:grid-cols-[minmax(0,2fr)_6rem_auto]">
                <label className="min-w-0 text-sm font-semibold">Sortiment manual
                  <input required maxLength={100} className={fieldClass} value={product.name} onChange={event => customField(product.id, { name: event.target.value })} />
                </label>
                <label className="min-w-0 text-sm font-semibold">Cantitate
                  <input required type="number" inputMode="numeric" min="1" max="10000" step="1" className={fieldClass} value={product.quantity} onChange={event => customField(product.id, { quantity: event.target.value })} />
                </label>
                <button type="button" className={secondaryButton} aria-label={`Elimină sortimentul manual ${index + 1}`} onClick={() => setCustomProducts(current => current.filter(item => item.id !== product.id))}>Elimină</button>
              </div>
            ))}
            <button type="button" className={`${secondaryButton} mt-3`} disabled={customProducts.length + data.catalog.length >= 100} onClick={() => {
              const id = customId.current++
              setCustomProducts(current => [...current, { id, name: '', size: 'large', quantity: '1' }])
            }}>Adaugă sortiment manual</button>
          </fieldset>
          <section className="card-neumorphic">
            <label className="block text-xl font-bold text-secondary">Observații (opțional)
              <textarea className={fieldClass} rows={2} maxLength={2000} value={draft.notes} onChange={event => setField('notes', event.target.value)} />
            </label>
          </section>
        </fieldset>
        {error && <p className="text-sm font-semibold text-red-800" role="alert">{error}</p>}
        {conflict && <SavedOrderNotice order={conflict.savedOrder} onKeep={() => onSaved(conflict.savedOrder)} />}
        <div className="cozonac-order-actions flex flex-wrap justify-between gap-3">
          <button type="button" className="btn-neumorphic rounded-2xl px-6 py-3 font-bold text-secondary md:px-8 md:py-4 md:text-lg" disabled={saving} onClick={onCancel}>Anulează</button>
          <button type="submit" className="btn-active rounded-2xl px-6 py-3 font-bold disabled:opacity-50 md:px-8 md:py-4 md:text-lg" disabled={saving || !!conflict}>{saving ? 'Se salvează…' : editing ? 'Salvează modificările' : 'Salvează comanda'}</button>
        </div>
      </form>
    </section>
  )
}
