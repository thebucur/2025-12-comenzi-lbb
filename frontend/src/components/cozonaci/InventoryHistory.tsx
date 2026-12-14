import { useState } from 'react'
import api, { orderEditAuthorization } from '../../services/api'
import { button, timestamp } from './adminStyles'
import { downloadPdf, usePagedHistory } from './cozonacApi'
import type { CozonacMovement } from './types'

export default function InventoryHistory({ admin, locationId }: { admin: boolean; locationId: string }) {
  const { rows, next, loading, load, error: loadError } = usePagedHistory<CozonacMovement>('inventory-history', locationId, admin)
  const [error, setError] = useState('')
  const [openingId, setOpeningId] = useState<string>()
  async function inventoryPdf(movement: CozonacMovement, preview: boolean) {
    const viewer = preview ? window.open('', '_blank') : null
    if (viewer) viewer.opener = null
    setOpeningId(movement.id)
    setError('')
    try {
      const { data: file, headers } = await api.get<Blob>(`/cozonaci/reports/inventory/${encodeURIComponent(movement.id)}`, {
        ...orderEditAuthorization(admin), responseType: 'blob',
      })
      const filename = /filename="([^"]+)"/i.exec(String(headers['content-disposition'] ?? ''))?.[1] ?? 'istoric-inventar.pdf'
      const url = URL.createObjectURL(file)
      if (viewer && !viewer.closed) {
        viewer.location.replace(url)
      } else {
        downloadPdf(url, filename)
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 120_000)
    } catch {
      viewer?.close()
      setError('Documentul de inventar nu s-a putut deschide. Încearcă din nou.')
    } finally { setOpeningId(undefined) }
  }

  return <>
    {(loadError || error) && <p role="alert" className="text-sm text-red-800">{loadError || error}</p>}
    {loading && <p role="status">Se încarcă istoricul…</p>}
    {!loading && !rows.length && !loadError && <p className="text-sm">Nicio actualizare înregistrată.</p>}
    {rows.length > 0 && <ul className="divide-y divide-secondary/10 text-sm">
      {rows.map(movement => (
        <li key={movement.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div>
            <time dateTime={movement.createdAt} className="block font-bold">{timestamp.format(new Date(movement.createdAt))}</time>
            <span>{movement.kind === 'set' ? 'Stoc fizic' : 'Producție adăugată'}</span>
          </div>
          <div className="flex gap-2">
            <button type="button" className={button} disabled={Boolean(openingId)}
              onClick={() => void inventoryPdf(movement, true)}>Vezi PDF</button>
            <button type="button" className={button} disabled={Boolean(openingId)}
              onClick={() => void inventoryPdf(movement, false)}>Descarcă PDF</button>
          </div>
        </li>
      ))}
    </ul>}
    {next && <button className={button} disabled={loading} onClick={() => void load(next)}>Arată salvări mai vechi</button>}
    {loadError && <button className={button} disabled={loading} onClick={() => void load()}>Reîncearcă</button>}
  </>
}
