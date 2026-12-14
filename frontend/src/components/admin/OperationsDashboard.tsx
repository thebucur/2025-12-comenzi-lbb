import { startEntry } from '../../services/session'
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import axios from 'axios'
import api, { orderEditAuthorization } from '../../services/api'
import { getTodayString, formatBucharestDate } from '../../utils/date'
import { groupDeliveries } from '../../utils/orderDeliveries'
import { shiftDay } from '../cozonaci/schedule'
import CozonacDashboard from '../cozonaci/CozonacDashboard'

type Delivery = {
  id: string
  number: number
  day: string
  time: string | null
  location: string | null
  method: 'pickup' | 'delivery'
  address: string | null
  clientName: string
  products: string
}

function UsualOrders() {
  const [orders, setOrders] = useState<Delivery[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [today, setToday] = useState(getTodayString)
  const [selectedStart, setSelectedStart] = useState<string | null>(null)
  const from = selectedStart || today
  const to = shiftDay(from, 6)
  const groups = useMemo(() => groupDeliveries(orders), [orders])

  useEffect(() => {
    let request: AbortController | null = null
    let version: string | undefined
    setLoading(true)
    setOrders([])
    setError('')

    const refresh = async () => {
      if (request || document.visibilityState !== 'visible') return
      setToday(getTodayString())
      const current = new AbortController()
      request = current
      try {
        const response = await api.get<Delivery[]>('/cozonaci/ordinary', {
          ...orderEditAuthorization(true), params: { from, to, version }, signal: current.signal,
        })
        if (current.signal.aborted) return
        if (response.status !== 204) {
          version = response.headers['x-delivery-version']
          setOrders(response.data)
        }
        setError('')
      } catch (failure) {
        if (!current.signal.aborted) setError(axios.isAxiosError(failure) ? failure.response?.data?.error ?? 'Lista nu s-a putut actualiza.' : 'Lista nu s-a putut actualiza.')
      } finally {
        if (request === current) {
          setLoading(false)
          request = null
        }
      }
    }
    const visibilityChanged = () => {
      if (document.visibilityState === 'visible') void refresh()
      else {
        request?.abort()
        request = null
      }
    }
    void refresh()
    // The archive is loaded on demand, while only the active schedule is polled.
    const timer = to < today ? undefined : window.setInterval(refresh, 15000)
    document.addEventListener('visibilitychange', visibilityChanged)
    return () => {
      document.removeEventListener('visibilitychange', visibilityChanged)
      window.clearInterval(timer)
      request?.abort()
      request = null
    }
  }, [from, to, today])

  const dayLabel = (day: string) => formatBucharestDate(day, { day: 'numeric', month: 'long', year: 'numeric' })
  const navigateWeek = 'btn-neumorphic rounded-xl px-3 py-2 text-sm font-bold text-secondary'
  return <section aria-labelledby="usual-heading" className="space-y-4">
    <h2 id="usual-heading" className="text-xl font-bold text-secondary">Comenzi de trimis</h2>
    <div className="flex flex-wrap items-end gap-3">
      <label className="min-w-0 text-sm font-semibold text-secondary">De la
        <input type="date" className="input-neumorphic mt-1 block max-w-full" value={from}
          onChange={event => setSelectedStart(event.target.value || null)} />
      </label>
      <button type="button" className={navigateWeek} onClick={() => setSelectedStart(shiftDay(from, -7))}>← 7 zile</button>
      <button type="button" className={navigateWeek} onClick={() => setSelectedStart(null)}>Astăzi</button>
      <button type="button" className={navigateWeek} onClick={() => setSelectedStart(shiftDay(from, 7))}>7 zile →</button>
    </div>
    <p className="text-sm text-secondary">{to < today && 'Istoric · '}{dayLabel(from)} – {dayLabel(to)}</p>
    {loading && <p role="status">Se încarcă comenzile…</p>}
    {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900">{error}</p>}
    {!loading && !error && !orders.length && <p>Nu sunt comenzi.</p>}
    {[...groups].map(([day, deliveries]) => <section key={day} className="card-neumorphic space-y-3" aria-label={day === today ? 'Astăzi' : dayLabel(day)}>
      <h3 className="text-lg font-bold text-secondary">{day === today ? `Astăzi · ${dayLabel(day)}` : dayLabel(day)}</h3>
      {deliveries.map((order, index) => <details className="rounded-xl border border-secondary/15 p-3" key={`${order.id}/${order.time}/${index}`}>
        <summary className="cursor-pointer text-sm font-semibold text-secondary"><span className="font-bold">{order.time ?? 'Oră nespecificată'} · #{order.number}</span> · {order.products || 'Comandă'}<span className="block pl-4">{order.method === 'delivery' ? 'Livrare la adresă' : `Ridicare din ${order.location ?? 'cofetărie'}`}</span></summary>
        <div className="mt-3 space-y-2 pl-4 text-sm"><p>{order.clientName}{order.address ? ` · ${order.address}` : ''}</p><Link className="font-semibold text-accent-purple underline" to={`/orders/${order.id}`}>Vezi comanda #{order.number}</Link></div>
      </details>)}
    </section>)}
  </section>
}

export default function OperationsDashboard() {
  const [params, setParams] = useSearchParams()
  const [openingEntry, setOpeningEntry] = useState(false)
  const [entryError, setEntryError] = useState('')
  const tab = params.get('tab') === 'cozonaci' ? 'cozonaci' : 'ordinary'
  const button = (isActive: boolean) => `${isActive ? 'btn-active' : 'btn-neumorphic text-secondary'} rounded-xl px-4 py-3 text-sm font-bold`

  async function openOrderEntry() {
    setEntryError('')
    setOpeningEntry(true)
    try {
      const { data } = await api.post<{ userId: string; username: string; orderEditToken: string }>('/auth/order-entry', {}, orderEditAuthorization(true))
      startEntry(data)
      window.location.assign('/')
    } catch (error) {
      setEntryError(axios.isAxiosError(error) ? error.response?.data?.error ?? 'Preluarea comenzilor nu s-a putut deschide.' : 'Preluarea comenzilor nu s-a putut deschide.')
      setOpeningEntry(false)
    }
  }

  return <div className="min-h-screen bg-primary">
    <div className="mx-auto max-w-6xl px-4 py-5 space-y-5">
      <header>
        <h1 className="text-3xl font-bold text-secondary">Dashboard</h1>
      </header>
      <nav className="flex flex-wrap gap-2" aria-label="Rubrici dashboard">
        <button type="button" aria-pressed={tab === 'ordinary'} className={button(tab === 'ordinary')} onClick={() => setParams({})}>Comenzi de trimis</button>
        <button type="button" aria-pressed={tab === 'cozonaci'} className={button(tab === 'cozonaci')} onClick={() => setParams({ tab: 'cozonaci' })}>Cozonaci de Crăciun</button>
      </nav>
      {tab === 'ordinary' ? <UsualOrders /> : <CozonacDashboard admin />}
      <footer className="space-y-3 border-t border-secondary/15 pb-2 pt-4">
        {entryError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900">{entryError}</p>}
        <nav className="flex flex-wrap gap-2" aria-label="Acțiuni de administrare">
          <button type="button" className={button(false) + ' disabled:opacity-50'} onClick={() => void openOrderEntry()} disabled={openingEntry}>
            {openingEntry ? 'Se deschide…' : 'Preluare comenzi'}
          </button>
          <Link className={button(false)} to="?tab=cozonaci&new=1">Preluare cozonaci</Link>
          {tab === 'cozonaci' && <Link className={button(false)} to="?tab=cozonaci&protocol=1">Comenzi protocol rapide</Link>}
          <Link className={button(false)} to="/dashboard">Înapoi la administrare</Link>
        </nav>
      </footer>
    </div>
  </div>
}
