import { useState, type FormEvent } from 'react'
import { usePickupLocations } from '../hooks/usePickupLocations'
import type { CakeDelivery, DeliveryMethod } from '../types/order.types'
import { getTodayString } from '../utils/date'
import OrderTimeFields from './OrderTimeFields'

type Props = {
  cakeNumber: number
  delivery: CakeDelivery
  onSave: (delivery?: CakeDelivery) => void
  onCancel: () => void
}

export default function CakeDeliveryEditor({ cakeNumber, delivery, onSave, onCancel }: Props) {
  const [draft, setDraft] = useState({ ...delivery, pickupTime: delivery.pickupTime?.match(/^\d{2}:\d{2}/)?.[0] ?? null })
  const [destinationError, setDestinationError] = useState(false)
  const { locations } = usePickupLocations()
  const fieldStyle = 'input-neumorphic mt-1 w-full text-secondary'
  const atAddress = draft.deliveryMethod === 'livrare'

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!(atAddress ? draft.address?.trim() : draft.location?.trim())) {
      setDestinationError(true)
      return
    }
    onSave({
      ...draft,
      location: atAddress ? null : draft.location?.trim() || null,
      address: atAddress ? draft.address?.trim() || null : null,
      pickupTime: draft.pickupTime || null,
    })
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl border border-secondary/20 p-4" aria-label={`Livrare tort ${cakeNumber}`}>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-semibold text-secondary">
          Metodă de livrare
          <select className={fieldStyle} value={draft.deliveryMethod} onChange={(e) => setDraft({ ...draft, deliveryMethod: e.target.value as DeliveryMethod })}>
            <option value="ridicare">Ridicare din cofetărie</option>
            <option value="livrare">Livrare la adresă</option>
          </select>
        </label>
        <label className="text-sm font-semibold text-secondary">
          {atAddress ? 'Adresa de livrare' : 'Locație ridicare'}
          <input required className={fieldStyle} list={atAddress ? undefined : 'cake-pickup-locations'}
            value={(atAddress ? draft.address : draft.location) ?? ''}
            onChange={(e) => {
              setDestinationError(false)
              setDraft({ ...draft, [atAddress ? 'address' : 'location']: e.target.value })
            }} />
          <datalist id="cake-pickup-locations">
            {locations.map(location => <option key={location} value={location} />)}
          </datalist>
        </label>
        <label className="text-sm font-semibold text-secondary">
          Data livrării sau ridicării
          <input required type="date" min={getTodayString()} className={fieldStyle} value={draft.pickupDate}
            onChange={(e) => setDraft({ ...draft, pickupDate: e.target.value })} />
        </label>
        <OrderTimeFields label="Ora" className={fieldStyle} value={draft.pickupTime ?? ''}
          onChange={pickupTime => setDraft({ ...draft, pickupTime })} />
      </div>
      {destinationError && <p role="alert" className="text-sm text-red-700">Completează adresa sau locația de ridicare.</p>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className="btn-active rounded-xl px-4 py-2 text-sm font-bold">Salvează livrarea</button>
        <button type="button" className="btn-neumorphic rounded-xl px-4 py-2 text-sm font-semibold text-secondary" onClick={() => onSave()}>
          Aceeași livrare ca la primul tort
        </button>
        <button type="button" className="px-3 py-2 text-sm font-semibold text-secondary" onClick={onCancel}>Anulează</button>
      </div>
    </form>
  )
}
