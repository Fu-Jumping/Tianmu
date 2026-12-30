import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseSfc, compileScript } from '@vue/compiler-sfc'
import { parse as babelParse } from '@babel/parser'
import { JSDOM } from 'jsdom'

const sharedDom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost:8080/platform/admin/comment-watch',
})

const savedGlobals = {
  window: globalThis.window,
  document: globalThis.document,
  navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
  HTMLElement: globalThis.HTMLElement,
  Element: globalThis.Element,
  Node: globalThis.Node,
  SVGElement: globalThis.SVGElement,
  Event: globalThis.Event,
  CustomEvent: globalThis.CustomEvent,
  MouseEvent: globalThis.MouseEvent,
  KeyboardEvent: globalThis.KeyboardEvent,
  history: globalThis.history,
  location: globalThis.location,
}

globalThis.window = sharedDom.window
globalThis.document = sharedDom.window.document
globalThis.history = sharedDom.window.history
globalThis.location = sharedDom.window.location
Object.defineProperty(globalThis, 'navigator', {
  value: sharedDom.window.navigator,
  configurable: true,
})
globalThis.HTMLElement = sharedDom.window.HTMLElement
globalThis.Element = sharedDom.window.Element
globalThis.Node = sharedDom.window.Node
globalThis.SVGElement = sharedDom.window.SVGElement
globalThis.Event = sharedDom.window.Event
globalThis.CustomEvent = sharedDom.window.CustomEvent
globalThis.MouseEvent = sharedDom.window.MouseEvent
globalThis.KeyboardEvent = sharedDom.window.KeyboardEvent

const Vue = await import('vue')
const authSession = await import('../src/lib/auth-session.mjs')

test.after(() => {
  sharedDom.window.close()
  globalThis.window = savedGlobals.window
  globalThis.document = savedGlobals.document
  if (savedGlobals.navigator) Object.defineProperty(globalThis, 'navigator', savedGlobals.navigator)
  globalThis.HTMLElement = savedGlobals.HTMLElement
  globalThis.Element = savedGlobals.Element
  globalThis.Node = savedGlobals.Node
  globalThis.SVGElement = savedGlobals.SVGElement
  globalThis.Event = savedGlobals.Event
  globalThis.CustomEvent = savedGlobals.CustomEvent
  globalThis.MouseEvent = savedGlobals.MouseEvent
  globalThis.KeyboardEvent = savedGlobals.KeyboardEvent
  globalThis.history = savedGlobals.history
  globalThis.location = savedGlobals.location
})

function transformEsmToFactory(code) {
  const ast = babelParse(code, { sourceType: 'module' })
  const edits = []
  const imports = []

  for (const node of ast.program.body) {
    if (node.type === 'ImportDeclaration') {
      const spec = node.source.value
      imports.push(spec)
      const src = JSON.stringify(spec)
      const lines = []
      const named = []
      for (const specNode of node.specifiers) {
        if (specNode.type === 'ImportDefaultSpecifier') {
          lines.push(`const ${specNode.local.name} = (typeof __deps[${src}] === 'object' && __deps[${src}] !== null && '__esModule' in __deps[${src}] ? __deps[${src}].default : (typeof __deps[${src}] === 'object' && __deps[${src}] !== null && 'default' in __deps[${src}] ? __deps[${src}].default : __deps[${src}]));`)
        } else if (specNode.type === 'ImportNamespaceSpecifier') {
          lines.push(`const ${specNode.local.name} = __deps[${src}];`)
        } else if (specNode.type === 'ImportSpecifier') {
          const imported = specNode.imported.name || specNode.imported.value
          if (imported === specNode.local.name) named.push(imported)
          else named.push(`${imported}: ${specNode.local.name}`)
        }
      }
      if (named.length) {
        lines.push(`const { ${named.join(', ')} } = __deps[${src}];`)
      }
      edits.push({ start: node.start, end: node.end, text: lines.join(' ') })
    } else if (node.type === 'ExportDefaultDeclaration') {
      edits.push({ start: node.start, end: node.declaration.start, text: 'const __default_export__ = ' })
    } else if (node.type === 'ExportNamedDeclaration') {
      if (node.declaration) {
        edits.push({ start: node.start, end: node.declaration.start, text: '' })
        if (node.declaration.id) {
          edits.push({ start: node.end, end: node.end, text: `; __exports.${node.declaration.id.name} = ${node.declaration.id.name};` })
        } else if (node.declaration.declarations) {
          const assigns = node.declaration.declarations.map((d) => `__exports.${d.id.name} = ${d.id.name};`).join(' ')
          edits.push({ start: node.end, end: node.end, text: `; ${assigns}` })
        }
      } else if (node.specifiers?.length) {
        const assigns = node.specifiers.map((s) => `__exports.${s.exported.name} = ${s.local.name};`).join(' ')
        edits.push({ start: node.start, end: node.end, text: assigns })
      }
    }
  }

  let out = code
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end)
  }
  return { code: out, imports }
}

function resolveRelativeFile(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec)
  for (const candidate of [base, base + '.js', base + '.vue']) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate
    }
  }
  throw new Error(`Cannot resolve relative import "${spec}" from "${fromFile}"`)
}

