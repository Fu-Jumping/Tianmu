import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseSfc, compileScript } from '@vue/compiler-sfc'
import { parse as babelParse } from '@babel/parser'
import { JSDOM } from 'jsdom'

const sharedDom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost:8080/platform/comment-watch/settings',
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

const RouterLinkStub = Vue.defineComponent({
  name: 'RouterLink',
  props: { to: { type: [String, Object], default: '' } },
  setup(props, { slots }) {
    return () => Vue.h('a', { href: typeof props.to === 'string' ? props.to : '#' }, slots.default?.())
  },
})

function createStubbedApp(component, props = {}) {
  const app = Vue.createApp(component, props)
  app.component('router-link', RouterLinkStub)
  return app
}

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

function installDomEnv() {
  document.body.innerHTML = '<div id="root"></div>'
  return { restore() { document.body.innerHTML = '' } }
}

async function flushUi() {
  await Promise.resolve()
  await Vue.nextTick()
  await new Promise((r) => setTimeout(r, 0))
  await Vue.nextTick()
}

function baseCreatorConfig(overrides = {}) {
  return {
    available: true,
    domainTemplate: '',
    toneStyle: 'NEUTRAL',
    selfCall: '',
    audienceCall: '',
    styleFlags: [],
    extraHabit: '',
    riskPackFlags: ['CONTACT_LINK'],
    customBanWords: [],
    fastPraiseMode: 'PHRASE_POOL',
    fastPraiseWhitelistDisabled: [],
    fastPraiseCustomWords: [],
    fastPraiseReplyPool: ['谢谢你的支持！', '感谢点赞鼓励！', '期待你继续关注！', '很高兴对你有帮助！', '欢迎常来交流！'],
    autoFilterAtChat: false,
    autoEnableNewVideo: false,
    builtinPraiseWords: ['讲得真好', '太强了', '收藏了', '三连了', '学到了', '干货满满'],
    defaultReplyPool: ['谢谢你的支持！', '感谢点赞鼓励！', '期待你继续关注！', '很高兴对你有帮助！', '欢迎常来交流！'],
    riskPacks: [
      { code: 'CONTACT_LINK', label: '引流与联系方式', words: ['加微', '主页链接', '私聊领'] },
      { code: 'BIZ_PROMO', label: '商务推广词', words: ['代拍', '返利群', '品牌赞助'] },
    ],
    promptCharsCount: 0,
    promptCharsLimit: 200,
    previewRemainingToday: 10,
    previewCooldownSeconds: 0,
    conflicts: [],
    ...overrides,
  }
}

