import { useEffect, useState } from 'react'
import api, { orderEditAuthorization } from '../../services/api'
import { formatBucharestDate } from '../../utils/date'
import { cozonacError } from './cozonacApi'
import { shiftDay } from './schedule'
import { input } from './adminStyles'
import CozonacPrint from './CozonacPrint'

type Kind = 'daily' | 'production'
type Group = { label: string; totals: number[]; rows: { key: string; name: string; values: number[] }[] }
type Report = { kind: Kind; from: string; to: string; days: string[]; columns: string[]; groups: Group[]; version: string }
type OverviewResponse = (Report | Pick<Report, 'version'>) & { cursor: string }

function useOverview(admin: boolean, kind: Kind, from: string, to: string, selection: string, active: boolean) {
  const [report, setReport] = useState<Report>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    setError('')
    if (!active) return
    let controller: AbortController | undefined
    let timer: number
    let cursor: string | undefined
    let version: string | undefined
    async function read() {
      if (document.hidden) return
      const request = new AbortController()
      controller = request
      try {
        const { data } = await api.get<OverviewResponse>('/cozonaci/overview', {
          ...orderEditAuthorization(admin), signal: request.signal,
          params: { kind, from, to, days: selection || undefined, cursor, version },
        })
        if (request.signal.aborted) return
        if (!data.cursor || !data.version) throw new Error('Invalid overview')
        if ('groups' in data) setReport(data)
        cursor = data.cursor
        version = data.version
        setError('')
        // The server holds the next read until a write commits or the heartbeat expires.
        timer = window.setTimeout(read, 250)
      } catch (reason) {
        if (request.signal.aborted) return
        setError(cozonacError(reason, 'Raportul nu s-a putut actualiza.'))
        timer = window.setTimeout(read, 5000)
      }
    }
    const cancel = () => { controller?.abort(); window.clearTimeout(timer) }
    const visibility = () => {
      cancel()
      cursor = undefined
      void read()
    }
    void read()
    document.addEventListener('visibilitychange', visibility)
    return () => { cancel(); document.removeEventListener('visibilitychange', visibility) }
  }, [admin, kind, from, to, selection, active, retry])

  const current = report?.from === from && report.to === to && report.days.join(',') === selection ? report : undefined
  return { report: current, error, reload: () => setRetry(value => value + 1) }
}

function DailyTotals({ group }: { group: Group }) {
  return <section className="min-w-0 overflow-hidden rounded-xl border border-secondary/15 bg-white">
    <header className="space-y-1 bg-purple-50 px-3 py-3">
      <h3 className="font-bold text-purple-950">{group.label}</h3>
      <p className="text-sm font-semibold tabular-nums"><strong className="text-lg">{group.totals[0]}</strong> comandate · <strong className="text-lg text-emerald-800">{group.totals[1]}</strong> trimise</p>
    </header>
    {group.rows.length ? <table className="w-full table-fixed text-left text-sm">
      <thead><tr className="text-xs text-secondary/80">
        <th className="px-3 py-2">Sortiment</th><th className="w-20 py-2 text-right sm:w-28">Comandate</th><th className="w-16 pr-3 text-right sm:w-28">Trimise</th>
      </tr></thead>
      <tbody>{group.rows.map(row => <tr key={row.key} className="border-t border-secondary/10 tabular-nums">
        <th scope="row" className="px-3 py-2.5 text-base font-bold [overflow-wrap:anywhere]">{row.name}</th>
        <td className="text-right text-lg font-bold">{row.values[0]}</td>
        <td className="pr-3 text-right text-base font-semibold text-emerald-800">{row.values[1]}</td>
      </tr>)}</tbody>
    </table> : <p className="p-3 text-sm text-secondary/80">Nu sunt comenzi.</p>}
  </section>
}

function ProductionTotals({ group, columns }: { group: Group; columns: string[] }) {
  return <section className="min-w-0 rounded-xl border border-secondary/15 bg-white p-3">
    <h3 className="font-bold">{group.label}</h3>
    <p className="text-sm text-secondary/80">Necesar {group.totals[0]} · Stoc în laborator {group.totals[1]}</p>
    <div className="mt-1 flex flex-wrap gap-x-4 text-sm font-bold">
      <span className="text-red-800">Rămas de produs {group.totals[2]}</span>
      <span className="text-emerald-800">La liber {group.totals[3]}</span>
    </div>
    {!group.rows.length && <p className="mt-3 text-sm">Nu sunt cantități de afișat.</p>}
    {group.rows.map(row => <div key={row.key} className="mt-3 border-t border-secondary/10 pt-2">
      <strong className="block text-base [overflow-wrap:anywhere]">{row.name}</strong>
      <dl className="mt-1 grid grid-cols-4 gap-1">
        {columns.map((column, i) => <div key={column} className={i === 2 && row.values[i] ? 'text-red-800' : i === 3 && row.values[i] ? 'text-emerald-800' : ''}>
          <dt className="text-xs font-medium">{column}</dt>
          <dd className="text-lg font-bold tabular-nums">{row.values[i]}</dd>
        </div>)}
      </dl>
    </div>)}
  </section>
}

