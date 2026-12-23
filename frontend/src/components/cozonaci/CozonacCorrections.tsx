import { useId, useRef, useState, type ReactNode } from 'react'
import api, { orderEditAuthorization } from '../../services/api'
import { button, primary, timestamp } from './adminStyles'
import { changeHandover, cozonacError, useLabHandover, usePagedHistory } from './cozonacApi'
import { isLabPickup } from './schedule'
import CozonacItems from './CozonacItems'
import type { CozonacItem, CozonacOrder, CozonacBootstrap } from './types'

type Refresh = () => Promise<void>
const signed = (amount: number) => amount > 0 ? '+' + amount : String(amount)

export function HandoverButton({ order, disabled, onClick, describedBy }: {
  order: CozonacOrder; disabled: boolean; onClick: () => void; describedBy?: string
}) {
  return <button type="button" disabled={disabled} onClick={onClick} aria-describedby={describedBy}
    className={`min-h-11 rounded-xl px-3 py-2 text-sm font-bold disabled:opacity-50 ${order.deliveredAt
      ? 'border border-purple-200 bg-purple-50 text-purple-900 hover:bg-purple-100' : 'btn-active'}`}>
    {order.deliveredAt ? 'Anulează predarea' : 'Predă'}
  </button>
}

export function LabOrderActions({ order, disabled, describedBy, refresh }: {
  order: CozonacOrder; disabled: boolean; describedBy: string; refresh: Refresh
}) {
  const handover = useLabHandover()
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const direct = isLabPickup(order)
  const details = <><p>#{order.number}C · {order.locationName}</p><CozonacItems items={order.items} /></>
  async function submit() {
    setWorking(true)
    setError('')
    try { await handover([order]) }
    catch (reason) { setError(cozonacError(reason, 'Predarea nu a fost confirmată. Verifică starea comenzii.')) }
    finally { await refresh(); setWorking(false) }
  }
  return <>
    {!order.deliveredAt && (!order.sentAt || direct) && <HandoverButton order={order} describedBy={describedBy}
      disabled={disabled || working} onClick={() => void submit()} />}
    {order.deliveredAt && <ConfirmCorrection label="Anulează predarea" disabled={disabled}
      run={() => changeHandover(order, refresh)}>
      {details}
      <p>{!order.sentAt && order.method === 'pickup'
        ? 'Produsele revin în stocul ' + order.locationName + '.'
        : 'Stocul rămâne neschimbat.'}</p>
    </ConfirmCorrection>}
    {order.sentAt && <ConfirmCorrection label="Retrage trimiterea" disabled={disabled} run={async () => {
      await api.post('/cozonaci/unship', {
        ids: [order.id], dispatchId: order.dispatchId, deliveredAt: order.deliveredAt,
      }, orderEditAuthorization())
      await refresh()
    }}>
      {details}
      <p>{order.sentFrom === 'lab'
        ? 'Produsele revin în laborator.' + (order.deliveredAt && order.method === 'pickup'
          ? ' Stocul liber din ' + order.locationName + ' scade cu aceleași cantități.' : '')
        : order.deliveredAt ? 'Stocul rămâne neschimbat.' : 'Produsele revin în stocul ' + order.locationName + '.'}</p>
    </ConfirmCorrection>}
    {order.deliveredAt && !order.sentAt && !direct && <ConfirmCorrection
      label={order.method === 'pickup' ? 'Reaprovizionează locația' : 'Înregistrează expedierea'}
      disabled={disabled} run={async () => { await handover([order]); await refresh() }}>
      {details}
      <p>Comanda a fost deja predată. Produsele se scad din laborator
        {order.method === 'pickup' && ' și intră în stocul liber din ' + order.locationName}.</p>
    </ConfirmCorrection>}
    {error && <p role="alert" className="text-sm font-bold text-red-800">{error}</p>}
  </>
}

