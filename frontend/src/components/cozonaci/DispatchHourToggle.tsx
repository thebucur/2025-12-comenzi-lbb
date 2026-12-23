import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { CozonacItem } from './types'

export default function DispatchHourToggle({ label, contentId, expanded, onToggle, quantity, orderCount, items, children }: {
  label: string; contentId: string; expanded: boolean; onToggle: () => void
  quantity: number; orderCount: number; items: CozonacItem[]; children: ReactNode
}) {
  const line = useRef<HTMLSpanElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const [visible, setVisible] = useState<number | null>(null)
  const overflow = !expanded && visible !== null
  const [open, setOpen] = useState(false)

  useLayoutEffect(() => {
    if (open) dialog.current?.showModal()
  }, [open])

  useLayoutEffect(() => {
    const node = line.current!
    const measure = () => {
      if (expanded || node.scrollWidth <= node.clientWidth) return setVisible(null)
      const end = node.getBoundingClientRect().right - 52
      const firstClipped = Array.from(node.children).findIndex(child => child.getBoundingClientRect().right > end)
      setVisible(Math.max(1, firstClipped))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [items, expanded])

  return <div className="relative min-w-0 flex-1">
    <button type="button" aria-expanded={expanded} aria-controls={contentId} onClick={onToggle}
      className="block w-full rounded-lg py-2 text-left text-purple-950">
      <span className="flex flex-wrap items-baseline gap-1 text-[13px] sm:text-sm">
        <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
          className={`size-3 shrink-0 ${expanded ? 'rotate-90' : ''}`}><path d="m6 3 5 5-5 5" /></svg>
        <strong className="tabular-nums">{label}</strong>
        <span className="font-semibold">· {quantity} {quantity === 1 ? 'cozonac' : 'cozonaci'}</span>
        <span className="text-xs text-secondary/80">· {orderCount} {orderCount === 1 ? 'comandă' : 'comenzi'}</span>
      </span>
      <span className="mt-1 flex flex-wrap items-center gap-1">{children}</span>
      <span ref={line} className={`mt-1 block min-h-11 content-center text-lg font-bold leading-6 text-secondary ${expanded
        ? 'break-words' : 'overflow-hidden whitespace-nowrap'}`}>
        {items.map((item, index) => <span key={item.key} className={overflow && index >= visible ? 'invisible' : undefined}>
          {index > 0 && <span className="text-purple-400"> · </span>}
          {item.quantity} × {item.name}
        </span>)}
      </span>
    </button>
    {overflow && <button type="button" aria-haspopup="dialog" aria-label={`Toate sortimentele pentru ${label}`}
      className="absolute bottom-2 right-0 h-11 bg-gradient-to-r from-transparent via-white via-25% to-white pl-4"
      onClick={() => setOpen(true)}>
      <span className="grid size-11 place-items-center rounded-xl bg-purple-100 pb-2 text-2xl font-bold text-purple-950">…</span>
    </button>}
    {open && <dialog ref={dialog} aria-labelledby={heading} onClose={() => setOpen(false)} onClick={event => {
      if (event.target === event.currentTarget) dialog.current?.close()
    }} className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl bg-white text-secondary shadow-xl backdrop:bg-black/40">
      <div className="p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h4 id={heading} className="font-bold">Sortimente · {label}</h4>
          <button type="button" className="size-11 rounded-xl bg-purple-50 text-2xl text-purple-950"
            aria-label="Închide" onClick={() => dialog.current?.close()}>×</button>
        </div>
        <ul className="max-h-[55dvh] divide-y divide-secondary/10 overflow-y-auto font-bold">
          {items.map(item => <li key={item.key} className="flex gap-2 py-2">
            <span className="shrink-0 tabular-nums">{item.quantity} ×</span>
            <span className="min-w-0 break-words">{item.name}</span>
          </li>)}
        </ul>
      </div>
    </dialog>}
  </div>
}
