import { getSingboxClient, probeSingboxChannel } from '@/api/singbox/client'
import type { StreamHandle } from '@/api/singbox/streams'
import { subscribeStream } from '@/api/singbox/subscriptions'
import { defaultConfig } from '@/assembly/config'
import { proxyGroupList, proxyMap, proxyProviederList } from '@/assembly/proxies/state'
import { LOG_LEVEL } from '@/constant'
import {
  ConnectionEventType,
  LogLevel as PbLogLevel,
  type ConnectionEvents,
  type Group,
  type GroupItem,
  type Groups,
  type OutboundList,
  type Connection as PbConnection,
  type Log as PbLog,
  type Status,
} from '@/gen/daemon/started_service_pb'
import { iconReflectList, speedtestTimeout } from '@/store/settings'
import { activeBackend } from '@/store/setup'
import type { Config, Connection, Log, Proxy } from '@/types'
import { shallowRef } from 'vue'
import type {
  ConnectionAccessor,
  ConnectionsPayload,
  Driver,
  MemorySample,
  ProxiesPayload,
  RulesPayload,
  Stream,
  TrafficSample,
} from './types'

const unsupported = (feature: string) =>
  Promise.reject(new Error(`sing-box: ${feature} unsupported`))

// --- Shared status stream (traffic / memory) ---

type StatusListener = (status: Status) => void

const statusListeners = new Set<StatusListener>()
let statusHandle: { close: () => void } | null = null
let latestStatus: Status | null = null

const closeSharedStatusStream = () => {
  statusHandle?.close()
  statusHandle = null
  latestStatus = null
}

const ensureSharedStatusStream = () => {
  if (statusHandle) return
  statusHandle = subscribeStream<Status>('status', (status) => {
    latestStatus = status
    statusListeners.forEach((listener) => listener(status))
  })
}

const subscribeStatus = <T>(map: (status: Status) => T): Stream<T> => {
  const data = shallowRef<T>()
  const listener: StatusListener = (status) => {
    data.value = map(status)
  }

  statusListeners.add(listener)
  ensureSharedStatusStream()
  if (latestStatus) listener(latestStatus)

  return {
    data,
    close: () => {
      statusListeners.delete(listener)
      if (statusListeners.size === 0) closeSharedStatusStream()
    },
  }
}

const createTrafficStream = (): Stream<TrafficSample> =>
  subscribeStatus((status) => ({
    down: Number(status.downlink),
    up: Number(status.uplink),
    downTotal: Number(status.downlinkTotal),
    upTotal: Number(status.uplinkTotal),
  }))

const createMemoryStream = (): Stream<MemorySample> =>
  subscribeStatus((status) => ({
    inuse: Number(status.memory),
  }))

// --- Proxies (stream-driven SubscribeGroups / SubscribeOutbounds) ---

const getHistoryFromItem = (item: GroupItem): Proxy['history'] =>
  item.urlTestDelay > 0
    ? [
        {
          time: new Date(Number(item.urlTestTime) * 1000).toISOString(),
          delay: item.urlTestDelay,
        },
      ]
    : []

const nodeToProxy = (item: GroupItem): Proxy => ({
  name: item.tag,
  type: item.type,
  now: '',
  history: getHistoryFromItem(item),
  extra: {},
  icon: '',
})

let groups = new Map<string, Group>()
let outbounds = new Map<string, GroupItem>()
let proxyHandles: StreamHandle[] = []
let proxySessionKey = ''
let proxyReady: Promise<void> | null = null
let rejectProxyReady: ((reason: Error) => void) | null = null

type URLTestWaiter = {
  resolve: () => void
  reject: (reason: Error) => void
  timer: ReturnType<typeof setTimeout>
}

const urlTestWaiters = new Set<URLTestWaiter>()

const resolveURLTestWaiters = () => {
  for (const waiter of urlTestWaiters) {
    clearTimeout(waiter.timer)
    waiter.resolve()
  }
  urlTestWaiters.clear()
}

const rejectURLTestWaiters = (reason: Error) => {
  for (const waiter of urlTestWaiters) {
    clearTimeout(waiter.timer)
    waiter.reject(reason)
  }
  urlTestWaiters.clear()
}

const waitForURLTestResult = (timeout: number) => {
  let waiter!: URLTestWaiter
  const promise = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => {
        urlTestWaiters.delete(waiter)
        reject(new Error('sing-box URL test result timeout'))
      },
      Math.max(5000, timeout) + 1000,
    )

    waiter = { resolve, reject, timer }
    urlTestWaiters.add(waiter)
  })

  return {
    promise,
    cancel: () => {
      clearTimeout(waiter.timer)
      urlTestWaiters.delete(waiter)
    },
  }
}

