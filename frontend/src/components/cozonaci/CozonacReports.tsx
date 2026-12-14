import { useState } from 'react'
import { openPdf, usePagedHistory } from './cozonacApi'
import { cozonacHourLabel } from './schedule'
import { button, primary, input, timestamp, dateLabel } from './adminStyles'
import type { CozonacLocation } from './types'

const documents = {
  'delivery-sheet': { label: 'Fișe de livrare', path: 'delivery', action: 'Descarcă fișa' },
  'hour-report': { label: 'Rapoarte pe ore', path: 'hour', action: 'Descarcă raportul' },
  shipment: { label: 'Loturi individuale', path: 'dispatch', action: 'Descarcă raportul lotului' },
}
type ArchiveType = keyof typeof documents
type Report = { id: string; createdAt: string; locationName: string; pickupDay?: string; hour?: number | null }

function Archive({ admin, type, busy, download }: {
  admin: boolean
  type: ArchiveType
  busy: boolean
  download: (path: string) => Promise<void>
}) {
  const { rows, next, loading, error, load } = usePagedHistory<Report>('reports/archive', type, admin)
  const { path, action } = documents[type]
  return <div className="space-y-2">
    {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
    {!loading && !rows.length && !error && <p className="text-sm text-secondary/80">Nu sunt documente în arhivă.</p>}
    {rows.map(report => {
      const hour = report.hour == null ? '' : String(report.hour).padStart(2, '0')
      const label = report.pickupDay ? `${dateLabel(report.pickupDay)} · ${cozonacHourLabel(hour)}` : report.locationName
      return <div key={report.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-secondary/10 pb-2 text-sm">
        <span>{label} · {timestamp.format(new Date(report.createdAt))}</span>
        <button type="button" className={button} disabled={busy}
          onClick={() => void download(`/cozonaci/reports/${path}/${report.id}`)}>{action}</button>
      </div>
    })}
    {loading && <p role="status">Se încarcă arhiva…</p>}
    {next && <button type="button" className={button} disabled={loading} onClick={() => void load(next)}>Arată mai multe</button>}
    <button type="button" className={button} disabled={loading} onClick={() => void load()}>Actualizează arhiva</button>
  </div>
}

export default function CozonacReports({ admin, from, to, sites }: { admin: boolean; from: string; to: string; sites: CozonacLocation[] }) {
  const [printLocations, setPrintLocations] = useState<string[]>([])
  const [printHours, setPrintHours] = useState<string[]>([])
  const [reportFrom, setReportFrom] = useState<string>()
  const [reportTo, setReportTo] = useState<string>()
  const [includeOrders, setIncludeOrders] = useState(true)
  const [includeTotals, setIncludeTotals] = useState(true)
  const summaryFrom = reportFrom ?? from
  const summaryTo = reportTo ?? to
  const invalidSummaryRange = Boolean(summaryFrom && summaryTo && summaryFrom > summaryTo)
  const [type, setType] = useState<ArchiveType>('delivery-sheet')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function download(path: string, payload?: object) {
    setBusy(true)
    setError('')
    try { await openPdf(path, admin, payload) }
    catch { setError('Documentul nu s-a putut descărca. Încearcă din nou.') }
    finally { setBusy(false) }
  }
  return <>
    <fieldset className="grid gap-3 sm:grid-cols-2">
      <legend className="mb-2 text-sm font-bold">Perioada sumarului</legend>
      <label className="block min-w-0 text-sm font-semibold">De la
        <input type="date" className={`${input} mt-1 min-h-11 min-w-0`} value={summaryFrom}
          onChange={event => setReportFrom(event.target.value)} />
      </label>
      <label className="block min-w-0 text-sm font-semibold">Până la
        <input type="date" className={`${input} mt-1 min-h-11 min-w-0`} value={summaryTo}
          onChange={event => setReportTo(event.target.value)} />
      </label>
    </fieldset>
    {invalidSummaryRange && <p role="alert" className="text-sm text-red-800">Data de început trebuie să fie înaintea datei de sfârșit.</p>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-secondary">{summaryFrom ? dateLabel(summaryFrom) : 'Oricând'} – {summaryTo ? dateLabel(summaryTo) : 'oricând'}</p>
      <button type="button" className={primary} disabled={busy || invalidSummaryRange || (!includeOrders && !includeTotals)}
        onClick={() => void download('/cozonaci/reports/summary', {
          from: summaryFrom, to: summaryTo, locationIds: printLocations, hours: printHours.map(hour => hour ? Number(hour) : null),
          includeOrders, includeTotals,
        })}>Descarcă sumarul PDF</button>
    </div>
    <details className="rounded-xl border border-secondary/15 p-3">
      <summary className="cursor-pointer font-semibold">Filtre pentru sumar</summary>
      <div className="mt-3 space-y-3">
    <div className="grid gap-3 sm:grid-cols-2">
      <fieldset className="rounded-xl border border-secondary/15 p-3 text-sm"><legend className="px-2 font-bold">Locații</legend>
        {sites.map(site => <label key={site.id} className="flex gap-2 py-1"><input type="checkbox" checked={printLocations.includes(site.id)} onChange={event => setPrintLocations(event.target.checked ? [...printLocations, site.id] : printLocations.filter(id => id !== site.id))} />{site.name}</label>)}
      </fieldset>
      <fieldset className="rounded-xl border border-secondary/15 p-3 text-sm"><legend className="px-2 font-bold">Intervale</legend>
        {[...Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')), ''].map(hour => <label key={hour} className="flex gap-2 py-1"><input type="checkbox" checked={printHours.includes(hour)} onChange={event => setPrintHours(event.target.checked ? [...printHours, hour] : printHours.filter(value => value !== hour))} />{cozonacHourLabel(hour)}</label>)}
      </fieldset>
    </div>
    <p className="text-sm text-secondary">Selecția goală include toate locațiile sau toate intervalele.</p>
    <div className="flex flex-wrap gap-4 text-sm font-semibold"><label><input type="checkbox" checked={includeOrders} onChange={event => setIncludeOrders(event.target.checked)} /> Lista comenzilor</label><label><input type="checkbox" checked={includeTotals} onChange={event => setIncludeTotals(event.target.checked)} /> Totaluri pe sortiment</label></div>
      </div>
    </details>
    {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
    <div className="flex flex-wrap gap-2 border-t border-secondary/10 pt-3" role="group" aria-label="Tipul documentului">
      {(Object.keys(documents) as ArchiveType[]).map(key => (
        <button key={key} type="button" className={type === key ? primary : button}
          aria-pressed={type === key} onClick={() => setType(key)}>{documents[key].label}</button>
      ))}
    </div>
    <Archive key={type} admin={admin} type={type} busy={busy} download={download} />
  </>
}
