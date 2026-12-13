import { useEffect, useState } from 'react'
import api from '../services/api'
import { useInstallationConfig } from './useInstallationConfig'

export const defaultPickupLocations = ['AFI PLOIEȘTI', 'CARAIMAN', 'CENTRU', 'NORD', 'TIMKEN']

export function usePickupLocations() {
  const config = useInstallationConfig()
  const [deliveryLocations, setDeliveryLocations] = useState<string[] | null>(null)

  useEffect(() => {
    const request = new AbortController()
    void api.get<{ locations: string[] }>('/orders/delivery-locations', { signal: request.signal })
      .then(({ data }) => {
        if (!request.signal.aborted) setDeliveryLocations(Array.isArray(data.locations) ? data.locations : [])
      })
      .catch(() => { if (!request.signal.aborted) setDeliveryLocations([]) })
    return () => request.abort()
  }, [])

  return {
    locations: deliveryLocations?.length ? deliveryLocations : config?.pickupLocations?.locations ?? defaultPickupLocations,
    loaded: deliveryLocations !== null,
    usingFallback: deliveryLocations?.length === 0,
  }
}
