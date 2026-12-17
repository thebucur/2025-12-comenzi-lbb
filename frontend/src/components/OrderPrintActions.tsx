import { useId, useRef, useState } from 'react'
import { isAxiosError } from 'axios'
import api, { downloadOrderPdf, orderEditAuthorization } from '../services/api'

type Props = {
  order: { id: string; orderNumber: string; hasPastry?: boolean }
  ownerMode: boolean
}

export default function OrderPrintActions({ order, ownerMode }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [busy, setBusy] = useState<'download' | 'send' | null>(null)
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [downloadError, setDownloadError] = useState(false)

  async function download() {
    setDownloadError(false)
    setBusy('download')
    try {
      await downloadOrderPdf(order.id, order.orderNumber, ownerMode)
    } catch {
      setDownloadError(true)
    } finally {
      setBusy(null)
    }
  }

  async function send() {
    if (busy || result) return
    setBusy('send')
    const unknown = 'Trimiterea nu a fost confirmată. Verifică la imprimantă înainte de a retrimite.'
    try {
      const { data } = await api.post<{ emailSent?: boolean; emailError?: string }>(
        `/orders/${order.id}/generate-pdf`, { sendEmail: true, reprint: true }, orderEditAuthorization(!ownerMode),
      )
      setResult(data?.emailSent === true
        ? { ok: true, message: `Comanda #${order.orderNumber} a fost trimisă la adresa de print.` }
        : { ok: false, message: data?.emailError || unknown })
    } catch (error) {
      const status = isAxiosError(error) ? error.response?.status : undefined
      setResult({ ok: false, message: status === 401 ? 'Autentifică-te din nou pentru a retipări comanda.'
        : status === 403 ? 'Nu ai acces la această comandă.' : unknown })
    } finally {
      setBusy(null)
    }
  }

  return <>
    <button type="button" className="btn-neumorphic rounded-2xl px-6 py-3 font-bold text-secondary disabled:opacity-50"
      disabled={!!busy} onClick={download}>
      {busy === 'download' ? 'Se pregătește PDF-ul…' : 'Descarcă PDF'}
    </button>
    <button type="button" className="rounded-2xl border-2 border-green-500/50 bg-green-500/20 px-6 py-3 font-bold text-green-800 disabled:opacity-50"
      disabled={!!busy} onClick={() => { setResult(null); dialog.current?.showModal() }}>
      {ownerMode ? 'Retipărește comanda' : '🖨️ Print'}
    </button>
    {downloadError && <p role="alert" className="text-red-700">Nu s-a putut descărca PDF-ul.</p>}
    <dialog ref={dialog} aria-labelledby={title} onCancel={event => { if (busy) event.preventDefault() }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-3xl bg-primary p-6 text-secondary shadow-xl backdrop:bg-black/50">
      <h2 id={title} className="text-xl font-bold">Retipărire comandă #{order.orderNumber}</h2>
      <div className="my-5" aria-live="polite">
        {result ? <p className={result.ok ? 'text-green-800' : 'text-red-800'}>{result.message}</p>
          : busy === 'send' ? 'Se trimite comanda…'
          : <>Trimiți PDF-ul la adresa de print configurată?{order.hasPastry && ' Se va trimite și o foaie pentru patiserie.'}</>}
      </div>
      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" className="btn-neumorphic rounded-xl px-5 py-3 font-bold" disabled={!!busy}
          onClick={() => dialog.current?.close()}>{result ? 'Închide' : 'Anulează'}</button>
        {!result && <button type="button" className="btn-active rounded-xl px-5 py-3 font-bold disabled:opacity-50"
          disabled={!!busy} onClick={send}>Trimite</button>}
      </div>
    </dialog>
  </>
}
