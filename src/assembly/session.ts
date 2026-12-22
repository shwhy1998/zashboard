import { activeBackend } from '@/store/setup'
import { watch } from 'vue'
import { can } from './backend'
import { fetchConfigs } from './config'
import { initConnections, stopConnections } from './connections'
import { driver } from './driver'
import { subscribeHybrid } from './hybrid'
import { initLogs, stopLogs } from './logs'
import { initSatistic, stopSatistic } from './overview'
import { fetchProxies } from './proxies'
import { resetSelections } from './proxies/actions'
import { fetchRules } from './rules'
import { probeActiveBackend } from './version'

const EVENT_DEBOUNCE = 400

let events: { close: () => void } | undefined
let refreshTimer: ReturnType<typeof setTimeout> | undefined

const scheduleRefresh = () => {
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => {
    fetchProxies().catch(() => {})
    fetchRules().catch(() => {})
    fetchConfigs().catch(() => {})
  }, EVENT_DEBOUNCE)
}

const stopEvents = () => {
  clearTimeout(refreshTimer)
  refreshTimer = undefined
  events?.close()
  events = undefined
}

const initEvents = () => {
  stopEvents()

  if (activeBackend.value?.type === 'hybrid') {
    events = subscribeHybrid()
    return
  }
  const subscribe = driver().events?.subscribe

  if (!subscribe || !can('backendEvents')) return

  events = subscribe((kind) => {
    if (kind === 'generation.changed') scheduleRefresh()
  })
}

let generation = 0
let previousDriver: ReturnType<typeof driver> | undefined
export const syncBackendState = async () => {
  const current = generation
  if (!activeBackend.value) return

  await probeActiveBackend().catch(() => {})
  if (generation !== current) return
  await Promise.allSettled([fetchConfigs(), fetchProxies(), fetchRules()])
}

export const startBackendSession = async () => {
  stopConnections()
  stopLogs()
  stopSatistic()
  stopEvents()
  const current = ++generation
  resetSelections()
  previousDriver?.reset?.()
  previousDriver = driver()

  if (!activeBackend.value) {
    probeActiveBackend()
    return
  }

  await probeActiveBackend().catch(() => {})
  if (generation !== current) return

  void fetchConfigs().catch(() => {})
  void fetchProxies().catch(() => {})
  void fetchRules().catch(() => {})
  initConnections()
  initLogs()
  initSatistic()
  initEvents()
}

watch(activeBackend, startBackendSession, { immediate: true, flush: 'sync' })
