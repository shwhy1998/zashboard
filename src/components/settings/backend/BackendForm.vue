<template>
  <div class="flex flex-col gap-3">
    <div class="flex flex-col gap-1">
      <label class="text-sm">{{ $t('backendType') }}</label>
      <SegmentedControl
        block
        :model-value="model.type"
        :options="backendTypeOptions"
        @update:model-value="setBackendType($event as BackendType)"
      />
    </div>

    <div class="flex gap-2">
      <div class="flex w-24 flex-none flex-col gap-1">
        <label class="text-sm">{{ $t('protocol') }}</label>
        <SelectInput
          class="select select-sm w-full"
          v-model="model.protocol"
          :options="[
            { value: 'http', label: 'HTTP' },
            { value: 'https', label: 'HTTPS' },
          ]"
        />
      </div>
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <label class="text-sm">{{ $t('host') }}</label>
        <TextInput
          class="w-full"
          name="username"
          autocomplete="username"
          v-model="model.host"
          placeholder="127.0.0.1"
        />
      </div>
      <div class="flex w-20 flex-none flex-col gap-1">
        <label class="text-sm">{{ $t('port') }}</label>
        <TextInput
          class="w-full"
          v-model="model.port"
          placeholder="9090"
        />
      </div>
    </div>

    <div
      v-if="model.type !== 'singbox'"
      class="flex flex-col gap-1"
    >
      <label class="flex items-center gap-1 text-sm">
        <span>{{ $t('secondaryPath') }} ({{ $t('optional') }})</span>
        <span
          class="tooltip flex-none"
          :data-tip="$t('secondaryPathTip')"
        >
          <QuestionMarkCircleIcon class="h-4 w-4" />
        </span>
      </label>
      <TextInput
        class="w-full"
        v-model="model.secondaryPath"
      />
    </div>
    <div class="flex flex-col gap-1">
      <label class="text-sm">{{ $t('label') }}</label>
      <TextInput
        class="w-full"
        v-model="model.label"
      />
    </div>

    <div
      v-if="isPasswordMode"
      class="flex flex-col gap-1"
    >
      <label class="text-sm">{{ $t('username') }}</label>
      <TextInput
        class="w-full"
        v-model="username"
      />
    </div>

    <div class="flex flex-col gap-1">
      <label class="text-sm"
        >{{ model.type === 'hybrid' ? 'Clash ' : ''
        }}{{ isDae && !isPasswordMode ? $t('token') : $t('password') }}</label
      >
      <input
        type="password"
        class="input input-sm w-full"
        autocomplete="current-password"
        v-model="model.password"
      />
      <span
        v-if="isPasswordMode && setupRequired"
        class="text-base-content/60 text-xs"
      >
        {{ $t('daeSetupRequiredTip') }}
      </span>
    </div>
    <div
      v-if="model.type === 'hybrid'"
      class="flex gap-2"
    >
      <label class="flex w-24 flex-col gap-1 text-sm"
        >gRPC {{ $t('port') }}
        <TextInput
          v-model="model.grpcPort"
          placeholder="9091"
          class="w-full"
        />
      </label>
      <label class="flex min-w-0 flex-1 flex-col gap-1 text-sm"
        >gRPC {{ $t('password') }}
        <input
          type="password"
          autocomplete="new-password"
          class="input input-sm w-full"
          v-model="model.grpcSecret"
        />
      </label>
    </div>
  </div>
</template>

<script setup lang="ts">
import SegmentedControl from '@/components/common/SegmentedControl.vue'
import SelectInput from '@/components/common/SelectInput.vue'
import TextInput from '@/components/common/TextInput.vue'

import type { Backend, BackendType } from '@/types'
import { QuestionMarkCircleIcon } from '@heroicons/vue/24/outline'
import { watchDebounced } from '@vueuse/core'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const model = defineModel<Omit<Backend, 'uuid'>>({ required: true })

const { t } = useI18n()
const backendTypeOptions = computed(() => [
  { value: 'clash' as BackendType, label: 'Clash API' },
  { value: 'hybrid' as BackendType, label: t('hybridMode') },
  { value: 'singbox' as BackendType, label: 'sing-box (gRPC)' },
])

const isDae = computed(() => false)

const authMode = ref<string>('')
const setupRequired = ref(false)

const isPasswordMode = computed(
  () => isDae.value && (authMode.value === 'password' || !!model.value.username),
)

const username = computed({
  get: () => model.value.username ?? '',
  set: (value: string) => {
    if (value.trim()) model.value.username = value.trim()
    else delete model.value.username
  },
})

// Clear credentials before reachability probes can target a different endpoint.
watch(
  () => [
    model.value.protocol,
    model.value.host,
    model.value.port,
    model.value.secondaryPath,
    model.value.grpcPort,
  ],
  (next, prev) => {
    if (next.slice(0, 4).some((v, i) => v !== prev[i])) model.value.password = ''
    if (model.value.type === 'hybrid' && [0, 1, 4].some((i) => next[i] !== prev[i]))
      model.value.grpcSecret = ''
  },
  { flush: 'sync' },
)

watchDebounced(
  () => [
    model.value.type,
    model.value.protocol,
    model.value.host,
    model.value.port,
    model.value.secondaryPath,
  ],
  async () => {
    authMode.value = ''
    setupRequired.value = false
    delete model.value.username
  },
  { debounce: 400, immediate: true },
)

const setBackendType = (type: BackendType) => {
  if (type === model.value.type) return
  const next = { ...model.value, type }
  if (type === 'singbox' || model.value.type === 'singbox') next.password = ''
  delete next.grpcSecret
  delete next.grpcPort
  if (type === 'hybrid')
    Object.assign(next, { port: next.port || '9090', grpcPort: '9091', grpcSecret: '' })
  model.value = next
}
</script>
