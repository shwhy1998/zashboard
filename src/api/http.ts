import { showNotification } from '@/helper/notification'
import { getUrlFromBackend } from '@/helper/utils'
import { activeBackend, activeUuid, backendManagerView, openBackendManager } from '@/store/setup'
import axios, { AxiosError } from 'axios'
import { nextTick } from 'vue'

const DEFAULT_HTTP_TIMEOUT = 15000
axios.defaults.timeout = DEFAULT_HTTP_TIMEOUT

const requestOwners = new WeakMap<object, typeof activeBackend.value>()
axios.interceptors.request.use(
  (config) => {
    const backend = activeBackend.value

    if (backend && config.url?.startsWith('/') && !config.url.startsWith('//')) {
      requestOwners.set(config, backend)
      config.baseURL = getUrlFromBackend(backend)

      if (backend.password) {
        config.headers['Authorization'] = 'Bearer ' + backend.password
      } else {
        delete config.headers['Authorization']
      }
    }
    return config
  },
  undefined,
  { synchronous: true },
)

axios.interceptors.response.use(
  null,
  async (
    error: AxiosError<{
      message: string
    }>,
  ) => {
    if (
      error.status === 401 &&
      activeUuid.value &&
      error.config &&
      requestOwners.get(error.config) === activeBackend.value
    ) {
      const uuid = activeUuid.value
      const alreadyEditing =
        backendManagerView.value?.mode === 'edit' && backendManagerView.value.uuid === uuid

      if (!alreadyEditing) {
        openBackendManager({ mode: 'edit', uuid })
        nextTick(() => {
          showNotification({ content: 'unauthorizedTip' })
        })
      }
    }

    return Promise.reject(error)
  },
)