function resolveChildDeps(fromFile, imports, baseDeps, cache) {
  const resolved = { ...baseDeps }
  for (const spec of imports) {
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const absTarget = resolveRelativeFile(fromFile, spec)
      resolved[spec] = absTarget.endsWith('.vue')
        ? loadVueSfcAbs(absTarget, baseDeps, cache)
        : loadJsModuleAbs(absTarget, baseDeps, cache)
    }
  }
  return resolved
}

function loadJsModuleAbs(absPath, deps = {}, cache = new Map()) {
  if (cache.has(absPath)) return cache.get(absPath)
  const raw = fs.readFileSync(absPath, 'utf8')
  const { code, imports } = transformEsmToFactory(raw)
  const placeholder = {}
  cache.set(absPath, placeholder)
  const localDeps = resolveChildDeps(absPath, imports, deps, cache)
  const fn = new Function(
    '__deps',
    `const __exports = {};\n${code}\nif (typeof __default_export__ !== 'undefined') __exports.default = __default_export__;\nreturn __exports;`
  )
  const result = fn(localDeps)
  Object.assign(placeholder, result)
  return result
}

function loadJsModule(relPath, deps = {}) {
  const absPath = fileURLToPath(new URL(relPath, import.meta.url))
  return loadJsModuleAbs(absPath, deps, new Map())
}

function loadApiModule(requestMock) {
  return loadJsModule('../src/api/commentWatch.js', { '@/lib/request': requestMock })
}

function loadVueSfcAbs(absPath, deps, cache) {
  if (cache.has(absPath)) return cache.get(absPath)
  const source = fs.readFileSync(absPath, 'utf8')
  const { descriptor } = parseSfc(source, { filename: absPath })
  const isSetup = Boolean(descriptor.scriptSetup)
  const compiled = compileScript(descriptor, {
    id: absPath.replace(/[^a-z0-9]/gi, '_'),
    inlineTemplate: isSetup,
  })
  const { code, imports } = transformEsmToFactory(compiled.content)
  const localDeps = resolveChildDeps(absPath, imports, deps, cache)
  const comp = new Function('__deps', `const __exports = {};\n${code}\nreturn __default_export__;`)(localDeps)
  if (!isSetup && descriptor.template?.content) {
    comp.render = Vue.compile(descriptor.template.content)
  }
  cache.set(absPath, comp)
  return comp
}

function loadVueSfc(relPath, deps = {}) {
  const absPath = fileURLToPath(new URL(relPath, import.meta.url))
  return loadVueSfcAbs(absPath, { vue: Vue, '@/lib/media': { mediaUrl: (v) => v || '' }, ...deps }, new Map())
}

function stubIcon() {
  return Vue.defineComponent({ render: () => Vue.h('i', { class: 'icon-stub' }) })
}

function makeIcons() {
  const names = ['ArrowLeft', 'VideoCamera', 'Upload', 'ChatDotRound', 'Comment', 'Clock']
  return Object.fromEntries(names.map((n) => [n, stubIcon()]))
}

function makeRouterLink() {
  return Vue.defineComponent({
    props: ['to'],
    setup(props, { slots, attrs }) {
      return () => Vue.h('a', { ...attrs, href: typeof props.to === 'string' ? props.to : (props.to?.path || '#') }, slots.default?.())
    },
  })
}

function makeVPopover() {
  return Vue.defineComponent({
    props: ['popStyle'],
    setup(_, { slots }) {
      return () => Vue.h('div', { class: 'vpopover-stub' }, [slots.reference?.(), slots.content?.()])
    },
  })
}

function makePiniaMock() {
  return {
    mapState(useStore, keys) {
      const out = {}
      for (const k of keys) {
        out[k] = function () { return useStore()[k] }
      }
      return out
    },
    mapActions(useStore, keys) {
      const out = {}
      for (const k of keys) {
        out[k] = function (...args) { return useStore()[k](...args) }
      }
      return out
    },
  }
}

function createDeferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function flushUi() {
  await Promise.resolve()
  await Vue.nextTick()
  await new Promise((r) => setTimeout(r, 0))
  await Vue.nextTick()
}

function resetRoot() {
  document.body.innerHTML = '<div id="root"></div>'
  return document.getElementById('root')
}

function buildMonitorPayload({
  range = '7d',
  groupBy = 'video',
  available = true,
  sampleInsufficient = false,
  denominator = 10,
  promptTokens = 12400,
  completionTokens = 3200,
  rows = [],
} = {}) {
  return {
    code: 200,
    data: {
      available,
      range,
      groupBy,
      summary: {
        totalPrimaryComments: available ? 120 : 0,
        draftCoveredCount: available ? 80 : 0,
        fastPathSavedCount: available ? 25 : 0,
        directAdoptedCount: available ? 6 : 0,
        editedAdoptedCount: available ? 2 : 0,
        draftDismissedCount: available ? 2 : 0,
        adoptionDenominator: available ? denominator : 0,
        directAdoptionRate: available && !sampleInsufficient ? 60 : null,
        editedAdoptionRate: available && !sampleInsufficient ? 20 : null,
        dismissedRate: available && !sampleInsufficient ? 20 : null,
        sampleInsufficient: available ? sampleInsufficient : true,
        safetyBlockedCount: available ? 3 : 0,
        negativeBlockedCount: available ? 4 : 0,
        questionManualCount: available ? 5 : 0,
        highRiskTotalCount: available ? 11 : 0,
        modelBatchCount: available ? 9 : 0,
        promptTokens: available ? promptTokens : 0,
        completionTokens: available ? completionTokens : 0,
        avgDurationMs: available ? 780 : 0,
        fallbackCount: available ? 1 : 0,
        fallbackRate: available ? 11.1 : 0,
        estimatedCostPerThousand: available ? 0.36 : 0,
      },
      rows: available ? rows : [],
    },
  }
}