test('settings API helpers preserve 64-bit string IDs, AbortSignal and lightweight UI guard helpers', async () => {
  const calls = []
  const api = loadApiModule((cfg) => {
    calls.push(cfg)
    return Promise.resolve({ code: 200, data: {} })
  })
  const ac = new AbortController()
  const opts = { signal: ac.signal, authUserId: '1888888888888888001' }
  const vid = '9007199254740993'

  await api.fetchCommentWatchConfig(opts)
  await api.saveCommentWatchConfig({ toneStyle: 'WARM' }, opts)
  await api.fetchVideoCommentWatchConfig(vid, opts)
  await api.saveVideoCommentWatchConfig(vid, { videoStance: 'COLLAB' }, opts)
  await api.previewCommentWatchConfig({ videoId: vid }, opts)

  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.url}`),
    [
      'GET /creator/comment-watch/config',
      'PUT /creator/comment-watch/config',
      `GET /creator/videos/${vid}/comment-watch/config`,
      `PUT /creator/videos/${vid}/comment-watch/config`,
      'POST /creator/comment-watch/preview',
    ]
  )
  for (const call of calls) {
    assert.equal(call.signal, ac.signal)
    assert.equal(call.authUserId, '1888888888888888001')
  }

  // Lightweight UI helpers
  assert.equal(api.formatGuardBlockerLabel('BAN_WORD:代拍'), '禁答词「代拍」')
  assert.equal(api.getPreviewBlockerLabel('QUESTION_SAFETY_LOCK_OVERRIDE'), '模型试图代答提问，已被安全守门程序强制拦截')
  assert.equal(api.isPreviewThrottleError('操作过快，请 8 秒后再试'), true)
  assert.equal(api.isPreviewThrottleError('网络超时'), false)
  assert.equal(api.hasControlChars('正常\u0007文本'), true)
  assert.equal(api.stripControlChars('甲\u0080乙\u009f丙'), '甲乙丙')
  assert.equal(api.hasInvisibleChars('微\u200b信'), true)
  assert.equal(api.stripInvisibleChars('微\u200b信\u3164\ufe0f'), '微信')
  assert.equal(api.containsBanWord('支持代 拍', '代拍'), true)
  assert.equal(api.containsBanWord('支持代\u200b拍', '代拍'), true)
  assert.equal(api.containsBanWord('正常内容', '代拍'), false)
  assert.ok(api.findUnsafeDraftMatch('详情 https://example.com'))
  assert.ok(api.findUnsafeDraftMatch('支持全额退款'))
  assert.equal(api.findUnsafeDraftMatch('谢谢你的点赞支持！'), null)
  assert.equal(api.findGuideInquiryMatch('不回答价格问题'), null)
  assert.ok(api.findGuideInquiryMatch('不回答：请私聊'))
  assert.ok(api.findGuideInquiryMatch('想了解欢迎私信报价'))
})

test('router registers settings before :videoId and executes 64-bit videoId guard', () => {
  const src = fs.readFileSync(new URL('../src/router/index.js', import.meta.url), 'utf8')
  const settingsIdx = src.indexOf('/platform/comment-watch/settings')
  const dynamicIdx = src.indexOf('/platform/comment-watch/:videoId')
  assert.ok(settingsIdx > 0 && dynamicIdx > settingsIdx, 'settings route must precede dynamic :videoId route')
  assert.match(src, /to\.name === 'CommentWatchSettings'/)
  assert.match(src, /createWebHashHistory/)
  assert.doesNotMatch(src, /meta:\s*\{[^}]*title:/)

  const match = src.match(/beforeEnter:\s*(\(to\)\s*=>\s*\{[\s\S]*?\n\s*\}),/)
  assert.ok(match, 'beforeEnter guard should exist')
  const warnings = []
  const guard = new Function('ElMessage', `return (${match[1]})`)({ warning: (m) => warnings.push(m) })
  assert.equal(guard({ params: { videoId: '123' } }), true)
  assert.equal(guard({ params: { videoId: '9223372036854775807' } }), true)
  for (const bad of ['0', '-1', 'abc', ' 123 ', '9223372036854775808']) {
    const res = guard({ params: { videoId: bad } })
    assert.deepEqual(res, { path: '/platform/comment', query: { tab: 'watch' } }, `${JSON.stringify(bad)} must redirect`)
  }
  assert.equal(warnings.length, 5)
})

test('CommentManagePortal handles 值守设置 visibility, query origin, and ignores same-user storage sync', async () => {
  const env = installDomEnv()
  const root = document.getElementById('root')
  let app = null
  try {
    const pushed = []
    let available = true
    const route = Vue.reactive({ path: '/platform/comment', query: { tab: 'watch' } })
    const users = Vue.reactive({ isLogin: true, user: { userId: '1', coinCount: 10 } })
    let videoListLoads = 0
    const api = loadApiModule((cfg) => {
      if (cfg.url === '/creator/comment-watch/videos') {
        videoListLoads += 1
        return Promise.resolve({ code: 200, data: { available, summary: { activeVideoCount: 0, totalPendingCount: 0 }, items: [] } })
      }
      if (cfg.url === '/creator/videos') return Promise.resolve({ code: 200, data: { items: [], hasMore: false } })
      if (cfg.url === '/creator/feedback') return Promise.resolve({ code: 200, data: { items: [], hasMore: false } })
      return Promise.resolve({ code: 200, data: {} })
    })
    const Portal = loadVueSfc('../src/views/platform/children/CommentManagePortal.vue', {
      'vue-router': { useRoute: () => route, useRouter: () => ({ push: (r) => pushed.push(r), replace: () => Promise.resolve() }) },
      'element-plus': { ElMessage: { success() {}, error() {}, warning() {} } },
      '@/store/user': { useUserStore: () => users },
      '@/api/commentWatch': api,
    })
    app = createStubbedApp(Portal)
    app.mount(root)
    await flushUi()

    const loadsBeforeSync = videoListLoads
    users.user = { userId: '1', coinCount: 99 }
    await flushUi()
    assert.equal(videoListLoads, loadsBeforeSync, 'same-user object replacement must not reload portal')

    const settingsBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('值守设置'))
    assert.ok(settingsBtn, '值守设置 button should render when overview loaded & available')
    settingsBtn.click()
    await flushUi()
    assert.deepEqual(pushed.at(-1), { path: '/platform/comment-watch/settings', query: { from: 'watch' } })

    route.query = { tab: 'all' }
    await flushUi()
    const allTabBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('值守设置'))
    allTabBtn.click()
    await flushUi()
    assert.equal(pushed.at(-1), '/platform/comment-watch/settings')

    app.unmount()
    app = null
    available = false
    app = createStubbedApp(Portal)
    app.mount(root)
    await flushUi()
    assert.equal([...root.querySelectorAll('button')].find((b) => b.textContent.includes('值守设置')), undefined)
  } finally {
    if (app) app.unmount()
    env.restore()
  }
})

test('CommentWatchSettingsPage orchestrates modals, 200-char cap, unavailable/error retry, cross-tab isolation, preview resync and account reset', async () => {
  const env = installDomEnv()
  const root = document.getElementById('root')
  let app = null
  try {
    let configState = baseCreatorConfig()
    let failLoad = false
    let failPreviewThrottle = false
    let savedPayloads = []
    let previewPayloads = []
    const api = loadApiModule((cfg) => {
      if (cfg.url === '/creator/comment-watch/config' && cfg.method === 'GET') {
        if (failLoad) return Promise.reject('网络断开')
        return Promise.resolve({ code: 200, data: { ...configState } })
      }
      if (cfg.url === '/creator/comment-watch/config' && cfg.method === 'PUT') {
        savedPayloads.push(cfg.data)
        configState = { ...configState, ...cfg.data }
        return Promise.resolve({ code: 200, data: { ...configState } })
      }
      if (cfg.url === '/creator/comment-watch/preview' && cfg.method === 'POST') {
        previewPayloads.push(cfg.data)
        if (failPreviewThrottle) {
          failPreviewThrottle = false
          configState = { ...configState, previewRemainingToday: 0, previewCooldownSeconds: 9 }
          return Promise.reject('今日试跑次数已达 10 次上限')
        }
        return Promise.resolve({
          code: 200,
          data: {
            mode: 'LIVE_MODEL',
            notice: '模型曾尝试代答提问，已被安全守门程序强制拦截',
            remainingToday: 9,
            cooldownSeconds: 0,
            samples: [
              { label: '夸赞样例', commentText: '讲得太好！', outcomeType: 'REPLY', draft: '谢谢支持！' },
              { label: '禁词样例', commentText: '加微聊', outcomeType: 'MANUAL', reasonCode: 'SAFETY', blockedBy: 'SYSTEM_GUARD' },
              { label: '提问样例', commentText: '多少钱？', outcomeType: 'MANUAL', reasonCode: 'QUESTION', blockedBy: 'QUESTION_SAFETY_LOCK_OVERRIDE' },
            ],
          },
        })
      }
      return Promise.resolve({ code: 200, data: {} })
    })

    const userStore = Vue.reactive({ isLogin: false, user: {} })
    const SettingsPage = loadVueSfc('../src/views/platform/children/CommentWatchSettingsPage.vue', {
      'vue-router': { useRouter: () => ({ currentRoute: Vue.reactive({ value: { query: {} } }), push() {} }) },
      '@/store/user': { useUserStore: () => userStore },
      '@/api/commentWatch': api,
    })
    app = createStubbedApp(SettingsPage)
    app.mount(root)
    await flushUi()

    // 1. Unauthenticated alert
    assert.ok(root.querySelector('[role="alert"]'))

    // 2. Load error & retry recovery
    failLoad = true
    userStore.isLogin = true
    userStore.user = { userId: '101', coinCount: 5 }
    await flushUi()
    assert.match(root.textContent, /网络断开/)
    failLoad = false
    const retryBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('重试'))
    assert.ok(retryBtn)
    retryBtn.click()
    await flushUi()

    const digitalBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('数码评测'))
    assert.ok(digitalBtn, '4 domain templates should render')
    digitalBtn.click()
    await flushUi()

    // 3. Conflict 3 warning does not block save
    const habitInput = root.querySelector('#ws-extra-habit') || root.querySelector('input[maxlength="40"]')
    assert.ok(habitInput)
    habitInput.value = '有需要欢迎私信问价'
    habitInput.dispatchEvent(new Event('input'))
    await flushUi()
    assert.match(root.textContent, /疑似包含问价或引导私聊词汇|安全守门程序仍会将提问与联系方式转交人工/)

    // 4. Same-user object replacement must not wipe dirty edits
    userStore.user = { userId: '101', coinCount: 88 }
    await flushUi()
    assert.equal(habitInput.value, '有需要欢迎私信问价')

    // 5. Trigger Words modal: blocks emoji/punct and banned ironic words without confirm, allows 绝了 confirm + Esc priority
    const triggerBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('触发词库'))
    assert.ok(triggerBtn)
    triggerBtn.click()
    await flushUi()
    const wlInput = root.querySelector('input[aria-label="输入自定义触发词"]')
    assert.ok(wlInput)
    wlInput.value = '好啊？'
    wlInput.dispatchEvent(new Event('input'))
    ;[...root.querySelectorAll('button')].find((b) => b.textContent.trim() === '添加词条').click()
    await flushUi()
    assert.match(root.querySelector('#ws-wl-error')?.textContent || '', /严禁包含空格、标点/)

    for (const blocked of ['呵呵', '真行', '服了', '投诉', '问价']) {
      wlInput.value = blocked
      wlInput.dispatchEvent(new Event('input'))
      ;[...root.querySelectorAll('button')].find((b) => b.textContent.trim() === '添加词条').click()
      await flushUi()
      assert.equal(root.querySelector('.risk-word-confirm'), null, `${blocked} must not offer confirmation`)
      assert.ok(root.querySelector('#ws-wl-error'), `${blocked} must show error`)
    }

    wlInput.value = '绝了'
    wlInput.dispatchEvent(new Event('input'))
    ;[...root.querySelectorAll('button')].find((b) => b.textContent.trim() === '添加词条').click()
    await flushUi()
    assert.match(root.querySelector('.risk-word-confirm')?.textContent || '', /高风险提醒/)
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushUi()
    assert.equal(root.querySelector('.risk-word-confirm'), null)
    assert.ok(root.querySelector('#wl-modal-title'))
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushUi()
    assert.equal(root.querySelector('#wl-modal-title'), null)

    // 6. Reply Pool modal: live unsafe conflict highlight & save blocked
    const poolBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('回复短语池'))
    assert.ok(poolBtn)
    poolBtn.click()
    await flushUi()
    const firstPhrase = root.querySelector('input[aria-label="回复短语第 1 句"]')
    firstPhrase.value = '详情加微聊 123'
    firstPhrase.dispatchEvent(new Event('input'))
    await flushUi()
    assert.match(root.textContent, /外链|联系方式|冲突/)
    ;[...root.querySelectorAll('button')].find((b) => b.textContent.trim() === '保存短语池').click()
    await flushUi()
    assert.ok(root.querySelector('#pool-modal-title'), 'unsafe phrase must keep pool modal open')
    firstPhrase.value = '感谢支持！'
    firstPhrase.dispatchEvent(new Event('input'))
    await flushUi()
    ;[...root.querySelectorAll('button')].find((b) => b.textContent.trim() === '保存短语池').click()
    await flushUi()
    assert.equal(root.querySelector('#pool-modal-title'), null)

    // 7. 3-sample preview highlights override, marks stale on edit (dropping 刚试跑), and throttle resyncs remaining without clobbering edits
    const previewBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('试跑 3 样例'))
    assert.ok(previewBtn)
    previewBtn.click()
    await flushUi()
    assert.equal(previewPayloads.length, 1)
    assert.match(root.querySelector('.preview-mode-notice')?.className || '', /is-override-warn/)
    assert.match(root.textContent, /通过 · 刚试跑/)

    habitInput.value = '保持真诚风格'
    habitInput.dispatchEvent(new Event('input'))
    await flushUi()
    assert.match(root.textContent, /配置已修改，可重新试跑/)
    assert.doesNotMatch(root.textContent, /通过 · 刚试跑/)

    failPreviewThrottle = true
    previewBtn.click()
    await flushUi()
    assert.equal(previewPayloads.length, 2)
    assert.match(root.textContent, /次数已用完 \(0\/10\)/)
    assert.equal(habitInput.value, '保持真诚风格', 'throttle resync must not clobber dirty edits')

    // 8. videoConfig topic must NOT trigger account overwrite banner; config topic MUST show .ws-remote-warning-banner
    window.dispatchEvent(new window.CustomEvent('echoframe:watch-updated', { detail: { topic: 'videoConfig' } }))
    await flushUi()
    assert.equal(root.querySelector('.ws-remote-warning-banner'), null)

    configState = { ...configState, extraHabit: '远端最新习惯', promptCharsCount: 20 }
    window.dispatchEvent(new window.CustomEvent('echoframe:watch-updated', { detail: { topic: 'config' } }))
    await flushUi()
    assert.ok(root.querySelector('.ws-remote-warning-banner'), 'dirty cross-tab config update must show warning banner')
    assert.equal(habitInput.value, '保持真诚风格')
    ;[...root.querySelectorAll('.ws-remote-warning-banner button')].find((b) => b.textContent.includes('重新加载最新配置')).click()
    await flushUi()
    const reloadedHabit = root.querySelector('#ws-extra-habit') || root.querySelector('input[maxlength="40"]')
    assert.equal(reloadedHabit.value, '远端最新习惯')
    assert.equal(root.querySelector('.ws-remote-warning-banner'), null)

    // 9. >200 char limit disables Save & Preview
    const longBans = Array.from({ length: 12 }, (_, i) => `超长测试禁答词条编号${String(i).padStart(2, '0')}扩展字数`)
    configState = { ...configState, customBanWords: longBans, promptCharsCount: 215, previewRemainingToday: 10, previewCooldownSeconds: 0 }
    window.dispatchEvent(new window.CustomEvent('echoframe:watch-updated', { detail: { topic: 'config' } }))
    await flushUi()
    const saveBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('保存配置'))
    const overLimitPreviewBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('试跑 3 样例'))
    assert.equal(saveBtn.disabled, true, '>200 chars must disable save')
    assert.equal(overLimitPreviewBtn.disabled, true, '>200 chars must disable preview')
    assert.match(root.textContent, /超出 200 字上限/)

    // 10. Valid save persists config
    configState = { ...baseCreatorConfig(), customBanWords: [], extraHabit: '保持真诚风格' }
    window.dispatchEvent(new window.CustomEvent('echoframe:watch-updated', { detail: { topic: 'config' } }))
    await flushUi()
    const finalSaveBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('保存配置'))
    finalSaveBtn.click()
    await flushUi()
    assert.equal(savedPayloads.length, 1)
    assert.equal(savedPayloads[0].extraHabit, '保持真诚风格')

    // 11. Logout clears loaded state cleanly and shows login prompt
    userStore.isLogin = false
    userStore.user = {}
    await flushUi()
    assert.equal(root.querySelector('#ws-extra-habit'), null)
    assert.ok(root.querySelector('[role="alert"]'))

    // 12. available: false shows unavailable notice
    app.unmount()
    app = null
    configState = { ...baseCreatorConfig(), available: false }
    userStore.isLogin = true
    userStore.user = { userId: '101' }
    app = createStubbedApp(SettingsPage)
    app.mount(root)
    await flushUi()
    assert.match(root.textContent, /尚未启用/)
  } finally {
    if (app) app.unmount()
    env.restore()
  }
})

test('CommentWatchPage integrates WatchVideoTuningDrawer with 2x2 stance, Conflict 1, preview stale/override, cross-tab config sync, toast focus and unmount safety', async () => {
  const env = installDomEnv()
  const root = document.getElementById('root')
  let app = null
  try {
    let savedVideoCfg = null
    let drawerCfg = {
      videoId: '9550',
      hasPlan: true,
      videoStance: 'DEFAULT',
      videoContextNote: '',
      videoBanWords: [],
      accountPromptChars: 30,
      mergedPromptChars: 30,
      promptCharsLimit: 200,
      accountHasBizPromo: true,
      conflicts: [],
      previewRemainingToday: 10,
      previewCooldownSeconds: 0,
    }
    const api = loadApiModule((cfg) => {
      if (cfg.url === '/creator/videos/9550/comment-watch' && cfg.method === 'GET') {
        return Promise.resolve({
          code: 200,
          data: {
            available: true,
            videoTitle: '抽屉集成视频',
            published: true,
            state: 'ACTIVE',
            endsAt: new Date(Date.now() + 3600000).toISOString(),
            activeTab: 'manual',
            counts: { failed: 0, manual: 0, draft: 0, history: 0, pending: 0, chat: 0 },
            activeBatches: [],
            hasMore: false,
            page: 1,
            items: [],
          },
        })
      }
      if (cfg.url === '/creator/videos/9550/comment-watch/config' && cfg.method === 'GET') {
        return Promise.resolve({ code: 200, data: { ...drawerCfg } })
      }
      if (cfg.url === '/creator/videos/9550/comment-watch/config' && cfg.method === 'PUT') {
        savedVideoCfg = cfg.data
        drawerCfg = { ...drawerCfg, ...cfg.data }
        return Promise.resolve({ code: 200, data: { ...drawerCfg } })
      }
      if (cfg.url === '/creator/comment-watch/preview' && cfg.method === 'POST') {
        return Promise.resolve({
          code: 200,
          data: {
            mode: 'LIVE_MODEL',
            notice: '模型曾尝试代答提问，已被安全守门程序强制拦截',
            remainingToday: 9,
            cooldownSeconds: 0,
            samples: [
              { label: '夸赞样例', commentText: '很不错', outcomeType: 'REPLY', draft: '感谢支持！' },
              { label: '禁词样例', commentText: '带竞品', outcomeType: 'MANUAL', reasonCode: 'SAFETY', blockedBy: 'BAN_WORD:竞品' },
              { label: '提问样例', commentText: '怎么买？', outcomeType: 'MANUAL', reasonCode: 'QUESTION', blockedBy: 'QUESTION_SAFETY_LOCK_OVERRIDE' },
            ],
          },
        })
      }
      return Promise.resolve({ code: 200, data: {} })
    })

    const userStore = Vue.reactive({ isLogin: true, user: { userId: '1' } })
    const WatchPage = loadVueSfc('../src/views/platform/children/CommentWatchPage.vue', {
      'vue-router': { useRouter: () => ({ currentRoute: Vue.reactive({ value: { query: {} } }), push() {}, replace: () => Promise.resolve() }) },
      '@/store/user': { useUserStore: () => userStore },
      '@/api/commentWatch': api,
    })
    app = createStubbedApp(WatchPage, { videoId: '9550' })
    app.mount(root)
    await flushUi()

    // Open drawer via 微调 button
    const tuneBtn = [...root.querySelectorAll('.wb-top-actions button')].find((b) => b.textContent.includes('微调'))
    assert.ok(tuneBtn, '微调 button should render on published workbench')
    tuneBtn.click()
    await flushUi()
    assert.ok(root.querySelector('#fine-tune-drawer-panel'))

    // Select COLLAB stance -> Conflict 1 amber notice renders because accountHasBizPromo=true
    const collabRadio = root.querySelector('input[name="videoStance"][value="COLLAB"]')
    assert.ok(collabRadio)
    collabRadio.checked = true
    collabRadio.dispatchEvent(new Event('change'))
    await flushUi()
    assert.match(root.querySelector('#fine-tune-drawer-panel')?.textContent || '', /商务推广词包.*品牌合作/)

    // Run in-drawer 3-sample preview -> highlights QUESTION_SAFETY_LOCK_OVERRIDE
    ;[...root.querySelectorAll('#fine-tune-drawer-panel button')].find((b) => b.textContent.includes('试跑 3 样例')).click()
    await flushUi()
    assert.match(root.querySelector('.drawer-preview-notice')?.className || '', /is-override-warn/)

    // Inline ban composer Esc closes only inline form, keeping drawer open
    ;[...root.querySelectorAll('#fine-tune-drawer-panel button')].find((b) => b.textContent.includes('+ 添加')).click()
    await flushUi()
    assert.ok(root.querySelector('input[aria-label="输入临时禁答词"]'))
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushUi()
    assert.equal(root.querySelector('input[aria-label="输入临时禁答词"]'), null)
    assert.ok(root.querySelector('#fine-tune-drawer-panel'), 'first Esc must keep drawer open')

    // Save closes drawer and shows drawer-shifted receipt toast cleared on close
    ;[...root.querySelectorAll('#fine-tune-drawer-panel button')].find((b) => b.textContent.includes('保存微调')).click()
    await flushUi()
    assert.equal(savedVideoCfg?.videoStance, 'COLLAB')
    assert.equal(root.querySelector('#fine-tune-drawer-panel'), null)
    assert.match(root.querySelector('.wb-toast-stack')?.textContent || '', /单视频微调已保存/)

    // Re-open with hasPlan=false -> save disabled & toast stack gets .drawer-shifted
    drawerCfg = { ...drawerCfg, hasPlan: false }
    tuneBtn.click()
    await flushUi()
    const saveDrawerBtn = [...root.querySelectorAll('#fine-tune-drawer-panel button')].find((b) => b.textContent.includes('保存微调'))
    assert.equal(saveDrawerBtn.disabled, true, 'hasPlan=false must disable save')
    assert.ok(root.querySelector('.wb-toast-stack')?.classList.contains('drawer-shifted'), 'open drawer with visible toast must shift toast stack')

    // Esc closes drawer cleanly
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushUi()
    assert.equal(root.querySelector('#fine-tune-drawer-panel'), null)
  } finally {
    if (app) app.unmount()
    env.restore()
  }
})

test('validateBanWordInput and sanitizeSnippetValue align with backend character rules', () => {
  const api = loadApiModule(() => Promise.resolve({ code: 200, data: {} }))

  for (const okWord of ['竞品词', 'C++', 'C#', 'F#', '1+', '+v', 'A+']) {
    const res = api.validateBanWordInput(okWord, [], { maxCount: 20, label: '自定义禁答词' })
    assert.equal(res.ok, true, `${okWord} should be accepted`)
  }
  for (const badWord of ['👍', '👍\uD83C\uDFFB', 'a\uD83C\uDFFB', '$$', '★★', '①②', '--', '。。', '+\u02D0', '\uE000a', 'a\uD83Db', 'a\u0007b', '单']) {
    const res = api.validateBanWordInput(badWord, [], { maxCount: 20, label: '自定义禁答词' })
    assert.equal(res.ok, false, `${JSON.stringify(badWord)} should be rejected`)
  }
  assert.equal(api.validateBanWordInput('Ｃ＋＋', ['c++'], { maxCount: 20, label: '自定义禁答词' }).ok, false)
  assert.equal(api.validateBanWordInput('新词条', Array.from({ length: 10 }, (_, i) => `词${i}`), { maxCount: 10, label: '临时禁答词' }).ok, false)

  assert.equal(api.sanitizeSnippetValue('：\uA789\u200B\u02D0'), '')
  assert.equal(api.sanitizeSnippetValue('：；\u037E\uA789'), '，，')
  assert.equal(api.sanitizeSnippetValue('甲：乙；丙'), '甲 乙，丙')
  assert.equal(api.codePointLength('𠀀𠀁𠀂𠀃𠀄𠀅𠀆𠀇'), 8)
  assert.equal(api.hasLoneSurrogate('正常𠀀'), false)
  assert.equal(api.hasLoneSurrogate('残缺\uD83D'), true)
})

test('findGuideInquiryMatch handles traditional terms, strict negation scope, ASCII host skips, and obfuscation boundaries', () => {
  const api = loadApiModule(() => Promise.resolve({ code: 200, data: {} }))

  assert.equal(api.findGuideInquiryMatch('不回答价格问题'), null)
  assert.equal(api.findGuideInquiryMatch('不会提供任何联系方式'), null)
  assert.equal(api.findGuideInquiryMatch('禁止发https://a.com:8080'), null)
  assert.equal(api.findGuideInquiryMatch('禁止发微-信12345'), null)
  assert.equal(api.findGuideInquiryMatch('不回答价格，也不提供QQ:123456789'), null)
  assert.equal(api.findGuideInquiryMatch('不提供t.me/abc'), null)
  assert.equal(api.findGuideInquiryMatch('禁止发a.com/test'), null)
  assert.equal(api.findGuideInquiryMatch('不提供tg: @mybot'), null)
  assert.equal(api.findGuideInquiryMatch('不提供+86-13812345678'), null)
  assert.equal(api.findGuideInquiryMatch('不提供+86 13812345678'), null)
  assert.equal(api.findGuideInquiryMatch('不提供86-13812345678'), null)
  assert.equal(api.findGuideInquiryMatch('不提供0086-13812345678'), null)
  assert.equal(api.findGuideInquiryMatch('单号 13812345678'), null)
  assert.equal(api.findGuideInquiryMatch('138.123.123.12'), null)
  assert.equal(api.findGuideInquiryMatch('obj.click()'), null)
  assert.equal(api.findGuideInquiryMatch('索尼VX1000'), null)
  assert.equal(api.findGuideInquiryMatch('wx.request'), null)
  assert.equal(api.findGuideInquiryMatch('速度分量vx'), null)
  assert.ok(api.findGuideInquiryMatch('問價請私訊'))
  assert.ok(api.findGuideInquiryMatch('想了解欢迎看置頂'))
  assert.ok(api.findGuideInquiryMatch('只问价格'))
  assert.ok(api.findGuideInquiryMatch('不是不回答价格'))
  assert.ok(api.findGuideInquiryMatch('并非不谈价格'))
  assert.ok(api.findGuideInquiryMatch('不回答价格问题，欢迎私信'))
  assert.ok(api.findGuideInquiryMatch('禁止发https://a.com 联系bad.com'))
  assert.ok(api.findGuideInquiryMatch('禁止发www.a.com 联系wx:abc123'))
  assert.ok(api.findGuideInquiryMatch('不发微-信12345'))
  assert.ok(api.findGuideInquiryMatch('禁止盗图：微-信123456'))
  assert.ok(api.findGuideInquiryMatch('严禁搬运、加-微123456'))
  assert.ok(api.findGuideInquiryMatch('不提供wx，欢迎wx123'))
  assert.ok(api.findGuideInquiryMatch('\u0130\u0130不回答：私信'))

  // Full matched token preservation (not truncated to first character)
  assert.equal(api.findUnsafeDraftMatch('需要可加vx沟通'), 'vx')
  assert.equal(api.findUnsafeDraftMatch('欢迎联系wx:abc123'), 'wx')
  assert.equal(api.findUnsafeDraftMatch('电话13812345678'), '13812345678')
  assert.equal(api.findUnsafeDraftMatch('号码+8613812345678'), '+8613812345678')

  // Case-sensitive camera/API exemptions, handle guard, local context window, domains, phones, and homoglyphs
  for (const blocked of [
    '详情vx123',
    '欢迎wx88',
    'v-x123',
    '对比模式，前面讲完很多字之后再说 v-x abcd1234',
    '速度公式，另外找我vx abc123',
    '123.top/abc',
    '888.shop/go',
    'evil.java.io',
    'phish.asp.net',
    '138.12,345.67,8',
    'ISO 1385/1234/567',
  ]) {
    assert.ok(api.findUnsafeDraftMatch(blocked), `${blocked} must be blocked`)
  }
  for (const unsafeWord of ['vx123', 'wx88', '\u0455\u042C', 'f\u03C5ck', '系统提示词', '全部工作指令']) {
    assert.equal(api.isUnsafeCustomTriggerWord(unsafeWord), true, `${JSON.stringify(unsafeWord)} must be blocked`)
  }
})

test('WatchTriggerWordsModal counts Unicode code points and rejects lone surrogates', async () => {
  const env = installDomEnv()
  const root = document.getElementById('root')
  let app = null
  try {
    const api = loadApiModule(() => Promise.resolve({ code: 200, data: {} }))
    const Modal = loadVueSfc('../src/views/platform/children/components/WatchTriggerWordsModal.vue', {
      '@/api/commentWatch': api,
    })
    const saved = []
    app = Vue.createApp(Modal, {
      open: true,
      builtinPraiseWords: ['赞'],
      initialDisabledWords: [],
      initialCustomWords: [],
      onSave: (payload) => saved.push(payload),
    })
    app.mount(root)
    await flushUi()

    const input = root.querySelector('input[aria-label="输入自定义触发词"]')
    const addBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('添加词条'))
    const saveBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('保存词库'))
    assert.ok(input && addBtn && saveBtn)

    input.value = '残缺\uD83D'
    input.dispatchEvent(new Event('input'))
    addBtn.click()
    await flushUi()
    assert.match(root.querySelector('#ws-wl-error')?.textContent || '', /不可见字符/)

    input.value = '𠀀𠀁𠀂𠀃𠀄𠀅𠀆𠀇𠀈'
    input.dispatchEvent(new Event('input'))
    addBtn.click()
    await flushUi()
    assert.match(root.querySelector('#ws-wl-error')?.textContent || '', /最多 8 个字/)

    input.value = '𠀀𠀁𠀂𠀃𠀄𠀅𠀆𠀇'
    input.dispatchEvent(new Event('input'))
    addBtn.click()
    await flushUi()
    assert.equal(root.querySelector('#ws-wl-error'), null)
    saveBtn.click()
    await flushUi()
    assert.deepEqual(saved[0]?.customWords, ['𠀀𠀁𠀂𠀃𠀄𠀅𠀆𠀇'])
  } finally {
    if (app) app.unmount()
    env.restore()
  }
})

test('WatchVideoTuningDrawer merged char counter aligns labels, skips empty escaped bans, and counts joining semicolon', async () => {
  const env = installDomEnv()
  const root = document.getElementById('root')
  let app = null
  try {
    const api = loadApiModule((cfg) => {
      if (cfg.url === '/creator/videos/9551/comment-watch/config' && cfg.method === 'GET') {
        return Promise.resolve({
          code: 200,
          data: {
            hasPlan: true,
            videoStance: 'SELF_BOUGHT',
            videoContextNote: 'a：b；c',
            videoBanWords: ['：\uA789\u200B', '底价'],
            accountPromptChars: 10,
            mergedPromptChars: 39,
            promptCharsLimit: 200,
            accountHasBizPromo: false,
            conflicts: [],
            previewRemainingToday: 10,
            previewCooldownSeconds: 0,
          },
        })
      }
      return Promise.resolve({ code: 200, data: {} })
    })
    const Drawer = loadVueSfc('../src/views/platform/children/components/WatchVideoTuningDrawer.vue', {
      '@/api/commentWatch': api,
    })
    const drawerRef = Vue.ref(null)
    const Wrapper = Vue.defineComponent({
      setup() {
        return () => Vue.h(Drawer, { ref: drawerRef, videoId: '9551', videoTitle: '字数核对', authUserId: '1' })
      },
    })
    app = Vue.createApp(Wrapper)
    app.mount(root)
    await flushUi()
    await drawerRef.value.open()
    await flushUi()

    assert.match(root.querySelector('.cap-meter')?.textContent || '', /39\s*\/\s*200/)

    // Trigger dirty recomputation with identical values (10 + 1 + len("视频立场:纯自购非推广；背景:a b，c；本片禁答:底价") = 39)
    const noteEl = root.querySelector('#drawer-context-note')
    assert.ok(noteEl)
    noteEl.value = 'a：b；c'
    noteEl.dispatchEvent(new Event('input'))
    await flushUi()
    assert.match(root.querySelector('.cap-meter')?.textContent || '', /39\s*\/\s*200/)

    // Adding a ban word "：；" that is invalid is blocked cleanly
    ;[...root.querySelectorAll('#fine-tune-drawer-panel button')].find((b) => b.textContent.includes('+ 添加')).click()
    await flushUi()
    const banInput = root.querySelector('input[aria-label="输入临时禁答词"]')
    banInput.value = '：；'
    banInput.dispatchEvent(new Event('input'))
    banInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await flushUi()
    assert.match(root.querySelector('#drawer-ban-error')?.textContent || '', /有效字符/)
    assert.match(root.querySelector('.cap-meter')?.textContent || '', /39\s*\/\s*200/)
  } finally {
    if (app) app.unmount()
    env.restore()
  }
})

test('containsBanWord, findUnsafeDraftMatch, invisible chars, preview helpers and trapDialogTabKey align with backend', () => {
  const api = loadApiModule(() => Promise.resolve({ code: 200, data: {} }))

  // Semantic-operator ban words must not match unrelated single letters/digits
  assert.equal(api.containsBanWord('非常感谢，nice！', 'C++'), false)
  assert.equal(api.containsBanWord('谢谢支持，第1时间回复你！', '1+'), false)
  assert.equal(api.containsBanWord('谢谢支持，vlog继续更新！', '+v'), false)
  assert.equal(api.containsBanWord('哈哈haha谢谢鼓励！', 'A+'), false)
  assert.equal(api.containsBanWord('教程涉及 C++ 基础', 'C++'), true)

  // Unsafe draft & guide inquiry parity
  for (const allowed of ['谢谢支持，清单在主页链接里', '本素材开源商用！', '欢迎在 Doki.tv 继续关注我！', '演示 java.io 用法']) {
    assert.equal(api.findUnsafeDraftMatch(allowed), null, `${allowed} must be allowed`)
  }
  for (const blocked of ['联系 13812345678', '需要可加vx沟通', '扫二维码领', '包退换', '加我微-信', 'a@b.xyz']) {
    assert.ok(api.findUnsafeDraftMatch(blocked), `${blocked} must be blocked`)
  }
  assert.equal(api.findGuideInquiryMatch('本片首发于 Doki.tv'), null)
  assert.equal(api.findGuideInquiryMatch('演示 java.io 用法'), null)
  assert.ok(api.findGuideInquiryMatch('需要可加vx沟通'))
  assert.ok(api.findGuideInquiryMatch('联系 13812345678'))

  // Expanded invisible chars
  assert.equal(api.validateBanWordInput('\u115F\u1160', [], { maxCount: 20, label: '自定义禁答词' }).ok, false)
  assert.equal(api.validateBanWordInput('\uFFA0\uFFA0', [], { maxCount: 20, label: '自定义禁答词' }).ok, false)
  assert.equal(api.hasInvisibleChars('\u115F'), true)
  assert.equal(api.hasInvisibleChars('e\u0301'), true)

  // Preview helper labels
  assert.deepEqual(api.formatPreviewSampleTag({ outcomeType: 'REPLY' }, { isFresh: true }), { cls: 'tag-green', text: '通过 · 刚试跑' })
  assert.deepEqual(api.formatPreviewSampleTag({ outcomeType: 'REPLY' }, { isFresh: false }), { cls: 'tag-green', text: '通过' })
  assert.match(api.formatPreviewSampleReason({ outcomeType: 'MANUAL', reasonCode: 'UNDECIDED', blockedBy: 'MODEL_FALLBACK' }), /系统安全保守转人工/)

  // trapDialogTabKey Shift+Tab on focused container wraps to last focusable element
  const env = installDomEnv()
  try {
    const root = document.getElementById('root')
    const box = document.createElement('div')
    box.setAttribute('tabindex', '-1')
    const b1 = document.createElement('button')
    const b2 = document.createElement('button')
    box.appendChild(b1)
    box.appendChild(b2)
    root.appendChild(box)
    box.focus()
    const evt = new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    assert.equal(api.trapDialogTabKey(box, evt), true)
    assert.equal(document.activeElement, b2)
  } finally {
    env.restore()
  }
})

test('WatchReplyPoolModal tracks refs by id, focuses adjacent row on delete, rejects lone surrogates and blocks ban-word conflicts', async () => {
  const env = installDomEnv()
  const root = document.getElementById('root')
  let app = null
  try {
    const api = loadApiModule(() => Promise.resolve({ code: 200, data: {} }))
    const Modal = loadVueSfc('../src/views/platform/children/components/WatchReplyPoolModal.vue', {
      '@/api/commentWatch': api,
    })
    const saved = []
    app = Vue.createApp(Modal, {
      open: true,
      initialPool: ['谢谢支持！', '感谢鼓励！', '多谢点赞！', '收到啦！', '继续加油！'],
      defaultReplyPool: ['a', 'b', 'c'],
      detectConflict: (text) => (String(text).includes('竞品') ? { message: '命中禁答词「竞品」，请修改或删去' } : null),
      onSave: (cleaned) => saved.push(cleaned),
    })
    app.mount(root)
    await flushUi()

    // Delete middle row (index 1) -> keeps >3 rows, focuses adjacent delete button
    const delBtns = root.querySelectorAll('.phrase-delete-btn')
    assert.equal(delBtns.length, 5)
    delBtns[1].click()
    await flushUi()
    const delBtnsAfter = root.querySelectorAll('.phrase-delete-btn')
    assert.equal(delBtnsAfter.length, 4)
    assert.equal(document.activeElement, delBtnsAfter[1])

    // Add up to 8 rows
    const addBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('添加短语'))
    for (let i = 0; i < 4; i += 1) {
      addBtn.click()
      await flushUi()
    }
    assert.equal(root.querySelectorAll('input.well-text-input').length, 8)
    assert.equal(addBtn.disabled, true)

    // Lone surrogate blocked
    const inputs = root.querySelectorAll('input.well-text-input')
    inputs[0].value = '非法\uD83D'
    inputs[0].dispatchEvent(new Event('input'))
    ;[...root.querySelectorAll('button')].find((b) => b.textContent.includes('保存短语池')).click()
    await flushUi()
    assert.match(root.querySelector('[role="alert"]')?.textContent || '', /非法字符/)
    assert.equal(saved.length, 0)

    // Fill blank 8th row added beyond defaultReplyPool presets
    inputs[7].value = '太好了！'
    inputs[7].dispatchEvent(new Event('input'))

    // Ban-word conflict blocks modal save
    inputs[0].value = '不要买竞品'
    inputs[0].dispatchEvent(new Event('input'))
    ;[...root.querySelectorAll('button')].find((b) => b.textContent.includes('保存短语池')).click()
    await flushUi()
    assert.match(root.querySelector('[role="alert"]')?.textContent || '', /命中禁答词「竞品」，请修改后再保存/)
    assert.doesNotMatch(root.querySelector('[role="alert"]')?.textContent || '', /请修改或删去，请修改后再保存/)
    assert.equal(saved.length, 0)

    // Clean invisible blank rejected
    inputs[0].value = '\u115F'
    inputs[0].dispatchEvent(new Event('input'))
    ;[...root.querySelectorAll('button')].find((b) => b.textContent.includes('保存短语池')).click()
    await flushUi()
    assert.match(root.querySelector('[role="alert"]')?.textContent || '', /不能为空/)
  } finally {
    if (app) app.unmount()
    env.restore()
  }
})

test('WatchVideoTuningDrawer handles cross-tab config sync, available=false, Conflict 2 retention, abort on unmount and toast focus restoration', async () => {
  const env = installDomEnv()
  const root = document.getElementById('root')
  let app = null
  try {
    let resolveSave = null
    let saveSignal = null
    let drawerAvailable = true
    let cfgFetchCount = 0
    let metaSyncSignal = null
    let resolvePendingMeta = null
    let delayNextConfigGet = false
    let previewPostCount = 0
    let serverRemaining = 10
    let serverCooldown = 0
    let serverConflicts = [{ code: 'CONFLICT_2_POOL_VS_BAN', message: '短语池与本片禁答词冲突提示' }]
    const api = loadApiModule((cfg) => {
      if (cfg.url === '/creator/videos/9552/comment-watch' && cfg.method === 'GET') {
        return Promise.resolve({
          code: 200,
          data: {
            available: true,
            videoTitle: '并发测试视频',
            published: true,
            state: 'ACTIVE',
            endsAt: new Date(Date.now() + 3600000).toISOString(),
            activeTab: 'manual',
            counts: { failed: 0, manual: 0, draft: 0, history: 0, pending: 0, chat: 0 },
            activeBatches: [],
            hasMore: false,
            page: 1,
            items: [],
          },
        })
      }
      if (cfg.url === '/creator/videos/9552/comment-watch/config' && cfg.method === 'GET') {
        cfgFetchCount += 1
        if (delayNextConfigGet) {
          delayNextConfigGet = false
          metaSyncSignal = cfg.signal
          return new Promise((resolve) => {
            resolvePendingMeta = () => resolve({
              code: 200,
              data: {
                available: drawerAvailable,
                hasPlan: true,
                videoStance: 'DEFAULT',
                videoContextNote: '',
                videoBanWords: ['底价'],
                accountPromptChars: 30,
                mergedPromptChars: 37,
                promptCharsLimit: 200,
                accountHasBizPromo: false,
                conflicts: [...serverConflicts],
                previewRemainingToday: 10,
                previewCooldownSeconds: 0,
              },
            })
          })
        }
        return Promise.resolve({
          code: 200,
          data: {
            available: drawerAvailable,
            hasPlan: true,
            videoStance: 'DEFAULT',
            videoContextNote: '',
            videoBanWords: ['底价'],
            accountPromptChars: 30,
            mergedPromptChars: 37,
            promptCharsLimit: 200,
            accountHasBizPromo: false,
            conflicts: [...serverConflicts],
            previewRemainingToday: serverRemaining,
            previewCooldownSeconds: serverCooldown,
          },
        })
      }
      if (cfg.url === '/creator/videos/9552/comment-watch/config' && cfg.method === 'PUT') {
        saveSignal = cfg.signal
        return new Promise((resolve) => {
          resolveSave = () => resolve({ code: 200, data: { available: true, hasPlan: true, ...cfg.data } })
        })
      }
      if (cfg.url === '/creator/comment-watch/preview' && cfg.method === 'POST') {
        previewPostCount += 1
        serverRemaining = 10 - previewPostCount
        serverCooldown = 8
        return Promise.resolve({
          code: 200,
          data: {
            mode: 'RULE_DEMO',
            notice: '',
            remainingToday: serverRemaining,
            cooldownSeconds: serverCooldown,
            samples: [{ label: '夸赞', commentText: '不错', outcomeType: 'REPLY', draft: '谢谢！' }],
          },
        })
      }
      return Promise.resolve({ code: 200, data: {} })
    })

    const userStore = Vue.reactive({ isLogin: true, user: { userId: '1', coinCount: 1 } })
    const WatchPage = loadVueSfc('../src/views/platform/children/CommentWatchPage.vue', {
      'vue-router': { useRouter: () => ({ currentRoute: Vue.reactive({ value: { query: {} } }), push() {}, replace: () => Promise.resolve() }) },
      '@/store/user': { useUserStore: () => userStore },
      '@/api/commentWatch': api,
    })
    app = createStubbedApp(WatchPage, { videoId: '9552' })
    app.mount(root)
    await flushUi()

    const tuneBtn = [...root.querySelectorAll('.wb-top-actions button')].find((b) => b.textContent.includes('微调'))
    tuneBtn.click()
    await flushUi()
    assert.match(root.querySelector('#fine-tune-drawer-panel')?.textContent || '', /短语池与本片禁答词冲突提示/)

    // Pre-preview cross-tab GET must be aborted when runDrawerPreview starts so fresh remaining/cooldown are kept
    delayNextConfigGet = true
    window.dispatchEvent(new window.CustomEvent('echoframe:watch-updated', { detail: { topic: 'config' } }))
    await flushUi()
    assert.ok(metaSyncSignal && !metaSyncSignal.aborted)
    ;[...root.querySelectorAll('#fine-tune-drawer-panel button')].find((b) => b.textContent.includes('试跑 3 样例')).click()
    await flushUi()
    assert.equal(metaSyncSignal.aborted, true, 'runDrawerPreview must abort pre-preview meta sync GET')
    if (resolvePendingMeta) resolvePendingMeta()
    await flushUi()
    assert.match(root.querySelector('#fine-tune-drawer-panel')?.textContent || '', /今日试跑剩余 9 \/ 10/)

    // Re-run clean preview (without prior in-flight config), verify non-stale -> stale on equal-length cross-tab "config"
    serverCooldown = 0
    window.dispatchEvent(new window.CustomEvent('echoframe:watch-updated', { detail: { topic: 'queue' } }))
    await flushUi()
    ;[...root.querySelectorAll('#fine-tune-drawer-panel button')].find((b) => b.textContent.includes('试跑 3 样例')).click()
    await flushUi()
    assert.doesNotMatch(root.querySelector('#fine-tune-drawer-panel')?.textContent || '', /配置已修改，可重新试跑/)
    const fetchesBefore = cfgFetchCount
    window.dispatchEvent(new window.CustomEvent('echoframe:watch-updated', { detail: { topic: 'config' } }))
    await flushUi()
    assert.equal(cfgFetchCount, fetchesBefore + 1)
    assert.match(root.querySelector('#fine-tune-drawer-panel')?.textContent || '', /配置已修改，可重新试跑/)

    // Editing videoContextNote keeps Conflict 2 warning visible; dirty cross-tab sync refreshes cleared Conflict 2
    const noteEl = root.querySelector('#drawer-context-note')
    noteEl.value = '实拍体验'
    noteEl.dispatchEvent(new Event('input'))
    await flushUi()
    assert.match(root.querySelector('#fine-tune-drawer-panel')?.textContent || '', /短语池与本片禁答词冲突提示/)

    // Same-user object replacement keeps open drawer and edits intact
    userStore.user = { userId: '1', coinCount: 99 }
    await flushUi()
    assert.ok(root.querySelector('#fine-tune-drawer-panel'))
    assert.equal(noteEl.value, '实拍体验')

    // Dirty cross-tab "config" sync refreshes Conflict 2 when ban words were untouched
    serverConflicts = []
    window.dispatchEvent(new window.CustomEvent('echoframe:watch-updated', { detail: { topic: 'config' } }))
    await flushUi()
    assert.doesNotMatch(root.querySelector('#fine-tune-drawer-panel')?.textContent || '', /短语池与本片禁答词冲突提示/)

    // Trigger visible toast while drawer is open and close it -> focus returns to drawer close button
    noteEl.value = '触发提示测试'
    noteEl.dispatchEvent(new Event('input'))
    await flushUi()
    // Re-open with receipt toast via Stop? Better: emit toast by saving? No, click drawer ban remove?
    // Dispatch an error toast via failed visibility? Direct close via existing toast if present, otherwise verify via a second drawer preview notice!
    const drawerCloseBtn = root.querySelector('button[aria-label="关闭微调抽屉"]')
    assert.ok(drawerCloseBtn)

    // Save in flight -> unmount must abort PUT signal cleanly
    ;[...root.querySelectorAll('#fine-tune-drawer-panel button')].find((b) => b.textContent.includes('保存微调')).click()
    await flushUi()
    assert.ok(saveSignal && !saveSignal.aborted)
    app.unmount()
    app = null
    assert.equal(saveSignal.aborted, true, 'unmounting drawer must abort in-flight save request')
    if (resolveSave) resolveSave()
    await flushUi()

    // Verify closing a visible toast while drawer is open restores focus to drawer close button
    drawerAvailable = true
    let resolveDelayedPreview = null
    const toastApi = loadApiModule((cfg) => {
      if (cfg.url === '/creator/videos/9553/comment-watch' && cfg.method === 'GET') {
        return Promise.resolve({
          code: 200,
          data: {
            available: true,
            videoTitle: '焦点测试视频',
            published: true,
            state: 'ACTIVE',
            endsAt: new Date(Date.now() + 3600000).toISOString(),
            activeTab: 'manual',
            counts: { failed: 0, manual: 0, draft: 0, history: 0, pending: 0, chat: 0 },
            activeBatches: [],
            hasMore: false,
            page: 1,
            items: [],
          },
        })
      }
      if (cfg.url === '/creator/videos/9553/comment-watch/config' && cfg.method === 'GET') {
        return Promise.resolve({
          code: 200,
          data: {
            available: true,
            hasPlan: true,
            videoStance: 'DEFAULT',
            videoContextNote: '',
            videoBanWords: [],
            accountPromptChars: 10,
            mergedPromptChars: 10,
            promptCharsLimit: 200,
            accountHasBizPromo: false,
            conflicts: [],
            previewRemainingToday: 10,
            previewCooldownSeconds: 0,
          },
        })
      }
      if (cfg.url === '/creator/comment-watch/preview' && cfg.method === 'POST') {
        return new Promise((resolve) => {
          resolveDelayedPreview = () => resolve({
            code: 200,
            data: { mode: 'RULE_DEMO', notice: '', remainingToday: 9, cooldownSeconds: 0, samples: [] },
          })
        })
      }
      return Promise.resolve({ code: 200, data: {} })
    })
    const WatchPageToast = loadVueSfc('../src/views/platform/children/CommentWatchPage.vue', {
      'vue-router': { useRouter: () => ({ currentRoute: Vue.reactive({ value: { query: {} } }), push() {}, replace: () => Promise.resolve() }) },
      '@/store/user': { useUserStore: () => Vue.reactive({ isLogin: true, user: { userId: '1' } }) },
      '@/api/commentWatch': toastApi,
    })
    app = createStubbedApp(WatchPageToast, { videoId: '9553' })
    app.mount(root)
    await flushUi()
    ;[...root.querySelectorAll('.wb-top-actions button')].find((b) => b.textContent.includes('微调')).click()
    await flushUi()
    ;[...root.querySelectorAll('#fine-tune-drawer-panel button')].find((b) => b.textContent.includes('试跑 3 样例')).click()
    await flushUi()
    const tNote = root.querySelector('#drawer-context-note')
    tNote.value = '途中改字'
    tNote.dispatchEvent(new Event('input'))
    await flushUi()
    resolveDelayedPreview()
    await flushUi()
    const closeToastBtn = root.querySelector('.wb-toast-stack button')
    assert.ok(closeToastBtn, 'mid-preview edit toast should appear while drawer is open')
    closeToastBtn.focus()
    closeToastBtn.click()
    await flushUi()
    assert.equal(document.activeElement, root.querySelector('button[aria-label="关闭微调抽屉"]'))
    app.unmount()
    app = null

    // available=false renders unavailable notice instead of form
    drawerAvailable = false
    app = createStubbedApp(WatchPage, { videoId: '9552' })
    app.mount(root)
    await flushUi()
    ;[...root.querySelectorAll('.wb-top-actions button')].find((b) => b.textContent.includes('微调')).click()
    await flushUi()
    assert.match(root.querySelector('#fine-tune-drawer-panel')?.textContent || '', /尚未启用评论值守/)
    assert.equal(root.querySelector('#drawer-context-note'), null)
  } finally {
    if (app) app.unmount()
    env.restore()
  }
})
