import ipaddr from 'ipaddr.js'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import ts from 'typescript'

const root = process.cwd()
const readSrc = (rel) => readFileSync(resolve(root, rel), 'utf8').replace(/\r\n/g, '\n')

function loadTs(rel, dependencies = {}) {
  const { outputText } = ts.transpileModule(readSrc(rel), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  new Function('exports', 'require', outputText)(exports, (id) => dependencies[id] ?? {})
  return exports
}

// 1. Proxy display name & rule route target parsing (mirrored from src/helper/proxy-display-name.ts)
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const proxyDisplayName = (name, icon) => {
  if (!icon) return name
  const label = name.trimStart()
  const prefix = segmenter.segment(label).containing(0)?.segment
  if (!prefix || !/\p{Emoji_Presentation}|\uFE0F|\u20E3/u.test(prefix)) return name
  return label.slice(prefix.length).trimStart() || name
}
const parseRuleRouteTarget = (rule) => {
  const match = /^(.*=>\s*route\()(.+)(\)\s*)$/.exec(rule)
  if (!match) return null
  return { prefix: match[1], target: match[2], suffix: match[3] }
}

test('proxyDisplayName strips leading emoji only when custom icon is present', () => {
  assert.equal(proxyDisplayName('📹 YouTube', 'icon.svg'), 'YouTube')
  assert.equal(proxyDisplayName('🤖 OpenAI', 'icon.svg'), 'OpenAI')
  assert.equal(proxyDisplayName('✨ Gemini', 'icon.svg'), 'Gemini')
  assert.equal(proxyDisplayName('🔍 Google', 'icon.svg'), 'Google')
  assert.equal(proxyDisplayName('📹 YouTube', undefined), '📹 YouTube')
  assert.equal(proxyDisplayName('direct', 'icon.svg'), 'direct')
})

test('parseRuleRouteTarget parses sing-box rule route targets including nested parens', () => {
  assert.deepEqual(parseRuleRouteTarget('rule_set=geosite-youtube => route(📹 YouTube)'), {
    prefix: 'rule_set=geosite-youtube => route(',
    target: '📹 YouTube',
    suffix: ')',
  })
  assert.deepEqual(parseRuleRouteTarget('rule_set=geosite-openai => route(🤖 OpenAI)'), {
    prefix: 'rule_set=geosite-openai => route(',
    target: '🤖 OpenAI',
    suffix: ')',
  })
  assert.deepEqual(parseRuleRouteTarget('rule_set=custom => route(🇺🇸 美国 (01))'), {
    prefix: 'rule_set=custom => route(',
    target: '🇺🇸 美国 (01)',
    suffix: ')',
  })
  assert.equal(parseRuleRouteTarget('protocol=quic => reject'), null)
  assert.equal(parseRuleRouteTarget(''), null)
})

test('sing-box log prefix extraction regex strips connection ID and duration cleanly', () => {
  const logsSrc = readSrc('src/assembly/logs.ts')
  assert.match(logsSrc, /SINGBOX_LOG_PREFIX_RE/)
  const re = /^\[\d+\s+[\d.]+(?:ns|us|µs|ms|s|m|h)+\]\s*/
  const extract = (payload) => {
    const stripped = payload.replace(re, '').trimStart()
    const colon = stripped.match(/^([a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)?)(?:\[[^\]]*\])?:/)
    return colon ? colon[1] : stripped.split(' ')[0].replace(/:$/, '')
  }
  assert.equal(extract('[2046027109 0ms] dns: exchange failed'), 'dns')
  assert.equal(extract('[12345 1.25s] router: match[13] rule_set=geosite-telegram'), 'router')
  assert.equal(extract('[99 500µs] inbound/tun[tun-in]: inbound connection'), 'inbound/tun')
})

