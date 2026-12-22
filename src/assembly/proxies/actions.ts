import { can, core, Core } from '@/assembly/backend'
import { flushDNSCache } from '@/assembly/config'
import { activeConnections, connectionAccessor, disconnectById } from '@/assembly/connections'
import { driver } from '@/assembly/driver'
import { GLOBAL, IPV6_TEST_URL, NOT_CONNECTED, PROXY_TYPE } from '@/constant'
import { notifyRequestError } from '@/helper/request-error'
import {
  automaticDisconnection,
  flushDNSCacheOnProxySwitch,
  iconReflectList,
  IPv6test,
} from '@/store/settings'
import { activeBackend } from '@/store/setup'

import type { Proxy } from '@/types'
import { last } from 'lodash'
import { ref } from 'vue'
import { IPv6Map, proxyGroupList, proxyMap, proxyProviederList } from './state'

const getIPv6FromExtra = (proxy: Proxy) => {
  const ipv6History = proxy.extra?.[IPV6_TEST_URL]?.history

  return (last(ipv6History)?.delay ?? NOT_CONNECTED) > NOT_CONNECTED
}

export const proxyReadFailed = ref(false)
let revision = 0
let session = 0
let lastSwitch: { group: string; name: string } | undefined
let flushTimer: ReturnType<typeof setTimeout> | undefined
const queues = new Map<string, { name: string; done: Promise<void> }>()

export function resetSelections() {
  session++
  proxyReadFailed.value = false
  lastSwitch = undefined
  revision++
  queues.clear()
  clearTimeout(flushTimer)
  proxyMap.value = {}
  proxyGroupList.value = []
}

export const fetchProxies = async (isCurrent = () => true) => {
  const request = ++revision
  const { proxies, providers } = await driver()
    .proxies.fetch()
    .catch((error) => {
      if (request === revision && isCurrent()) proxyReadFailed.value = true
      throw error
    })
  if (request !== revision || !isCurrent()) {
    return
  }

  proxyReadFailed.value = false
  const sortIndex = proxies[GLOBAL]?.all ?? []
  const allProviderProxies: Record<string, Proxy> = {}

  for (const provider of providers) {
    for (const proxy of provider.proxies) {
      proxy['provider-name'] ||= provider.name
      allProviderProxies[proxy.name] = proxy
    }
  }

  proxyMap.value = {
    ...allProviderProxies,
    ...proxies,
  }
  proxyGroupList.value = Object.values(proxies)
    .filter((proxy) => proxy.all?.length && proxy.name !== GLOBAL)
    .sort((prev, next) => {
      const prevIndex = sortIndex.indexOf(prev.name)
      const nextIndex = sortIndex.indexOf(next.name)

      if (prevIndex === -1 && nextIndex === -1) {
        return 0
      }
      if (prevIndex === -1) {
        return 1
      }
      if (nextIndex === -1) {
        return -1
      }
      return prevIndex - nextIndex
    })
    .map((proxy) => proxy.name)

  proxyProviederList.value = providers

  let includesSmartGroup = false

  Object.entries(proxyMap.value).forEach(([name, proxy]) => {
    const iconReflect = iconReflectList.value.find((icon) => icon.name === name)

    if (iconReflect) {
      proxyMap.value[name].icon = iconReflect.icon
    }
    if (IPv6test.value && getIPv6FromExtra(proxy)) {
      IPv6Map.value[name] = true
    }

    if (proxy.type.toLowerCase() === PROXY_TYPE.Smart) {
      includesSmartGroup = true
    }
  })

  if (includesSmartGroup) {
  }
}

export const isProxyGroupSelectable = (proxyGroupName: string) => {
  const proxyGroup = proxyMap.value[proxyGroupName]

  if (!proxyGroup) return false
  if (proxyGroup.type.toLowerCase() === PROXY_TYPE.LoadBalance) return false
  if (proxyGroup.selectable === false) return false
  if (
    (core.value === Core.Singbox || activeBackend.value?.type === 'hybrid') &&
    proxyGroup.type.toLowerCase() !== PROXY_TYPE.Selector
  ) {
    return false
  }
  return true
}

// Serialize PUTs per selector. Replace queued intermediate clicks with the latest intent.
export const handlerProxySelect = (group: string, name: string) => {
  const current = session
  const pending = queues.get(group)
  if (pending?.name === name) return pending.done
  const operation: Promise<void> = (pending?.done ?? Promise.resolve())
    .then(async () => {
      if (
        current !== session ||
        queues.get(group)?.done !== operation ||
        !isProxyGroupSelectable(group)
      )
        return
      try {
        if (proxyMap.value[group].now === name) {
          await fetchProxies()
          if (
            current !== session ||
            queues.get(group)?.done !== operation ||
            !isProxyGroupSelectable(group) ||
            proxyMap.value[group].now === name
          )
            return
        }
        await driver().proxies.select(group, name)
        if (session !== current) return
        revision++
        if (proxyMap.value[group]) proxyMap.value[group].now = name
        if (automaticDisconnection.value) {
          activeConnections.value
            .filter((c) => connectionAccessor().chains(c).includes(group))
            .forEach((c) => disconnectById(c.id).catch(() => {}))
        }
        if (flushDNSCacheOnProxySwitch.value && can('flushDNSCache')) lastSwitch = { group, name }
        if (queues.get(group)?.done === operation) void fetchProxies().catch(() => {})
      } catch (error) {
        if (session === current) {
          notifyRequestError(error)
          if (activeBackend.value?.type === 'hybrid') void fetchProxies().catch(() => {})
        }
      }
    })
    .finally(() => {
      if (queues.get(group)?.done !== operation) return
      queues.delete(group)
      if (queues.size || !lastSwitch) return
      // Batch cache maintenance after all writes settle. No timer confirms DNS routing.
      flushTimer = setTimeout(() => {
        if (session !== current || !lastSwitch) return
        const target = lastSwitch
        lastSwitch = undefined
        if (
          proxyMap.value[target.group]?.now === target.name &&
          flushDNSCacheOnProxySwitch.value &&
          can('flushDNSCache')
        ) {
          void flushDNSCache().catch(() => {})
        }
      }, 300)
    })
  clearTimeout(flushTimer)
  queues.set(group, { name, done: operation })
  return operation
}

export const updateProxyProvider = (name: string) => driver().proxies.updateProvider(name)

export const proxyProviderHealthCheck = (name: string) => driver().proxies.healthCheckProvider(name)

export const fetchSmartWeights = () => driver().proxies.fetchSmartWeights()

export const flushSmartGroupWeights = () => driver().proxies.flushSmartWeights()
