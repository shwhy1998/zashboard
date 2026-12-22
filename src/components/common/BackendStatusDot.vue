<template>
  <span
    class="flex flex-none items-center gap-1.5"
    :title="hybridStatusTitle"
  >
    <span class="flex flex-none items-center gap-1">
      <span
        v-if="status === 'checking'"
        class="loading loading-spinner loading-xs opacity-50"
      ></span>
      <span
        v-else
        class="h-2 w-2 rounded-full"
        :class="dotClassFor(status)"
      ></span>
      <template v-if="isHybrid">
        <span
          v-if="secondaryStatus === 'checking'"
          class="loading loading-spinner loading-xs opacity-50"
        ></span>
        <span
          v-else
          class="h-2 w-2 rounded-full"
          :class="dotClassFor(secondaryStatus)"
        ></span>
      </template>
    </span>
    <span
      v-if="showLatency && status === 'online' && latency"
      class="text-base-content/50 text-xs tabular-nums"
    >
      {{ latency }} ms
    </span>
  </span>
</template>

<script setup lang="ts">
import { groupStream } from '@/assembly/hybrid'
import type { ReachabilityStatus } from '@/composables/use-backend-reachability'
import { activeUuid } from '@/store/setup'
import type { Backend } from '@/types'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = withDefaults(
  defineProps<{
    status: ReachabilityStatus
    backend?: Backend
    latency?: number
    showLatency?: boolean
  }>(),
  {
    latency: 0,
    showLatency: true,
  },
)

const { t } = useI18n()

const isHybrid = computed(() => props.backend?.type === 'hybrid')

const isActiveBackend = computed(
  () => Boolean(props.backend?.uuid) && props.backend?.uuid === activeUuid.value,
)

const secondaryStatus = computed<ReachabilityStatus>(() => {
  if (!isHybrid.value) return 'idle'
  if (isActiveBackend.value) {
    return groupStream.value === 'online'
      ? 'online'
      : groupStream.value === 'connecting'
        ? 'checking'
        : 'offline'
  }
  return props.status
})

const dotClassFor = (status: ReachabilityStatus) => {
  switch (status) {
    case 'online':
      return 'bg-backend-online'
    case 'offline':
      return 'bg-error'
    default:
      return 'bg-base-content/25'
  }
}

const statusLabel = (status: ReachabilityStatus, isGrpc = false) => {
  if (status === 'online') return t('backendReachable')
  if (status === 'checking') return t('backendConnecting')
  if (status === 'offline') return isGrpc && isActiveBackend.value ? t('hybridRetry') : t('backendUnreachable')
  return t('backendConnecting')
}

const hybridStatusTitle = computed(() => {
  if (!isHybrid.value) return undefined
  return `Clash ${statusLabel(props.status)} · gRPC ${statusLabel(secondaryStatus.value, true)}`
})
</script>
