import { applyUrlLogLevel } from '@/assembly/logs'
import { consumeLogLevelFromUrl, getBackendFromUrl } from '@/helper/utils'
import { backendList, setActiveBackend } from './setup'

const urlLogLevel = consumeLogLevelFromUrl()
if (urlLogLevel) applyUrlLogLevel(urlLogLevel)

let pending = getBackendFromUrl()
if (pending) {
  const target = pending
  const match = backendList.value.find(
    (b) =>
      b.type === target.type &&
      b.protocol === target.protocol &&
      b.host === target.host &&
      b.port === target.port &&
      b.password === target.password &&
      (b.secondaryPath || '') === target.secondaryPath &&
      !!b.disableUpgradeCore === target.disableUpgradeCore &&
      !!b.disableTunMode === target.disableTunMode &&
      (b.type !== 'hybrid' ||
        ((b.grpcPort || '9091') === target.grpcPort && (b.grpcSecret || '') === target.grpcSecret)),
  )
  setActiveBackend(match?.uuid || '')
  if (match) pending = null
}

export function consumeUrlBackend() {
  const backend = pending
  pending = null
  return backend
}
