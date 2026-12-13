import type { CakeDetails } from '../types/order.types'
import { formatBucharestDate } from '../utils/date'
import { resolveColorValue } from '../constants/colors'

export default function CakeExtraDetails({ details }: { details?: CakeDetails | null }) {
  const { decoration, delivery } = details ?? {}
  const hasDecoration = decoration && Boolean(decoration.coating || decoration.colors.length || decoration.decorType || decoration.decorDetails || decoration.observations)

  return (
    <div className="space-y-2 rounded-xl bg-primary/50 p-4 text-sm text-secondary">
      <p className="font-bold">Decor</p>
      <dl className="space-y-2">
      {decoration && hasDecoration ? <>
        {decoration.coating && <div><dt className="font-semibold">Îmbrăcat în</dt><dd>{decoration.coating}</dd></div>}
        {decoration.colors.length > 0 && <div>
          <dt className="font-semibold">Culori</dt>
          <dd className="mt-1 flex flex-wrap gap-2">
            {decoration.colors.map((color, index) => <span key={index} className="inline-flex items-center gap-1.5 rounded-lg bg-white/70 px-2 py-1">
              <span aria-hidden="true" className="h-3 w-3 rounded-full border border-secondary/20" style={{ backgroundColor: resolveColorValue(color) }} />
              {color}
            </span>)}
          </dd>
        </div>}
        {decoration.decorType && <div><dt className="font-semibold">Tip decor</dt><dd>{decoration.decorType}</dd></div>}
        {decoration.decorDetails && <div><dt className="font-semibold">Detalii decor</dt><dd className="whitespace-pre-wrap">{decoration.decorDetails}</dd></div>}
        {decoration.observations && <div><dt className="font-semibold">Observații</dt><dd className="whitespace-pre-wrap">{decoration.observations}</dd></div>}
      </> : <div><dt className="sr-only">Detalii decor</dt><dd>Nespecificat</dd></div>}
      {delivery && <div>
        <dt className="font-semibold">{delivery.deliveryMethod === 'livrare' ? 'Livrare la adresă' : 'Ridicare din cofetărie'}</dt>
        <dd>{[delivery.location || delivery.address, formatBucharestDate(delivery.pickupDate), delivery.pickupTime].filter(Boolean).join(' · ')}</dd>
      </div>}
      </dl>
    </div>
  )
}