const buildProxiesPayload = (): ProxiesPayload => {
  const proxies: Record<string, Proxy> = {}

  for (const item of outbounds.values()) {
    proxies[item.tag] = nodeToProxy(item)
  }
  for (const group of groups.values()) {
    for (const item of group.items) {
      if (!proxies[item.tag]) proxies[item.tag] = nodeToProxy(item)
    }
  }
  for (const group of groups.values()) {
    proxies[group.tag] = {
      name: group.tag,
      type: group.type,
      now: group.selected,
      all: group.items.map((i) => i.tag),
      selectable: group.selectable,
      history: [],
      extra: {},
      icon: '',
    }
  }
  for (const group of groups.values()) {
    for (const item of group.items) {
      const node = proxies[item.tag]
      if (node && !node.all?.length && item.urlTestDelay > 0) {
        node.history = getHistoryFromItem(item)
      }
    }
  }
  for (const iconReflect of iconReflectList.value) {
    const node = proxies[iconReflect.name]
    if (node) node.icon = iconReflect.icon
  }

  return { proxies, providers: [] }
}

const pushProxiesToState = () => {
  const { proxies } = buildProxiesPayload()
  proxyMap.value = proxies
  proxyGroupList.value = Array.from(groups.values())
    .filter((g) => g.items.length)
    .map((g) => g.tag)
  proxyProviederList.value = []
}

const closeProxyStreams = () => {
  proxyHandles.forEach((h) => h.close())
  proxyHandles = []
  rejectURLTestWaiters(new Error('sing-box proxy stream closed'))
  rejectProxyReady?.(new Error('sing-box proxy stream closed'))
  rejectProxyReady = null
  proxySessionKey = ''
  proxyReady = null
}

const resetState = () => {
  closeSharedStatusStream()
  closeProxyStreams()
  groups = new Map()
  outbounds = new Map()
}

const ensureProxySession = () => {
  const backend = activeBackend.value
  const client = getSingboxClient()?.client
  if (!backend || backend.type !== 'singbox' || !client) {
    closeProxyStreams()
    groups = new Map()
    outbounds = new Map()
    return
  }
  if (proxySessionKey === backend.uuid && proxyHandles.length) return

  closeProxyStreams()
  groups = new Map()
  outbounds = new Map()
  proxySessionKey = backend.uuid

  let resolveReady!: () => void
  let resolved = false
  proxyReady = new Promise<void>((resolve, reject) => {
    resolveReady = resolve
    rejectProxyReady = reject
  })
  // Prevent unhandled rejection when streams close while no caller awaits proxyReady.
  proxyReady.catch(() => {})

  proxyHandles = [
    subscribeStream<Groups>('groups', (msg) => {
      groups = new Map()
      for (const g of msg.group) groups.set(g.tag, g)
      pushProxiesToState()
      if (!resolved) {
        resolved = true
        rejectProxyReady = null
        resolveReady()
      } else {
        resolveURLTestWaiters()
      }
    }),
    subscribeStream<OutboundList>('outbounds', (msg) => {
      outbounds = new Map()
      for (const o of msg.outbounds) outbounds.set(o.tag, o)
      pushProxiesToState()
    }),
  ]
}

const runURLTest = async (outboundTag: string, timeout = speedtestTimeout.value) => {
  ensureProxySession()
  if (proxyReady) await proxyReady

  const client = getSingboxClient()?.client
  if (!client) return 0

  const result = waitForURLTestResult(timeout)
  try {
    await Promise.all([client.uRLTest({ outboundTag }), result.promise])
  } finally {
    result.cancel()
  }

  const node = outbounds.get(outboundTag)
  return node?.urlTestDelay ?? 0
}

// --- Logs ---

const logLevelToType = (level: PbLogLevel): Log['type'] => {
  switch (level) {
    case PbLogLevel.PANIC:
      return LOG_LEVEL.Panic
    case PbLogLevel.FATAL:
      return LOG_LEVEL.Fatal
    case PbLogLevel.ERROR:
      return LOG_LEVEL.Error
    case PbLogLevel.WARN:
      return LOG_LEVEL.Warning
    case PbLogLevel.DEBUG:
      return LOG_LEVEL.Debug
    case PbLogLevel.TRACE:
      return LOG_LEVEL.Trace
    default:
      return LOG_LEVEL.Info
  }
}

