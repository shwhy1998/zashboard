import { LANG } from '@/constant'
import { language } from '@/store/settings'
import { watch } from 'vue'
import { createI18n } from 'vue-i18n'
import en from './en'
import zh from './zh'

export const i18n = createI18n({
  legacy: false,
  locale: language.value,
  fallbackLocale: LANG.EN_US,
  messages: {
    [LANG.EN_US]: en,
    [LANG.ZH_CN]: zh,
  },
})

watch(
  language,
  (value) => {
    i18n.global.locale.value = value
    document.documentElement.lang = value
  },
  { immediate: true },
)
