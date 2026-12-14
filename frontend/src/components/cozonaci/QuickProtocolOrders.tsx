import { useState, type FormEvent } from 'react'
import api, { orderEditAuthorization } from '../../services/api'
import { getTodayString } from '../../utils/date'
import { cozonacError } from './cozonacApi'
import { requestId } from './schedule'
import SavedOrderNotice, { conflictingOrder, type SavedOrder } from './SavedOrderNotice'
import OrderTimeFields, { halfHourMinutes } from '../OrderTimeFields'
import type { CozonacBootstrap, CozonacMethod, CozonacOrder, CozonacProduct } from './types'

type Draft = {
  requestId: string
  method: CozonacMethod
  locationId: string
  clientName: string
  phone: string
  address: string
  pickupDay: string
  pickupTime: string
  selected: string[]
  quantities: Record<string, string>
}

const field = 'input-neumorphic mt-1 min-h-11 w-full min-w-0 rounded-xl px-3 py-2 text-base'
const secondary = 'btn-neumorphic min-h-11 rounded-xl px-4 py-2 text-sm font-bold text-secondary disabled:opacity-50'
const primary = 'btn-active min-h-11 rounded-xl px-4 py-2 text-sm font-bold disabled:opacity-50'
const pill = 'min-h-11 rounded-full border px-3 py-1.5 text-sm font-extrabold focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-700'

function emptyDraft(previous?: Draft): Draft {
  return {
    requestId: requestId(), method: previous?.method ?? 'delivery', locationId: previous?.locationId ?? 'lab',
    clientName: '', phone: '', address: '', pickupDay: '', pickupTime: 'common', selected: [], quantities: {},
  }
}