const logLevelFilterFromParam = (level?: string): PbLogLevel | null | undefined => {
  switch (level?.toLowerCase()) {
    case 'panic':
      return PbLogLevel.PANIC
    case 'fatal':
      return PbLogLevel.FATAL
    case 'error':
      return PbLogLevel.ERROR
    case 'warning':
    case 'warn':
      return PbLogLevel.WARN
    case 'info':
      return PbLogLevel.INFO
    case 'debug':
      return PbLogLevel.DEBUG
    case 'trace':
      return PbLogLevel.TRACE
    case 'silent':
      return null
    default:
      return undefined
  }
}

// --- Connections ---

const splitHostPort = (value: string): [string, string] => {
  if (!value) return ['', '']
  const idx = value.lastIndexOf(':')
  if (idx === -1) return [value, '']

  let host = value.slice(0, idx)
  const port = value.slice(idx + 1)

  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1)
  }

  return [host, port]
}

const asSingbox = (connection: Connection) => connection as PbConnection

const getNetwork = (c: PbConnection) => {
  const [, destinationPort] = splitHostPort(c.destination)
  if ((destinationPort === '443' || c.domain) && c.network === 'udp') {
    return 'quic'
  }
  return c.network
}

const getHostname = (c: PbConnection) => c.domain || splitHostPort(c.destination)[0]

const accessor: ConnectionAccessor = {
  chains: (connection) => {
    const c = asSingbox(connection)
    return c.chainList.length ? c.chainList : [c.outbound].filter(Boolean)
  },
  download: (connection) => Number(asSingbox(connection).downlinkTotal),
  upload: (connection) => Number(asSingbox(connection).uplinkTotal),
  start: (connection) => Number(asSingbox(connection).createdAt),
  rule: (connection) => asSingbox(connection).rule,
  rulePayload: () => '',
  sourceIP: (connection) => splitHostPort(asSingbox(connection).source)[0],
  sourcePort: (connection) => splitHostPort(asSingbox(connection).source)[1],
  network: (connection) => getNetwork(asSingbox(connection)),
  networkType: (connection) => {
    const c = asSingbox(connection)
    return `${c.inboundType} | ${getNetwork(c)}`
  },
  hostname: (connection) => getHostname(asSingbox(connection)),
  host: (connection) => {
    const c = asSingbox(connection)
    const [, destinationPort] = splitHostPort(c.destination)
    const host = getHostname(c)
    return host.includes(':') ? `[${host}]:${destinationPort}` : `${host}:${destinationPort}`
  },
  process: (connection) => {
    const processInfo = asSingbox(connection).processInfo
    const processPath = processInfo?.processPath ?? ''
    return processInfo?.packageNames[0] || processPath.replace(/^.*[/\\](.*)$/, '$1') || '-'
  },
  destination: (connection) => {
    const c = asSingbox(connection)
    return splitHostPort(c.destination)[0] || c.domain
  },
  inboundUser: (connection) => {
    const c = asSingbox(connection)
    return c.user || c.inbound || '-'
  },
  sniffHost: (connection) => asSingbox(connection).domain,
  remoteAddress: (connection) => asSingbox(connection).destination,
  isDirect: (connection) => asSingbox(connection).outboundType.toLowerCase() === 'direct',
  smartBlock: () => undefined,
}

const subscribeConnections = (): Stream<ConnectionsPayload> => {
  const data = shallowRef<ConnectionsPayload>()
  const conns = new Map<string, PbConnection>()
  let newlyClosed: PbConnection[] = []
  let timer: ReturnType<typeof setTimeout> | null = null

  const closeConn = (id: string, base?: PbConnection) => {
    const c = base ?? conns.get(id)
    conns.delete(id)
    if (c) newlyClosed.push(c)
  }

  const emit = () => {
    timer = null
    data.value = {
      connections: Array.from(conns.values()),
      closed: newlyClosed,
    }
    newlyClosed = []
  }

  const scheduleEmit = () => {
    if (timer) return
    timer = setTimeout(emit, 100)
  }

  const handle = subscribeStream<ConnectionEvents>('connections', (msg) => {
    if (msg.reset) conns.clear()

    for (const event of msg.events) {
      switch (event.type) {
        case ConnectionEventType.CONNECTION_EVENT_NEW:
          if (event.connection) {
            if (event.connection.closedAt > 0n) closeConn(event.id, event.connection)
            else conns.set(event.id, event.connection)
          }
          break
        case ConnectionEventType.CONNECTION_EVENT_UPDATE:
          if (event.connection) {
            if (event.connection.closedAt > 0n) closeConn(event.id, event.connection)
            else conns.set(event.id, event.connection)
          } else {
            const prev = conns.get(event.id)
            if (prev) {
              conns.set(event.id, {
                ...prev,
                uplinkTotal: prev.uplinkTotal + event.uplinkDelta,
                downlinkTotal: prev.downlinkTotal + event.downlinkDelta,
              })
            }
          }
          break
        case ConnectionEventType.CONNECTION_EVENT_CLOSED:
          closeConn(event.id, event.connection)
          break
      }
    }
    scheduleEmit()
  })

  return {
    data,
    close: () => {
      if (timer) clearTimeout(timer)
      handle.close()
    },
  }
}