export function ConfirmCorrection({ label, children, run, disabled }: {
  label: string; children: ReactNode; run: () => Promise<void>; disabled?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function confirm() {
    if (busy) return
    setBusy(true)
    try {
      await run()
      ref.current?.close()
    } catch (reason) {
      setError(cozonacError(reason, 'Modificarea nu a fost confirmată. Verifică istoricul.'))
    } finally { setBusy(false) }
  }
  return <>
    <button type="button" className="min-h-11 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-bold text-red-900 disabled:opacity-50"
      disabled={disabled || busy} onClick={() => { setError(''); ref.current?.showModal() }}>{label}</button>
    <dialog ref={ref} aria-labelledby={heading} onCancel={event => { if (busy) event.preventDefault() }}
      className="modal-panel m-auto w-[calc(100%-2rem)] max-w-md space-y-4 rounded-2xl bg-white p-5 text-left text-secondary backdrop:bg-black/50">
      <h3 id={heading} className="text-xl font-bold">{label}</h3>
      <div className="space-y-2 text-base">{children}</div>
      {error && <p role="alert" className="text-red-800">{error}</p>}
      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" disabled={busy} className={button} onClick={() => ref.current?.close()}>Înapoi</button>
        {!error && <button type="button" disabled={busy} className={primary} onClick={confirm}>{busy ? 'Se aplică…' : 'Confirmă'}</button>}
      </div>
    </dialog>
  </>
}

type CancelOrder = Pick<CozonacOrder, 'id' | 'number' | 'clientName' | 'items' | 'updatedAt' | 'cancelledAt' | 'deliveredAt' | 'sentAt'>
export function CancelOrderButton({ order, onCancel }: { order: CancelOrder; onCancel: (at: string) => Promise<void> }) {
  if (order.cancelledAt) return null
  if (order.deliveredAt || order.sentAt) return <p className="text-sm text-secondary/80">
    Pentru a anula comanda, {order.deliveredAt && 'anulează predarea'}{order.deliveredAt && order.sentAt && ', apoi '}
    {order.sentAt && 'retrage trimiterea în „Pregătire și expediere”'}.
  </p>
  return <ConfirmCorrection key={order.updatedAt} label="Anulează comanda" run={async () => {
    const { data } = await api.post('/cozonaci/orders/' + encodeURIComponent(order.id) + '/cancel',
      { updatedAt: order.updatedAt }, orderEditAuthorization())
    await onCancel(data.cancelledAt)
  }}>
    <p>#{order.number}C · {order.clientName}</p>
    <CozonacItems items={order.items} />
    <p>Aceste cantități se scad din totalul comandat. Stocul rămâne neschimbat.</p>
  </ConfirmCorrection>
}

export function StockDifference({ item, difference }: { item: CozonacItem; difference: number }) {
  return <span className="[overflow-wrap:anywhere]"><strong>{item.name}</strong> · {item.quantity - difference} → {item.quantity} · diferență <strong>{signed(difference)}</strong></span>
}

export function StockAlerts({ data, refresh }: { data: CozonacBootstrap; refresh: Refresh }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (data.role !== 'LABORATORY' || !data.stockAlerts?.length) return null
  async function close(id: string) {
    setBusy(true)
    setError('')
    try {
      await api.post('/cozonaci/stock-alerts/' + encodeURIComponent(id) + '/close', {}, orderEditAuthorization())
      await refresh()
    } catch (reason) { setError(cozonacError(reason, 'Atenționarea nu a putut fi închisă.')) }
    finally { setBusy(false) }
  }
  return <section className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950">
    <h2 className="text-lg font-bold">Diferențe de stoc la liber</h2>
    {data.stockAlerts.map(alert => <div key={alert.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-200 py-2">
      <div><p>{data.locations.find(site => site.id === alert.locationId)?.name ?? alert.locationId} · <StockDifference item={alert.items[0]} difference={alert.difference} /></p>
        <p className="text-sm">{timestamp.format(new Date(alert.createdAt))}</p></div>
      <button type="button" className={button} disabled={busy} onClick={() => void close(alert.id)}>Închide atenționarea</button>
    </div>)}
    {error && <p role="alert">{error}</p>}
  </section>
}

const titles = { sales: 'Istoric vânzări la liber', lots: 'Istoric loturi la liber', counts: 'Istoric ajustări de stoc' }
type HistoryProps = { type: keyof typeof titles; refresh: Refresh }
type Row = {
  id: string; createdAt: string; items: CozonacItem[]; locationName?: string; actorName?: string; actor?: string
  difference?: number; remaining?: CozonacItem[]; correctedAt?: string; correctedBy?: string; cancelledAt?: string
}

function HistoryRows({ type, refresh }: HistoryProps) {
  const { rows, next, loading, load, error } = usePagedHistory<Row>('free-history', type, false)
  const lot = type === 'lots'
  return <div className="divide-y divide-secondary/15 text-sm">
    {rows.map(row => {
      const items = lot ? row.items : row.remaining ?? []
      const cancelled = row.cancelledAt || (row.remaining && !items.length && row.correctedAt)
      return <article key={row.id} className="space-y-2 py-3">
        <p className="font-semibold">{[row.locationName, row.actorName ?? row.actor, timestamp.format(new Date(row.createdAt))].filter(Boolean).join(' · ')}</p>
        {type === 'counts' ? <StockDifference item={row.items[0]} difference={row.difference!} /> : <>
          <CozonacItems items={row.items} />
          {cancelled ? <p className="font-bold text-red-800">{lot ? 'Lot anulat' : 'Vânzare anulată'} · {timestamp.format(new Date(cancelled))} {row.correctedBy}</p> : <>
            {row.correctedAt && <p>Rămase după corecție · <CozonacItems items={items} /></p>}
            <div><ConfirmCorrection label={lot ? 'Anulează lotul' : 'Anulează vânzarea'} run={async () => {
              const id = encodeURIComponent(row.id)
              try {
                await api.post('/cozonaci/' + (lot ? 'dispatch/' + id + '/cancel-free' : 'sales/' + id + '/cancel'), { items }, orderEditAuthorization())
              } finally { await Promise.all([load(), refresh()]) }
            }}>
              <p>{timestamp.format(new Date(row.createdAt))}</p>
              {items.map(item => <p key={item.key} className="[overflow-wrap:anywhere]"><strong>{item.name}</strong> · {lot
                ? 'Laborator +' + item.quantity + ' · ' + row.locationName + ' −' + item.quantity
                : 'Stoc la liber +' + item.quantity}</p>)}
              {lot && <p>Comenzile din același transport rămân expediate.</p>}
            </ConfirmCorrection></div>
          </>}
        </>}
      </article>
    })}
    {error && <p role="alert" className="text-red-800">{error}</p>}
    {loading && <p role="status">Se încarcă istoricul…</p>}
    {!loading && !rows.length && !error && <p>Nu sunt înregistrări.</p>}
    {(next || error) && <button type="button" className={button} disabled={loading} onClick={() => void load(next ?? undefined)}>{error ? 'Reîncearcă' : 'Arată mai multe'}</button>}
  </div>
}

export function FreeHistory({ type, refresh, version }: HistoryProps & { version: string }) {
  const [open, setOpen] = useState(false)
  return <details className="rounded-xl border border-secondary/15 bg-white px-3" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className={(type === 'lots' ? '' : 'cozonac-heading ') + 'min-h-11 cursor-pointer py-3 font-bold'}>{titles[type]}</summary>
    {open && <HistoryRows key={version} type={type} refresh={refresh} />}
  </details>
}