export default function QuickProtocolOrders({ data, initialDay, onClose, refresh }: {
  data: CozonacBootstrap
  initialDay: string
  onClose: () => void
  refresh: () => Promise<void>
}) {
  const [day, setDay] = useState(initialDay || getTodayString)
  const [time, setTime] = useState('')
  const [drafts, setDrafts] = useState<Draft[]>(() => [emptyDraft()])
  const [conflict, setConflict] = useState<SavedOrder>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState<CozonacOrder[]>([])
  const shops = data.locations.filter(location => location.id !== 'lab')

  function patch(id: string, change: Partial<Draft>) {
    setDrafts(current => current.map(draft => draft.requestId === id ? { ...draft, ...change } : draft))
  }

  function toggleProduct(draft: Draft, product: CozonacProduct) {
    if (draft.selected.includes(product.key)) {
      const { [product.key]: removed, ...quantities } = draft.quantities
      void removed
      patch(draft.requestId, { selected: draft.selected.filter(key => key !== product.key), quantities })
    } else {
      patch(draft.requestId, { selected: [...draft.selected, product.key], quantities: { ...draft.quantities, [product.key]: '1' } })
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (saving || conflict) return
    setError('')
    setSaved([])
    const orders = drafts.map(draft => ({
      requestId: draft.requestId, protocol: true, clientName: draft.clientName.trim(), phone: draft.phone.trim(),
      method: draft.method, locationId: draft.method === 'delivery' ? 'lab' : draft.locationId,
      address: draft.method === 'delivery' ? draft.address.trim() : null,
      pickupDay: draft.pickupDay || day, pickupTime: draft.pickupTime === 'common' ? time : draft.pickupTime,
      items: draft.selected.map(key => ({ key, quantity: Number(draft.quantities[key]) })),
    }))
    const invalidIndex = orders.findIndex(order => !order.clientName || !order.pickupDay ||
      (order.method === 'delivery' && (!order.address || !order.phone)) ||
      (order.method === 'pickup' && !shops.some(shop => shop.id === order.locationId)) ||
      !order.items.length || order.items.some(item => !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10000))
    if (invalidIndex !== -1) {
      const order = orders[invalidIndex]
      setError('Comanda ' + (invalidIndex + 1) + ': verifică numele, data, predarea și sortimentele.' +
        (order.method === 'delivery' ? ' Pentru livrare completează și adresa și telefonul.' : ' Telefonul este opțional la ridicările de protocol.'))
      return
    }
    setSaving(true)
    try {
      const { data: result } = await api.post<{ orders: CozonacOrder[] }>('/cozonaci/orders/bulk', { orders }, orderEditAuthorization(true))
      setSaved(result.orders)
      setDrafts([emptyDraft(drafts.at(-1))])
      await refresh()
    } catch (reason) {
      setConflict(conflictingOrder(reason))
      setError(cozonacError(reason, 'Comenzile nu s-au putut salva. Poți încerca din nou.'))
    } finally { setSaving(false) }
  }

  return (
    <section className="card-neumorphic space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold text-secondary">Comenzi protocol rapide</h2>
        <button type="button" className={secondary} disabled={saving} onClick={onClose}>Închide</button>
      </header>
      {saved.length > 0 && <p role="status" className="rounded-xl bg-emerald-50 p-3 font-semibold text-emerald-900">
        Comenzi salvate: {saved.map(order => '#' + order.number + 'C').join(', ')}
      </p>}
      <form className="space-y-4" onSubmit={submit}>
        <fieldset disabled={saving || !!conflict} className="space-y-3">
          <div className="grid gap-3 rounded-xl bg-primary/60 p-3 sm:grid-cols-2">
            <label className="text-sm font-bold">Data comună<input className={field} type="date" value={day} onChange={event => setDay(event.target.value)} /></label>
            <OrderTimeFields label="Ora comună" minutes={halfHourMinutes} className={field} value={time} onChange={setTime} />
          </div>
          {drafts.map((draft, index) => <fieldset key={draft.requestId} className="min-w-0 space-y-3 rounded-xl border border-secondary/20 p-3">
            <legend className="px-2 font-bold text-secondary">Comanda {index + 1}</legend>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Predare">
              <button type="button" aria-pressed={draft.method === 'delivery'} className={draft.method === 'delivery' ? primary : secondary}
                onClick={() => patch(draft.requestId, { method: 'delivery' })}>Livrare · Laborator</button>
              <button type="button" aria-pressed={draft.method === 'pickup'} className={draft.method === 'pickup' ? primary : secondary}
                onClick={() => patch(draft.requestId, { method: 'pickup', locationId: draft.locationId === 'lab' ? shops.length === 1 ? shops[0].id : '' : draft.locationId })}>Ridicare</button>
              {drafts.length > 1 && <button type="button" className="px-3 py-2 text-sm font-semibold text-red-800 underline" onClick={() => setDrafts(current => current.filter(row => row.requestId !== draft.requestId))}>Elimină rândul</button>}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-sm font-semibold">Nume client<input className={field} maxLength={150} value={draft.clientName} onChange={event => patch(draft.requestId, { clientName: event.target.value })} /></label>
              <label className="text-sm font-semibold">Telefon{draft.method === 'pickup' && ' (opțional)'}<input className={field} maxLength={120} type="tel" value={draft.phone} onChange={event => patch(draft.requestId, { phone: event.target.value })} /></label>
              {draft.method === 'delivery'
                ? <label className="text-sm font-semibold sm:col-span-2">Adresă de livrare<input className={field} maxLength={500} value={draft.address} onChange={event => patch(draft.requestId, { address: event.target.value })} /></label>
                : <label className="text-sm font-semibold sm:col-span-2">Cofetăria<select aria-label="Cofetăria" className={field} value={draft.locationId} onChange={event => patch(draft.requestId, { locationId: event.target.value })}>
                    <option value="">Alege cofetăria</option>{shops.map(shop => <option key={shop.id} value={shop.id}>{shop.name}</option>)}
                  </select></label>}
            </div>
            <details>
              <summary className="cursor-pointer text-sm font-semibold">Altă zi sau oră</summary>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <label className="text-sm">Data comenzii<input className={field} type="date" value={draft.pickupDay} onChange={event => patch(draft.requestId, { pickupDay: event.target.value })} /></label>
                <OrderTimeFields label="Ora comenzii" minutes={halfHourMinutes} useCommon className={field} value={draft.pickupTime}
                  onChange={value => patch(draft.requestId, { pickupTime: value })} />
              </div>
            </details>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Sortimente">
              {data.catalog.map(product => <button key={product.key} type="button" aria-pressed={draft.selected.includes(product.key)}
                className={pill + (draft.selected.includes(product.key) ? ' border-purple-700 bg-purple-100 text-purple-950' : ' border-purple-200 bg-white text-secondary')}
                onClick={() => toggleProduct(draft, product)}>{product.name}</button>)}
            </div>
            {draft.selected.length > 0 && <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {data.catalog.filter(product => draft.selected.includes(product.key)).map(product => <label key={product.key} className="text-sm font-semibold">{product.name} · cantitate
                <input className={field} type="number" min="1" max="10000" inputMode="numeric" value={draft.quantities[product.key] ?? ''}
                  onChange={event => patch(draft.requestId, { quantities: { ...draft.quantities, [product.key]: event.target.value } })} />
              </label>)}
            </div>}
          </fieldset>)}
          <button type="button" className={secondary} disabled={drafts.length >= 100} onClick={() => {
            setSaved([]); setDrafts(current => [...current, emptyDraft(current.at(-1))])
          }}>Adaugă încă o comandă</button>
        </fieldset>
        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 font-semibold text-red-900">{error}</p>}
        {conflict && <SavedOrderNotice order={conflict.savedOrder} onKeep={() => {
          const remaining = drafts.filter((_, index) => index + 1 !== conflict.row)
          setDrafts(remaining.length ? remaining : [emptyDraft(drafts.at(-1))])
          setSaved([conflict.savedOrder])
          setConflict(undefined)
          setError('')
          void refresh()
        }} />}
        <button type="submit" className={primary} disabled={saving || !!conflict}>{saving ? 'Se salvează…' : drafts.length === 1 ? 'Salvează comanda protocol' : 'Salvează cele ' + drafts.length + ' comenzi protocol'}</button>
      </form>
    </section>
  )
}
