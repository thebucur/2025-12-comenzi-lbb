const twoDigits = (value: number) => String(value).padStart(2, '0')

export const wholeDayHours = Array.from({ length: 24 }, (_, index) => twoDigits(index))
export const cakeOrderHours = wholeDayHours.slice(8, 23)
export const halfHourMinutes = ['00', '30']
export const quarterHourMinutes = ['00', '15', '30', '45']
export const allOrderMinutes = Array.from({ length: 60 }, (_, index) => twoDigits(index))

export function normalizeOrderTime(value?: string | null) {
  const time = /^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(value?.trim() ?? '')
  return time ? time[1].padStart(2, '0') + ':' + time[2] : ''
}

export default function OrderTimeFields({
  label, value, onChange, hours = wholeDayHours, minutes = allOrderMinutes, useCommon = false,
  emptyLabel = 'Fără oră', className = 'input-neumorphic w-full min-w-0 text-secondary',
}: {
  label: string
  value: string
  onChange: (value: string) => void
  hours?: readonly string[]
  minutes?: readonly string[]
  useCommon?: boolean
  emptyLabel?: string
  className?: string
}) {
  const [hour = '', minute = ''] = normalizeOrderTime(value).split(':')
  const hourChoices = hour && !hours.includes(hour) ? [...hours, hour].sort() : hours
  const minuteChoices = minute && !minutes.includes(minute) ? [...minutes, minute].sort() : minutes
  return <fieldset className="min-w-0">
    <legend className="text-sm font-bold text-secondary">{label}</legend>
    <div className="mt-1 grid grid-cols-[minmax(0,1.35fr)_auto_minmax(0,1fr)] items-center gap-2">
      <select aria-label={label + ' — ore'} className={className} value={useCommon && value === 'common' ? 'common' : hour}
        onChange={event => {
          const nextHour = event.target.value
          onChange(nextHour === 'common' || !nextHour ? nextHour : nextHour + ':' + (minutes.includes(minute) ? minute : minutes[0]))
        }}>
        {useCommon && <option value="common">Ora comună</option>}
        <option value="">{emptyLabel}</option>
        {hourChoices.map(choice => <option key={choice} value={choice}>{choice}</option>)}
      </select>
      <span aria-hidden="true" className="text-xl font-bold text-secondary">:</span>
      <select aria-label={label + ' — minute'} className={className} disabled={!hour} value={minute}
        onChange={event => onChange(hour + ':' + event.target.value)}>
        {!hour && <option value="">--</option>}
        {minuteChoices.map(choice => <option key={choice} value={choice}>{choice}</option>)}
      </select>
    </div>
  </fieldset>
}
