import { useMemo, useState } from 'react'
import { openPdf, usePagedHistory } from './cozonacApi'
import { cozonacHourLabel } from './schedule'
import { button, primary, input, timestamp, dateLabel } from './adminStyles'
import type { CozonacLocation } from './types'
import SentReport from './SentReport'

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

export default function CozonacReports({ admin, today, from, to, sites, locationId }: {
  admin: boolean; today: string; from: string; to: string; sites: CozonacLocation[]; locationId: string
}) {
  const [selected, setSelected] = useState<string[]>()
  const printLocations = useMemo(() => selected ?? (locationId ? [locationId] : []), [selected, locationId])
  const [showSent, setShowSent] = useState(false)
  const [reportFrom, setReportFrom] = useState<string>()
  const [reportTo, setReportTo] = useState<string>()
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
    <div>
      <h3 className="text-lg font-bold">Sumar cozonaci</h3>
      <p className="text-sm">Comenzi după data predării și marfă la liber după data expedierii. Protocol este inclus în comenzi.</p>
    </div>
    <details className="rounded-xl border border-secondary/15 bg-white p-3">
      <summary className="cursor-pointer font-bold">Locații · {printLocations.length
        ? sites.filter(site => printLocations.includes(site.id)).map(site => site.name).join(', ')
        : 'Toate locațiile'}</summary>
      <fieldset className="mt-2 grid gap-x-3 sm:grid-cols-2 lg:grid-cols-3">
        <legend className="sr-only">Locații incluse în rapoarte</legend>
        <button type="button" className="min-h-11 text-left font-semibold text-purple-900 underline"
          disabled={!printLocations.length} onClick={() => setSelected([])}>Toate locațiile</button>
        {sites.map(site => <label key={site.id} className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={printLocations.includes(site.id)} onChange={event => setSelected(event.target.checked
            ? [...printLocations, site.id].sort() : printLocations.filter(id => id !== site.id))} />{site.name}
        </label>)}
      </fieldset>
    </details>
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
      <button type="button" className={primary} disabled={busy || invalidSummaryRange}
        onClick={() => void download('/cozonaci/reports/summary', {
          from: summaryFrom, to: summaryTo, locationIds: printLocations, includeOrders: false, includeTotals: true,
        })}>Descarcă sumarul PDF</button>
    </div>
    <details className="rounded-xl border border-secondary/15 p-3" onToggle={event => setShowSent(event.currentTarget.open)}>
      <summary className="cursor-pointer font-semibold">Expedieri efective din laborator</summary>
      {showSent && <div className="mt-3"><SentReport admin={admin} today={today} locationIds={printLocations} /></div>}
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
