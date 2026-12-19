import { formatBucharestDate } from '../../utils/date'

export const button = 'btn-neumorphic rounded-xl px-4 py-2.5 text-sm font-bold text-secondary disabled:opacity-50'
export const primary = 'btn-active rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-50'
export const input = 'input-neumorphic w-full rounded-xl px-3 py-2 text-secondary'
export const categoryCard = 'card-neumorphic w-full p-3 sm:p-5'
export const categoryHeading = 'cozonac-heading min-h-12 cursor-pointer rounded-lg py-3 text-lg leading-6 font-bold text-secondary focus-visible:outline focus-visible:outline-purple-700'
export const categoryBody = 'cozonac-section-body border-t border-secondary/10 px-1 py-3 focus-visible:outline focus-visible:outline-purple-700'
export const timestamp = new Intl.DateTimeFormat('ro-RO', { timeZone: 'Europe/Bucharest', dateStyle: 'long', timeStyle: 'short' })
export const dateLabel = (day: string) => formatBucharestDate(`${day}T12:00:00`, { day: 'numeric', month: 'long', year: 'numeric' })
