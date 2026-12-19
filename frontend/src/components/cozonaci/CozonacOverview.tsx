import { useEffect, useState } from 'react'
import api, { orderEditAuthorization } from '../../services/api'
import { formatBucharestDate } from '../../utils/date'
import { cozonacError } from './cozonacApi'
import { shiftDay } from './schedule'
import { input } from './adminStyles'
import CozonacPrint from './CozonacPrint'

type Kind = 'daily' | 'production'
type Mode = 'remaining' | 'ordered'
type Group = { label: string; totals: number[]; rows: { key: string; name: string; values: number[] }[] }
type Report = { mode?: Mode; kind: Kind; from: string; to: string; days: string[]; columns: string[]; groups: Group[]; version: string }
type OverviewResponse = (Report | Pick<Report, 'version'>) & { cursor: string }

function useOverview(admin: boolean, kind: Kind, from: string, to: string, selection: string, mode: Mode | undefined, active: boolean) {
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
          params: { kind, mode, from, to, days: selection || undefined, cursor, version },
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
  }, [admin, kind, from, to, selection, mode, active, retry])

  const current = report?.from === from && report.to === to && report.mode === mode && report.days.join(',') === selection ? report : undefined
  return { report: current, error, reload: () => setRetry(value => value + 1) }
}

function ProductRows({ group }: { group: Group }) {
  if (!group.rows.length) return <p className="p-3 text-sm text-secondary/80">Nu sunt cantități de afișat.</p>
  return <dl className="divide-y divide-secondary/10 px-3">
    {group.rows.map(row => <div key={row.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 py-2.5">
      <dt className="text-base leading-snug [overflow-wrap:anywhere]"><strong>{row.name}</strong></dt>
      <dd className="text-right text-xl font-bold tabular-nums text-purple-950">{row.values[0]}</dd>
    </div>)}
  </dl>
}

const control = 'min-h-11 rounded-xl border px-2 py-2 text-sm font-bold sm:px-3'
const choice = (active: boolean) => control + (active ? ' border-purple-800 bg-purple-800 text-white' : ' border-purple-200 bg-white text-purple-900 hover:bg-purple-50')
const shortDate = (day: string) => formatBucharestDate(day, { day: 'numeric', month: 'short' })

export default function CozonacOverview({ admin, kind, today, active }: {
  admin: boolean; kind: Kind; today: string; active: boolean
}) {
  const daily = kind === 'daily'
  const [productionMode, setProductionMode] = useState<Mode>('remaining')
  const mode = daily ? undefined : productionMode
  const defaultTo = shiftDay(today, daily ? 4 : 6)
  const [period, setPeriod] = useState<{ from: string; to: string }>()
  const { from, to } = period ?? { from: today, to: defaultTo }
  const [selected, setSelected] = useState<string[]>()
  const [offset, setOffset] = useState(0)
  const valid = !!from && !!to && from <= to
  const days = daily && valid ? selected ?? [from] : []
  const selection = days.join(',')
  const { report, error, reload } = useOverview(admin, kind, from, to, selection, mode, active && valid)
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
  const title = daily ? 'Situație pe zile' : mode === 'ordered' ? 'Total comandat' : 'Necesar rămas'
  const print = report && { kind, mode, from, to, days: report.days, version: report.version }
  return <div className="space-y-3 text-secondary">
    {!daily && <div role="group" aria-label="Mod de producție" className="grid grid-cols-2 gap-2">
      {(['remaining', 'ordered'] as const).map(value => <button key={value} type="button" className={choice(mode === value)}
        aria-pressed={mode === value} onClick={() => setProductionMode(value)}>
        {value === 'remaining' ? 'Necesar rămas' : 'Total comandat'}
      </button>)}
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      {daily ? <div className="grid w-full grid-cols-[2fr_3fr] gap-2 sm:flex sm:w-auto">
        <button type="button" className={choice(!period)} aria-pressed={!period} onClick={() => changePeriod()}>5 zile de azi</button>
        <button type="button" className={choice(!!period)} aria-pressed={!!period}
          onClick={() => { if (!period) changePeriod({ from, to }) }}>Perioadă personalizată</button>
      </div> : <button type="button" className={choice(!period)} onClick={() => changePeriod()}>Azi și următoarele 6 zile</button>}
      {print && (!daily || days.length !== 1) && <CozonacPrint admin={admin} disabled={!!error} title={title}
        label={daily ? 'Printează situația' : 'Printează necesarul'}
        request={print} />}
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
    {daily && valid && <div role="group" aria-label="Zile incluse în situație" className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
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
    {valid && report && print && <div className="space-y-3">
      {report.groups.map((group, index) => {
        const day = report.days[index]
        const total = group.totals[0]
        const heading = <h3 className="inline font-bold">{group.label} · <span className="tabular-nums">{total}</span> {daily
          ? total === 1 ? 'cozonac comandat' : 'cozonaci comandați'
          : mode === 'ordered' ? 'în total' : 'de produs'}</h3>
        const card = 'min-w-0 rounded-xl border border-secondary/15 bg-white'
        const header = 'rounded-xl bg-purple-50 p-3 text-purple-950'
        return day ? <details key={day} className={card} open>
          <summary className={header + ' cursor-pointer'}>{heading}</summary>
          <ProductRows group={group} />
          <div className="p-3 pt-1"><CozonacPrint admin={admin} title={group.label} label="Printează ziua"
            disabled={!!error} request={{ ...print, printDay: day }} /></div>
        </details> : <section key={group.label} className={card}>
          <div className={header}>{heading}</div>
          <ProductRows group={group} />
        </section>
      })}
    </div>}
  </div>
}
