import type { CozonacItem } from './types'

export default function CozonacItems({ items }: { items: CozonacItem[] }) {
  return (
    <span className="inline-flex max-w-full flex-wrap gap-x-3 gap-y-1 align-baseline">
      {items.map(item => (
        <span key={item.key} className="inline-flex max-w-full items-baseline gap-1">
          <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums">{item.quantity} ×</span>{' '}
          <strong className="min-w-0 font-bold [overflow-wrap:anywhere]">{item.name}</strong>
        </span>
      ))}
    </span>
  )
}
