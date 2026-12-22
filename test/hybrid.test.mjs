import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

// Exercise the actual TS modules with deterministic transports and timers.
function load(path, dependencies, timers) {
  const { outputText } = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  new Function('exports', 'require', 'setTimeout', 'clearTimeout', outputText)(
    exports,
    (id) => dependencies[id] ?? {},
    (fn) => timers.add(fn) && fn,
    (fn) => timers.delete(fn),
  )
  return exports
}
const ref = (value) => ({ value })
const snapshot = (now) => ({
  proxies: { Inner: { name: 'Inner', type: 'Selector', all: ['A', 'B'], now } },
  providers: [],
})
function fixture() {
  const timers = new Set()
  const run = () => {
    for (const fn of [...timers]) if (timers.delete(fn)) fn()
  }
  const state = {
    proxyMap: ref(snapshot('A').proxies),
    proxyGroupList: ref([]),
    proxyProviederList: ref([]),
  }
  const setup = { activeBackend: ref({ type: 'hybrid' }) }
  const calls = []
  let actual = 'A'
  const proxies = {
    fetch: async () => snapshot(actual),
    select: async (_, name) => {
      calls.push(name)
      actual = name
    },
  }
  const actions = load(
    'src/assembly/proxies/actions.ts',
    {
      vue: { ref },
      './state': state,
      '@/store/setup': setup,
      '@/assembly/backend': { can: () => true, Core: { Singbox: 1 }, core: ref(1) },
      '@/assembly/config': { flushDNSCache: async () => calls.push('flush') },
      '@/assembly/driver': { driver: () => ({ proxies }) },
      '@/constant': { GLOBAL: 'GLOBAL', PROXY_TYPE: { Selector: 'selector' } },
      '@/store/settings': {
        automaticDisconnection: ref(false),
        flushDNSCacheOnProxySwitch: ref(true),
        iconReflectList: ref([]),
        IPv6test: ref(false),
      },
      '@/helper/request-error': { notifyRequestError: () => calls.push('error') },
    },
    timers,
  )
  return { actions, proxies, state, calls, timers, run, setup }
}

test('full snapshots ignore order and latency, coalesce bursts and ignore stale callbacks', () => {
  const { state, setup, timers, run } = fixture()
  state.proxyMap.value.GLOBAL = { now: 'Inner', all: ['Inner'] }
  let emit,
    disconnect,
    reads = 0
  const hybrid = load(
    'src/assembly/hybrid.ts',
    {
      vue: { ref },
      '@/store/setup': setup,
      './proxies/state': state,
      './proxies/actions': { fetchProxies: async () => reads++ },
      '@/api/singbox/streams': {
        runStream: (_, next, options) => {
          emit = (group) => next({ group })
          disconnect = options.onDisconnect
          return { close() {} }
        },
      },
    },
    timers,
  )
  const stream = hybrid.subscribeHybrid()
  const outer = { tag: 'GLOBAL', selected: 'Inner' }
  const inner = { tag: 'Inner', selected: 'A' }
  emit([outer, inner])
  run()
  emit([{ ...inner, delay: 12 }, outer])
  run()
  assert.equal(reads, 0)
  for (let i = 0; i < 31; i++) emit([outer, { ...inner, selected: i % 2 ? 'A' : 'B' }])
  run()
  assert.equal(reads, 1)
  disconnect()
  assert.equal(hybrid.groupStream.value, 'retrying')
  emit([outer, { ...inner, selected: 'B' }])
  run()
  assert.equal(reads, 2)
  emit([outer])
  stream.close()
  emit([])
  run()
  assert.equal(reads, 2)
})

test('older reads and completed writes cannot mutate a new session or flush it', async () => {
  const { actions, proxies, state, calls, run } = fixture()
  let finish
  proxies.fetch = () =>
    new Promise((resolve) => {
      finish = resolve
    })
  const old = actions.fetchProxies()
  proxies.fetch = async () => snapshot('B')
  await actions.fetchProxies()
  finish(snapshot('A'))
  await old
  assert.equal(state.proxyMap.value.Inner.now, 'B')
  proxies.select = () =>
    new Promise((resolve) => {
      finish = resolve
    })
  const pending = actions.handlerProxySelect('Inner', 'A')
  await Promise.resolve()
  actions.resetSelections()
  finish()
  await pending
  run()
  assert.deepEqual(state.proxyMap.value, {})
  assert.deepEqual(calls, [])
})

test('stale local selection, duplicates, failed followup and cancellation', async () => {
  const { actions, proxies, state, calls, run } = fixture()
  state.proxyMap.value.Inner.now = 'B'
  const first = actions.handlerProxySelect('Inner', 'B')
  assert.equal(first, actions.handlerProxySelect('Inner', 'B'))
  await first
  proxies.select = async () => {
    throw Error('denied')
  }
  await actions.handlerProxySelect('Inner', 'A')
  run()
  assert.deepEqual(calls, ['B', 'error', 'flush'])
  proxies.select = async () => {}
  await actions.handlerProxySelect('Inner', 'A')
  actions.resetSelections()
  run()
  assert.equal(calls.length, 3)
})

test('failed Clash read retries once, accepts the next identical push and rejects superseded reads', async () => {
  const { actions, proxies, state, timers, run, setup } = fixture()
  let emit
  const hybrid = load(
    'src/assembly/hybrid.ts',
    {
      vue: { ref },
      '@/store/setup': setup,
      './proxies/state': state,
      './proxies/actions': actions,
      '@/api/singbox/streams': {
        runStream: (_, next) => {
          emit = (selected) => next({ group: [{ tag: 'Inner', selected }] })
          return { close() {} }
        },
      },
    },
    timers,
  )
  const stream = hybrid.subscribeHybrid()
  const tick = async () => {
    run()
    await new Promise((resolve) => setImmediate(resolve))
  }
  let reads = 0
  proxies.fetch = async () => {
    reads++
    throw Error('offline')
  }
  emit('B')
  await tick()
  await tick()
  await tick()
  assert.equal(reads, 2)
  assert.equal(timers.size, 0)
  let finish
  proxies.fetch = () =>
    new Promise((resolve) => {
      finish = resolve
    })
  emit('B')
  await tick()
  emit('A')
  finish(snapshot('B'))
  await tick()
  assert.equal(state.proxyMap.value.Inner.now, 'A')
  proxies.fetch = async () => {
    if (++reads === 3) throw Error('transient')
    return snapshot('B')
  }
  emit('B')
  await tick()
  await tick()
  assert.equal(state.proxyMap.value.Inner.now, 'B')
  assert.equal(actions.proxyReadFailed.value, false)
  stream.close()
})
