<template>
  <span
    v-if="parts"
    class="inline-flex max-w-full items-center truncate"
    :title="rule"
  >
    <HighlightText
      v-if="filter"
      :text="parts.prefix"
      :filter="filter"
    />
    <template v-else>{{ parts.prefix }}</template>
    <ProxyName
      :name="parts.target"
      :filter="filter"
    />
    <HighlightText
      v-if="filter"
      :text="parts.suffix"
      :filter="filter"
    />
    <template v-else>{{ parts.suffix }}</template>
  </span>
  <span
    v-else
    class="inline-flex max-w-full items-center truncate"
    :title="rule"
  >
    <HighlightText
      v-if="filter"
      :text="displayRule"
      :filter="filter"
    />
    <template v-else>{{ displayRule }}</template>
  </span>
</template>

<script setup lang="ts">
import HighlightText from '@/components/common/HighlightText.vue'
import ProxyName from '@/components/proxies/ProxyName.vue'
import { formatConnectionRuleDisplay, parseRuleRouteTarget } from '@/helper/proxy-display-name'
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    rule: string
    filter?: string
  }>(),
  {
    filter: '',
  },
)

const displayRule = computed(() => formatConnectionRuleDisplay(props.rule))
const parts = computed(() => parseRuleRouteTarget(displayRule.value))
</script>