const control = 'min-h-11 rounded-xl border px-3 py-2 text-sm font-bold'
const choice = (active: boolean) => control + (active ? ' border-purple-800 bg-purple-800 text-white' : ' border-purple-200 bg-white text-purple-900 hover:bg-purple-50')
const shortDate = (day: string) => formatBucharestDate(day, { day: 'numeric', month: 'short' })

export default function CozonacOverview({ admin, kind, today, active }: {
  admin: boolean; kind: Kind; today: string; active: boolean
}) {
  const daily = kind === 'daily'
  const defaultTo = shiftDay(today, daily ? 4 : 6)
  const [period, setPeriod] = useState<{ from: string; to: string }>()
  const { from, to } = period ?? { from: today, to: defaultTo }
  const [selected, setSelected] = useState<string[]>()
  const [offset, setOffset] = useState(0)
  const valid = !!from && !!to && from <= to
  const days = daily && valid ? selected ?? [from] : []
  const selection = days.join(',')
  const { report, error, reload } = useOverview(admin, kind, from, to, selection, active && valid)
  const count = daily && valid ? (Date.parse(to) - Date.parse(from)) / 86400000 + 1 : 0
  const pageSize = 31
  function changePeriod(next?: typeof period) {
    setPeriod(next)
    setSelected(current => current?.length === 0 ? [] : undefined)
    setOffset(0)
  }
  function toggleDay(day: string) {
    setSelected(days.includes(day) ? days.filter(value => day !== value) : [...days, day].sort())
  }
  const title = daily ? 'Situație pe zile' : 'Necesar de producție'
  return <div className="space-y-3 text-secondary">
    <div className="flex flex-wrap items-center justify-between gap-2">
      {daily ? <div className="flex flex-wrap gap-2">
        <button type="button" className={choice(!period)} aria-pressed={!period} onClick={() => changePeriod()}>5 zile de azi</button>
        <button type="button" className={choice(!!period)} aria-pressed={!!period}
          onClick={() => { if (!period) changePeriod({ from, to }) }}>Perioadă personalizată</button>
      </div> : <button type="button" className={choice(!period)} onClick={() => changePeriod()}>Azi și următoarele 6 zile</button>}
      {report && <CozonacPrint admin={admin} disabled={!!error} title={title}
        label={daily ? 'Printează situația' : 'Printează necesarul'}
        request={{ kind, from, to, days: report.days, version: report.version }} />}
    </div>
    {(!daily || period) && <div className="grid gap-3 sm:grid-cols-2">
      <label className="min-w-0 text-sm font-bold">Data de început
        <input type="date" className={input + ' mt-1 min-h-11 min-w-0 text-base'} value={from}
          onChange={event => changePeriod({ from: event.target.value, to })} />
      </label>
      <label className="min-w-0 text-sm font-bold">Data de sfârșit
        <input type="date" className={input + ' mt-1 min-h-11 min-w-0 text-base'} min={from} value={to}
          onChange={event => changePeriod({ from, to: event.target.value })} />
      </label>
    </div>}
    {!valid && <p role="alert" className="text-sm font-semibold text-red-800">Alege un interval de date valid.</p>}
    {daily && valid && <div role="group" aria-label="Zile incluse în situație" className="flex flex-wrap gap-2">
      {offset > 0 && <button type="button" className={choice(false)} onClick={() => setOffset(offset - pageSize)}>Zile mai devreme</button>}
      {Array.from({ length: Math.min(pageSize, count - offset) }, (_, index) => {
        const day = shiftDay(from, offset + index)
        return <button key={day} type="button" className={choice(days.includes(day))} aria-pressed={days.includes(day)}
          onClick={() => toggleDay(day)}><time dateTime={day}>{shortDate(day)}</time></button>
      })}
      {offset + pageSize < count && <button type="button" className={choice(false)} onClick={() => setOffset(offset + pageSize)}>Zile mai târziu</button>}
      <button type="button" className={choice(!days.length)} aria-pressed={!days.length} onClick={() => setSelected([])}>Total general</button>
    </div>}
    {error && valid && <p role="alert" className="text-sm text-red-800">{error} <button type="button" onClick={reload} className="font-bold underline">Reîncearcă</button></p>}
    {!error && valid && !report && <p role="status" className="text-sm">Se încarcă raportul…</p>}
    {valid && report && <div className={report.groups.length > 1 ? 'grid items-start gap-3 md:grid-cols-2' : ''}>
      {report.groups.map(group => daily
        ? <DailyTotals key={group.label} group={group} />
        : <ProductionTotals key={group.label} group={group} columns={report.columns} />)}
    </div>}
  </div>
}