test('fetchAdminCommentWatchMonitor applies defaults for undefined/null args, handles null options, and forwards AbortSignal and authUserId', async () => {
  const calls = []
  const api = loadApiModule((cfg) => {
    calls.push(cfg)
    return Promise.resolve({ code: 200, data: {} })
  })
  const ac = new AbortController()
  const opts = { signal: ac.signal, authUserId: '1888888888888888001' }

  await api.fetchAdminCommentWatchMonitor(undefined, opts)
  await api.fetchAdminCommentWatchMonitor(null, opts)
  await api.fetchAdminCommentWatchMonitor(undefined, null)
  await api.fetchAdminCommentWatchMonitor({ range: '30d', groupBy: 'day' }, opts)

  assert.equal(calls.length, 4)
  assert.equal(calls[0].url, '/admin/comment-watch/monitor')
  assert.equal(calls[0].method, 'GET')
  assert.deepEqual(calls[0].params, { range: '7d', groupBy: 'video' })
  assert.equal(calls[0].signal, ac.signal)
  assert.equal(calls[0].authUserId, '1888888888888888001')

  assert.deepEqual(calls[1].params, { range: '7d', groupBy: 'video' })
  assert.deepEqual(calls[2].params, { range: '7d', groupBy: 'video' })
  assert.deepEqual(calls[3].params, { range: '30d', groupBy: 'day' })
})

test('router registers CommentWatchAdmin before :videoId and preserves pages hash history', () => {
  const src = fs.readFileSync(new URL('../src/router/index.js', import.meta.url), 'utf8')
  const adminIdx = src.indexOf('/platform/admin/comment-watch')
  const dynamicIdx = src.indexOf('/platform/comment-watch/:videoId')
  assert.ok(adminIdx > 0 && dynamicIdx > adminIdx, 'admin route must precede dynamic :videoId route')
  assert.match(src, /name:\s*'CommentWatchAdmin'/)
  assert.match(src, /CommentWatchAdminPage\.vue/)
  assert.match(src, /to\.name === 'CommentWatchAdmin'/)
  assert.match(src, /'\/platform\/admin\/comment-watch'/)
  assert.match(src, /const pages = process\.env\.VUE_APP_PAGES === 'true'/)
  assert.match(src, /createWebHashHistory/)
})