// --- Driver export ---

export const singboxDriver: Driver = {
  type: 'singbox',
  reset: resetState,
  system: {
    probe: (backend, timeout, signal) => probeSingboxChannel(backend, timeout, signal),
    fetchVersion: async () => {
      const client = getSingboxClient()?.client
      if (!client) return ''
      const res = await client.getVersion({})
      return res.version || 'sing-box'
    },
    upgradeCore: () => unsupported('upgradeCore'),
    restartCore: () => unsupported('restartCore'),
    upgradeUI: () => unsupported('upgradeUI'),
    getStorage: () => Promise.resolve({}),
    setStorage: () => unsupported('setStorage'),
    deleteStorage: () => unsupported('deleteStorage'),
  },
  metrics: {
    traffic: createTrafficStream,
    memory: createMemoryStream,
    fetchRuntimeStats: () => unsupported('fetchRuntimeStats'),
  },
  proxies: {
    fetch: async () => {
      ensureProxySession()
      if (proxyReady) await proxyReady
      return buildProxiesPayload()
    },
    select: async (group, name) => {
      const client = getSingboxClient()?.client
      if (!client) return
      const session = proxyReady
      await client.selectOutbound({ groupTag: group, outboundTag: name })
      if (session !== proxyReady) return
      const target = groups.get(group)
      if (target) {
        target.selected = name
        pushProxiesToState()
      }
    },
    clearFixed: () => unsupported('clearFixed'),
    testNode: async (name, _url, timeout) => runURLTest(name, timeout),
    testProviderNode: () => unsupported('testProviderNode'),
    testGroup: async (group, _url, timeout) => {
      await runURLTest(group, timeout)
      const target = groups.get(group)
      const delays: Record<string, number> = {}
      if (target) {
        for (const item of target.items) {
          if (item.urlTestDelay > 0) delays[item.tag] = item.urlTestDelay
        }
      }
      return delays
    },
    updateProvider: () => unsupported('updateProvider'),
    healthCheckProvider: () => unsupported('healthCheckProvider'),
    fetchSmartWeights: () => unsupported('fetchSmartWeights'),
    flushSmartWeights: () => unsupported('flushSmartWeights'),
  },
  rules: {
    fetch: async (): Promise<RulesPayload> => ({ rules: [], providers: [] }),
    updateProvider: () => unsupported('updateProvider'),
    toggleDisabled: () => unsupported('toggleDisabled'),
  },
  config: {
    fetch: async (): Promise<Config> => {
      const client = getSingboxClient()?.client
      if (!client) return { ...defaultConfig }
      const status = await client.getClashModeStatus({})
      return {
        ...defaultConfig,
        mode: status.currentMode,
        'mode-list': status.modeList,
        modes: status.modeList,
      }
    },
    patch: async (cfg) => {
      if (typeof cfg.mode === 'string') {
        const client = getSingboxClient()?.client
        if (client) await client.setClashMode({ mode: cfg.mode })
      }
    },
    reload: () => unsupported('reload'),
    load: () => unsupported('load'),
    updateGeoData: () => unsupported('updateGeoData'),
    flushFakeIP: () => unsupported('flushFakeIP'),
    flushDNSCache: () => unsupported('flushDNSCache'),
    queryDNS: () => unsupported('queryDNS'),
  },
  logs: {
    subscribe: (level, onBatch) => {
      const levelFilter = logLevelFilterFromParam(level)
      return subscribeStream<PbLog>('logs', (msg) => {
        const batch: Log[] = []
        for (const m of msg.messages) {
          if (levelFilter === null || (levelFilter !== undefined && m.level > levelFilter)) continue
          batch.push({ type: logLevelToType(m.level), payload: m.message })
        }
        if (batch.length) onBatch(batch)
      })
    },
  },
  connections: {
    accessor,
    subscribe: subscribeConnections,
    disconnect: async (id) => {
      const client = getSingboxClient()?.client
      if (client) await client.closeConnection({ id })
    },
    disconnectAll: async () => {
      const client = getSingboxClient()?.client
      if (client) await client.closeAllConnections({})
    },
    block: () => unsupported('block'),
  },
}
