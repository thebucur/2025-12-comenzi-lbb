import { useEffect, useState } from 'react'
import api from '../services/api'
import { useInstallationConfig } from './useInstallationConfig'

export const defaultPickupLocations = ['AFI PLOIEȘTI', 'CARAIMAN', 'CENTRU', 'NORD', 'TIMKEN']

type PickupLocations = { locations: string[]; ownLocationName: string | null }

export function usePickupLocations() {
  const config = useInstallationConfig()
  const [pickup, setPickup] = useState<PickupLocations>()

  useEffect(() => {
    const request = new AbortController()
    void api.get<PickupLocations>('/orders/delivery-locations', { signal: request.signal })
      .then(({ data }) => {
        if (!request.signal.aborted) setPickup(data)
      })
      .catch(() => { if (!request.signal.aborted) setPickup({ locations: [], ownLocationName: null }) })
    return () => request.abort()
  }, [])

  const fallback = config?.pickupLocations?.locations ?? defaultPickupLocations
  const fallbackLocations = fallback.some(name => name.trim().toUpperCase() === 'LABORATOR') ? fallback : [...fallback, 'LABORATOR']
  return {
    locations: pickup?.locations?.length ? pickup.locations : fallbackLocations,
    ownPickupLocation: pickup?.ownLocationName && pickup.locations.includes(pickup.ownLocationName) ? pickup.ownLocationName : null,
    usingFallback: pickup?.locations?.length === 0,
  }
}