test('CommentWatchAdminPage handles estimatedCost contract, token boundary, 6 filter combos, small-sample fallback, race abort, same-user sync, available=false->true recovery, focus management, error boundaries, and dual auth states', async () => {
  const root = resetRoot()
  const warnings = []
  const origWarn = console.warn
  let app = null
  let api = null
  let watchUpdatedCount = 0
  const onWatchUpdated = () => { watchUpdatedCount += 1 }

  try {
    console.warn = (...args) => warnings.push(args.map(String).join(' '))

    const userState = Vue.reactive({
      isLogin: true,
      sessionExpired: false,
      user: { userId: '100', token: 'tok1', nickname: 'Admin', coinCount: 1 },
    })
    const calls = []
    let handler = (cfg) => Promise.resolve(buildMonitorPayload({
      range: cfg.params.range,
      groupBy: cfg.params.groupBy,
      sampleInsufficient: true,
      denominator: 4,
      rows: [
        {
          key: cfg.params.groupBy === 'day' ? '2026-12-20' : '9007199254740993',
          label: cfg.params.groupBy === 'day' ? '2026-12-20' : '测试视频A',
          totalPrimaryComments: 12,
          draftCoveredCount: 8,
          directAdoptionRate: null,
          editedAdoptionRate: null,
          sampleInsufficient: true,
          adoptionDenominator: 4,
          highRiskTotalCount: 2,
          promptTokens: 500,
          completionTokens: 120,
          avgDurationMs: 650,
          fallbackCount: 0,
          estimatedCost: 0.25,
        },
        {
          key: '9007199254740994',
          label: '缺少标记视频B',
          totalPrimaryComments: 6,
          draftCoveredCount: 4,
          directAdoptionRate: null,
          editedAdoptionRate: null,
          adoptionDenominator: 3,
          highRiskTotalCount: 0,
          promptTokens: 100,
          completionTokens: 40,
          avgDurationMs: 420,
          fallbackCount: 0,
          estimatedCost: 0.3,
        },
      ],
    }))

    api = loadApiModule((cfg) => {
      calls.push(cfg)
      return handler(cfg)
    })
    window.addEventListener(api.WATCH_UPDATED_EVENT, onWatchUpdated)

    const pushed = []
    const AdminPage = loadVueSfc('../src/views/platform/children/CommentWatchAdminPage.vue', {
      'vue-router': { useRouter: () => ({ push: (to) => pushed.push(to) }) },
      '@/store/user': { useUserStore: () => userState },
      '@/api/commentWatch': api,
    })
    app = Vue.createApp(AdminPage)
    app.mount(root)

    await flushUi()
    assert.match(root.textContent, /样本积累中 \(4\/5\)/)
    assert.match(root.textContent, /样本积累中 \(3\/5\)/)
    assert.match(root.textContent, /测试视频A/)
    assert.match(root.textContent, /12\.4k \/\s*3\.2k/)
    assert.match(root.textContent, /¥ 0\.36/)
    assert.match(root.textContent, /¥ 0\.25/)
    assert.match(root.textContent, /¥ 0\.30/)

    // Same-user object replacement (e.g. cross-tab coin sync) must NOT reload or wipe report
    const countBeforeSync = calls.length
    userState.user = { ...userState.user, coinCount: 99 }
    await flushUi()
    assert.equal(calls.length, countBeforeSync)
    assert.match(root.textContent, /测试视频A/)

    const clickBtn = async (label) => {
      const btn = [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === label)
      assert.ok(btn, `button "${label}" not found`)
      btn.click()
      await flushUi()
      return btn
    }

    // Clicking already-active filter button does NOT trigger a redundant request
    const countBeforeNoop = calls.length
    await clickBtn('近 7 天')
    await clickBtn('按视频')
    assert.equal(calls.length, countBeforeNoop)

    // Exercise all 6 filter combinations (7d/30d/all x video/day) and compact token rounding boundary
    handler = (cfg) => Promise.resolve(buildMonitorPayload({
      range: cfg.params.range,
      groupBy: cfg.params.groupBy,
      sampleInsufficient: false,
      denominator: 10,
      promptTokens: 999950,
      completionTokens: 999949,
      rows: [{
        key: 'row1',
        label: `${cfg.params.range}-${cfg.params.groupBy}`,
        totalPrimaryComments: 10,
        draftCoveredCount: 10,
        directAdoptionRate: 60,
        editedAdoptionRate: 20,
        sampleInsufficient: false,
        adoptionDenominator: 10,
        highRiskTotalCount: 1,
        promptTokens: 200,
        completionTokens: 80,
        avgDurationMs: 500,
        fallbackCount: 0,
        estimatedCost: 0.3,
      }],
    }))
    await clickBtn('按天')
    await clickBtn('近 30 天')
    await clickBtn('按视频')
    assert.equal(root.querySelector('thead th')?.textContent.trim(), '视频')
    await clickBtn('全部')
    await clickBtn('按天')
    const comboSet = new Set(calls.map((c) => `${c.params.range}:${c.params.groupBy}`))
    for (const r of ['7d', '30d', 'all']) {
      for (const g of ['video', 'day']) {
        assert.ok(comboSet.has(`${r}:${g}`), `missing combo ${r}:${g}`)
      }
    }
    assert.match(root.textContent, /1M \/\s*999\.9k/)
    assert.match(root.textContent, /60\.0%/)
    assert.match(root.textContent, /20\.0%/)
    assert.equal(root.querySelector('thead th')?.textContent.trim(), '日期')

    // Rapid filter race: superseded request signal must abort and late older response must be ignored
    const slowDef = createDeferred()
    const fastDef = createDeferred()
    const raceSignals = {}
    handler = (cfg) => {
      raceSignals[cfg.params.range] = cfg.signal
      return cfg.params.range === '7d' ? slowDef.promise : fastDef.promise
    }
    await clickBtn('近 7 天')
    await clickBtn('近 30 天')
    assert.equal(raceSignals['7d']?.aborted, true)
    fastDef.resolve(buildMonitorPayload({
      range: '30d',
      groupBy: 'day',
      rows: [{
        key: 'fast',
        label: '最新结果',
        totalPrimaryComments: 5,
        draftCoveredCount: 5,
        directAdoptionRate: 80,
        editedAdoptionRate: 0,
        sampleInsufficient: false,
        adoptionDenominator: 5,
        highRiskTotalCount: 0,
        promptTokens: 100,
        completionTokens: 50,
        avgDurationMs: 300,
        fallbackCount: 0,
        estimatedCost: 0.2,
      }],
    }))
    await flushUi()
    slowDef.resolve(buildMonitorPayload({
      range: '7d',
      groupBy: 'day',
      rows: [{
        key: 'slow',
        label: '过期旧结果',
        totalPrimaryComments: 1,
        draftCoveredCount: 1,
        directAdoptionRate: 0,
        editedAdoptionRate: 0,
        sampleInsufficient: true,
        adoptionDenominator: 1,
        highRiskTotalCount: 0,
        promptTokens: 10,
        completionTokens: 10,
        avgDurationMs: 100,
        fallbackCount: 0,
        estimatedCost: 0.1,
      }],
    }))
    await flushUi()
    assert.match(root.textContent, /最新结果/)
    assert.doesNotMatch(root.textContent, /过期旧结果/)

    // available=false hides KPI grid & table, keeps role="status" off buttons, notifies watch update, supports back nav & recovery notification + focus
    watchUpdatedCount = 0
    handler = () => Promise.resolve(buildMonitorPayload({ range: '30d', groupBy: 'day', available: false }))
    await clickBtn('刷新')
    const unavailBox = root.querySelector('.admin-unavailable-box')
    assert.ok(unavailBox)
    assert.equal(unavailBox.getAttribute('role'), null)
    assert.equal(unavailBox.getAttribute('aria-busy'), 'false')
    assert.equal(unavailBox.querySelector('h1')?.getAttribute('role'), null)
    assert.equal(unavailBox.querySelector('h1 [role="status"]')?.textContent.trim(), '此站点尚未启用评论值守')
    assert.match(root.textContent, /此站点尚未启用评论值守/)
    assert.equal(root.querySelector('.kpi-grid-5'), null)
    assert.equal(root.querySelector('.data-table'), null)
    assert.equal(watchUpdatedCount, 1)
    await clickBtn('返回评论管理')
    assert.equal(pushed.at(-1), '/platform/comment')

    // Refreshing from available=false into a network error focuses panel title and preserves wasUnavailable for retry recovery
    handler = () => Promise.reject('临时故障')
    await clickBtn('刷新')
    assert.ok(root.querySelector('.admin-error-box'))
    assert.equal(document.activeElement, root.querySelector('.admin-page-title'))

    watchUpdatedCount = 0
    handler = (cfg) => Promise.resolve(buildMonitorPayload({
      range: cfg.params.range,
      groupBy: cfg.params.groupBy,
      available: true,
      rows: cfg.params.range === 'all'
        ? [{
          key: 'all-row',
          label: '全部范围记录',
          totalPrimaryComments: 8,
          draftCoveredCount: 6,
          directAdoptionRate: 50,
          editedAdoptionRate: 16.7,
          sampleInsufficient: false,
          adoptionDenominator: 6,
          highRiskTotalCount: 1,
          promptTokens: 300,
          completionTokens: 100,
          avgDurationMs: 400,
          fallbackCount: 0,
          estimatedCost: 0.18,
        }]
        : [],
    }))
    await clickBtn('重试')
    assert.equal(watchUpdatedCount, 1, 'recovering from available=false after transient error must notify watch update')
    assert.equal(document.activeElement, root.querySelector('.admin-page-title'))
    assert.match(root.textContent, /当前筛选范围内暂无监控记录/)

    // Direct available=false -> available=true recovery via 刷新 also notifies and focuses panel title
    watchUpdatedCount = 0
    handler = () => Promise.resolve(buildMonitorPayload({ range: '30d', groupBy: 'day', available: false }))
    await clickBtn('刷新')
    assert.ok(root.querySelector('.admin-unavailable-box'))
    watchUpdatedCount = 0
    handler = (cfg) => Promise.resolve(buildMonitorPayload({ range: cfg.params.range, groupBy: cfg.params.groupBy, available: true, rows: [] }))
    await clickBtn('刷新')
    assert.equal(watchUpdatedCount, 1, 'recovering from available=false must notify watch update')
    assert.equal(document.activeElement, root.querySelector('.admin-page-title'))
    assert.match(root.textContent, /当前筛选范围内暂无监控记录/)

    // 查看全部时间 focuses 全部 range button
    handler = (cfg) => Promise.resolve(buildMonitorPayload({
      range: cfg.params.range,
      groupBy: cfg.params.groupBy,
      available: true,
      rows: [{
        key: 'all-row',
        label: '全部范围记录',
        totalPrimaryComments: 8,
        draftCoveredCount: 6,
        directAdoptionRate: 50,
        editedAdoptionRate: 16.7,
        sampleInsufficient: false,
        adoptionDenominator: 6,
        highRiskTotalCount: 1,
        promptTokens: 300,
        completionTokens: 100,
        avgDurationMs: 400,
        fallbackCount: 0,
        estimatedCost: 0.18,
      }],
    }))
    await clickBtn('查看全部时间')
    assert.match(root.textContent, /全部范围记录/)
    const allBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === '全部')
    assert.equal(document.activeElement, allBtn)

    // Operational / 5xx errors containing 管理员 or 40321 must NOT falsely trigger accessDenied
    for (const errPayload of [
      '请求 40321 超时',
      '系统异常，请联系管理员',
      { code: 50001, message: '仅管理员可见的内部统计异常' },
      { response: { status: 500, data: { message: '仅管理员可见内部错' } } },
    ]) {
      handler = () => Promise.reject(errPayload)
      await clickBtn('刷新')
      assert.ok(root.querySelector('.admin-error-box'), `expected error box for ${JSON.stringify(errPayload)}`)
      assert.equal(root.querySelector('.admin-denied-box'), null, `must not deny for ${JSON.stringify(errPayload)}`)
    }

    // Retry recovers and moves focus to panel title
    handler = () => Promise.resolve(buildMonitorPayload({ range: 'all', groupBy: 'day', rows: [] }))
    await clickBtn('重试')
    assert.equal(root.querySelector('.admin-error-box'), null)
    assert.equal(document.activeElement, root.querySelector('.admin-page-title'))
    assert.match(root.textContent, /当前筛选范围内暂无监控记录/)

    // 40101, 40300, HTTP 403, and plain-string auth error trigger accessDenied and notify watch update
    for (const authCase of [
      () => Promise.resolve({ code: 40101, message: '请求被拒绝' }),
      () => Promise.resolve({ code: 40300, message: '请求被拒绝' }),
      () => Promise.reject({ response: { status: 403 } }),
      () => Promise.reject('仅站点管理员可访问系统监控'),
    ]) {
      watchUpdatedCount = 0
      handler = authCase
      if (root.querySelector('.admin-denied-box')) {
        userState.user = { ...userState.user, userId: String(Number(userState.user.userId) + 1) }
        await flushUi()
      } else {
        await clickBtn('刷新')
      }
      assert.ok(root.querySelector('.admin-denied-box'))
      assert.match(root.textContent, /仅站点管理员可访问系统监控/)
      assert.equal(watchUpdatedCount, 1)
    }

    // Same-user token rotation escapes stuck accessDenied and reloads fresh report
    handler = () => Promise.resolve(buildMonitorPayload({ range: 'all', groupBy: 'day', rows: [] }))
    userState.user = { ...userState.user, token: 'tok2' }
    await flushUi()
    assert.equal(root.querySelector('.admin-denied-box'), null)
    assert.match(root.textContent, /当前筛选范围内暂无监控记录/)

    // Voluntary logout copy vs session-expired copy + 返回首页 navigation
    userState.sessionExpired = false
    userState.isLogin = false
    userState.user = { userId: '', nickname: '', coinCount: 0 }
    await flushUi()
    assert.equal(root.querySelector('.admin-login-box')?.getAttribute('role'), 'status')
    assert.match(root.textContent, /已退出登录，请重新登录/)
    assert.doesNotMatch(root.textContent, /登录状态已失效/)
    await clickBtn('返回首页')
    assert.equal(pushed.at(-1), '/')

    userState.sessionExpired = true
    await flushUi()
    assert.equal(root.querySelector('.admin-login-box')?.getAttribute('role'), 'alert')
    assert.match(root.textContent, /登录状态已失效，请重新登录/)

    assert.deepEqual(warnings, [])
  } finally {
    console.warn = origWarn
    if (api) window.removeEventListener(api.WATCH_UPDATED_EVENT, onWatchUpdated)
    if (app) app.unmount()
  }
})

