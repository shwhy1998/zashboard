import { serverStream } from '@/api/singbox/serverStream'
import { runStream } from '@/api/singbox/streams'
import { StartedService } from '@/gen/daemon/started_service_pb'
import { activeBackend } from '@/store/setup'
import { ref } from 'vue'
import { fetchProxies } from './proxies/actions'
import { proxyMap } from './proxies/state'

export const groupStream = ref<'connecting' | 'online' | 'retrying'>('connecting')

// The daemon coalesces events. Compare whole selections, ignoring order, RTT and history.
// Only Clash can populate proxyMap. Neither channel currently confirms DNS routing.
export function subscribeHybrid() {
  const backend = activeBackend.value
  groupStream.value = 'connecting'
  let closed = false
  let generation = 0
  let previous = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  const stream = runStream(
    (signal) => serverStream(StartedService.method.subscribeGroups, {}, signal),
    ({ group }) => {
      if (closed || backend !== activeBackend.value) return
      groupStream.value = 'online'
      const pairs = group
        .map((g) => [g.tag, g.selected] as const)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      const key = JSON.stringify(pairs)
      if (key === previous) return
      previous = key
      clearTimeout(timer)
      const id = ++generation
      const isCurrent = () => !closed && backend === activeBackend.value && id === generation
      const refresh = async (retry: boolean) => {
        if (!isCurrent()) return
        if (
          pairs.every(([tag, selected]) => proxyMap.value[tag]?.now === selected) &&
          pairs.length === Object.values(proxyMap.value).filter((p) => p.all?.length).length
        )
          return
        try {
          await fetchProxies(isCurrent)
        } catch {
          if (!isCurrent()) return
          // One retry per changed snapshot. On exhaustion allow the next push to reconcile.
          if (retry) timer = setTimeout(() => void refresh(false), 500)
          else previous = ''
        }
      }
      timer = setTimeout(() => void refresh(true), 80)
    },
    {
      onDisconnect() {
        if (closed || backend !== activeBackend.value) return
        groupStream.value = 'retrying'
        previous = ''
      },
    },
  )
  return {
    close() {
      closed = true
      clearTimeout(timer)
      stream.close()
    },
  }
}
