import api from '../services/api'
import { resolvePhotoUrl } from './photoUpload'

export function getAbsoluteImageUrl(url: string): string {
  if (!url || typeof url !== 'string') return ''
  try {
    return resolvePhotoUrl(url, api.defaults.baseURL, window.location.origin)
  } catch {
    return ''
  }
}
