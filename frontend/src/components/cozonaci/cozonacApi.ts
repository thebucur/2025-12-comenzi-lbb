import { useCallback, useEffect, useRef, useState } from 'react'
import { isAxiosError } from 'axios'
import api, { orderEditAuthorization } from '../../services/api'
import { isLabPickup, requestId, stockRequest, type StockChange } from './schedule'
import type { CozonacBootstrap, CozonacItem, CozonacOrder } from './types'

export function cozonacError(error: unknown, fallback: string) {
  return isAxiosError(error) && typeof error.response?.data?.error === 'string' ? error.response.data.error : fallback
}

export async function changeHandover({ id, deliveredAt }: CozonacOrder, refresh: () => Promise<void>) {
  try {
    if (deliveredAt) {
      await api.post('/cozonaci/undeliver', { id, deliveredAt }, orderEditAuthorization())
    } else {
      await api.post('/cozonaci/deliver', { id }, orderEditAuthorization())
    }
  } finally {
    await refresh()
  }
}

// Only counter pickups finish in the lab. For a shop or courier, reserve the
// products by dispatching them and leave the customer handover independent.
export function useLabHandover() {
  const keys = useRef(new Map<string, string>())
  return async (orders: CozonacOrder[], options: { allocate?: boolean; freeItems?: CozonacItem[] } = {}) => {
    if (!orders.length) return
    const first = orders[0]
    const ids = orders.map(order => order.id).sort()
    if (isLabPickup(first)) {
      const path = ids.length === 1 ? '/cozonaci/deliver' : '/cozonaci/deliver-batch'
      const body = ids.length === 1 ? { id: first.id } : { ids }
      await api.post(path, { ...body, labPickupOnly: true }, orderEditAuthorization())
      return
    }
    const path = options.allocate ? '/cozonaci/allocate' : '/cozonaci/dispatch'
    const body = { ids, locationId: first.locationId, freeItems: options.freeItems ?? [], pendingOnly: !first.deliveredAt }
    const key = JSON.stringify([path, body])
    const id = keys.current.get(key) ?? requestId()
    keys.current.set(key, id)
    await api.post(path, { ...body, requestId: id }, orderEditAuthorization())
    keys.current.delete(key)
  }
}

export function useCozonacBootstrap(admin: boolean, from: string, to: string, dispatchHistory = false) {
  const [data, setData] = useState<CozonacBootstrap | null>(null)
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  const active = useRef<{ admin: boolean; from: string; to: string; version?: string }>()

  const refresh = useCallback(async (poll = false) => {
    const range = active.current
    if (!range) return
    const { admin, from, to } = range
    if (!from || !to || from > to || document.visibilityState === 'hidden') return
    if (poll && controller.current) return
    controller.current?.abort()
    const request = new AbortController()
    controller.current = request
    try {
      const response = await api.get<CozonacBootstrap>('/cozonaci/bootstrap', {
        ...orderEditAuthorization(admin),
        params: { from, to, dispatchHistory: dispatchHistory || undefined, version: poll ? range.version : undefined },
        signal: request.signal,
      })
      if (request.signal.aborted) return
      if (response.status !== 204) {
        range.version = response.data.version
        setData(response.data)
      }
      setError('')
    } catch (reason) {
      if (!request.signal.aborted) setError(cozonacError(reason, 'Nu am putut actualiza datele despre cozonaci.'))
    } finally {
      if (controller.current === request) controller.current = null
    }
  }, [dispatchHistory])

  useEffect(() => {
    if (!from || !to || from > to) return
    active.current = { admin, from, to }
    void refresh()
    const poll = () => void refresh(true)
    const visibilityChanged = () => {
      if (document.visibilityState === 'hidden') controller.current?.abort()
      else poll()
    }
    const timer = window.setInterval(poll, 15_000)
    document.addEventListener('visibilitychange', visibilityChanged)
    return () => {
      document.removeEventListener('visibilitychange', visibilityChanged)
      window.clearInterval(timer)
      controller.current?.abort()
      active.current = undefined
    }
  }, [refresh, admin, from, to])

  return { data, error, refresh }
}

