import { useStorage } from '@/composables/use-storage'
import { LOG_LEVEL } from '@/constant'
import { logRetentionLimit, sourceIPLabelList } from '@/store/settings'
import { activeBackend } from '@/store/setup'
import type { Log, LogWithSeq } from '@/types'
import dayjs from 'dayjs'
import { escapeRegExp, throttle } from 'lodash'
import { computed, ref, shallowRef, watch } from 'vue'
import { can, core, Core } from './backend'
import { configs } from './config'
import { driver } from './driver'

const SINGBOX_LOG_PREFIX_RE = /^\[\d+\s+[\d.]+(?:ns|us|µs|ms|s|m|h)+\]\s*/

export const extractLogType = (payload: string): string => {
  const stripped = payload.replace(SINGBOX_LOG_PREFIX_RE, '').trimStart()
  if (!stripped) return ''

  const colonMatch = stripped.match(/^([a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)?)(?:\[[^\]]*\])?:/)
  if (colonMatch) {
    return colonMatch[1]
  }

  const spaceIndex = stripped.indexOf(' ')
  const firstToken = spaceIndex === -1 ? stripped : stripped.slice(0, spaceIndex)
  return firstToken.replace(/:$/, '')
}

export const normalizeLogLevel = (level?: string): LOG_LEVEL | undefined => {
  if (!level) return undefined
  const lower = level.trim().toLowerCase()
  const mapped = lower === 'warn' ? LOG_LEVEL.Warning : lower
  return Object.values(LOG_LEVEL).includes(mapped as LOG_LEVEL) ? (mapped as LOG_LEVEL) : undefined
}

const URL_LOG_LEVELS: readonly LOG_LEVEL[] = [
  LOG_LEVEL.Trace,
  LOG_LEVEL.Debug,
  LOG_LEVEL.Info,
  LOG_LEVEL.Warning,
  LOG_LEVEL.Error,
]

export const applyUrlLogLevel = (level?: string): boolean => {
  const normalized = normalizeLogLevel(level)
  if (!normalized || !URL_LOG_LEVELS.includes(normalized)) return false
  logLevel.value = normalized
  if (cancel) initLogs()
  return true
}

export const logs = shallowRef<LogWithSeq[]>([])
export const isPaused = ref(false)
export const logLevel = useStorage<string>('config/log-level', LOG_LEVEL.Warning)

export const supportedLogLevels = computed(() => {
  const levels = [LOG_LEVEL.Debug, LOG_LEVEL.Info, LOG_LEVEL.Warning, LOG_LEVEL.Error]

  if (can('traceLogLevel')) levels.unshift(LOG_LEVEL.Trace)
  if (can('silentLogLevel')) levels.push(LOG_LEVEL.Silent)

  return levels
})

watch(
  () => configs.value['log-level'],
  (backendLevel) => {
    const normalized = normalizeLogLevel(backendLevel)
    if (!normalized || !supportedLogLevels.value.includes(normalized)) return
    if (logLevel.value === normalized) return

    logLevel.value = normalized
    if (cancel) initLogs()
  },
  { immediate: true },
)

watch(supportedLogLevels, (levels) => {
  if (!activeBackend.value || core.value === Core.Unknown) return
  if (levels.includes(logLevel.value as LOG_LEVEL)) return

  const fallback = normalizeLogLevel(configs.value['log-level'])
  logLevel.value = fallback && levels.includes(fallback) ? fallback : LOG_LEVEL.Warning
  if (cancel) initLogs()
})

const createSourceIPMatchers = () => {
  const matchers: [RegExp, string][] = []

  for (const { key, label, scope } of sourceIPLabelList.value) {
    if (!key) continue
    if (scope && !scope.includes(activeBackend.value?.uuid as string)) continue
    if (key.startsWith('/')) continue

    try {
      const escapedKey = escapeRegExp(key)
      if (key.includes(':')) {
        matchers.push([new RegExp(`${escapedKey}\\]:`, 'ig'), `${key}] (${label}) :`])
      } else {
        matchers.push([new RegExp(`${escapedKey}:`, 'ig'), `${key} (${label}) :`])
      }
    } catch {
      // skip malformed matcher entry
    }
  }

  return matchers
}

let cancel: (() => void) | undefined

export const initLogs = () => {
  stopLogs()

  let seq = 1
  let pending: LogWithSeq[] = []
  let matchers = createSourceIPMatchers()

  const flush = throttle(() => {
    logs.value = pending.concat(logs.value).slice(0, logRetentionLimit.value)
    pending = []
  }, 500)

  const stopWatch = watch(
    () => [sourceIPLabelList.value, activeBackend.value],
    () => (matchers = createSourceIPMatchers()),
    { deep: true },
  )

  const subscription = driver().logs.subscribe(logLevel.value, (batch: Log[]) => {
    for (const data of batch) {
      if (isPaused.value) {
        seq++
        continue
      }

      let payload = data.payload
      for (const [regex, label] of matchers) {
        payload = payload.replace(regex, label)
      }

      const normalizedType = normalizeLogLevel(data.type) ?? data.type

      pending.unshift({
        ...data,
        type: normalizedType,
        payload,
        time: dayjs().format('HH:mm:ss'),
        seq: seq++,
      })
    }

    const limit = Math.max(1, logRetentionLimit.value)
    if (pending.length > limit) {
      pending.length = limit
    }

    flush()
  })

  cancel = () => {
    stopWatch()
    flush.cancel()
    subscription.close()
  }
}

export const stopLogs = () => {
  cancel?.()
  cancel = undefined
  logs.value = []
}
