import { useEffect, useRef } from 'react'
import { useOrder } from '../context/OrderContext'
import api from '../services/api'
import { newOrderId } from '../utils/photoUpload'

type PendingPhotos = {
  photos: { url: string }[]
  otherProductPhotos: { url: string }[]
  foaieDeZahar: { url: string } | null
}

// All three photo categories share one draft in the original wizard.
export function useDraftPhotos(paused = false) {
  const { order, updateOrder } = useOrder()
  const sessionId = order.uploadSessionId
  const revision = useRef(0)
  const ensureSession = () => {
    if (sessionId) return sessionId
    const id = newOrderId()
    updateOrder({ uploadSessionId: id })
    return id
  }

  useEffect(() => {
    if (!sessionId || order.orderNumber || paused) return
    let active = true
    let pending = false
    async function refresh() {
      if (pending || document.hidden) return
      pending = true
      const version = revision.current
      try {
        const { data } = await api.get<PendingPhotos>(`/upload/${sessionId}/photos`)
        if (!active || version !== revision.current) return
        const photos = data.photos.map(photo => photo.url)
        const otherProductPhotos = data.otherProductPhotos.map(photo => photo.url)
        const foaieDeZaharPhoto = data.foaieDeZahar?.url ?? null
        const same = (a: string[], b: string[]) => a.length === b.length && a.every((url, i) => url === b[i])
        updateOrder(current => {
          if (current.uploadSessionId !== sessionId || (same(photos, current.photos) &&
              same(otherProductPhotos, current.otherProductPhotos) && foaieDeZaharPhoto === current.foaieDeZaharPhoto)) return
          return { photos, otherProductPhotos, foaieDeZaharPhoto }
        })
      } catch {
        // Keep the latest preview until the next successful refresh.
      } finally {
        pending = false
      }
    }
    void refresh()
    const timer = window.setInterval(refresh, 2000)
    return () => { active = false; window.clearInterval(timer) }
  }, [sessionId, order.orderNumber, paused, updateOrder])

  return { sessionId, ensureSession, revision }
}