test('singboxClashCaps disables unsupported Mihomo/Honk/silent features and keeps sing-box essentials', () => {
  const backendSrc = readSrc('src/assembly/backend.ts')
  const match = backendSrc.match(/const singboxClashCaps:\s*Caps\s*=\s*\{([\s\S]*?)\}/)
  assert.ok(match, 'singboxClashCaps block must exist')
  const block = match[1]

  for (const required of [
    'latencyTest: true',
    'flushDNSCache: true',
    'connectionsClose: true',
    'customTestUrl: true',
    'nodeLatencyTest: true',
  ]) {
    assert.ok(block.includes(required), `singboxClashCaps should include ${required}`)
  }

  for (const forbidden of [
    'silentLogLevel',
    'independentLatency',
    'flushFakeIP',
    'dnsQuery',
    'proxyProviderUpdate',
    'ruleProviders',
  ]) {
    assert.ok(!block.includes(forbidden), `singboxClashCaps must NOT enable ${forbidden}`)
  }
})

test('regression guards: no 404 releases check, unified timeout, DNS flush toggle, and focus sync', () => {
  const versionSrc = readSrc('src/assembly/version.ts')
  assert.ok(
    !versionSrc.includes('/releases/latest'),
    'checkUIUpdate must not query 404 /releases/latest',
  )

  const latencySrc = readSrc('src/assembly/proxies/latency.ts')
  assert.ok(!latencySrc.includes('Math.min(2000'), 'must not cap single-node timeout to 2000ms')
  assert.ok(!latencySrc.includes('Math.max(5000'), 'must not floor group timeout to 5000ms')
  assert.ok(latencySrc.includes('getSpeedtestTimeout'), 'must use unified getSpeedtestTimeout')

  const actionsSrc = readSrc('src/assembly/proxies/actions.ts')
  assert.ok(
    actionsSrc.includes('flushDNSCacheOnProxySwitch'),
    'select handler must support optional DNS flush',
  )

  const homeSrc = readSrc('src/views/HomePage.vue')
  assert.ok(
    homeSrc.includes('syncBackendState'),
    'HomePage visibility handler must call syncBackendState',
  )

  const tableSrc = readSrc('src/components/connections/ConnectionTable.vue')
  assert.ok(
    tableSrc.includes('ConnectionRule'),
    'ConnectionTable must render Rule column via ConnectionRule',
  )
})

test('dead Mihomo, Honk, Smart, Provider, FakeIP, and DNSQuery APIs remain removed', () => {
  const clashSrc = readSrc('src/api/clash.ts')
  for (const dead of [
    'flushFakeIPAPI',
    'queryDNSAPI',
    'fetchSmartWeightsAPI',
    'flushSmartGroupWeightsAPI',
    'fetchHonkStatsAPI',
    'fetchProxyProviderAPI',
    'fetchRuleProvidersAPI',
    'toggleRuleDisabledAPI',
    'reloadConfigsAPI',
    'updateConfigsAPI',
    'updateGeoDataAPI',
    'upgradeCoreAPI',
    'restartCoreAPI',
    'upgradeUIAPI',
    'getStorageAPI',
    'setStorageAPI',
    'deleteStorageAPI',
    'blockConnectionByIdAPI',
    'toggleRuleDisabledRefindAPI',
  ]) {
    assert.ok(!clashSrc.includes(dead), `src/api/clash.ts must not reintroduce ${dead}`)
  }
})

