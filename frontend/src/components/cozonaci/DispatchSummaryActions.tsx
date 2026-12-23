import { useState } from 'react'
import { isAxiosError } from 'axios'
import api, { orderEditAuthorization } from '../../services/api'
import { dateLabel } from './adminStyles'
import CozonacPrint, { type DispatchSelection } from './CozonacPrint'
import { cozonacHourLabel } from './schedule'

export default function DispatchSummaryActions({ selection, locationName, onPrinted }: {
  selection: DispatchSelection; locationName?: string; onPrinted: () => Promise<void>
}) {
  const [opening, setOpening] = useState(false)
  const [version, setVersion] = useState<string>()
  const [error, setError] = useState('')
  const detail = selection.scope === 'hour' ? cozonacHourLabel(selection.hour === 'none' ? '' : selection.hour)
    : selection.scope === 'location' ? locationName : 'Toate locațiile'
  const title = 'Centralizare · ' + dateLabel(selection.day) + ' · ' + detail

  async function preview() {
    const viewer = window.open('', '_blank')
    if (viewer) viewer.opener = null
    setOpening(true)
    setError('')
    try {
      const { data, headers } = await api.get<Blob>('/cozonaci/dispatch-summary', {
        ...orderEditAuthorization(), params: selection, responseType: 'blob',
      })
      if (data.type !== 'application/pdf') throw new Error('Invalid PDF')
      setVersion(headers['x-report-version'])
      const url = URL.createObjectURL(data)
      if (viewer && !viewer.closed) viewer.location.replace(url)
      else window.location.assign(url)
      window.setTimeout(() => URL.revokeObjectURL(url), 120_000)
    } catch (reason) {
      viewer?.close()
      setError(isAxiosError(reason) && reason.response?.status === 404
        ? 'Nu mai sunt comenzi pentru această centralizare.' : 'PDF-ul nu s-a putut deschide. Încearcă din nou.')
    } finally { setOpening(false) }
  }

  return <div role="group" aria-label={title} className="flex flex-wrap items-center gap-2">
    <button type="button" disabled={opening} onClick={() => void preview()}
      className="min-h-11 rounded-xl border border-purple-200 bg-white px-3 py-2 text-sm font-bold text-purple-900 disabled:opacity-50">
      {opening ? 'Se deschide…' : 'Vezi PDF'}
    </button>
    <CozonacPrint admin={false} title={title} label="Printează" disabled={opening} onPrinted={onPrinted}
      request={{ kind: 'dispatch-summary', ...selection, version }} />
    {error && <p role="alert" className="basis-full text-sm text-red-800">{error}</p>}
  </div>
}
