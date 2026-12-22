<template>
  <div class="flex shrink-0 items-center">
    <ProxyIcon
      v-if="icon"
      :icon="icon"
      :margin="iconMargin"
      :size="iconSize"
    />
    <HighlightText
      v-if="filter"
      :text="displayName"
      :filter="filter"
    />
    <template v-else>{{ displayName }}</template>
    <span
      v-if="dialerProxy"
      class="ml-1 inline-flex shrink-0 items-center gap-1 text-[0.85em] opacity-80"
    >
      <span class="italic">via</span>
      <HighlightText
        v-if="filter"
        :text="dialerProxy"
        :filter="filter"
      />
      <template v-else>{{ dialerProxy }}</template>
    </span>
  </div>
</template>

<script setup lang="ts">
import HighlightText from '@/components/common/HighlightText.vue'
import { proxyDisplayName } from '@/helper/proxy-display-name'
import { proxyMap } from '@/assembly/proxies'
import { computed } from 'vue'
import ProxyIcon from './ProxyIcon.vue'

const props = withDefaults(
  defineProps<{
    name: string
    iconSize?: number
    iconMargin?: number
    filter?: string
  }>(),
  {
    iconSize: 16,
    iconMargin: 4,
    filter: '',
  },
)

const node = computed(() => proxyMap.value[props.name])
const displayName = computed(() => proxyDisplayName(props.name, icon.value))
const icon = computed(() => {
  return node.value?.icon
})
const dialerProxy = computed(() => {
  return node.value?.['dialer-proxy']
})
</script>