test('formatConnectionRuleDisplay folds >2 conditions, balances outer parens, and keeps route suffix', () => {
  const { formatConnectionRuleDisplay } = loadTs('src/helper/proxy-display-name.ts')

  // 1-2 conditions remain unchanged
  assert.equal(
    formatConnectionRuleDisplay('rule_set=geosite-youtube => route(📹 YouTube)'),
    'rule_set=geosite-youtube => route(📹 YouTube)',
  )
  assert.equal(
    formatConnectionRuleDisplay('a && b => route(🎯 Direct)'),
    'a && b => route(🎯 Direct)',
  )
  assert.equal(
    formatConnectionRuleDisplay('(a && b) => route(🎯 Direct)'),
    '(a && b) => route(🎯 Direct)',
  )

  // >2 conditions fold to first 2 + (+N) and preserve => route(...)
  assert.equal(
    formatConnectionRuleDisplay('a && b && c => route(📹 YouTube)'),
    'a && b (+1) => route(📹 YouTube)',
  )
  assert.equal(
    formatConnectionRuleDisplay('a || b || c || d => route(Proxy)'),
    'a || b (+2) => route(Proxy)',
  )

  // Parenthesized compound rules close unclosed leading/inner parentheses
  assert.equal(formatConnectionRuleDisplay('(a && b && c)'), '(a && b (+1))')
  assert.equal(
    formatConnectionRuleDisplay('(a && b && c) => route(🎯 Direct)'),
    '(a && b (+1)) => route(🎯 Direct)',
  )
  assert.equal(formatConnectionRuleDisplay('!(a && b && c) => reject'), '!(a && b (+1)) => reject')
  assert.equal(
    formatConnectionRuleDisplay('((a && b) || c || d) => route(Proxy)'),
    '((a && b) (+2)) => route(Proxy)',
  )
  assert.equal(
    formatConnectionRuleDisplay('a && (b || c || d) => route(Proxy)'),
    'a && (b (+2)) => route(Proxy)',
  )
})

test('ruleFilterRegex hides matching rules, respects toggle, and flags invalid regex safely', () => {
  const searchMod = loadTs('src/helper/search.ts')
  const ref = (value) => ({ value })
  const computed = (getter) => ({
    get value() {
      return getter()
    },
  })
  const rulesList = ref([
    { type: 'Rule', payload: 'inbound=dns-pin-in', proxy: 'dns-out' },
    { type: 'Rule', payload: 'protocol=quic', proxy: 'reject' },
    { type: 'Rule', payload: 'rule_set=geosite-youtube', proxy: '📹 YouTube' },
  ])

  const rulesStore = loadTs('src/store/rules.ts', {
    vue: { computed, ref, watch: () => {} },
    '@/assembly/rules': { rules: rulesList, ruleProviderList: ref([]) },
    '@/composables/use-storage': { useStorage: (_key, init) => ref(init) },
    '@/constant': { RULE_TAB_TYPE: { RULES: 'rules' } },
    '@/helper/search': searchMod,
    './setup': { activeBackend: ref(null) },
  })

  // Default hides inbound=dns-pin-in
  assert.equal(rulesStore.isRuleFilterRegexInvalid.value, false)
  assert.deepEqual(
    rulesStore.renderRules.value.map((r) => r.payload),
    ['protocol=quic', 'rule_set=geosite-youtube'],
  )

  // Custom OR regex hides multiple rules
  rulesStore.ruleFilterRegex.value = 'inbound=dns-pin-in|protocol=quic'
  assert.equal(rulesStore.isRuleFilterRegexInvalid.value, false)
  assert.deepEqual(
    rulesStore.renderRules.value.map((r) => r.payload),
    ['rule_set=geosite-youtube'],
  )

  // Disabling ruleFilterEnabled shows all rules
  rulesStore.ruleFilterEnabled.value = false
  assert.equal(rulesStore.renderRules.value.length, 3)
  rulesStore.ruleFilterEnabled.value = true

  // Invalid regex sets isRuleFilterRegexInvalid and falls back without crashing or hiding
  rulesStore.ruleFilterRegex.value = '[unclosed'
  assert.equal(rulesStore.isRuleFilterRegexInvalid.value, true)
  assert.equal(rulesStore.renderRules.value.length, 3)

  // Blank regex is valid and shows all rules
  rulesStore.ruleFilterRegex.value = '   '
  assert.equal(rulesStore.isRuleFilterRegexInvalid.value, false)
  assert.equal(rulesStore.renderRules.value.length, 3)
})

