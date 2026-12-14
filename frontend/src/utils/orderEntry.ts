import type { Order } from '../types/order.types'
import { getPhoneValidationError } from './phone'

export function getOrderEntryErrors(order: Pick<Order,
  'deliveryMethod' | 'location' | 'address' | 'staffName' | 'clientName' | 'phoneNumber' | 'pickupDate'
>) {
  const errors: string[] = []
  if (!order.deliveryMethod) errors.push('Metoda de predare')
  if (order.deliveryMethod === 'ridicare' && !order.location?.trim()) errors.push('Cofetăria')
  if (order.deliveryMethod === 'livrare' && !order.address.trim()) errors.push('Adresa de livrare')
  if (!order.staffName?.trim()) errors.push('Numele angajatului')
  if (!order.clientName.trim()) errors.push('Numele clientului')
  const phoneError = getPhoneValidationError(order.phoneNumber)
  if (phoneError) errors.push(phoneError)
  if (!order.pickupDate) errors.push('Data ridicării sau livrării')
  return errors
}
