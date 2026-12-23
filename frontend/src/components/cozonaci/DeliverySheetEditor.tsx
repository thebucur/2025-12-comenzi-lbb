import { useMemo, useRef, useState } from 'react'
import { isAxiosError } from 'axios'
import api, { orderEditAuthorization } from '../../services/api'
import { currentUser } from '../../services/session'
import { button, input, primary } from './adminStyles'
import { cozonacError, openPdf } from './cozonacApi'
import { changeSheetItem, freeSheet, manualProduct, readSheet, type SheetDraft } from './deliverySheet'
import { requestId } from './schedule'
import type { CozonacItem, CozonacLocation, CozonacProduct, CozonacSize, FreeShipment } from './types'

type Props = {
  stores: CozonacLocation[]
  products: CozonacProduct[]
  lots: FreeShipment[]
  refresh: () => Promise<void>
}

const field = input + ' min-h-11 min-w-0 max-w-full text-base'
const step = 'min-h-11 min-w-11 rounded-xl border border-purple-200 bg-purple-50 text-lg font-bold text-purple-900 disabled:opacity-40'
const basePath = '/cozonaci/reports/delivery'

function ProductRow({ products, item, save, cancel }: {
  products: CozonacProduct[]
  item?: CozonacItem
  save: (product: CozonacProduct, quantity: number) => void
  cancel: () => void
}) {
  const [key, setKey] = useState(item?.key.startsWith('custom:') ? 'manual' : item?.key ?? '')
  const [name, setName] = useState(item?.name ?? '')
  const [size, setSize] = useState<CozonacSize>(item?.size ?? 'large')
  const [quantity, setQuantity] = useState(String(item?.quantity ?? 1))
  const amount = Number(quantity)
  const options = item && !products.some(p => p.key === item.key) ? [...products, item] : products
  const product = key === 'manual' ? manualProduct(name, size, products) : options.find(option => option.key === key)
  const valid = product?.name && Number.isInteger(amount) && amount >= 1 && amount <= 10000
  return <form className="space-y-3 rounded-xl border border-purple-200 bg-purple-50 p-3" onSubmit={event => {
    event.preventDefault()
    if (valid && product) save(product, amount)
  }}>
    <label className="block text-sm font-bold">Sortiment
      <select className={field} value={key} onChange={event => setKey(event.target.value)} autoFocus required>
        <option value="">Alege sortimentul</option>
        {options.map(p => <option key={p.key} value={p.key}>{p.name} · {p.size === 'large' ? 'mare' : 'mic'}</option>)}
        <option value="manual">Alt sortiment (manual)</option>
      </select>
    </label>
    {key === 'manual' && <>
      <label className="block text-sm font-bold">Denumire sortiment
        <input className={field} required maxLength={100} value={name} onChange={event => setName(event.target.value)} />
      </label>
      <label className="block text-sm font-bold">Mărime
        <select className={field} value={size} onChange={event => setSize(event.target.value as CozonacSize)}>
          <option value="large">Mare</option><option value="small">Mic</option>
        </select>
      </label>
    </>}
    <div className="flex items-end gap-2">
      <button type="button" className={step} disabled={amount <= 1} aria-label="Scade cantitatea"
        onClick={() => setQuantity(String(amount - 1))}>−</button>
      <label className="min-w-0 max-w-32 text-center text-sm font-bold">Cantitate
        <input className={field + ' text-center'} type="number" inputMode="numeric" min="1" max="10000" required
          value={quantity} onChange={event => setQuantity(event.target.value)} />
      </label>
      <button type="button" className={step} disabled={amount >= 10000} aria-label="Crește cantitatea"
        onClick={() => setQuantity(String(amount + 1))}>+</button>
    </div>
    <div className="flex flex-wrap gap-2">
      <button type="submit" className={primary} disabled={!valid}>{item ? 'Salvează rândul' : 'Adaugă'}</button>
      <button type="button" className={button} onClick={cancel}>Renunță</button>
    </div>
  </form>
}

type EditedRow = { index: number; draft: SheetDraft }

