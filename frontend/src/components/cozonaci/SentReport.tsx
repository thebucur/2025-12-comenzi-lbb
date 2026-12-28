import { useEffect, useState } from 'react'
import { isAxiosError } from 'axios'
import api, { orderEditAuthorization } from '../../services/api'
import { button, input, primary } from './adminStyles'
import { cozonacError, openPdf } from './cozonacApi'
import { shiftDay } from './schedule'

type Counts = { total: number; protocol: number }
type Breakdown = Counts & {
  rows: (Counts & { key: string; name: string })[]
}
type SentSummary = Breakdown & {
  from: string; to: string; version: string; locationIds: string[]
  locations: (Breakdown & { id: string; name: string })[]
}
const path = '/cozonaci/reports/sent-summary'

function Quantities({ name, total, protocol }: Counts & { name: string }) {
  return <tr className="border-t border-secondary/10">
    <th scope="row" className="px-2 py-2.5 text-left [overflow-wrap:anywhere] sm:px-4">{name}</th>
    <td className="px-2 text-lg font-bold sm:px-4">{total}</td>
    <td className="bg-amber-100/70 px-2 text-lg font-bold text-amber-950 sm:px-4">{protocol}</td>
  </tr>
}

function AssortmentTable({ title, group }: { title: string; group: Breakdown }) {
  return <div className="overflow-hidden rounded-xl border border-secondary/15 bg-white">
    <table className="w-full table-fixed text-right text-sm tabular-nums sm:text-base">
      <caption className="bg-purple-950 px-2 py-2 text-left text-base font-bold text-white [overflow-wrap:anywhere] sm:px-4">{title}</caption>
      <thead className="bg-purple-50 text-purple-950"><tr>
        <th scope="col" className="px-2 py-2 text-left sm:px-4">Sortiment</th>
        <th scope="col" className="w-[26%] px-2 sm:px-4">Total trimis</th>
        <th scope="col" className="w-[31%] bg-amber-200 px-2 text-amber-950 sm:px-4">Din care Protocol</th>
      </tr></thead>
      <tbody>{group.rows.map(row => <Quantities key={row.key} name={row.name} total={row.total} protocol={row.protocol} />)}</tbody>
      <tfoot className="bg-purple-50 text-purple-950"><Quantities name="Total bucăți" total={group.total} protocol={group.protocol} /></tfoot>
    </table>
  </div>
}

export default function SentReport({ admin, today, locationIds }: { admin: boolean; today: string; locationIds: string[] }) {
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(today)
  const [report, setReport] = useState<SentSummary>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const valid = !!from && !!to && from <= to
  const current = report?.from === from && report.to === to && report.locationIds.length === locationIds.length &&
    locationIds.every((id, index) => id === report.locationIds[index]) ? report : undefined
  useEffect(() => {
    setError('')
    setReport(undefined)
    if (!valid) return
    const request = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const { data } = await api.post<SentSummary>(path, { from, to, locationIds }, { ...orderEditAuthorization(admin), signal: request.signal })
        if (!request.signal.aborted) setReport(data)
      } catch (reason) {
        if (!request.signal.aborted) setError(cozonacError(reason, 'Raportul nu s-a putut încărca.'))
      }
    }, 200)
    return () => { window.clearTimeout(timer); request.abort() }
  }, [admin, from, to, valid, refresh, locationIds])

  async function download() {
    if (!current) return
    setBusy(true)
    setError('')
    try {
      await openPdf(path, admin, { from, to, locationIds, format: 'pdf', version: current.version }, `cozonaci-trimisi-${from}-${to}.pdf`)
    } catch (reason) {
      if (isAxiosError(reason) && reason.response?.status === 409) {
        setReport(undefined)
        setError('Cantitățile s-au schimbat. Actualizează raportul înainte de descărcare.')
      } else setError('Documentul nu s-a putut descărca. Încearcă din nou.')
    } finally { setBusy(false) }
  }

  const yesterday = shiftDay(today, -1)
  return <section aria-label="Cozonaci trimiși" className="space-y-3 text-secondary">
    <div>
      <h3 className="text-lg font-bold">Cozonaci trimiși</h3>
      <p className="text-sm">După data expedierii din laborator, inclusiv marfa la liber. Protocol este inclus în total.</p>
    </div>
    <fieldset disabled={busy} className="min-w-0 space-y-3">
      <legend className="sr-only">Perioada expedierii</legend>
      <div className="flex flex-wrap gap-2">
        {[['Azi', today, today], ['Ieri', yesterday, yesterday], ['Ultimele 7 zile', shiftDay(today, -6), today]].map(([label, start, end]) => {
          const active = from === start && to === end
          return <button key={label} type="button" className={active ? primary : button} aria-pressed={active}
            onClick={() => { setFrom(start); setTo(end) }}>{label}</button>
        })}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="min-w-0 text-sm font-bold">De la
          <input type="date" className={input + ' mt-1 min-h-11 min-w-0 text-base'} value={from} onChange={event => setFrom(event.target.value)} />
        </label>
        <label className="min-w-0 text-sm font-bold">Până la
          <input type="date" className={input + ' mt-1 min-h-11 min-w-0 text-base'} value={to} min={from} onChange={event => setTo(event.target.value)} />
        </label>
      </div>
    </fieldset>
    {!valid && <p role="alert" className="text-sm text-red-800">Alege un interval de date valid.</p>}
    {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
    {valid && !current && !error && <p role="status">Se încarcă raportul…</p>}
    {current && !current.total && <p role="status">Nu sunt expedieri în perioada aleasă.</p>}
    {current && current.locations.length > 1 && <AssortmentTable title="Total general" group={current} />}
    {current?.locations.map(group => <AssortmentTable key={group.id} title={group.name} group={group} />)}
    {valid && <div className="flex flex-wrap justify-between gap-2">
      <button type="button" className={button} disabled={busy || (!current && !error)} onClick={() => setRefresh(value => value + 1)}>Actualizează raportul</button>
      {!!current?.total && <button type="button" className={primary} disabled={busy} onClick={download}>Descarcă PDF</button>}
    </div>}
  </section>
}
