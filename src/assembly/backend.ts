import { activeBackend } from '@/store/setup'
import { computed, ref } from 'vue'

export enum Core {
  Mihomo = 'mihomo',
  Honk = 'honk',
  Dae = 'dae',
  Singbox = 'singbox',
  Unknown = 'unknown',
}

export const core = ref<Core>(Core.Unknown)

export const resetCore = () => {
  core.value = Core.Unknown
}

export const showDisplayAllFeatures = computed(() => false)

export type Cap =
  | 'coreUpgrade'
  | 'coreRestart'
  | 'dashboardUpgrade'
  | 'reloadConfigs'
  | 'updateConfigs'
  | 'updateGeoDatabase'
  | 'syncSettings'
  | 'independentLatency'
  | 'coreUpdateCheck'
  | 'configPatch'
  | 'traceLogLevel'
  | 'silentLogLevel'
  | 'runtimeStats'
  | 'latencyTest'
  | 'proxyProviderUpdate'
  | 'proxyProviderHealthCheck'
  | 'ruleProviders'
  | 'flushDNSCache'
  | 'flushFakeIP'
  | 'dnsQuery'
  | 'connectionsClose'
  | 'connectionsFilterClose'
  | 'customTestUrl'
  | 'nodeLatencyTest'
  | 'metricsHistory'
  | 'backendEvents'
  | 'flows'
  | 'dnsCache'
  | 'dnsLog'
  | 'dnsRules'
  | 'routingTrace'
  | 'datapath'
  | 'runtimeSettings'
  | 'geodataSettings'
  | 'configSources'
  | 'configCreate'
  | 'configEdit'
  | 'entryManage'
  | 'groupConfigPatch'
  | 'lifecycleControl'

type Caps = Partial<Record<Cap, boolean>>

// Only expose capabilities supported by sing-box over Clash API.
// Mihomo / Honk / FakeIP / DNS query / Provider features are intentionally disabled.
const singboxClashCaps: Caps = {
  latencyTest: true,
  flushDNSCache: true,
  connectionsClose: true,
  customTestUrl: true,
  nodeLatencyTest: true,
}

// Native sing-box gRPC (daemon.StartedService) capabilities.
const singboxGrpcCaps: Caps = {
  traceLogLevel: true,
  silentLogLevel: true,
  latencyTest: true,
  connectionsClose: true,
  nodeLatencyTest: true,
}

const soft = computed<Caps>(() =>
  activeBackend.value?.type === 'singbox' ? singboxGrpcCaps : singboxClashCaps,
)

export const can = (cap: Cap): boolean => {
  if (!activeBackend.value) return false

  return soft.value[cap] === true
}
