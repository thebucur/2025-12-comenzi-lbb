import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import axios from 'axios'
import api, { orderEditAuthorization, storeOrderEditing } from '../../services/api'
import { getTodayString } from '../../utils/date'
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

  useEffect(() => {
    let active = true
    let refreshing = false
    const refresh = async () => {
      if (refreshing) return
      refreshing = true
      try {
        const { data } = await api.get<Delivery[]>('/cozonaci/ordinary', orderEditAuthorization(true))
        if (active) { setOrders(data); setError('') }
      } catch (failure) {
        if (active) setError(axios.isAxiosError(failure) ? failure.response?.data?.error ?? 'Lista nu s-a putut actualiza.' : 'Lista nu s-a putut actualiza.')
      } finally { if (active) setLoading(false); refreshing = false }
    }
    void refresh()
    const timer = window.setInterval(refresh, 5000)
    return () => { active = false; window.clearInterval(timer) }
  }, [])

  const today = getTodayString()
  const groups = new Map<string, Delivery[]>()
  for (const order of orders) groups.set(order.day, [...(groups.get(order.day) ?? []), order])
  const dayLabel = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('ro-RO', { day: 'numeric', month: 'long', year: 'numeric' })

  return <section aria-labelledby="usual-heading" className="space-y-4">
    <h2 id="usual-heading" className="text-xl font-bold text-secondary">Comenzi de trimis</h2>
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
      localStorage.setItem('authToken', data.username)
      localStorage.setItem('userId', data.userId)
      storeOrderEditing(false, data.orderEditToken)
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
