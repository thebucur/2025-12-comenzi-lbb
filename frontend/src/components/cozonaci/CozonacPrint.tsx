import { useEffect, useId, useRef, useState } from 'react'
import api, { orderEditAuthorization } from '../../services/api'
import { cozonacError } from './cozonacApi'
import { button, primary } from './adminStyles'
import { formatBucharestDate } from '../../utils/date'

export type DispatchSelection = { day: string } & (
  { scope: 'day' } | { scope: 'hour'; hour: string } | { scope: 'location'; locationId: string }
)

type PrintRequest = { kind: 'order'; id: string } | (DispatchSelection & { kind: 'dispatch-summary'; version?: string }) | {
  kind: 'daily' | 'production'; from: string; to: string; days: string[]; version: string
  mode?: 'remaining' | 'ordered'; printDay?: string
}

export default function CozonacPrint({ request, admin, label = 'Printează comanda', title, disabled, onPrinted }: {
  request: PrintRequest; admin: boolean; label?: string; title: string; disabled?: boolean
  onPrinted?: () => Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const [selected, setSelected] = useState<PrintRequest>()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string }>()

  useEffect(() => {
    if (selected) dialog.current?.showModal()
  }, [selected])

  async function send() {
    if (!selected || busy || result) return
    setBusy(true)
    const unknown = 'Trimiterea nu a fost confirmată. Verifică la imprimantă înainte de a retrimite.'
    try {
      const { data } = await api.post<{ emailSent: boolean; receiptSaved?: boolean }>('/cozonaci/print', selected, orderEditAuthorization(admin))
      if (data.emailSent !== true) setResult({ ok: false, message: unknown })
      else if (data.receiptSaved === false) {
        setResult({ ok: false, message: 'PDF-ul a fost trimis, dar marcajul nu s-a salvat. Nu retrimite documentul.' })
      } else {
        setResult({ ok: true, message: 'PDF-ul a fost trimis la adresa de print.' })
        void onPrinted?.()
      }
    } catch (reason) {
      setResult({ ok: false, message: cozonacError(reason, unknown) })
    } finally { setBusy(false) }
  }

  return <>
    <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-purple-200 bg-purple-50 px-3 py-2 text-sm font-bold text-purple-900 disabled:opacity-50"
      disabled={disabled || busy} onClick={() => { setSelected(request); setResult(undefined) }}>
      <svg aria-hidden="true" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 24 24">
        <path d="M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6zM17 11.5h2"/>
      </svg>{label}
    </button>
    {selected && <dialog ref={dialog} onClose={() => setSelected(undefined)} aria-labelledby={heading} onCancel={event => { if (busy) event.preventDefault() }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-3xl bg-white p-6 text-left text-secondary shadow-xl backdrop:bg-black/50">
      <h2 id={heading} className="text-xl font-bold">{title}</h2>
      {'days' in selected && !selected.printDay && <p className="mt-1 text-sm font-semibold">
        {selected.days.length ? selected.days.map(day => formatBucharestDate(day, { day: 'numeric', month: 'long', year: 'numeric' })).join(' · ')
          : (selected.kind === 'daily' ? 'Total general · ' : '') + [selected.from, selected.to].map(day =>
            formatBucharestDate(day, { day: 'numeric', month: 'short', year: 'numeric' })).join(' – ')}
      </p>}
      <div className="my-5 text-base font-normal" aria-live="polite">
        {result ? <p role={result.ok ? 'status' : 'alert'} className={result.ok ? 'text-emerald-800' : 'text-red-800'}>{result.message}</p>
          : busy ? 'Se trimite PDF-ul…' : 'Trimiți PDF-ul la adresa de print configurată?'}
      </div>
      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" className={button} disabled={busy} onClick={() => dialog.current?.close()}>{result ? 'Închide' : 'Anulează'}</button>
        {!result && <button type="button" className={primary} disabled={busy} onClick={send}>Trimite</button>}
      </div>
    </dialog>}
  </>
}
