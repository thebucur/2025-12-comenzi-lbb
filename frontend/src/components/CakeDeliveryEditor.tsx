import { useId, useState, type FormEvent } from 'react'
import { usePickupLocations } from '../hooks/usePickupLocations'
import type { CakeDelivery, DeliveryMethod } from '../types/order.types'
import { getTodayString } from '../utils/date'
import OrderTimeFields, { normalizeOrderTime } from './OrderTimeFields'

type Props = {
  cakeNumber: number
  delivery: CakeDelivery
  onSave: (delivery?: CakeDelivery) => void
  onCancel: () => void
}

export function CakeDeliveryFields({ draft, onChange, minDate }: {
  draft: CakeDelivery; onChange: (value: CakeDelivery) => void; minDate?: string
}) {
  const { locations } = usePickupLocations()
  const listId = useId()
  const fieldStyle = 'input-neumorphic mt-1 w-full min-w-0 text-secondary'
  const atAddress = draft.deliveryMethod === 'livrare'
  return <div className="grid gap-4 sm:grid-cols-2">
    <label className="min-w-0 text-sm font-semibold text-secondary">
      Metodă de livrare
      <select className={fieldStyle} value={draft.deliveryMethod} onChange={event => onChange({
        ...draft, deliveryMethod: event.target.value as DeliveryMethod, address: null, location: null,
      })}>
        <option value="ridicare">Ridicare din cofetărie sau laborator</option>
        <option value="livrare">Livrare la adresă</option>
      </select>
    </label>
    <label className="min-w-0 text-sm font-semibold text-secondary">
      {atAddress ? 'Adresa de livrare' : 'Locație ridicare'}
      <input required className={fieldStyle} list={atAddress ? undefined : listId}
        value={(atAddress ? draft.address : draft.location) ?? ''}
        onChange={event => onChange({ ...draft, [atAddress ? 'address' : 'location']: event.target.value })} />
      <datalist id={listId}>{locations.map(location => <option key={location} value={location} />)}</datalist>
    </label>
    <label className="min-w-0 text-sm font-semibold text-secondary">
      Data livrării sau ridicării
      <input required type="date" min={minDate} className={fieldStyle} value={draft.pickupDate}
        onChange={event => onChange({ ...draft, pickupDate: event.target.value })} />
    </label>
    <OrderTimeFields label="Ora" className={fieldStyle} value={draft.pickupTime ?? ''}
      onChange={pickupTime => onChange({ ...draft, pickupTime })} />
  </div>
}

export default function CakeDeliveryEditor({ cakeNumber, delivery, onSave, onCancel }: Props) {
  const [draft, setDraft] = useState<CakeDelivery>({ ...delivery, pickupTime: normalizeOrderTime(delivery.pickupTime) || null })
  const [destinationError, setDestinationError] = useState(false)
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
      <CakeDeliveryFields draft={draft} minDate={getTodayString()} onChange={next => {
        setDestinationError(false)
        setDraft(next)
      }} />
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
