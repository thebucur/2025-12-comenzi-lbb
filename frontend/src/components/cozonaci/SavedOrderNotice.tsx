import { isAxiosError } from 'axios'
import type { CozonacOrder } from './types'
import CozonacItems from './CozonacItems'

export type SavedOrder = { savedOrder: CozonacOrder; row?: number }

export function conflictingOrder(error: unknown): SavedOrder | undefined {
  if (isAxiosError<SavedOrder>(error) && error.response?.status === 409 && error.response.data?.savedOrder) {
    return error.response.data
  }
}

export default function SavedOrderNotice({ order, onKeep }: { order: CozonacOrder; onKeep: () => void }) {
  return <section className="space-y-2 break-words rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
    <h3 className="text-base font-bold">Datele salvate pentru comanda #{order.number}C</h3>
    <p>{order.clientName}{order.phone && ` · ${order.phone}`}{order.protocol && ' · Protocol'}</p>
    <p>{order.pickupDay} · {order.pickupTime || 'Fără oră'} · {order.address || order.locationName}</p>
    <p className="font-bold"><CozonacItems items={order.items} /></p>
    {order.cakeOrderNumber != null && <p>Tort asociat #{order.cakeOrderNumber}</p>}
    {order.staffName && <p>Preluată de {order.staffName}</p>}
    {order.advance != null && <p>Avans {order.advance} lei</p>}
    {order.notes && <p>{order.notes}</p>}
    <button className="btn-active min-h-11 rounded-xl px-4 font-bold" type="button" onClick={onKeep}>
      Păstrează comanda salvată
    </button>
  </section>
}
