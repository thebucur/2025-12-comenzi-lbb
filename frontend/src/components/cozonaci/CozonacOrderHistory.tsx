import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import api, { orderEditAuthorization } from '../../services/api'
import { formatBucharestDate } from '../../utils/date'
import type { CozonacOrder } from './types'
import CozonacPrint from './CozonacPrint'
import { CancelOrderButton } from './CozonacCorrections'
import CozonacItems from './CozonacItems'
import ProtocolBadge from './ProtocolBadge'

type HistoryOrder = Pick<CozonacOrder, 'id' | 'number' | 'clientName' | 'pickupDay' | 'pickupTime' | 'method' |
  'address' | 'locationName' | 'items' | 'cakeOrderNumber' | 'notes' | 'protocol' | 'deliveredAt' | 'sentAt' | 'preparedAt' | 'updatedAt' | 'cancelledAt'>
type History = { orders: HistoryOrder[]; next: number | null }

async function loadHistory(before?: number, signal?: AbortSignal) {
  const { data } = await api.get<History>('/cozonaci/my-orders', {
    ...orderEditAuthorization(), params: { before }, signal,
  })
  return data
}

export default function CozonacOrderHistory({ expanded }: { expanded?: boolean }) {
  const [open, setOpen] = useState(!!expanded)
  const [history, setHistory] = useState<History>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => setOpen(!!expanded), [expanded])
  useEffect(() => {
    if (!open || history) return
    const request = new AbortController()
    setError('')
    void loadHistory(undefined, request.signal).then(result => {
      if (!request.signal.aborted) setHistory(result)
    }).catch(() => {
      if (!request.signal.aborted) setError('Istoricul comenzilor de cozonaci nu s-a putut încărca.')
    })
    return () => request.abort()
  }, [open, history])

  async function older() {
    if (!history?.next || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await loadHistory(history.next)
      setHistory({ orders: [...history.orders, ...result.orders], next: result.next })
    } catch { setError('Comenzile mai vechi nu s-au putut încărca.') }
    finally { setBusy(false) }
  }

  return <details id="istoric-cozonaci" open={open} className="card-neumorphic mb-5 space-y-3 p-4 sm:p-6"
    onToggle={event => {
      if (event.currentTarget === event.target) setOpen(event.currentTarget.open)
    }}>
    <summary className="min-h-11 cursor-pointer rounded py-2 text-xl font-bold text-secondary focus-visible:outline focus-visible:outline-purple-700">
      <h2 className="inline">Comenzi de cozonaci</h2>
    </summary>
    {!history && !error && <p role="status" className="text-sm">Se încarcă comenzile de cozonaci…</p>}
    {error && <p role="alert" className="text-sm font-semibold text-red-800">{error}</p>}
    {history && !history.orders.length && <p className="text-sm text-secondary/80">Nu ai înregistrat comenzi de cozonaci.</p>}
    {history?.orders.map(order => (
      <details key={order.id} className="rounded-xl border border-secondary/15 bg-white p-3 text-secondary">
        <summary className="cursor-pointer rounded font-semibold focus-visible:outline focus-visible:outline-purple-700">
          <strong className="text-purple-800">#{order.number}C</strong>{order.protocol && <> <ProtocolBadge /></>} · {order.clientName}
          {order.cancelledAt && <strong className="text-red-800"> · Anulată</strong>}
          <span className="ml-1 inline-block text-sm font-normal text-secondary/80">{formatBucharestDate(`${order.pickupDay}T12:00:00`, { day: 'numeric', month: 'long', year: 'numeric' })}
            {order.pickupTime && ` · ${order.pickupTime}`}</span>
          <span className="mt-1 block"><CozonacItems items={order.items} /></span>
        </summary>
        <div className="mt-3 space-y-1.5 border-t border-secondary/10 pt-2 text-sm">
          <p>{order.method === 'delivery' ? `Livrare la adresă · ${order.address ?? order.locationName}` : `Ridicare · ${order.locationName}`}</p>
          <p className="font-semibold"><CozonacItems items={order.items} /></p>
          {order.cakeOrderNumber != null && <p>Tort asociat #{order.cakeOrderNumber}</p>}
          {order.notes && <p className="whitespace-pre-wrap break-words">{order.notes}</p>}
          <p>{order.cancelledAt ? 'Anulată' : order.deliveredAt ? 'Predată' : order.sentAt ? 'Trimisă' : order.preparedAt ? 'Pregătită' : 'Înregistrată'}</p>
          <CozonacPrint admin={false} title={`Comandă #${order.number}C`} request={{ kind: 'order', id: order.id }} />
          {!order.cancelledAt && <Link className="inline-flex min-h-11 items-center font-bold text-purple-800 underline"
            to={`/cozonaci?edit=${encodeURIComponent(order.id)}`}>Editează comanda</Link>}
          <CancelOrderButton order={order} onCancel={async cancelledAt => {
            setHistory(current => current && { ...current, orders: current.orders.map(row => row.id === order.id ? { ...row, cancelledAt } : row) })
          }} />
        </div>
      </details>
    ))}
    {history?.next && <button type="button" className="btn-neumorphic min-h-11 rounded-xl px-4 font-semibold text-secondary"
      disabled={busy} onClick={() => void older()}>Arată comenzi mai vechi</button>}
  </details>
}
