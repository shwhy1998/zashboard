import { MIN_PROXY_CARD_WIDTH, PROXY_CARD_SIZE } from '@/constant'
import type { Backend } from '@/types'
import { useMediaQuery } from '@vueuse/core'
import dayjs from 'dayjs'
import prettyBytes, { type Options } from 'pretty-bytes'

export const isPreferredDark = useMediaQuery('(prefers-color-scheme: dark)')
export const isMiddleScreen = useMediaQuery('(max-width: 768px)')
export const isPWA = (() => {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone
})()

export const prettyBytesHelper = (bytes: number, opts?: Options) => {
  return prettyBytes(Number.isFinite(bytes) ? bytes : 0, {
    binary: false,
    ...opts,
  })
}

export const prettySpeedHelper = (bytes: number, opts?: Options) => {
  const value = Number.isFinite(bytes) ? bytes : 0
  const maximumFractionDigits = opts?.maximumFractionDigits ?? 1

  return value < 1000
    ? `${(value / 1000).toFixed(maximumFractionDigits)} kB`
    : prettyBytesHelper(value, { maximumFractionDigits, ...opts })
}

export const fromNow = (timestamp: string | number) => {
  return dayjs(timestamp).fromNow()
}

export const prettyUptimeHelper = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return '-'

  const days = Math.floor(seconds / 86400)
  const time = dayjs.duration(seconds % 86400, 'seconds').format('HH:mm:ss')

  return days > 0 ? `${days}d ${time}` : time
}

export const getDashboardSettingsFromStorage = () => {
  const settings: Record<string, string> = {}

  for (const key in localStorage) {
    if (key.startsWith('config/')) {
      settings[key] = localStorage.getItem(key) as string
    }
  }

  return settings
}

export const applyDashboardSettingsToStorage = (settings: Record<string, unknown>) => {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return
  }

  for (const [key, value] of Object.entries(settings)) {
    if (key.startsWith('config/') && typeof value === 'string') {
      localStorage.setItem(key, value)
    }
  }
}

export const exportSettings = () => {
  const settings = getDashboardSettingsFromStorage()
  const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'zashboard-settings'
  a.click()
  URL.revokeObjectURL(url)
}

export const resetSettings = () => {
  const keysToReset = Object.keys(localStorage).filter((key) => {
    return key.startsWith('config/')
  })

  keysToReset.forEach((key) => localStorage.removeItem(key))
  window.location.reload()
}

export const getHostFromBackend = (end: { host: string; port: string }) => {
  const host = end.host.includes(':') && !end.host.startsWith('[') ? `[${end.host}]` : end.host

  return `${host}:${end.port}`
}

export const validHybridAddress = (b: Omit<Backend, 'uuid'>) => {
  const port = (v: string) => /^\d{1,5}$/.test(v) && +v > 0 && +v <= 65535
  return (
    (b.protocol === 'http' || b.protocol === 'https') &&
    !!b.host &&
    !/[\s/@?#\\]/.test(b.host) &&
    port(b.port) &&
    port(b.grpcPort || '9091') &&
    (!b.secondaryPath || b.secondaryPath.startsWith('/')) &&
    !/[\r\n]/.test(b.grpcSecret || '')
  )
}

export const getUrlFromBackend = (end: {
  protocol: string
  host: string
  port: string
  secondaryPath?: string
}) => {
  return `${end.protocol}://${getHostFromBackend(end)}${end.secondaryPath || ''}`
}

export const getSingboxUrlFromBackend = (
  end: Pick<Backend, 'type' | 'protocol' | 'host' | 'port'>,
) => {
  if (end.type !== 'singbox' || !end.host) return ''
  return `${end.protocol}://${getHostFromBackend(end)}`
}

export const getSingboxSecret = (end: Pick<Backend, 'type' | 'password'>) =>
  end.type === 'singbox' ? end.password || '' : ''

export const getBackendProbeUrl = (end: Omit<Backend, 'uuid'>) =>
  end.type === 'singbox' ? getSingboxUrlFromBackend(end) : getUrlFromBackend(end)

export const getLabelFromBackend = (end: Omit<Backend, 'uuid'>) => {
  return end.label || getHostFromBackend(end)
}

export const getMinCardWidth = (size: PROXY_CARD_SIZE) => {
  return size === PROXY_CARD_SIZE.LARGE ? MIN_PROXY_CARD_WIDTH.LARGE : MIN_PROXY_CARD_WIDTH.SMALL
}

export const PROXIES_PARENT_CLASS = 'proxies-scrollable-parent'

const getProtocolFromQuery = (query: URLSearchParams) => {
  const protocol = query.get('protocol')

  if (protocol === 'http' || protocol === 'https') {
    return protocol
  }
  if (query.get('http')) {
    return 'http'
  }
  if (query.get('https')) {
    return 'https'
  }

  return window.location.protocol.replace(':', '')
}

const getUrlQuery = () => {
  const query = new URLSearchParams(window.location.search)

  new URLSearchParams(location.hash.match(/\?.*$/)?.[0]).forEach((value, key) =>
    query.set(key, value),
  )

  return query
}

const getBackendFromQuery = (
  query: URLSearchParams,
  host: string,
  port: string,
): Omit<Backend, 'uuid'> => ({
  type:
    query.get('type') === 'hybrid'
      ? 'hybrid'
      : query.get('type') === 'singbox'
        ? 'singbox'
        : 'clash',
  ...(query.get('type') === 'hybrid'
    ? { grpcPort: query.get('grpcPort') || '9091', grpcSecret: query.get('grpcSecret') || '' }
    : {}),
  protocol: getProtocolFromQuery(query),
  secondaryPath: query.get('secondaryPath') || '',
  host,
  port,
  password: query.get('secret') || '',
  label: query.get('label') || '',
  disableUpgradeCore:
    query.get('disableUpgradeCore') === '1' || query.get('disableUpgradeCore') === 'core',
  disableTunMode: query.get('disableTunMode') === '1' || query.get('disableTunMode') === 'tun',
})

export const consumeLogLevelFromUrl = (): string => {
  const query = getUrlQuery()
  const raw = query.get('logLevel')?.trim() || ''

  if (!raw) return ''

  const url = new URL(location.href)
  const [route, params] = url.hash.split('?')
  const hash = new URLSearchParams(params)
  hash.delete('logLevel')
  url.searchParams.delete('logLevel')
  url.hash = route + (hash.size ? '?' + hash : '')
  history.replaceState(history.state, '', url)
  return raw
}

export const getBackendFromUrl = () => {
  const query = getUrlQuery()

  if (!query.has('hostname')) return null

  const url = new URL(location.href)
  const [route, params] = url.hash.split('?')
  const hash = new URLSearchParams(params)
  for (const key of [
    'secret',
    'grpcSecret',
    'hostname',
    'grpcPort',
    'port',
    'type',
    'secondaryPath',
    'protocol',
    'http',
    'https',
    'logLevel',
    'label',
    'disableUpgradeCore',
    'disableTunMode',
  ]) {
    hash.delete(key)
    url.searchParams.delete(key)
  }
  url.hash = route + (hash.size ? '?' + hash : '')
  history.replaceState(history.state, '', url)
  return getBackendFromQuery(query, query.get('hostname')!, query.get('port') || '9090')
}

export const getOriginBackend = () => {
  const { protocol, hostname, port } = window.location

  if (protocol !== 'http:' && protocol !== 'https:') return null

  return {
    ...getBackendFromQuery(getUrlQuery(), hostname, port || (protocol === 'https:' ? '443' : '80')),
    protocol: protocol.slice(0, -1),
  }
}
