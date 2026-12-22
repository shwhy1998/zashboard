import { ruleProviderList, rules } from '@/assembly/rules'
import { useStorage } from '@/composables/use-storage'
import { RULE_TAB_TYPE } from '@/constant'
import { toSearchRegex } from '@/helper/search'
import { computed, ref, watch } from 'vue'
import { activeBackend } from './setup'

export const rulesFilter = ref('')
export const rulesTabShow = ref(RULE_TAB_TYPE.RULES)
export const ruleFilterRegex = useStorage<string>('config/rule-filter-regex', 'inbound=dns-pin-in')
export const ruleFilterEnabled = useStorage<boolean>('config/rule-filter-enabled', true)
export const isRuleFilterRegexInvalid = computed(() => {
  const value = ruleFilterRegex.value.trim()
  return Boolean(value) && toSearchRegex(value) === null
})

watch(activeBackend, (backend) => {
  if (backend) rulesTabShow.value = RULE_TAB_TYPE.RULES
})

export const renderRules = computed(() => {
  let list = rules.value

  if (ruleFilterEnabled.value && ruleFilterRegex.value) {
    const hideRegex = toSearchRegex(ruleFilterRegex.value)

    if (hideRegex) {
      list = list.filter((rule) => !hideRegex.testAny([rule.type, rule.payload, rule.proxy]))
    }
  }

  const searchRegex = toSearchRegex(rulesFilter.value)

  if (!searchRegex) {
    return list
  }

  return list.filter((rule) => {
    return searchRegex.testAny([rule.type, rule.payload, rule.proxy])
  })
})

export const renderRulesProvider = computed(() => {
  const searchRegex = toSearchRegex(rulesFilter.value)

  if (!searchRegex) {
    return ruleProviderList.value
  }

  return ruleProviderList.value.filter((ruleProvider) => {
    return searchRegex.testAny([ruleProvider.name, ruleProvider.behavior, ruleProvider.vehicleType])
  })
})