test('CommentWatchAdminPage aborts in-flight request on unmount and ignores late settlement', async () => {
  const root = resetRoot()
  const userState = Vue.reactive({ isLogin: true, sessionExpired: false, user: { userId: '200', nickname: 'Admin' } })
  const pending = createDeferred()
  let capturedSignal = null
  const api = loadApiModule((cfg) => {
    capturedSignal = cfg.signal
    return pending.promise
  })
  const AdminPage = loadVueSfc('../src/views/platform/children/CommentWatchAdminPage.vue', {
    'vue-router': { useRouter: () => ({ push() {} }) },
    '@/store/user': { useUserStore: () => userState },
    '@/api/commentWatch': api,
  })
  let app = Vue.createApp(AdminPage)
  try {
    app.mount(root)
    await flushUi()
    assert.equal(capturedSignal?.aborted, false)
    app.unmount()
    app = null
    assert.equal(capturedSignal?.aborted, true)
    pending.resolve(buildMonitorPayload({ rows: [] }))
    await flushUi()
  } finally {
    if (app) app.unmount()
  }
})

test('PlatformView manages admin nav, discards stale responses, protects same-user token rotation on logout, resets logout lock across switches, handles visibility/route retry, and cleans up on unmount', async () => {
  const root = resetRoot()
  const warnings = []
  const origWarn = console.warn
  const origHiddenDesc = Object.getOwnPropertyDescriptor(document, 'hidden')
  let app = null
  let isDocHidden = false

  try {
    console.warn = (...args) => warnings.push(args.map(String).join(' '))
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => isDocHidden })

    let storedUser = { userId: '1', token: 'tok1' }
    let logoutCalls = 0
    const logoutArgs = []
    const logoutMessages = []
    let logoutDeferred = createDeferred()

    const userState = Vue.reactive({
      isLogin: true,
      user: { userId: '1', token: 'tok1', nickname: 'Alice', avatar: '' },
      logout() {
        logoutCalls += 1
        storedUser = {}
        userState.isLogin = false
        userState.user = { userId: '', token: '', nickname: '', avatar: '' }
      },
    })
    const route = Vue.reactive({ name: 'CommentWatchAdmin', path: '/platform/admin/comment-watch' })
    const overviewCalls = []
    const api = loadApiModule((cfg) => {
      const d = createDeferred()
      overviewCalls.push({ cfg, d })
      return d.promise
    })
    const PlatformView = loadVueSfc('../src/views/platform/PlatformView.vue', {
      '@element-plus/icons-vue': makeIcons(),
      '@/components/popover/VPopover.vue': makeVPopover(),
      'element-plus': {
        ElMessage: {
          success(msg) { logoutMessages.push({ type: 'success', msg }) },
          error(msg) { logoutMessages.push({ type: 'error', msg }) },
        },
      },
      '@/store/user': { useUserStore: () => userState },
      pinia: makePiniaMock(),
      '@/api/user.js': {
        fetchLogout: (actor, token) => {
          logoutArgs.push({ actor, token })
          return logoutDeferred.promise
        },
      },
      '@/api/commentWatch': api,
      '@/lib/auth': { readStoredUser: () => storedUser },
      '@/lib/auth-session.mjs': authSession,
      '@/assets/img/default-avatar.svg': 'default.svg',
    })
    app = Vue.createApp(PlatformView)
    app.config.globalProperties.$route = route
    app.config.globalProperties.$router = { push() {} }
    app.component('router-link', makeRouterLink())
    app.component('router-view', Vue.defineComponent({ render: () => Vue.h('div', { class: 'rv-stub' }) }))
    app.mount(root)

    await flushUi()
    assert.equal(root.querySelector('.nav-admin-group'), null)
    assert.ok(root.querySelector('.content-body--canvas'))
    assert.equal(overviewCalls[0].cfg.authUserId, '1')

    // Initial transient failure leaves badgeLoaded=false -> route change retries
    overviewCalls[0].d.reject(new Error('network blip'))
    await flushUi()
    route.name = 'CommentManage'
    route.path = '/platform/comment'
    await flushUi()
    assert.equal(overviewCalls.length, 2)
    assert.equal(root.querySelector('.content-body--canvas'), null)

    // Switch account before overview #2 (admin=true) resolves -> aborts old signal & discards stale response
    storedUser = { userId: '2', token: 'tok2' }
    userState.user = { userId: '2', token: 'tok2', nickname: 'Bob', avatar: '' }
    await flushUi()
    assert.equal(overviewCalls[1].cfg.signal.aborted, true)
    assert.equal(overviewCalls[2].cfg.authUserId, '2')
    overviewCalls[1].d.resolve({ code: 200, data: { admin: true, summary: { totalPendingCount: 150 } } })
    await flushUi()
    assert.equal(root.querySelector('.nav-admin-group'), null)
    assert.equal(root.querySelector('.nav-pending-badge'), null)

    // Current user resolves as admin=true on CommentManage -> nav visible, topbar pill hidden
    overviewCalls[2].d.resolve({ code: 200, data: { admin: true, summary: { totalPendingCount: 150 } } })
    await flushUi()
    assert.ok(root.querySelector('.nav-admin-group'))
    assert.equal(root.querySelector('.admin-badge-pill'), null)
    assert.equal(root.querySelector('.nav-pending-badge')?.textContent.trim(), '99+')

    // Navigating to CommentWatchAdmin turns pill & canvas ON without redundant fetch (badgeLoaded=true)
    const countWhenLoaded = overviewCalls.length
    route.name = 'CommentWatchAdmin'
    route.path = '/platform/admin/comment-watch'
    await flushUi()
    assert.equal(overviewCalls.length, countWhenLoaded)
    assert.ok(root.querySelector('.admin-badge-pill'))
    assert.ok(root.querySelector('.content-body--canvas'))

    // visibilitychange: hidden=true skips, hidden=false refreshes
    isDocHidden = true
    document.dispatchEvent(new window.Event('visibilitychange'))
    await flushUi()
    assert.equal(overviewCalls.length, countWhenLoaded)
    isDocHidden = false
    document.dispatchEvent(new window.Event('visibilitychange'))
    await flushUi()
    assert.equal(overviewCalls.length, countWhenLoaded + 1)
    overviewCalls.at(-1).d.resolve({ code: 200, data: { admin: true, summary: { totalPendingCount: 7 } } })
    await flushUi()
    assert.equal(root.querySelector('.nav-pending-badge')?.textContent.trim(), '7')

    // Broadcast update flips admin back to false
    api.notifyCommentWatchUpdated()
    await flushUi()
    overviewCalls.at(-1).d.resolve({ code: 200, data: { admin: false, summary: { totalPendingCount: 0 } } })
    await flushUi()
    assert.equal(root.querySelector('.nav-admin-group'), null)
    assert.equal(root.querySelector('.admin-badge-pill'), null)

    // Restore admin state, then verify same-user token rotation discards stale logout & triggers badge refresh
    api.notifyCommentWatchUpdated()
    await flushUi()
    overviewCalls.at(-1).d.resolve({ code: 200, data: { admin: true, summary: { totalPendingCount: 5 } } })
    await flushUi()

    const logoutBtn = root.querySelector('button.logout')
    logoutDeferred = createDeferred()
    logoutBtn.click()
    await flushUi()
    assert.equal(logoutBtn.disabled, true)
    // Double-click ignored while in flight
    logoutBtn.click()
    assert.equal(logoutArgs.length, 1)
    assert.deepEqual(logoutArgs[0], { actor: '2', token: 'tok2' })

    // Same user re-logs in on another tab (tok2 -> tok2-new)
    storedUser = { userId: '2', token: 'tok2-new' }
    userState.user = { userId: '2', token: 'tok2-new', nickname: 'Bob', avatar: '' }
    const countBeforeRotation = overviewCalls.length
    await flushUi()
    assert.equal(overviewCalls.length, countBeforeRotation + 1, 'token rotation must refresh badge')
    assert.equal(logoutBtn.disabled, false, 'session change must reset logout lock')

    // Late tok2 logout response must NOT wipe tok2-new session
    logoutDeferred.resolve({ code: 200 })
    await flushUi()
    assert.equal(logoutCalls, 0)
    assert.equal(userState.isLogin, true)

    // Hanging logout for user 2 must NOT block user 3 from logging out; late error for user 2 suppressed
    overviewCalls.at(-1).d.resolve({ code: 200, data: { admin: true, summary: { totalPendingCount: 4 } } })
    await flushUi()
    const hangingA = createDeferred()
    logoutDeferred = hangingA
    logoutBtn.click()
    await flushUi()
    assert.equal(logoutBtn.disabled, true)

    storedUser = { userId: '3', token: 'tok3' }
    userState.user = { userId: '3', token: 'tok3', nickname: 'Carol', avatar: '' }
    await flushUi()
    overviewCalls.at(-1).d.resolve({ code: 200, data: { admin: true, summary: { totalPendingCount: 9 } } })
    await flushUi()
    assert.equal(logoutBtn.disabled, false)

    const logoutB = createDeferred()
    logoutDeferred = logoutB
    logoutBtn.click()
    await flushUi()
    assert.deepEqual(logoutArgs.at(-1), { actor: '3', token: 'tok3' })
    assert.equal(logoutBtn.disabled, true)

    // Stale failure from user 2 must neither clear user 3's lock nor show an error toast
    hangingA.reject(new Error('old logout failed'))
    await flushUi()
    assert.equal(logoutBtn.disabled, true)
    assert.equal(logoutMessages.filter((m) => m.type === 'error').length, 0)

    // Active failure for user 3 surfaces error toast and releases lock
    logoutB.reject('退出接口繁忙')
    await flushUi()
    assert.equal(logoutBtn.disabled, false)
    assert.equal(logoutMessages.filter((m) => m.type === 'error').at(-1)?.msg, '退出接口繁忙')

    // Fresh logout for user 3 succeeds and clears admin nav & badge
    const logoutOk = createDeferred()
    logoutDeferred = logoutOk
    logoutBtn.click()
    logoutOk.resolve({ code: 200 })
    await flushUi()
    assert.equal(logoutCalls, 1)
    assert.equal(userState.isLogin, false)
    assert.equal(root.querySelector('.nav-admin-group'), null)
    assert.equal(root.querySelector('.nav-pending-badge'), null)

    // Re-login user 4, trigger in-flight badge fetch, then unmount: aborts signal & removes listeners
    storedUser = { userId: '4', token: 'tok4' }
    userState.isLogin = true
    userState.user = { userId: '4', token: 'tok4', nickname: 'Dan', avatar: '' }
    await flushUi()
    const inflight = overviewCalls.at(-1)
    assert.equal(inflight.cfg.signal.aborted, false)
    const countBeforeUnmount = overviewCalls.length
    app.unmount()
    app = null
    assert.equal(inflight.cfg.signal.aborted, true)
    document.dispatchEvent(new window.Event('visibilitychange'))
    api.notifyCommentWatchUpdated()
    await flushUi()
    assert.equal(overviewCalls.length, countBeforeUnmount)

    assert.deepEqual(warnings, [])
  } finally {
    console.warn = origWarn
    if (origHiddenDesc) Object.defineProperty(document, 'hidden', origHiddenDesc)
    else delete document.hidden
    if (app) app.unmount()
  }
})

