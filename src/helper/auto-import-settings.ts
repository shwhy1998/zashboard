import { getSyncedSettings } from '@/assembly/storage'
import { useStorage } from '@/composables/use-storage'
import { showConfirmDialog } from '@/helper/confirm-dialog'
import { showNotification } from '@/helper/notification'
import { applyDashboardSettingsToStorage } from '@/helper/utils'
import { i18n } from '@/i18n'
import { isEmpty } from 'lodash'
const IMPORT_SETTINGS_URL_KEY = 'config/import-settings-url'

export const DEFAULT_SETTINGS_URL = './zashboard-settings.json'
export const importSettingsUrl = useStorage(IMPORT_SETTINGS_URL_KEY, DEFAULT_SETTINGS_URL)
export const autoImportSettings = useStorage('config/auto-import-settings', false)
export const autoSyncSettings = useStorage('config/auto-sync-settings', false)

export const skipImportSettingsConfirm = useStorage('cache/skip-import-settings-confirm', false)
export const skipSyncSettingsConfirm = useStorage('cache/skip-sync-settings-confirm', false)

const autoImportSettingsHash = useStorage('cache/auto-import-settings-hash', '')
const autoSyncSettingsHash = useStorage('cache/auto-sync-settings-hash', '')
const calculateSettingsHash = async (settings: Record<string, unknown>) => {
  const sortedKeys = Object.keys(settings).sort()
  const hashString = sortedKeys.map((key) => `${key}:${settings[key]}`).join('|')

  let hash = 0
  for (let i = 0; i < hashString.length; i++) {
    const char = hashString.charCodeAt(i)
    hash = (hash << 5) - hash + char
    hash = hash & hash
  }
  return Math.abs(hash).toString(16).padStart(8, '0')
}

const confirmSettingsOverride = async (
  overriddenKeys: string[],
  messageKey: 'importSettingsConfirm' | 'syncSettingsConfirm',
) => {
  if (overriddenKeys.length === 0) {
    return false
  }

  const isSync = messageKey === 'syncSettingsConfirm'
  const skipConfirm = isSync ? skipSyncSettingsConfirm : skipImportSettingsConfirm

  if (skipConfirm.value) {
    return true
  }

  const { confirmed, checked } = await showConfirmDialog({
    title: i18n.global.t(isSync ? 'syncSettings' : 'importSettings'),
    message: i18n.global.t(messageKey, {
      keys: overriddenKeys.join('\n'),
    }),
    checkboxText: i18n.global.t('dontAskAgainAlwaysApply'),
  })

  if (confirmed && checked) {
    skipConfirm.value = true
  }

  return confirmed
}

const getOverriddenSettingKeys = (settings: Record<string, unknown>) => {
  return Object.keys(settings).filter(
    (key) => key.startsWith('config/') && localStorage.getItem(key) !== (settings[key] as string),
  )
}

export const syncSettingsFromCore = async ({
  force = false,
  notify = false,
  confirm = true,
}: {
  force?: boolean
  notify?: boolean
  confirm?: boolean
  preserveAutoSyncSetting?: boolean
} = {}) => {
  const data = await getSyncedSettings()

  if (!data || isEmpty(data)) {
    return false
  }

  data['config/auto-sync-settings'] = JSON.stringify(autoSyncSettings.value)

  const newHash = await calculateSettingsHash(data)

  if (!force && autoSyncSettingsHash.value === newHash) {
    return false
  }

  if (
    confirm &&
    !(await confirmSettingsOverride(getOverriddenSettingKeys(data), 'syncSettingsConfirm'))
  ) {
    autoSyncSettingsHash.value = newHash
    return false
  }

  applyDashboardSettingsToStorage(data)
  autoSyncSettingsHash.value = newHash

  if (notify) {
    showNotification({
      content: 'syncSettingsSuccess',
      type: 'alert-success',
    })
  }

  location.reload()
  return true
}
const isPlainSettingsObject = (value: unknown): value is Record<string, unknown> => {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

const filterImportableSettings = (settings: Record<string, unknown>): Record<string, string> => {
  const filtered: Record<string, string> = {}

  for (const [key, value] of Object.entries(settings)) {
    if (!key.startsWith('config/') || typeof value !== 'string') continue
    if (key === IMPORT_SETTINGS_URL_KEY && !value) continue
    filtered[key] = value
  }

  return filtered
}

const getImportOverriddenKeys = (settings: Record<string, unknown>) => {
  return Object.entries(filterImportableSettings(settings))
    .filter(([key, value]) => localStorage.getItem(key) !== value)
    .map(([key]) => key)
}

export const importSettingsFromUrl = async ({
  force = false,
  confirm = true,
}: {
  force?: boolean
  confirm?: boolean
} = {}) => {
  const errorHandler = (url = importSettingsUrl.value) => {
    showNotification({
      content: 'importFailed',
      params: { url },
      type: 'alert-error',
    })
  }

  let res: Response
  try {
    res = await fetch(importSettingsUrl.value)
  } catch {
    errorHandler(importSettingsUrl.value)
    return false
  }

  const targetUrl = res.url || importSettingsUrl.value
  if (!res.ok) {
    errorHandler(targetUrl)
    return false
  }

  let settings: unknown
  try {
    settings = await res.json()
  } catch {
    errorHandler(targetUrl)
    return false
  }

  if (!isPlainSettingsObject(settings)) {
    errorHandler(targetUrl)
    return false
  }

  const filteredSettings = filterImportableSettings(settings)
  const newHash = await calculateSettingsHash(filteredSettings)

  if (newHash === autoImportSettingsHash.value && !force) {
    return false
  }

  if (
    confirm &&
    !(await confirmSettingsOverride(
      getImportOverriddenKeys(filteredSettings),
      'importSettingsConfirm',
    ))
  ) {
    autoImportSettingsHash.value = newHash
    return false
  }

  showNotification({
    content: 'importing',
  })
  autoImportSettingsHash.value = newHash

  applyDashboardSettingsToStorage(filteredSettings)
  location.reload()
  return true
}
