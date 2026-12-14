import api from './api'
import { getLocalNetworkUrl } from '../utils/network'
import { phoneUploadUrl, type PhotoKind } from '../utils/photoUpload'

export async function createPhotoQr(sessionId: string, kind: PhotoKind, cake?: number) {
  const { data } = await api.post<{ token: string }>(`/upload/${sessionId}/qr`, { kind })
  const url = phoneUploadUrl(getLocalNetworkUrl(), sessionId, kind, data.token, cake)
  const { toDataURL } = await import('qrcode')
  return toDataURL(url, { errorCorrectionLevel: 'M', margin: 1, width: 300 })
}

export async function cancelPhotoSessions(ids: string[]) {
  const requests = ids.map(id => api.delete(`/upload/${id}`))
  const results = await Promise.allSettled(requests)
  if (results.some(result => result.status === 'rejected')) {
    alert('Unele sesiuni foto nu au putut fi închise. Codurile QR expiră automat în maximum 15 minute.')
  }
}