test('SettingsPage refreshPages awaits SW unregistration and clears caches before reload', () => {
  const settingsSrc = readSrc('src/views/SettingsPage.vue')
  const match = settingsSrc.match(/const refreshPages = async \(\) => \{[\s\S]*?\n\}/)
  assert.ok(match, 'refreshPages handler must exist in SettingsPage.vue')
  const block = match[0]

  assert.ok(block.includes("'serviceWorker' in navigator"), 'must guard navigator.serviceWorker')
  assert.ok(
    /await\s+Promise\.allSettled\(\s*registrations\.map\([\s\S]*?registration\.unregister\(\)/.test(
      block,
    ),
    'must await Promise.allSettled for service worker unregistration',
  )
  assert.ok(block.includes("'caches' in window"), 'must guard window.caches')
  assert.ok(block.includes('window.caches.delete('), 'must clear CacheStorage entries')
  assert.ok(/finally\s*\{[\s\S]*window\.location\.reload\(\)/.test(block), 'must reload in finally')
  assert.ok(
    !block.includes('for (const registration of registrations) registration.unregister()'),
    'must not leave unawaited unregister loop race',
  )
})

test('source-ip preprocessSourceIPList tolerates invalid regex and keeps valid rules', () => {
  const ref = (value) => ({ value })
  const sourceIPMod = loadTs('src/helper/source-ip.ts', {
    '@/store/settings': {
      sourceIPLabelList: ref([
        { id: '1', key: '/192.168.[', label: 'Bad' },
        { id: '2', key: '192.168.18.1', label: 'Router' },
        { id: '3', key: '/^10\\.0\\.', label: 'VPN' },
      ]),
    },
    '@/store/setup': { activeBackend: ref(null) },
    '@/helper/reverse-dns': { getReverseDNSHostname: () => undefined },
    'ipaddr.js': ipaddr,
    vue: {
      watch: (_src, cb, opts) => {
        if (opts?.immediate) cb()
      },
    },
  })

  assert.equal(sourceIPMod.getIPLabelFromMap('192.168.18.1'), 'Router')
  assert.equal(sourceIPMod.getIPLabelFromMap('10.0.0.5'), 'VPN')
})

test('settings import filters to config/ strings and handles invalid payloads safely', async () => {
  const createLocalStorage = () => {
    const store = new Map()
    return {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      _store: store,
    }
  }

  const savedLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const savedNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const savedFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  const savedLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')

  const defineGlobal = (key, value) => {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  }
  const restoreGlobal = (key, descriptor) => {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  }

  try {
    const ls = createLocalStorage()
    defineGlobal('localStorage', ls)
    defineGlobal('window', {
      matchMedia: () => ({ matches: false }),
      location: { protocol: 'http:' },
    })
    defineGlobal('navigator', { standalone: false })

    const utilsMod = loadTs('src/helper/utils.ts', {
      '@/constant': {
        MIN_PROXY_CARD_WIDTH: { LARGE: 150, SMALL: 100 },
        PROXY_CARD_SIZE: { LARGE: 'large' },
      },
      '@vueuse/core': { useMediaQuery: () => ({ value: false }) },
      dayjs: Object.assign(() => ({ fromNow: () => '' }), {
        duration: () => ({ format: () => '00:00:00' }),
      }),
      'pretty-bytes': () => '0 B',
    })

    utilsMod.applyDashboardSettingsToStorage({
      'config/theme': 'dark',
      'config/obj': { a: 1 },
      'config/num': 123,
      'config/bool': true,
      'config/null': null,
      'setup/api-list': 'evil',
      'setup/active-uuid': 'uuid',
    })
    utilsMod.applyDashboardSettingsToStorage(null)
    utilsMod.applyDashboardSettingsToStorage([])

    assert.deepEqual(Object.fromEntries(ls._store), { 'config/theme': 'dark' })

    const notifications = []
    const applied = []
    let reloads = 0
    defineGlobal('location', {
      reload: () => {
        reloads += 1
      },
    })

    const ref = (value) => ({ value })
    const autoImportMod = loadTs('src/helper/auto-import-settings.ts', {
      '@/helper/utils': {
        applyDashboardSettingsToStorage: (settings) => applied.push(settings),
      },
      '@/helper/notification': {
        showNotification: (n) => notifications.push(n),
      },
      '@/helper/confirm-dialog': {
        showConfirmDialog: async () => ({ confirmed: true, checked: false }),
      },
      '@/assembly/storage': { getSyncedSettings: async () => null },
      '@/composables/use-storage': { useStorage: (_k, init) => ref(init) },
      '@/i18n': { i18n: { global: { t: (k) => k } } },
      lodash: { isEmpty: (v) => !v || Object.keys(v).length === 0 },
    })

    // fetch throws
    defineGlobal('fetch', async () => {
      throw new Error('network error')
    })
    assert.equal(await autoImportMod.importSettingsFromUrl(), false)
    assert.equal(notifications.at(-1)?.content, 'importFailed')

    // fetch returns invalid JSON
    defineGlobal('fetch', async () => ({
      ok: true,
      url: 'http://example/settings.json',
      json: async () => {
        throw new SyntaxError('Unexpected token')
      },
    }))
    assert.equal(await autoImportMod.importSettingsFromUrl(), false)
    assert.equal(notifications.at(-1)?.content, 'importFailed')

    // fetch returns non-object ([])
    defineGlobal('fetch', async () => ({
      ok: true,
      url: 'http://example/settings.json',
      json: async () => [],
    }))
    assert.equal(await autoImportMod.importSettingsFromUrl(), false)
    assert.equal(notifications.at(-1)?.content, 'importFailed')

    // fetch returns mixed keys: only config/ string entries are applied
    defineGlobal('fetch', async () => ({
      ok: true,
      url: 'http://example/settings.json',
      json: async () => ({
        'setup/api-list': 'evil',
        'config/foo': 'bar',
        'config/num': 42,
      }),
    }))
    assert.equal(await autoImportMod.importSettingsFromUrl(), true)
    assert.deepEqual(applied, [{ 'config/foo': 'bar' }])
    assert.equal(reloads, 1)
  } finally {
    restoreGlobal('localStorage', savedLocalStorage)
    restoreGlobal('window', savedWindow)
    restoreGlobal('navigator', savedNavigator)
    restoreGlobal('fetch', savedFetch)
    restoreGlobal('location', savedLocation)
  }

  const dashboardSrc = readSrc('src/components/common/DashboardSettings.vue')
  const match = dashboardSrc.match(/const handlerJsonUpload = \(\) => \{[\s\S]*?\n\}/)
  assert.ok(match, 'handlerJsonUpload must exist in DashboardSettings.vue')
  const block = match[0]
  assert.ok(
    /try\s*\{[\s\S]*?JSON\.parse\(reader\.result as string\)[\s\S]*?\}\s*catch/.test(block),
    'handlerJsonUpload must wrap JSON.parse in try/catch',
  )
  assert.ok(
    /if\s*\(!settings \|\| typeof settings !== 'object' \|\| Array\.isArray\(settings\)\)/.test(
      block,
    ),
    'handlerJsonUpload must reject non-objects and arrays',
  )
  assert.ok(block.includes("content: 'importFailed'"), 'handlerJsonUpload must notify importFailed')
  assert.ok(
    /const input = inputRef\.value[\s\S]*?input\.value = ''/.test(block),
    'handlerJsonUpload must reset inputRef value',
  )
})

test('singbox driver avoids watch leaks and rejects pending proxyReady on reset', async () => {
  const singboxSrc = readSrc('src/assembly/driver/singbox.ts')
  const trafficMatch = singboxSrc.match(
    /const createTrafficStream = \(\): Stream<TrafficSample> =>[\s\S]*?\n\n/,
  )
  const memoryMatch = singboxSrc.match(
    /const createMemoryStream = \(\): Stream<MemorySample> =>[\s\S]*?\n\n/,
  )
  assert.ok(trafficMatch, 'createTrafficStream must exist')
  assert.ok(memoryMatch, 'createMemoryStream must exist')
  assert.ok(
    trafficMatch[0].includes('=>\n  subscribeStatus(') && !trafficMatch[0].includes('watch('),
    'createTrafficStream must return subscribeStatus directly without watch(',
  )
  assert.ok(
    memoryMatch[0].includes('=>\n  subscribeStatus(') && !memoryMatch[0].includes('watch('),
    'createMemoryStream must return subscribeStatus directly without watch(',
  )

  const ref = (value) => ({ value })
  const { singboxDriver } = loadTs('src/assembly/driver/singbox.ts', {
    '@/api/singbox/subscriptions': {
      subscribeStream: () => ({ close() {} }),
    },
    '@/api/singbox/client': {
      getSingboxClient: () => ({ client: {} }),
    },
    '@/assembly/config': { defaultConfig: {} },
    '@/assembly/proxies/state': {
      proxyGroupList: ref([]),
      proxyMap: ref({}),
      proxyProviederList: ref([]),
    },
    '@/constant': { LOG_LEVEL: {} },
    '@/gen/daemon/started_service_pb': { ConnectionEventType: {}, LogLevel: {} },
    '@/store/settings': { iconReflectList: ref([]), speedtestTimeout: ref(5000) },
    '@/store/setup': {
      activeBackend: ref({
        uuid: 'u1',
        type: 'singbox',
        protocol: 'http',
        host: '127.0.0.1',
        port: '9091',
        password: '',
        label: '',
      }),
    },
    vue: {
      shallowRef: ref,
      watch: () => {
        throw new Error('watch must not be called')
      },
    },
  })

  const p = singboxDriver.proxies.fetch()
  singboxDriver.reset()
  await assert.rejects(p, /closed/)
})

test('router beforeEach returns redirect location instead of calling router.push', () => {
  const routerSrc = readSrc('src/router/index.ts')
  const match = routerSrc.match(/router\.beforeEach\([\s\S]*?\n\}\)/)
  assert.ok(match, 'router.beforeEach guard must exist in src/router/index.ts')
  const block = match[0]
  assert.ok(
    block.includes('return { name: ROUTE_NAME.setup, query: to.query }'),
    'beforeEach must return setup route with query',
  )
  assert.ok(!block.includes('router.push('), 'beforeEach must not call router.push(')
})

test('URL logLevel and protocol parameters are consumed and stripped cleanly', () => {
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const savedLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
  const savedHistory = Object.getOwnPropertyDescriptor(globalThis, 'history')

  const defineGlobal = (key, value) => {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  }
  const restoreGlobal = (key, descriptor) => {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  }

  try {
    let currentHref =
      'http://192.168.18.1:9090/ui/#/?type=hybrid&protocol=http&hostname=192.168.18.1&port=9090&logLevel=warn&keep=1'
    const syncLocation = (href) => {
      currentHref = String(href)
      const u = new URL(currentHref)
      defineGlobal('location', {
        href: u.href,
        search: u.search,
        hash: u.hash,
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port,
      })
      defineGlobal('window', {
        matchMedia: () => ({ matches: false }),
        location: globalThis.location,
      })
    }
    syncLocation(currentHref)
    defineGlobal('history', {
      state: null,
      replaceState: (_state, _title, url) => syncLocation(url),
    })

    const utilsMod = loadTs('src/helper/utils.ts', {
      '@/constant': {
        MIN_PROXY_CARD_WIDTH: { LARGE: 150, SMALL: 100 },
        PROXY_CARD_SIZE: { LARGE: 'large' },
      },
      '@vueuse/core': { useMediaQuery: () => ({ value: false }) },
      dayjs: Object.assign(() => ({ fromNow: () => '' }), {
        duration: () => ({ format: () => '00:00:00' }),
      }),
      'pretty-bytes': () => '0 B',
    })

    assert.equal(utilsMod.consumeLogLevelFromUrl(), 'warn')
    assert.ok(!currentHref.includes('logLevel='), 'consumeLogLevelFromUrl must strip logLevel')
    assert.ok(currentHref.includes('hostname=192.168.18.1'), 'must preserve other params')
    assert.ok(currentHref.includes('keep=1'), 'must preserve unrelated params')

    // getBackendFromUrl strips protocol, http, https, logLevel, secret, grpcSecret, hostname, port, grpcPort, type
    syncLocation(
      'http://192.168.18.1:9090/ui/#/?type=hybrid&protocol=https&http=true&https=true&logLevel=debug&secret=s1&grpcSecret=s2&hostname=192.168.18.1&port=9090&grpcPort=9091&keep=1',
    )
    const backend = utilsMod.getBackendFromUrl()
    assert.equal(backend.type, 'hybrid')
    assert.equal(backend.protocol, 'https')
    assert.equal(backend.host, '192.168.18.1')
    assert.equal(backend.port, '9090')
    assert.equal(backend.grpcPort, '9091')
    for (const stripped of [
      'protocol=',
      'http=',
      'https=',
      'logLevel=',
      'secret=',
      'grpcSecret=',
      'hostname=',
      'port=',
      'grpcPort=',
      'type=',
    ]) {
      assert.ok(!currentHref.includes(stripped), `getBackendFromUrl must strip ${stripped}`)
    }
    assert.ok(currentHref.includes('keep=1'), 'must preserve unrelated params')
  } finally {
    restoreGlobal('window', savedWindow)
    restoreGlobal('location', savedLocation)
    restoreGlobal('history', savedHistory)
  }

  const ref = (value) => ({ value })
  const computed = (getter) => ({
    get value() {
      return getter()
    },
  })
  const logsMod = loadTs('src/assembly/logs.ts', {
    '@/composables/use-storage': { useStorage: (_k, init) => ref(init) },
    '@/constant': {
      LOG_LEVEL: {
        Trace: 'trace',
        Debug: 'debug',
        Info: 'info',
        Warning: 'warning',
        Error: 'error',
        Silent: 'silent',
      },
    },
    '@/store/settings': { logRetentionLimit: ref(100), sourceIPLabelList: ref([]) },
    '@/store/setup': { activeBackend: ref(null) },
    dayjs: () => ({ format: () => '00:00:00' }),
    lodash: { escapeRegExp: (s) => s, throttle: (fn) => Object.assign(fn, { cancel() {} }) },
    vue: { computed, ref, shallowRef: ref, watch: () => {} },
    './config': { configs: ref({}) },
    './backend': { can: () => true, core: ref('singbox'), Core: { Unknown: 'unknown' } },
    './driver': { driver: () => ({ logs: { subscribe: () => ({ close() {} }) } }) },
  })

  assert.equal(logsMod.applyUrlLogLevel('warn'), true)
  assert.equal(logsMod.logLevel.value, 'warning')
  for (const lvl of ['debug', 'info', 'warning', 'error', 'trace']) {
    assert.equal(logsMod.applyUrlLogLevel(lvl), true)
    assert.equal(logsMod.logLevel.value, lvl)
  }
  assert.equal(logsMod.applyUrlLogLevel('silent'), false)
  assert.equal(logsMod.logLevel.value, 'trace')
  assert.equal(logsMod.applyUrlLogLevel('invalid'), false)
  assert.equal(logsMod.logLevel.value, 'trace')
})
