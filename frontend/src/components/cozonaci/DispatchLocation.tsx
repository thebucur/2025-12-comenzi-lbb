import { useState, type ReactNode } from 'react'
import { isLabPickup, type LocationSchedule } from './schedule'
import type { CozonacOrder } from './types'

const stages = [
  { key: 'todo', label: 'De pregătit', color: 'bg-slate-100 text-slate-900' },
  { key: 'ready', label: 'De trimis', color: 'bg-amber-100 text-amber-950' },
  { key: 'done', label: 'Trimise / Predate', color: 'bg-emerald-100 text-emerald-950' },
] as const

type Props = {
  site: LocationSchedule
  hue: number
  summary: ReactNode
  renderOrder: (order: CozonacOrder) => ReactNode
  renderBatches: () => ReactNode
}

export default function DispatchLocation({ site, hue, summary, renderOrder, renderBatches }: Props) {
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState({ todo: true, ready: true, done: false })
  const pending = [...site.stages.todo, ...site.stages.ready]
  const pickups = pending.filter(isLabPickup).length
  const shipments = pending.length - pickups

  return <section aria-label={site.name} className="rounded-xl border border-l-4 border-secondary/15 bg-white"
    style={{ borderLeftColor: `hsl(${hue} 65% 38%)` }}>
    <h4>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex min-h-14 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-slate-950"
        style={{ backgroundColor: `hsl(${hue} 70% 93%)` }}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        <strong className="min-w-0 flex-1 break-words text-lg">{site.name}</strong>
        <span className="text-right text-sm font-semibold tabular-nums">
          <span className="block"><b className="text-lg">{shipments}</b> de expediat</span>
          {pickups > 0 && <span className="block">{pickups} de predat</span>}
        </span>
      </button>
    </h4>
    {open && <div className="space-y-2 p-2 sm:p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-bold">Centralizare pe locație</span>
        {summary}
      </div>
      {stages.map(({ key, label, color }) => {
        const orders = site.stages[key]
        return <div key={key} role="group" aria-label={label} className="space-y-1">
          <h5>
            <button type="button" aria-expanded={expanded[key]}
              className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left font-bold ${color}`}
              onClick={() => setExpanded(current => ({ ...current, [key]: !current[key] }))}>
              <span aria-hidden="true">{expanded[key] ? '▾' : '▸'}</span>
              {label}
              <span className="ml-auto rounded-full bg-white px-2.5 py-0.5 tabular-nums">{orders.length}</span>
            </button>
          </h5>
          {expanded[key] && orders.map(renderOrder)}
        </div>
      })}
      <details>
        <summary className="cursor-pointer px-2 py-3 text-sm font-bold text-purple-900">Acțiuni pe loturi orare</summary>
        <div className="space-y-2">{renderBatches()}</div>
      </details>
    </div>}
  </section>
}