function Sheet({ site, products, lots, refresh, busy, setBusy, editedRow, setEditing }: Omit<Props, 'stores'> & {
  site: CozonacLocation; busy: boolean; setBusy: (value: boolean) => void
  editedRow?: EditedRow; setEditing: (row?: EditedRow) => void
}) {
  const storageKey = 'cozonaci:free-sheet:v1:' + JSON.stringify([currentUser()?.id, site.id])
  const initial = useMemo(() => freeSheet(lots.filter(lot => lot.locationId === site.id)), [lots, site.id])
  const [local, setLocal] = useState<{ draft?: SheetDraft; failed?: boolean }>(() => {
    try { return { draft: readSheet(storageKey) } } catch { return { failed: true } }
  })
  const [error, setError] = useState('')
  const [savedId, setSavedId] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const editing = editedRow?.index
  const draft = editedRow?.draft ?? local.draft ?? initial
  const { freeItems: rows, freeShipmentIds } = draft
  const changed = JSON.stringify(initial.freeShipmentIds) !== JSON.stringify(freeShipmentIds)
  const total = rows.reduce((sum, item) => sum + item.quantity, 0)
  const disabled = busy || !rows.length || changed || editing !== undefined

  function startEditing(index: number) {
    // Keep the row stable if the polling request returns a different set of shipments.
    setEditing({ index, draft })
    setError('')
  }

  function persist(next?: SheetDraft) {
    try {
      if (next) localStorage.setItem(storageKey, JSON.stringify(next))
      else localStorage.removeItem(storageKey)
      setLocal({ draft: next })
    } catch { setLocal({ draft: next, failed: true }) }
  }

  function update(items: CozonacItem[]) {
    if (items.some(item => item.quantity > 10000)) {
      setError('Cantitatea cumulată pentru un sortiment nu poate depăși 10.000 de bucăți.')
      return
    }
    persist({ ...initial, freeItems: items, requestId: requestId() })
    setError('')
    setEditing(undefined)
  }

  async function submit(preview: boolean) {
    if (disabled) return
    const viewer = preview ? window.open('', '_blank') : null
    if (viewer) viewer.opener = null
    setBusy(true)
    setError('')
    const payload = { locationId: site.id, ...draft }
    try {
      if (preview) {
        const { data } = await api.post<Blob>(basePath + '/preview', payload, { ...orderEditAuthorization(), responseType: 'blob' })
        if (data.type !== 'application/pdf') throw new Error()
        const url = URL.createObjectURL(data)
        if (viewer && !viewer.closed) viewer.location.replace(url)
        else window.location.assign(url)
        window.setTimeout(() => URL.revokeObjectURL(url), 120000)
      } else {
        // Keep the same request ID if the response is lost, including after reload.
        persist(draft)
        const { data } = await api.post<{ id: string }>(basePath, payload, orderEditAuthorization())
        setSavedId(data.id)
        persist()
        await refresh()
      }
    } catch (reason) {
      viewer?.close()
      setError(cozonacError(reason, preview ? 'Nu am putut deschide ciorna PDF.' : 'Generarea nu a fost confirmată. Reîncearcă aceeași fișă.'))
      if (isAxiosError(reason) && reason.response?.status === 409) await refresh()
    } finally { setBusy(false) }
  }

  function editRow(index: number) {
    return <ProductRow products={products} item={rows[index]} cancel={() => { setEditing(undefined); setError('') }}
      save={(product, quantity) => update(changeSheetItem(rows, index, product, quantity))} />
  }

  return <div className="space-y-3">
    {savedId && <div role="status" className="rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-950">
      Fișa pentru {site.name} a fost generată.
      <button type="button" className="block min-h-11 underline" onClick={() => void openPdf(basePath + '/' + savedId, false)
        .catch(() => setError('Fișa este salvată. Încearcă din nou descărcarea din Rapoarte.'))}>Descarcă fișa</button>
    </div>}
    {local.failed && <p role="alert">Ciorna nu se poate salva în acest browser.</p>}
    {changed && <div role="alert" className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
      <strong>Loturile pentru {site.name} s-au schimbat.</strong>
      <p>Acum în loturi: {initial.freeItems.map(item => item.quantity + ' × ' + item.name).join(', ') || 'niciun produs'}.</p>
      <button type="button" className={button} onClick={() => { persist(); setEditing(undefined); setError('') }}>Reia din loturile actuale</button>
      <button type="button" className={button} onClick={() => {
        if (editedRow) setEditing({ ...editedRow, draft: { ...initial, freeItems: rows } })
        else update(rows)
      }}>Păstrează lista mea</button>
    </div>}
    <fieldset disabled={busy || changed} className="min-w-0 space-y-2">
      {rows.map((item, index) => <div key={item.key} className="border-b border-secondary/10 pb-2">
        {editing === index ? editRow(index) : <>
          <div className="flex items-baseline justify-between gap-2">
            <strong className="min-w-0 [overflow-wrap:anywhere]">{item.name} <span className="text-xs font-normal">{item.size === 'large' ? 'mare' : 'mic'}</span></strong>
            <strong className="shrink-0 text-lg tabular-nums">{item.quantity} buc.</strong>
          </div>
          <div className="flex flex-wrap gap-x-5 text-sm font-semibold">
            <button type="button" className="min-h-11 text-purple-900 underline" disabled={editing !== undefined}
              aria-label={'Editează ' + item.name} onClick={() => startEditing(index)}>Editează</button>
            <button type="button" className="min-h-11 text-red-900" disabled={editing !== undefined}
              aria-label={'Elimină ' + item.name} onClick={() => update(rows.filter((_, i) => i !== index))}>Elimină</button>
          </div>
        </>}
      </div>)}
      {editing === rows.length && editRow(editing)}
      {editing === undefined && <button type="button" className={button} disabled={rows.length >= 100}
        onClick={() => startEditing(rows.length)}>+ Adaugă produs</button>}
    </fieldset>
    <div className="flex flex-wrap justify-between gap-1 font-bold"><span>Total · {site.name}</span><span>{total} buc.</span></div>
    {local.draft && !local.failed && editing === undefined && <p className="text-xs text-secondary/80">Ciornă salvată pe acest dispozitiv.</p>}
    {error && <p role="alert" className="text-sm font-bold text-red-800">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={button} disabled={disabled} onClick={() => void submit(true)}>Vezi PDF</button>
      <button type="button" className={primary} disabled={disabled} onClick={() => dialog.current?.showModal()}>Generează fișa</button>
    </div>
    <dialog ref={dialog} aria-label="Confirmă fișa de livrare" className="modal-panel m-auto w-[calc(100%-2rem)] max-w-md space-y-3 rounded-2xl bg-white p-5 text-secondary backdrop:bg-black/50">
      <h3 className="text-xl font-bold">{site.name} · {total} buc.</h3>
      <p>Fișa va fi salvată în Rapoarte. Stocul rămâne neschimbat.</p>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={button} onClick={() => dialog.current?.close()}>Înapoi</button>
        <button type="button" className={primary} disabled={disabled}
          onClick={() => { dialog.current?.close(); void submit(false) }}>Confirmă generarea</button>
      </div>
    </dialog>
  </div>
}

export default function DeliverySheetEditor({ stores, ...props }: Props) {
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<EditedRow>()
  const site = stores.find(store => store.id === selected)
  if (!stores.length) return null
  return <details className="rounded-xl border border-secondary/15 bg-white px-3">
    <summary className="cursor-pointer py-3 font-bold">Fișă de livrare · Marfă la liber</summary>
    <div className="space-y-3 pb-3">
      <p className="text-sm">Loturile fără fișă completează lista inițială. Modificările afectează doar documentul. Stocul se transferă la expediere.</p>
      <label className="block text-sm font-bold">Destinație
        <select className={field} value={selected} disabled={busy || editing !== undefined} onChange={event => setSelected(event.target.value)}>
          <option value="">Alege cofetăria</option>
          {stores.map(store => {
            const count = props.lots.filter(lot => lot.locationId === store.id).length
            return <option key={store.id} value={store.id}>{store.name}{count ? ' · ' + count + (count === 1 ? ' lot' : ' loturi') : ''}</option>
          })}
        </select>
      </label>
      {site && (props.lots.some(lot => lot.locationId === site.id && !Array.isArray(lot.items))
        ? <p role="alert">Nu sunt disponibile produsele din loturi. Reîncarcă datele.</p>
        : <Sheet key={site.id} site={site} {...props} busy={busy} setBusy={setBusy} editedRow={editing} setEditing={setEditing} />)}
    </div>
  </details>
}