type SearchPage = { orders: CozonacOrder[]; next: number | null }

export function useOrderSearch(admin: boolean, q: string, protocol: string) {
  const [results, setResults] = useState<SearchPage>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController>()

  const load = useCallback(async (previous?: SearchPage, minRows = 0) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError('')
    try {
      // When an action changes a row, refresh the pages the user already opened.
      const orders = previous ? [...previous.orders] : []
      let before: number | null | undefined = previous?.next
      do {
        const { data } = await api.get<SearchPage>('/cozonaci/search', {
          ...orderEditAuthorization(admin), signal: controller.signal,
          params: { q: q || undefined, protocol: protocol || undefined, before },
        })
        if (controller.signal.aborted) return
        orders.push(...data.orders)
        before = data.next
      } while (before && orders.length < minRows)
      setResults({ orders, next: before })
    } catch (reason) {
      if (!controller.signal.aborted) setError(cozonacError(reason, 'Nu am putut căuta comenzile.'))
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [admin, q, protocol])

  useEffect(() => {
    setResults(undefined)
    setError('')
    if (!q && !protocol) return
    setLoading(true)
    const timer = window.setTimeout(() => void load(), q ? 250 : 0)
    return () => {
      window.clearTimeout(timer)
      request.current?.abort()
    }
  }, [load, q, protocol])

  return { results, loading, error, more: () => load(results), refresh: () => load(undefined, results?.orders.length) }
}

// An ambiguous response must be resolved with the original payload, even if polling has changed the balance.
export function useStockRequest() {
  const [pending, setPending] = useState<ReturnType<typeof stockRequest>>()
  async function save(change: StockChange) {
    const operation = stockRequest(change, pending)
    try {
      await api.post('/cozonaci/stock', operation, orderEditAuthorization())
      setPending(undefined)
    } catch (error) {
      const status = isAxiosError(error) ? error.response?.status : undefined
      setPending(status && [400, 403, 404, 409].includes(status) ? undefined : operation)
      throw error
    }
  }
  return { save, pending }
}

export async function openPdf(path: string, admin: boolean, payload?: object, downloadName?: string) {
  const config = { ...orderEditAuthorization(admin), responseType: 'blob' as const }
  const { data } = payload ? await api.post<Blob>(path, payload, config) : await api.get<Blob>(path, config)
  const url = URL.createObjectURL(data)
  const key = path.split('/').at(-1)?.slice(0, 8)
  const filename = path.includes('summary') ? 'sumar-cozonaci.pdf'
    : path.includes('/hour/') ? `raport-interval-cozonaci-${key}.pdf` : `fisa-livrare-${key}.pdf`
  downloadPdf(url, downloadName ?? filename)
  window.setTimeout(() => URL.revokeObjectURL(url), 120_000)
}

export function downloadPdf(url: string, filename: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
}

export function usePagedHistory<T>(resource: 'inventory-history' | 'reports/archive' | 'free-history', filter: string, admin: boolean) {
  const [rows, setRows] = useState<T[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const request = useRef<AbortController>()
  const load = useCallback(async (after?: string) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError('')
    try {
      const inventory = resource === 'inventory-history'
      const { data } = await api.get<{ movements: T[]; reports: T[]; next: string | null }>(`/cozonaci/${resource}`, {
        ...orderEditAuthorization(admin), signal: controller.signal,
        params: inventory ? { locationId: filter, after } : { type: filter, after },
      })
      if (controller.signal.aborted) return
      const page = resource === 'reports/archive' ? data.reports : data.movements
      setRows(current => after ? [...current, ...page] : page)
      setNext(data.next)
    } catch (reason) {
      if (!controller.signal.aborted) setError(cozonacError(reason, 'Istoricul nu s-a putut încărca.'))
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [resource, filter, admin])
  useEffect(() => {
    void load()
    return () => request.current?.abort()
  }, [load])
  return { rows, next, loading, error, load }
}
