import type { ProbeResult } from '@/helper/connectivity'
import { validHybridAddress, getUrlFromBackend } from '@/helper/utils'
import { activeBackend } from '@/store/setup'
import type { Backend, Config, Proxy, Rule } from '@/types'
import axios from 'axios'
import { debounce } from 'lodash'
import ReconnectingWebSocket from 'reconnectingwebsocket'
import { shallowRef } from 'vue'
import './http'

export const fetchClashVersion = () => axios.get<{ version: string }>('/version')

export const fetchProxiesAPI = () => {
  return axios.get<{ proxies: Record<string, Proxy> }>('/proxies')
}

export const selectProxyAPI = (proxyGroup: string, name: string) => {
  return axios.put(`/proxies/${encodeURIComponent(proxyGroup)}`, { name })
}

export const deleteFixedProxyAPI = (proxyGroup: string) => {
  return axios.delete(`/proxies/${encodeURIComponent(proxyGroup)}`)
}

export const fetchProxyLatencyAPI = (proxyName: string, url: string, timeout: number) => {
  return axios.get<{ delay: number }>(`/proxies/${encodeURIComponent(proxyName)}/delay`, {
    params: {
      url,
      timeout,
    },
    timeout: Math.max(timeout + 3000, 15000),
  })
}

export const fetchProxyGroupLatencyAPI = (proxyName: string, url: string, timeout: number) => {
  return axios.get<Record<string, number>>(`/group/${encodeURIComponent(proxyName)}/delay`, {
    params: {
      url,
      timeout,
    },
    timeout: Math.max(timeout + 3000, 15000),
  })
}

export const fetchRulesAPI = () => {
  return axios.get<{ rules: Rule[] }>('/rules')
}

export const disconnectClashByIdAPI = (id: string) => {
  return axios.delete(`/connections/${encodeURIComponent(id)}`)
}

export const disconnectAllClashAPI = () => {
  return axios.delete('/connections')
}

export const getConfigsAPI = () => {
  return axios.get<Config>('/configs')
}

export const patchConfigsAPI = (configs: Record<string, string | boolean | object | number>) => {
  return axios.patch('/configs', configs)
}

export const flushDNSCacheAPI = () => {
  return axios.post('/cache/dns/flush')
}

export const createClashWebSocket = <T>(url: string, searchParams?: Record<string, string>) => {
  const backend = activeBackend.value!
  const resurl = new URL(`${getUrlFromBackend(backend).replace(/^http/, 'ws')}/${url}`)

  resurl.searchParams.append('token', backend.password || '')

  if (searchParams) {
    Object.entries(searchParams).forEach(([key, value]) => {
      resurl.searchParams.append(key, value)
    })
  }

  const data = shallowRef<T>()
  const websocket = new ReconnectingWebSocket(resurl.toString())

  const messageHandler = ({ data: message }: { data: string }) => {
    try {
      data.value = JSON.parse(message)
    } catch {
      // ignore malformed websocket payload
    }
  }

  const debouncedHandler = url === 'logs' ? null : debounce(messageHandler, 100)
  websocket.onmessage = debouncedHandler ?? messageHandler

  const close = () => {
    debouncedHandler?.cancel()
    websocket.close()
  }

  return {
    data,
    close,
  }
}

export const probeClashChannel = async (
  backend: Backend,
  timeout: number,
  signal?: AbortSignal,
): Promise<ProbeResult> => {
  if (backend.type === 'hybrid' && !validHybridAddress(backend)) {
    return { ok: false, latency: 0, kind: 'http', message: 'Invalid hybrid address' }
  }
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeout)
  const onAbort = () => controller.abort()

  signal?.addEventListener('abort', onAbort, { once: true })

  const startAt = Date.now()
  const latency = () => Date.now() - startAt

  try {
    const res = await fetch(`${getUrlFromBackend(backend)}/version`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${backend.password}`,
      },
      signal: controller.signal,
    })

    if (res.ok) {
      const data = await res.json().catch((error) => {
        if (controller.signal.aborted) throw error
        return null
      })

      if (typeof data?.version === 'string' && data.version.length > 0) {
        return { ok: true, latency: latency() }
      }

      return {
        ok: false,
        latency: latency(),
        kind: 'http',
        message: 'Invalid Clash API version response',
      }
    }

    return {
      ok: false,
      latency: latency(),
      kind: res.status === 401 ? 'unauthorized' : 'http',
      message: `HTTP ${res.status}`,
    }
  } catch (e) {
    return {
      ok: false,
      latency: latency(),
      kind: controller.signal.aborted ? 'timeout' : 'network',
      message: e instanceof Error ? e.message : String(e),
    }
  } finally {
    clearTimeout(timeoutId)
    signal?.removeEventListener('abort', onAbort)
  }
}