test('PlatformView completes local logout cleanup even if unmounted before logout response resolves, and document.hidden stays clean', async () => {
  const root = resetRoot()
  assert.equal(Object.prototype.hasOwnProperty.call(document, 'hidden'), false)

  let logoutCalls = 0
  const messages = []
  const logoutDeferred = createDeferred()
  let storedUser = { userId: '8', token: 'tok8' }
  const userState = Vue.reactive({
    isLogin: true,
    user: { userId: '8', token: 'tok8', nickname: 'Eve', avatar: '' },
    logout() {
      logoutCalls += 1
      storedUser = {}
      userState.isLogin = false
      userState.user = { userId: '', token: '', nickname: '', avatar: '' }
    },
  })
  const PlatformView = loadVueSfc('../src/views/platform/PlatformView.vue', {
    '@element-plus/icons-vue': makeIcons(),
    '@/components/popover/VPopover.vue': makeVPopover(),
    'element-plus': {
      ElMessage: {
        success(msg) { messages.push({ type: 'success', msg }) },
        error(msg) { messages.push({ type: 'error', msg }) },
      },
    },
    '@/store/user': { useUserStore: () => userState },
    pinia: makePiniaMock(),
    '@/api/user.js': { fetchLogout: () => logoutDeferred.promise },
    '@/api/commentWatch': loadApiModule(() => Promise.resolve({ code: 200, data: { admin: false, summary: {} } })),
    '@/lib/auth': { readStoredUser: () => storedUser },
    '@/lib/auth-session.mjs': authSession,
    '@/assets/img/default-avatar.svg': 'default.svg',
  })
  let app = Vue.createApp(PlatformView)
  try {
    app.config.globalProperties.$route = Vue.reactive({ name: 'CommentManage', path: '/platform/comment' })
    app.config.globalProperties.$router = { push() {} }
    app.component('router-link', makeRouterLink())
    app.component('router-view', Vue.defineComponent({ render: () => Vue.h('div', { class: 'rv-stub' }) }))
    app.mount(root)
    await flushUi()

    root.querySelector('button.logout').click()
    await flushUi()
    app.unmount()
    app = null

    logoutDeferred.resolve({ code: 200 })
    await flushUi()
    assert.equal(logoutCalls, 1)
    assert.equal(userState.isLogin, false)
    assert.deepEqual(messages, [{ type: 'success', msg: '退出成功' }])
  } finally {
    if (app) app.unmount()
  }
})
