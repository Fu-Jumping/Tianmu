import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { parse as parseSfc, compileScript } from '@vue/compiler-sfc'
import { parse as babelParse } from '@babel/parser'
import { JSDOM } from 'jsdom'

const sharedDom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost:8080/platform/comment',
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
const VueRouter = await import('vue-router')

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

  for (const node of ast.program.body) {
    if (node.type === 'ImportDeclaration') {
      const src = JSON.stringify(node.source.value)
      const lines = []
      const named = []
      for (const spec of node.specifiers) {
        if (spec.type === 'ImportDefaultSpecifier') {
          lines.push(`const ${spec.local.name} = (typeof __deps[${src}] === 'object' && __deps[${src}] !== null && '__esModule' in __deps[${src}] ? __deps[${src}].default : (typeof __deps[${src}] === 'object' && __deps[${src}] !== null && 'default' in __deps[${src}] ? __deps[${src}].default : __deps[${src}]));`)
        } else if (spec.type === 'ImportNamespaceSpecifier') {
          lines.push(`const ${spec.local.name} = __deps[${src}];`)
        } else if (spec.type === 'ImportSpecifier') {
          const imported = spec.imported.name || spec.imported.value
          if (imported === spec.local.name) named.push(imported)
          else named.push(`${imported}: ${spec.local.name}`)
        }
      }
      if (named.length) {
        lines.push(`const { ${named.join(', ')} } = __deps[${src}];`)
      }
      edits.push({ start: node.start, end: node.end, text: lines.join(' ') })
    } else if (node.type === 'ExportDefaultDeclaration') {
      edits.push({
        start: node.start,
        end: node.declaration.start,
        text: 'const __default_export__ = ',
      })
    } else if (node.type === 'ExportNamedDeclaration') {
      if (node.declaration) {
        edits.push({
          start: node.start,
          end: node.declaration.start,
          text: '',
        })
        if (node.declaration.id) {
          edits.push({
            start: node.end,
            end: node.end,
            text: `; __exports.${node.declaration.id.name} = ${node.declaration.id.name};`,
          })
        } else if (node.declaration.declarations) {
          const assigns = node.declaration.declarations
            .map((d) => `__exports.${d.id.name} = ${d.id.name};`)
            .join(' ')
          edits.push({ start: node.end, end: node.end, text: `; ${assigns}` })
        }
      } else if (node.specifiers?.length) {
        const assigns = node.specifiers
          .map((s) => `__exports.${s.exported.name} = ${s.local.name};`)
          .join(' ')
        edits.push({ start: node.start, end: node.end, text: assigns })
      }
    }
  }

  let out = code
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end)
  }
  return out
}

function loadApiModule(requestMock) {
  const raw = fs.readFileSync(new URL('../src/api/commentWatch.js', import.meta.url), 'utf8')
  const transformed = transformEsmToFactory(raw)
  const fn = new Function(
    '__deps',
    `const __exports = {};\n${transformed}\nif (typeof __default_export__ !== 'undefined') __exports.default = __default_export__;\nreturn __exports;`
  )
  return fn({ '@/lib/request': requestMock })
}

function loadVueSfc(relPath, deps) {
  const source = fs.readFileSync(new URL(relPath, import.meta.url), 'utf8')
  const { descriptor } = parseSfc(source, { filename: relPath })
  const isSetup = Boolean(descriptor.scriptSetup)
  const compiled = compileScript(descriptor, {
    id: relPath.replace(/[^a-z0-9]/gi, '_'),
    inlineTemplate: isSetup,
  })
  const transformed = transformEsmToFactory(compiled.content)
  const comp = new Function(
    '__deps',
    `const __exports = {};\n${transformed}\nreturn __default_export__;`
  )({ vue: Vue, ...deps })
  if (!isSetup && descriptor.template?.content) {
    comp.render = Vue.compile(descriptor.template.content)
  }
  return comp
}

function installDomEnv() {
  document.body.innerHTML = '<div id="root"></div>'
  return {
    restore() {
      document.body.innerHTML = ''
    },
  }
}

async function flushUi() {
  await Promise.resolve()
  await Vue.nextTick()
  await new Promise((r) => setTimeout(r, 0))
  await Vue.nextTick()
}

function makeIconStub(name) {
  return { name, render: () => Vue.h('svg', { 'data-icon': name }) }
}

const ICON_STUBS = {
  ArrowLeft: makeIconStub('ArrowLeft'),
  ArrowRight: makeIconStub('ArrowRight'),
  VideoCamera: makeIconStub('VideoCamera'),
  Upload: makeIconStub('Upload'),
  ChatDotRound: makeIconStub('ChatDotRound'),
  Comment: makeIconStub('Comment'),
  Clock: makeIconStub('Clock'),
  EditPen: makeIconStub('EditPen'),
  Delete: makeIconStub('Delete'),
  Plus: makeIconStub('Plus'),
  VideoPlay: makeIconStub('VideoPlay'),
}

test('commentWatch API client preserves 64-bit String IDs, AbortSignal, and maps cleanly to backend controllers', async () => {
  const calls = []
  const api = loadApiModule((cfg) => {
    calls.push(cfg)
    return Promise.resolve({ code: 200, data: {} })
  })

  const controller = new AbortController()
  const opts = { signal: controller.signal, authUserId: '1888888888888888001' }
  const vid = '1899999999999999991'
  const cid = '1899999999999999992'

  await api.fetchCreatorVideos({ page: 2, status: 2 }, opts)
  await api.updateCreatorVideo(vid, { title: '新标题' }, opts)
  await api.updateCreatorVideoStatus(vid, { expectedStatus: 2, status: 0 }, opts)
  await api.deleteCreatorVideo(vid, opts)
  await api.fetchCreatorFeedback(
    { source: 'COMMENT', page: 1, videoId: vid, replyStatus: 'unreplied', keyword: '降噪' },
    opts
  )
  await api.deleteCreatorFeedback('COMMENT', cid, opts)
  await api.replyCreatorComment(cid, { videoId: vid, content: '感谢支持' }, opts)
  await api.fetchCommentWatchVideos(opts)
  await api.fetchVideoCommentWatch(
    vid,
    { tab: 'draft', page: 1, hidePlayerReplied: true, historyFilter: 'pending_send' },
    opts
  )
  await api.setVideoCommentWatchEnabled(vid, true, opts)
  await api.approveCommentWatchItem(vid, cid, '收到反馈', opts)
  await api.dismissCommentWatchItem(vid, cid, opts)
  await api.batchApproveCommentWatch(vid, [{ commentId: cid, text: '批量回复' }], opts)
  await api.batchDismissCommentWatch(vid, [cid], opts)
  await api.batchUndoCommentWatch(vid, { commentIds: [cid], opType: 'approve' }, opts)
  await api.fetchCommentWatchPendingImpact(vid, opts)
  await api.stopVideoCommentWatch(vid, opts)
  await api.retryCommentWatchItem(vid, cid, '重试正文', opts)

  assert.equal(calls.length, 18)
  for (const call of calls) {
    assert.equal(call.signal, controller.signal)
    assert.equal(call.authUserId, '1888888888888888001')
  }

  // Verify String Snowflake IDs are never truncated by Number coercion
  assert.equal(calls[4].params.videoId, vid)
  assert.equal(calls[6].data.videoId, vid)
  assert.equal(calls[12].data.items[0].commentId, cid)
  assert.equal(calls[13].data.commentIds[0], cid)
  assert.equal(calls[14].data.commentIds[0], cid)

  const watchController = fs.readFileSync(
    new URL('../../src/main/java/com/orangecode/tianmu/controller/CommentWatchController.java', import.meta.url),
    'utf8'
  )
  const workspaceController = fs.readFileSync(
    new URL('../../src/main/java/com/orangecode/tianmu/controller/CreatorWorkspaceController.java', import.meta.url),
    'utf8'
  )

  const expectedMappings = [
    [workspaceController, '@GetMapping("/videos")', '/creator/videos', 'GET'],
    [workspaceController, '@PatchMapping("/videos/{id}")', `/creator/videos/${vid}`, 'PATCH'],
    [workspaceController, '@PutMapping("/videos/{id}/status")', `/creator/videos/${vid}/status`, 'PUT'],
    [workspaceController, '@DeleteMapping("/videos/{id}")', `/creator/videos/${vid}`, 'DELETE'],
    [workspaceController, '@GetMapping("/feedback")', '/creator/feedback', 'GET'],
    [workspaceController, '@DeleteMapping("/feedback/{source}/{id}")', `/creator/feedback/COMMENT/${cid}`, 'DELETE'],
    [watchController, '@PostMapping("/comments/{commentId}/reply")', `/creator/comments/${cid}/reply`, 'POST'],
    [watchController, '@GetMapping("/comment-watch/videos")', '/creator/comment-watch/videos', 'GET'],
    [watchController, '@GetMapping("/videos/{videoId}/comment-watch")', `/creator/videos/${vid}/comment-watch`, 'GET'],
    [watchController, '@PutMapping("/videos/{videoId}/comment-watch")', `/creator/videos/${vid}/comment-watch`, 'PUT'],
    [watchController, '@PostMapping("/videos/{videoId}/comment-watch/{commentId}/approve")', `/creator/videos/${vid}/comment-watch/${cid}/approve`, 'POST'],
    [watchController, '@PostMapping("/videos/{videoId}/comment-watch/{commentId}/dismiss")', `/creator/videos/${vid}/comment-watch/${cid}/dismiss`, 'POST'],
    [watchController, '@PostMapping("/videos/{videoId}/comment-watch/batch-approve")', `/creator/videos/${vid}/comment-watch/batch-approve`, 'POST'],
    [watchController, '@PostMapping("/videos/{videoId}/comment-watch/batch-dismiss")', `/creator/videos/${vid}/comment-watch/batch-dismiss`, 'POST'],
    [watchController, '@PostMapping("/videos/{videoId}/comment-watch/batch-undo")', `/creator/videos/${vid}/comment-watch/batch-undo`, 'POST'],
    [watchController, '@GetMapping("/videos/{videoId}/comment-watch/pending-impact")', `/creator/videos/${vid}/comment-watch/pending-impact`, 'GET'],
    [watchController, '@PostMapping("/videos/{videoId}/comment-watch/stop")', `/creator/videos/${vid}/comment-watch/stop`, 'POST'],
    [watchController, '@PostMapping("/videos/{videoId}/comment-watch/items/{commentId}/retry")', `/creator/videos/${vid}/comment-watch/items/${cid}/retry`, 'POST'],
  ]

  expectedMappings.forEach(([controllerSrc, annotation, expectedUrl, expectedMethod], index) => {
    assert.ok(controllerSrc.includes('@RequestMapping("/creator")'))
    assert.ok(controllerSrc.includes(annotation), `Missing controller mapping ${annotation}`)
    assert.equal(calls[index].url, expectedUrl)
    assert.equal(calls[index].method, expectedMethod)
  })

  assert.equal(api.formatDurationLabel(768), '12:48')
  assert.equal(api.formatRemainingHours('2026-12-19T12:00:00Z', Date.parse('2026-12-18T18:00:00Z')), '18h')

  // Verify PR2 batchDismissCommentWatch object payload forms
  await api.batchDismissCommentWatch(vid, { dismissChatAll: true }, opts)
  assert.deepEqual(calls.at(-1).data, { dismissChatAll: true })
  assert.equal('commentIds' in calls.at(-1).data, false)

  await api.batchDismissCommentWatch(vid, { commentIds: [cid], dismissChatAll: false }, opts)
  assert.deepEqual(calls.at(-1).data, { commentIds: [cid], dismissChatAll: false })
})

test('router config and PR2 strict boundary checks omit all PR3 elements while allowing PR2 UI', () => {
  const routerSrc = fs.readFileSync(new URL('../src/router/index.js', import.meta.url), 'utf8')
  assert.match(routerSrc, /path:\s*'\/platform\/comment',\s*name:\s*'CommentManage',\s*component:\s*\(\)\s*=>\s*import\('@\/views\/platform\/children\/CommentManagePortal\.vue'\)/)
  assert.match(routerSrc, /path:\s*'\/platform\/comment-watch\/:videoId',\s*name:\s*'CommentWatch',\s*component:\s*\(\)\s*=>\s*import\('@\/views\/platform\/children\/CommentWatchPage\.vue'\),\s*props:\s*true/)

  const filesToCheck = [
    '../src/views/platform/PlatformView.vue',
    '../src/views/platform/children/CommentManagePortal.vue',
    '../src/views/platform/children/PlatformManage.vue',
    '../src/views/platform/children/CommentWatchPage.vue',
  ]

  const forbiddenTerms = [
    '值守设置',
    '单视频微调',
    '微调',
    '触发词库',
    '回复短语池',
    '试跑 3 样例',
    '系统监控·AI',
  ]

  for (const rel of filesToCheck) {
    const content = fs.readFileSync(new URL(rel, import.meta.url), 'utf8')
    for (const term of forbiddenTerms) {
      assert.equal(content.includes(term), false, `Forbidden PR3 term "${term}" found in ${rel}`)
    }
  }

  const watchPageContent = fs.readFileSync(
    new URL('../src/views/platform/children/CommentWatchPage.vue', import.meta.url),
    'utf8'
  )
  for (const pr2Term of ['清闲聊', '自动过滤', 'AUTO_AT_CHAT', '短语池']) {
    assert.equal(watchPageContent.includes(pr2Term), true, `Expected PR2 term "${pr2Term}" in CommentWatchPage.vue`)
  }
})

test('PlatformView keeps 4 main nav items + history, highlights 评论管理 on CommentWatch, and syncs 99+ badge via echoframe:watch-updated', async () => {
  const env = installDomEnv()
  let app = null
  try {
    let serverPending = 120
    const api = loadApiModule((cfg) => {
      if (cfg.url === '/creator/comment-watch/videos') {
        return Promise.resolve({
          code: 200,
          data: {
            available: true,
            summary: {
              activeVideoCount: 2,
              totalPendingCount: serverPending,
              totalFailedCount: 1,
              totalManualCount: 19,
              totalDraftCount: 100,
            },
            items: [],
          },
        })
      }
      return Promise.resolve({ code: 200, data: {} })
    })

    const userState = Vue.reactive({
      isLogin: true,
      user: { userId: '101', nickname: '林工', avatar: '' },
    })

    const PlatformView = loadVueSfc('../src/views/platform/PlatformView.vue', {
      '@element-plus/icons-vue': ICON_STUBS,
      '@/components/popover/VPopover.vue': {
        template: '<div class="v-popover"><slot name="reference" /><slot name="content" /></div>',
      },
      'element-plus': { ElMessage: { success() {}, error() {} } },
      '@/store/user': { useUserStore: () => userState },
      pinia: {
        mapState: (_store, keys) =>
          Object.fromEntries(keys.map((k) => [k, function () { return userState[k] }])),
        mapActions: () => ({ logout: () => { userState.isLogin = false; userState.user = {} } }),
      },
      '@/api/user.js': { fetchLogout: () => Promise.resolve({ code: 200 }) },
      '@/api/commentWatch': api,
      '@/lib/media': { mediaUrl: (v) => v },
      '@/assets/img/default-avatar.svg': '/default-avatar.svg',
    })

    const router = VueRouter.createRouter({
      history: VueRouter.createMemoryHistory(),
      routes: [
        { path: '/', component: { render: () => Vue.h('div') } },
        { path: '/history', component: { render: () => Vue.h('div') } },
        {
          path: '/platform',
          component: PlatformView,
          children: [
            { path: '/platform/manuscripts', component: { render: () => Vue.h('div', 'ms') } },
            { path: '/platform/upload/video', component: { render: () => Vue.h('div', 'up') } },
            { path: '/platform/comment', name: 'CommentManage', component: { render: () => Vue.h('div', 'cm') } },
            { path: '/platform/comment-watch/:videoId', name: 'CommentWatch', component: { render: () => Vue.h('div', 'cw') } },
            { path: '/platform/danmu', component: { render: () => Vue.h('div', 'dm') } },
          ],
        },
      ],
    })

    await router.push('/platform/comment-watch/1899999999999999991')
    await router.isReady()

    app = Vue.createApp({ render: () => Vue.h(VueRouter.RouterView) })
    app.use(router)
    const root = document.getElementById('root')
    app.mount(root)
    await flushUi()

    const navLinks = Array.from(root.querySelectorAll('.creator-navigation a'))
    assert.equal(navLinks.length, 5)
    const commentLink = root.querySelector('.comment-nav-link')
    assert.ok(commentLink.classList.contains('router-link-active'), '评论管理 must stay highlighted on CommentWatch')
    assert.equal(root.querySelector('.nav-pending-badge')?.textContent.trim(), '99+')

    // Dispatch echoframe:watch-updated -> updates to 7, then 0 hides badge
    serverPending = 7
    api.notifyCommentWatchUpdated()
    await flushUi()
    assert.equal(root.querySelector('.nav-pending-badge')?.textContent.trim(), '7')

    serverPending = 0
    api.notifyCommentWatchUpdated()
    await flushUi()
    assert.equal(root.querySelector('.nav-pending-badge'), null)
  } finally {
    if (app) app.unmount()
    env.restore()
  }
})

test('CommentManagePortal supports underline tabs, floating video picker, AbortController cancellation, quick reply, delete confirmation, and AI Watch Center cards', async () => {
  const env = installDomEnv()
  let app = null
  try {
    const requests = []
    let watchUpdatedCount = 0
    window.addEventListener('echoframe:watch-updated', () => { watchUpdatedCount += 1 })

    let commentsFixture = [
      {
        itemId: '9001',
        videoId: '2001',
        title: '旗舰降噪耳机 30 天真实横评',
        content: '地铁降噪对比到底有没有虚标？',
        nickname: '阿哲同学',
        createdAt: '2026-12-18T06:22:00Z',
        authorReplyText: null,
        watchState: 'ACTIVE',
        watchItemState: 'REVIEW',
        watchCategory: 'MANUAL',
      },
      {
        itemId: '9002',
        videoId: '2002',
        title: '去年桌面音频设备盘点',
        content: '这款电容麦今年还推荐入手吗？',
        nickname: '路过观众',
        createdAt: '2026-12-17T12:11:00Z',
        authorReplyText: '今年依然值得入手',
        watchState: 'NONE',
        watchItemState: null,
        watchCategory: null,
      },
    ]

    let pendingFeedbackDeferred = null
    const api = loadApiModule((cfg) => {
      requests.push(cfg)
      if (cfg.url === '/creator/comment-watch/videos') {
        return Promise.resolve({
          code: 200,
          data: {
            available: true,
            summary: {
              activeVideoCount: 1,
              totalPendingCount: 6,
              totalFailedCount: 1,
              totalManualCount: 2,
              totalDraftCount: 3,
            },
            items: [
              {
                videoId: '2001',
                title: '旗舰降噪耳机 30 天真实横评',
                coverUrl: '/covers/v2001.jpg',
                durationSeconds: 768,
                watchState: 'ACTIVE',
                watchEndsAt: new Date(Date.now() + 18 * 3600000).toISOString(),
                failedCount: 1,
                manualCount: 2,
                draftCount: 3,
              },
              {
                videoId: '2003',
                title: '周末随拍 Vlog',
                coverUrl: '',
                durationSeconds: 370,
                watchState: 'ACTIVE',
                watchEndsAt: new Date(Date.now() + 40 * 3600000).toISOString(),
                failedCount: 0,
                manualCount: 0,
                draftCount: 0,
              },
            ],
          },
        })
      }
      if (cfg.url === '/creator/videos') {
        return Promise.resolve({
          code: 200,
          data: {
            items: [
              { videoId: '2001', title: '旗舰降噪耳机 30 天真实横评', coverUrl: '/covers/v2001.jpg', status: 2, watchState: 'ACTIVE' },
              { videoId: '2002', title: '去年桌面音频设备盘点', coverUrl: '/covers/v2002.jpg', status: 2, watchState: 'NONE' },
            ],
            hasMore: false,
          },
        })
      }
      if (cfg.url === '/creator/feedback' && cfg.method === 'GET') {
        if (pendingFeedbackDeferred) {
          const def = pendingFeedbackDeferred
          pendingFeedbackDeferred = null
          def.signal = cfg.signal
          return def.promise
        }
        const filtered = commentsFixture.filter((c) => {
          if (cfg.params.videoId && c.videoId !== cfg.params.videoId) return false
          if (cfg.params.replyStatus === 'replied' && !c.authorReplyText) return false
          if (cfg.params.keyword && !c.content.includes(cfg.params.keyword) && !c.nickname.includes(cfg.params.keyword)) return false
          return true
        })
        return Promise.resolve({ code: 200, data: { items: filtered, hasMore: false } })
      }
      if (cfg.url === '/creator/comments/9001/reply' && cfg.method === 'POST') {
        commentsFixture[0].authorReplyText = cfg.data.content
        return Promise.resolve({
          code: 200,
          data: { replyId: '9901', commentId: '9001', videoId: '2001', content: cfg.data.content },
        })
      }
      if (cfg.url === '/creator/videos/2002/comment-watch' && cfg.method === 'PUT') {
        commentsFixture[1].watchState = 'ACTIVE'
        return Promise.resolve({ code: 200, data: true })
      }
      if (cfg.url === '/creator/feedback/COMMENT/9002' && cfg.method === 'DELETE') {
        commentsFixture = commentsFixture.filter((c) => c.itemId !== '9002')
        return Promise.resolve({ code: 200, data: true })
      }
      return Promise.resolve({ code: 200, data: {} })
    })

    const userState = Vue.reactive({ isLogin: true, user: { userId: '101' } })
    const CommentManagePortal = loadVueSfc('../src/views/platform/children/CommentManagePortal.vue', {
      vue: Vue,
      'vue-router': VueRouter,
      'element-plus': { ElMessage: { success() {}, error() {} } },
      '@/store/user': { useUserStore: () => userState },
      '@/lib/media': { mediaUrl: (v) => `https://cdn.local${v}` },
      '@/api/commentWatch': api,
    })

    const router = VueRouter.createRouter({
      history: VueRouter.createMemoryHistory(),
      routes: [
        { path: '/platform/comment', name: 'CommentManage', component: CommentManagePortal },
        { path: '/platform/comment-watch/:videoId', name: 'CommentWatch', component: { render: () => Vue.h('div', 'wb') } },
        { path: '/platform/manuscripts', component: { render: () => Vue.h('div', 'ms') } },
      ],
    })
    await router.push('/platform/comment')
    await router.isReady()

    app = Vue.createApp({ render: () => Vue.h(VueRouter.RouterView) })
    app.use(router)
    const root = document.getElementById('root')
    app.mount(root)
    await flushUi()

    // Reminder bar & tabs
    assert.match(root.querySelector('.watch-reminder-bar').textContent, /1 条视频值守中/)
    assert.match(root.querySelector('.watch-reminder-bar').textContent, /失败 1/)
    assert.match(root.querySelector('.watch-reminder-bar').textContent, /需人工 2/)
    assert.match(root.querySelector('.watch-reminder-bar').textContent, /待确认 3/)
    assert.equal(root.querySelector('.u-tab-badge').textContent.trim(), '6')

    // Author reply box rendered for replied row
    assert.match(root.querySelector('.author-reply-box').textContent, /我回复：今年依然值得入手/)

    // Floating video picker opens, closes on Escape and outside click, and selects video
    const pickerTrigger = root.querySelector('.video-picker-trigger')
    pickerTrigger.click()
    await flushUi()
    assert.ok(root.querySelector('.video-picker-dropdown'))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushUi()
    assert.equal(root.querySelector('.video-picker-dropdown'), null)

    pickerTrigger.click()
    await flushUi()
    assert.ok(root.querySelector('.video-picker-dropdown'))
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await flushUi()
    assert.equal(root.querySelector('.video-picker-dropdown'), null)

    // Test AbortController on rapid filter switch
    let staleRef = {}
    staleRef.promise = new Promise((resolve) => { staleRef.resolve = resolve })
    pendingFeedbackDeferred = staleRef

    const unrepliedBtn = Array.from(root.querySelectorAll('.seg-btn')).find((b) => b.textContent.trim() === '未回复')
    unrepliedBtn.click()
    await Vue.nextTick()
    assert.ok(staleRef.signal, 'First filter switch should pass AbortSignal')
    assert.equal(staleRef.signal.aborted, false)

    const allBtn = Array.from(root.querySelectorAll('.seg-btn')).find((b) => b.textContent.trim() === '全部')
    allBtn.click()
    assert.equal(staleRef.signal.aborted, true, 'Switching filter must abort stale in-flight request')
    staleRef.resolve({ code: 200, data: { items: [], hasMore: false } })
    await flushUi()
    assert.equal(root.querySelectorAll('tbody tr').length, 2)

    // Inline quick-reply + bordered cancel + send
    const firstRowButtons = Array.from(root.querySelectorAll('tbody tr')[0].querySelectorAll('button'))
    firstRowButtons.find((b) => b.textContent.trim() === '回复').click()
    await flushUi()
    const cancelReplyBtn = root.querySelector('button[aria-label="取消回复"]')
    assert.ok(cancelReplyBtn)
    const quickInput = root.querySelector('.quick-reply-input')
    quickInput.value = '实测曲线没有任何虚标'
    quickInput.dispatchEvent(new Event('input'))
    await flushUi()
    root.querySelector('.inline-quick-reply .btn-primary').click()
    await flushUi()
    assert.ok(requests.some((r) => r.url === '/creator/comments/9001/reply' && r.data.content === '实测曲线没有任何虚标'))
    assert.ok(watchUpdatedCount >= 1)

    // Enable watch on NONE row
    const secondRowEnable = Array.from(root.querySelectorAll('tbody tr')[1].querySelectorAll('button')).find(
      (b) => b.textContent.trim() === '开启值守'
    )
    assert.ok(secondRowEnable)
    secondRowEnable.click()
    await flushUi()
    assert.ok(requests.some((r) => r.url === '/creator/videos/2002/comment-watch' && r.method === 'PUT' && r.data.enabled === true))

    // Secondary delete confirmation modal with nickname + excerpt
    const delButtons = root.querySelectorAll('button[aria-label="删除评论"]')
    delButtons[1].click()
    await flushUi()
    const modalText = root.querySelector('.modal-overlay').textContent
    assert.match(modalText, /路过观众/)
    assert.match(modalText, /这款电容麦今年还推荐入手吗/)
    Array.from(root.querySelectorAll('.modal-overlay button'))
      .find((b) => b.textContent.trim() === '确认删除')
      .click()
    await flushUi()
    assert.equal(root.querySelectorAll('tbody tr').length, 1)

    // Search -> empty state -> 重置筛选
    const searchInput = root.querySelector('.search-input')
    searchInput.value = '不存在的关键词'
    searchInput.dispatchEvent(new Event('input'))
    root.querySelector('button[aria-label="搜索评论"]').click()
    await flushUi()
    const resetBtn = Array.from(root.querySelectorAll('button')).find((b) => b.textContent.trim() === '重置筛选')
    assert.ok(resetBtn)
    resetBtn.click()
    await flushUi()
    assert.equal(root.querySelectorAll('tbody tr').length, 1)

    // Switch to Tab 2 (AI 值守中心)
    const watchTabBtn = Array.from(root.querySelectorAll('.u-tab')).find((b) => b.textContent.includes('AI 值守中心'))
    watchTabBtn.click()
    await flushUi()
    assert.equal(router.currentRoute.value.query.tab, 'watch')
    const cards = root.querySelectorAll('.video-queue-card')
    assert.equal(cards.length, 2)
    assert.match(cards[0].textContent, /12:48/)
    assert.match(cards[0].textContent, /失败 1/)
    assert.match(cards[0].textContent, /需人工 2/)
    assert.match(cards[0].textContent, /待确认 3/)
    assert.match(cards[1].textContent, /已清空/)
  } finally {
    if (app) app.unmount()
    env.restore()
  }
})

test('CommentManagePortal mounts directly on ?tab=watch and renders compact idle reminder bar when zero videos watched', async () => {
  const env = installDomEnv()
  let app = null
  try {
    const api = loadApiModule((cfg) => {
      if (cfg.url === '/creator/comment-watch/videos') {
        return Promise.resolve({
          code: 200,
          data: {
            available: true,
            summary: {
              activeVideoCount: 0,
              totalPendingCount: 0,
              totalFailedCount: 0,
              totalManualCount: 0,
              totalDraftCount: 0,
            },
            items: [],
          },
        })
      }
      if (cfg.url === '/creator/videos') {
        return Promise.resolve({ code: 200, data: { items: [], hasMore: false } })
      }
      return Promise.resolve({ code: 200, data: { items: [], hasMore: false } })
    })

    const userState = Vue.reactive({ isLogin: true, user: { userId: '101' } })
    const CommentManagePortal = loadVueSfc('../src/views/platform/children/CommentManagePortal.vue', {
      vue: Vue,
      'vue-router': VueRouter,
      'element-plus': { ElMessage: { success() {}, error() {} } },
      '@/store/user': { useUserStore: () => userState },
      '@/lib/media': { mediaUrl: (v) => v },
      '@/api/commentWatch': api,
    })

    const router = VueRouter.createRouter({
      history: VueRouter.createMemoryHistory(),
      routes: [
        { path: '/platform/comment', name: 'CommentManage', component: CommentManagePortal },
        { path: '/platform/manuscripts', component: { render: () => Vue.h('div', 'ms') } },
      ],
    })
    await router.push('/platform/comment?tab=watch')
    await router.isReady()

    app = Vue.createApp({ render: () => Vue.h(VueRouter.RouterView) })
    app.use(router)
    const root = document.getElementById('root')
    app.mount(root)
    await flushUi()

    assert.match(root.textContent, /暂无开启值守或待处理评论的视频/)
    assert.ok(root.querySelector('a[href="/platform/manuscripts"]'))

    // Switch back to 全部评论 -> idle gray reminder bar linking to /platform/manuscripts
    root.querySelectorAll('.u-tab')[0].click()
    await flushUi()
    const idleBar = root.querySelector('.watch-reminder-idle')
    assert.ok(idleBar)
    assert.ok(idleBar.querySelector('a[href="/platform/manuscripts"]'))
  } finally {
    if (app) app.unmount()
    env.restore()
  }
})

test('PlatformManage preserves DANMAKU mode, renders composite watch badges only on published rows, and enforces red pending-impact warning modal', async () => {
  const env = installDomEnv()
  let app = null
  try {
    const calls = []
    let pendingImpactCount = 12
    const requestMock = (cfg) => {
      calls.push(cfg)
      if (cfg.url === '/creator/videos' && (!cfg.method || cfg.method === 'GET')) {
        return Promise.resolve({
          code: 200,
          data: {
            items: [
              {
                videoId: '3001',
                title: '已发布·值守有急事',
                description: '简介1',
                status: 2,
                coverUrl: '',
                updatedAt: '2026-12-18 10:00:00',
                watchState: 'ACTIVE',
                watchEndsAt: new Date(Date.now() + 24 * 3600000).toISOString(),
                watchPendingCount: 12,
                watchUrgentCount: 3,
              },
              {
                videoId: '3002',
                title: '已发布·到期有草稿',
                description: '',
                status: 2,
                coverUrl: '',
                updatedAt: '2026-12-15 10:00:00',
                watchState: 'ENDED',
                watchEndsAt: null,
                watchPendingCount: 5,
                watchUrgentCount: 0,
              },
              {
                videoId: '3003',
                title: '已发布·未开值守',
                description: '',
                status: 2,
                coverUrl: '',
                updatedAt: '2026-12-14 10:00:00',
                watchState: 'NONE',
                watchEndsAt: null,
                watchPendingCount: 0,
                watchUrgentCount: 0,
              },
              {
                videoId: '3004',
                title: '审核中稿件',
                description: '',
                status: 1,
                coverUrl: '',
                updatedAt: '2026-12-18 11:00:00',
                watchState: 'NONE',
                watchEndsAt: null,
                watchPendingCount: 0,
                watchUrgentCount: 0,
              },
              {
                videoId: '3005',
                title: '已发布·暂停中仍有草稿',
                description: '',
                status: 2,
                coverUrl: '',
                updatedAt: '2026-12-18 09:00:00',
                watchState: 'PAUSED',
                watchEndsAt: null,
                watchPendingCount: 4,
                watchUrgentCount: 0,
              },
            ],
            hasMore: false,
          },
        })
      }
      if (cfg.url.endsWith('/comment-watch/pending-impact')) {
        return Promise.resolve({ code: 200, data: { activePendingCount: pendingImpactCount } })
      }
      if (cfg.url === '/creator/feedback') {
        return Promise.resolve({
          code: 200,
          data: {
            items: [
              {
                itemId: '701',
                videoId: '3001',
                title: '已发布·值守有急事',
                content: '前方高能弹幕',
                nickname: '弹幕侠',
                createdAt: '2026-12-18 12:00',
                positionSeconds: 125,
              },
            ],
            hasMore: false,
          },
        })
      }
      return Promise.resolve({ code: 200, data: true })
    }

    const api = loadApiModule(requestMock)
    const userState = Vue.reactive({ isLogin: true, user: { userId: '101' } })

    const PlatformManage = loadVueSfc('../src/views/platform/children/PlatformManage.vue', {
      vue: Vue,
      'vue-router': VueRouter,
      '@element-plus/icons-vue': ICON_STUBS,
      'element-plus': {
        ElMessage: { success() {}, error() {} },
        ElMessageBox: { confirm: () => Promise.resolve() },
      },
      '@/lib/request': requestMock,
      '@/store/user': { useUserStore: () => userState },
      '@/lib/media': { mediaUrl: (v) => v },
      '@/api/commentWatch': api,
    })

    const router = VueRouter.createRouter({
      history: VueRouter.createMemoryHistory(),
      routes: [
        { path: '/platform/manuscripts', component: PlatformManage, props: { kind: 'videos' } },
        { path: '/platform/danmu', component: PlatformManage, props: { kind: 'DANMAKU' } },
        { path: '/platform/upload/video', component: { render: () => Vue.h('div') } },
        { path: '/video/:videoId', component: { render: () => Vue.h('div') } },
        { path: '/platform/comment-watch/:videoId', name: 'CommentWatch', component: { render: () => Vue.h('div', 'watch-target') } },
      ],
    })
    await router.push('/platform/manuscripts')
    await router.isReady()

    app = Vue.createApp({ render: () => Vue.h(VueRouter.RouterView) })
    app.use(router)
    app.component('ElDialog', {
      props: ['modelValue', 'title'],
      template: '<div v-if="modelValue" class="el-dialog-stub"><slot /></div>',
    })
    const root = document.getElementById('root')
    app.mount(root)
    await flushUi()

    // Status filter tabs
    const statusBtns = Array.from(root.querySelectorAll('.status-seg-btn'))
    assert.deepEqual(statusBtns.map((b) => b.textContent.trim()), ['全部', '已发布', '审核中', '已下架'])
    statusBtns[1].click()
    await flushUi()
    assert.equal(calls.at(-1).params.status, 2)

    const rows = root.querySelectorAll('.manuscript-row')
    assert.equal(rows.length, 5)

    // Row 4: PAUSED => 已暂停 + green count dot 4
    assert.match(rows[4].querySelector('.badge-combo.badge-paused').textContent, /已暂停/)
    assert.equal(rows[4].querySelector('.badge-combo-dot.green').textContent.trim(), '4')

    // Row 0: ACTIVE + urgentCount > 0 => red dot 12
    assert.match(rows[0].querySelector('.badge-combo').textContent, /值守中 · 24h/)
    assert.ok(rows[0].querySelector('.badge-combo-dot.red'))
    assert.equal(rows[0].querySelector('.badge-combo-dot').textContent.trim(), '12')

    // Row 1: ENDED + watchPendingCount > 0 => amber 待处理 + green dot 5
    assert.match(rows[1].querySelector('.badge-combo.badge-amber').textContent, /待处理/)
    assert.ok(rows[1].querySelector('.badge-combo-dot.green'))

    // Row 2: NONE => 开启值守 button
    const enableBtn = Array.from(rows[2].querySelectorAll('button')).find((b) => b.textContent.trim() === '开启值守')
    assert.ok(enableBtn)
    enableBtn.click()
    await flushUi()
    assert.ok(calls.some((c) => c.url === '/creator/videos/3003/comment-watch' && c.method === 'PUT' && c.data.enabled === true))

    // Row 3: reviewing (status === 1) => NO watch badge
    assert.equal(rows[3].querySelector('.badge-combo'), null)
    assert.equal(rows[3].querySelector('.watch-not-applicable').textContent.trim(), '—')

    // Click 下架 on live Row 0 with pendingImpactCount = 12 => red warning modal
    const liveRow0 = root.querySelectorAll('.manuscript-row')[0]
    const unpubBtn = Array.from(liveRow0.querySelectorAll('.manuscript-actions button')).find(
      (b) => b.textContent.trim() === '下架'
    )
    unpubBtn.click()
    await flushUi()

    const modal = root.querySelector('.impact-modal-box')
    assert.ok(modal)
    assert.match(modal.textContent, /下架将作废 12 条未发值守待办/)
    // Click "仍要下架" -> sends PUT /creator/videos/3001/status
    Array.from(modal.querySelectorAll('button'))
      .find((b) => b.textContent.trim() === '仍要下架')
      .click()
    await flushUi()
    assert.ok(calls.some((c) => c.url === '/creator/videos/3001/status' && c.method === 'PUT'))

    // Click 编辑 on live Row 0 -> submit edit form -> red modal 修改将作废 12 条未发值守待办 -> 仍要保存
    const editRow0 = root.querySelectorAll('.manuscript-row')[0]
    Array.from(editRow0.querySelectorAll('.manuscript-actions button'))
      .find((b) => b.textContent.includes('编辑'))
      .click()
    await flushUi()
    root.querySelector('.creator-edit-form').dispatchEvent(new Event('submit', { cancelable: true }))
    await flushUi()
    const editImpactModal = root.querySelector('.impact-modal-box')
    assert.ok(editImpactModal)
    assert.match(editImpactModal.textContent, /修改将作废 12 条未发值守待办/)
    Array.from(editImpactModal.querySelectorAll('button'))
      .find((b) => b.textContent.trim() === '仍要保存')
      .click()
    await flushUi()
    assert.ok(calls.some((c) => c.url === '/creator/videos/3001' && c.method === 'PATCH'))

    // When activePendingCount === 0, normal confirmation runs directly without red impact modal
    pendingImpactCount = 0
    const zeroRow = root.querySelectorAll('.manuscript-row')[2]
    Array.from(zeroRow.querySelectorAll('.manuscript-actions button'))
      .find((b) => b.textContent.trim() === '下架')
      .click()
    await flushUi()
    assert.equal(root.querySelector('.impact-modal-box'), null)
    assert.ok(calls.some((c) => c.url === '/creator/videos/3003/status' && c.method === 'PUT'))
    pendingImpactCount = 12

    // Click 删除 on Row 0 with pendingImpactCount = 12, then click "先处理这 12 条" -> navigates without DELETE
    const callsBeforeRescue = calls.length
    const delBtn = Array.from(root.querySelectorAll('.manuscript-row')[0].querySelectorAll('.manuscript-actions button')).find(
      (b) => b.textContent.trim() === '删除'
    )
    delBtn.click()
    await flushUi()
    const deleteModal = root.querySelector('.impact-modal-box')
    assert.match(deleteModal.textContent, /删除将作废 12 条未发值守待办/)
    Array.from(deleteModal.querySelectorAll('button'))
      .find((b) => b.textContent.trim() === '先处理这 12 条')
      .click()
    await flushUi()
    assert.equal(router.currentRoute.value.name, 'CommentWatch')
    assert.equal(router.currentRoute.value.params.videoId, '3001')
    assert.equal(
      calls.slice(callsBeforeRescue).some((c) => c.method === 'DELETE'),
      false,
      'Must NOT mutate/delete video when choosing 先处理这 N 条'
    )

    // Verify DANMAKU mode works identically
    await router.push('/platform/danmu')
    await flushUi()
    assert.match(root.textContent, /弹幕管理/)
    assert.match(root.textContent, /前方高能弹幕/)
    assert.match(root.textContent, /2:05/)
  } finally {
    if (app) app.unmount()
    env.restore()
  }
})

test('CommentWatchPage covers 4 queues, keyboard nav, no batch-send in manual/failed, retry, playerReplied >80-char expand, draft selection/edit/undo retention, anchored popover, multi-batch countdown/skip toasts, history backup undo, and stop-watch pause flow', async () => {
  const env = installDomEnv()
  let app = null
  try {
    const calls = []
    let watchState = 'ACTIVE'
    const grace1 = new Date(Date.now() + 8000).toISOString()
    const grace2 = new Date(Date.now() + 9000).toISOString()
    let activeBatches = []

    const longPlayerReply =
      '测试统一固定中增益 60% 音量，完整对比表已补在置顶评论里；高码率模式下地铁低频稳噪提升大概 15%，如果平时只是日常语音通话选标准档更省电而且发热更低，非常感谢大家仔细对比支持！'
    assert.ok(longPlayerReply.length > 80)

    let draftFixtures = [
      {
        commentId: '501',
        content: '讲得挺好，通勤干货很实用！',
        state: 'REVIEW',
        category: 'SUGGESTED',
        draft: '谢谢大家认可，后面有新固件我再继续补测！',
        approvedText: null,
        authorNickname: '木木子',
        createdAt: '2026-12-18T06:32:00Z',
        playerReplied: false,
      },
      {
        commentId: '502',
        content: '谢谢分享',
        state: 'REVIEW',
        category: 'THANKS',
        draft: '谢谢你的支持！',
        approvedText: '谢谢老铁支持（撤回后保留改字）',
        authorNickname: '程小北',
        createdAt: '2026-12-18T06:10:00Z',
        playerReplied: false,
      },
      {
        commentId: '503',
        content: '已回过的夸赞评论',
        state: 'REVIEW',
        category: 'SUGGESTED',
        draft: '多谢支持！',
        approvedText: null,
        authorNickname: '阿凯',
        createdAt: '2026-12-18T06:00:00Z',
        playerReplied: true,
        playerReplyText: '播放页已经回复过啦',
        playerReplyAt: '2026-12-18T06:05:00Z',
      },
    ]

    const failedFixtures = [
      {
        commentId: '301',
        content: '地铁实测很真实！',
        state: 'FAILED',
        category: 'SUGGESTED',
        draft: '原草稿',
        approvedText: '谢谢支持，地铁低频最考验降噪！',
        authorNickname: '小周',
        createdAt: '2026-12-18T05:00:00Z',
        playerReplied: false,
        sendAttempts: 3,
        failReason: '发帖服务响应超时 · 已重试 3/3 次',
      },
    ]

    const manualFixtures = [
      {
        commentId: '401',
        content: '超'.repeat(605),
        state: 'REVIEW',
        category: 'MANUAL',
        draft: null,
        approvedText: null,
        authorNickname: '远方发烧友',
        createdAt: '2026-12-18T05:30:00Z',
        playerReplied: false,
      },
      {
        commentId: '402',
        content: '请问播放器增益调到多少？',
        state: 'REVIEW',
        category: 'MANUAL',
        draft: null,
        approvedText: null,
        authorNickname: '阿凯今天买啥',
        createdAt: '2026-12-18T04:35:00Z',
        playerReplied: true,
        playerReplyText: longPlayerReply,
        playerReplyAt: '2026-12-18T05:18:00Z',
      },
    ]

    const historyFixtures = [
      {
        commentId: '601',
        content: '降噪曲线很真实！',
        state: 'SENT',
        category: 'SUGGESTED',
        draft: '谢谢支持！',
        approvedText: '谢谢老铁支持！',
        authorNickname: '小赵',
        createdAt: '2026-12-18T03:12:00Z',
        playerReplied: false,
      },
    ]

    const api = loadApiModule((cfg) => {
      calls.push(cfg)
      if (cfg.url === '/creator/videos/9001/comment-watch' && cfg.method === 'GET') {
        const reqTab = cfg.params.tab
        const activeTab = reqTab === 'auto' ? 'failed' : reqTab
        const list =
          activeTab === 'failed'
            ? failedFixtures
            : activeTab === 'manual'
            ? (cfg.params.hidePlayerReplied ? manualFixtures.filter((x) => !x.playerReplied) : manualFixtures)
            : activeTab === 'draft'
            ? draftFixtures
            : historyFixtures
        return Promise.resolve({
          code: 200,
          data: {
            available: true,
            videoTitle: '旗舰降噪耳机 30 天真实横评',
            published: true,
            state: watchState,
            endsAt: new Date(Date.now() + 18 * 3600000).toISOString(),
            nextRunAt: new Date(Date.now() + 300000).toISOString(),
            activeTab,
            counts: {
              failed: failedFixtures.length,
              manual: manualFixtures.length,
              draft: draftFixtures.length,
              history: historyFixtures.length,
              pending: failedFixtures.length + manualFixtures.length + draftFixtures.length,
            },
            activeBatches,
            hasMore: true,
            page: cfg.params.page || 1,
            items: list,
          },
        })
      }
      if (cfg.url === '/creator/videos/9001/comment-watch/items/301/retry' && cfg.method === 'POST') {
        return Promise.resolve({ code: 200, data: { commentId: '301', state: 'APPROVED', replyId: '8801' } })
      }
      if (cfg.url === '/creator/videos/9001/comment-watch/batch-approve' && cfg.method === 'POST') {
        activeBatches = [
          { batchKey: 'b1', graceEndsAt: grace1, commentIds: ['501'], count: 1 },
          { batchKey: 'b2', graceEndsAt: grace2, commentIds: ['502'], count: 1 },
        ]
        return Promise.resolve({
          code: 200,
          data: {
            queuedCount: 2,
            queuedIds: ['501', '502'],
            graceEndsAt: grace1,
            skippedItems: [
              { commentId: '598', reason: 'DELETED' },
              { commentId: '599', reason: 'PLAYER_REPLIED' },
            ],
          },
        })
      }
      if (cfg.url === '/creator/videos/9001/comment-watch/batch-undo' && cfg.method === 'POST') {
        if (cfg.data.opType === 'approve') {
          activeBatches = activeBatches.filter((b) => !b.commentIds.some((id) => cfg.data.commentIds.includes(id)))
          return Promise.resolve({ code: 200, data: { revertedCount: 1, alreadySentCount: 0 } })
        }
        return Promise.resolve({ code: 200, data: { revertedCount: cfg.data.commentIds.length, alreadySentCount: 0 } })
      }
      if (cfg.url === '/creator/videos/9001/comment-watch/batch-dismiss' && cfg.method === 'POST') {
        return Promise.resolve({
          code: 200,
          data: { dismissedCount: cfg.data.commentIds.length, dismissedIds: cfg.data.commentIds },
        })
      }
      if (cfg.url === '/creator/videos/9001/comment-watch/stop' && cfg.method === 'POST') {
        watchState = 'PAUSED'
        return Promise.resolve({
          code: 200,
          data: { state: 'PAUSED', preservedPendingCount: 6, activeBatchCount: activeBatches.length },
        })
      }
      return Promise.resolve({ code: 200, data: true })
    })

    const userState = Vue.reactive({ isLogin: true, user: { userId: '101' } })
    const CommentWatchPage = loadVueSfc('../src/views/platform/children/CommentWatchPage.vue', {
      vue: Vue,
      'vue-router': VueRouter,
      '@/store/user': { useUserStore: () => userState },
      '@/api/commentWatch': api,
    })

    const router = VueRouter.createRouter({
      history: VueRouter.createMemoryHistory(),
      routes: [
        { path: '/platform/comment', name: 'CommentManage', component: { render: () => Vue.h('div', 'portal') } },
        { path: '/platform/comment-watch/:videoId', name: 'CommentWatch', component: CommentWatchPage, props: true },
      ],
    })
    await router.push('/platform/comment-watch/9001')
    await router.isReady()

    app = Vue.createApp({ render: () => Vue.h(VueRouter.RouterView) })
    app.use(router)
    const root = document.getElementById('root')
    app.mount(root)
    await flushUi()

    // 1. Smart landing tab=auto -> landed on 'failed'
    assert.equal(calls[0].params.tab, 'auto')
    const queueBtns = Array.from(root.querySelectorAll('.queue-btn'))
    assert.equal(queueBtns.length, 4)
    assert.equal(queueBtns[0].getAttribute('aria-pressed'), 'true')
    assert.match(root.querySelector('.wb-command-bar').textContent, /仅支持单条修改重发或忽略（不含批量发送）/)
    assert.equal(
      Array.from(root.querySelectorAll('.wb-command-bar button')).some((b) => b.textContent.includes('批量发送')),
      false
    )
    assert.match(root.querySelector('.fail-reason-strip').textContent, /发帖服务响应超时/)

    // Retry failed item
    const retryInput = root.querySelector('.reply-input')
    retryInput.value = '改字后重新发送的正文'
    retryInput.dispatchEvent(new Event('input'))
    await flushUi()
    Array.from(root.querySelectorAll('.comment-row button'))
      .find((b) => b.textContent.trim() === '重新发送')
      .click()
    await flushUi()
    assert.ok(
      calls.some(
        (c) =>
          c.url === '/creator/videos/9001/comment-watch/items/301/retry' &&
          c.data.text === '改字后重新发送的正文'
      )
    )

    // 2. Right-arrow keyboard navigation switches from 'failed' (0) -> 'manual' (1)
    queueBtns[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await flushUi()
    assert.equal(root.querySelectorAll('.queue-btn')[1].getAttribute('aria-pressed'), 'true')

    // Manual queue checks: NO batch-send, clear-chat disabled when chat=0, >600 char tag, legacy NULL tag, playerReplied gray-out & >80 char collapse/expand
    const manualCmdText = root.querySelector('.wb-command-bar').textContent
    assert.equal(manualCmdText.includes('批量发送'), false)
    assert.match(manualCmdText, /清闲聊 \(0\)/)
    const zeroClearChatBtn = Array.from(root.querySelectorAll('.wb-command-bar button')).find((b) =>
      b.textContent.includes('清闲聊')
    )
    assert.ok(zeroClearChatBtn)
    assert.equal(zeroClearChatBtn.disabled, true)
    assert.match(root.textContent, /超长评 \(>600字\)/)
    assert.match(root.textContent, /历史人工/)

    const grayRow = root.querySelector('.comment-row.grayed-out')
    assert.ok(grayRow, 'playerReplied row must stay in-place grayed out')
    assert.match(grayRow.textContent, /播放页已回/)
    assert.equal(grayRow.querySelector('input[type="checkbox"]').disabled, true)
    assert.equal(grayRow.querySelector('.reply-input').disabled, true)
    for (const btn of grayRow.querySelectorAll('.reply-inline-bar button')) {
      assert.equal(btn.disabled, true)
    }

    const expandBtn = grayRow.querySelector('.expand-reply-btn')
    assert.ok(expandBtn, 'Long >80-char playerReplyText must show bordered expand button')
    assert.equal(expandBtn.getAttribute('aria-expanded'), 'false')
    assert.ok(grayRow.querySelector('.player-reply-box').textContent.includes('…'))
    expandBtn.click()
    await flushUi()
    assert.equal(expandBtn.getAttribute('aria-expanded'), 'true')
    assert.ok(grayRow.querySelector('.player-reply-box').textContent.includes('发热更低'))

    // Select single selectable manual row -> header checkbox becomes false (1 of 1 selectable -> checked! Let's check)
    const manualRowCheck = root.querySelectorAll('.comment-row')[0].querySelector('input[type="checkbox"]')
    manualRowCheck.checked = true
    manualRowCheck.dispatchEvent(new Event('change'))
    await flushUi()
    assert.equal(root.querySelector('.wb-command-bar input[type="checkbox"]').checked, true)

    // Dismiss selected manual item -> triggers batch-dismiss + dismiss undo toast
    Array.from(root.querySelectorAll('.wb-command-bar button'))
      .find((b) => b.textContent.includes('忽略 (1)'))
      .click()
    await flushUi()
    assert.ok(calls.some((c) => c.url === '/creator/videos/9001/comment-watch/batch-dismiss'))
    const dismissToast = Array.from(root.querySelectorAll('.wb-toast-stack .toast-card')).find((t) =>
      t.textContent.includes('已忽略')
    )
    assert.ok(dismissToast)
    Array.from(dismissToast.querySelectorAll('button'))
      .find((b) => b.textContent.trim() === '撤销')
      .click()
    await flushUi()
    assert.ok(
      calls.some(
        (c) =>
          c.url === '/creator/videos/9001/comment-watch/batch-undo' &&
          c.data.opType === 'dismiss'
      )
    )

    // 3. Switch via ArrowRight from 'manual' (1) -> 'draft' (2)
    root.querySelectorAll('.queue-btn')[1].dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
    )
    await flushUi()
    assert.equal(root.querySelectorAll('.queue-btn')[2].getAttribute('aria-pressed'), 'true')

    // Draft queue: ALL UNCHECKED by default on load!
    const draftRows = root.querySelectorAll('.comment-row')
    assert.equal(draftRows.length, 3)
    for (const r of draftRows) {
      assert.equal(r.querySelector('input[type="checkbox"]').checked, false)
    }
    assert.match(root.querySelector('.wb-command-bar').textContent, /0 \/ 20/)

    // Source labels: AI 拟稿 & 内置规则; row 2 preserves approvedText + 已改字 tag from previous undo!
    assert.match(draftRows[0].textContent, /AI 拟稿/)
    assert.match(draftRows[1].textContent, /内置规则/)
    assert.match(draftRows[1].textContent, /已改字/)
    assert.equal(draftRows[1].querySelector('.reply-input').value, '谢谢老铁支持（撤回后保留改字）')

    // Editing row 0 automatically checks its checkbox (and makes header indeterminate: 1 of 2 selectable)
    const row0Input = draftRows[0].querySelector('.reply-input')
    row0Input.value = '谢谢认可，新固件马上补测！'
    row0Input.dispatchEvent(new Event('input'))
    await flushUi()
    const row0Cb = draftRows[0].querySelector('input[type="checkbox"]')
    assert.equal(row0Cb.checked, true, 'Modifying text must auto-check the row')
    assert.match(draftRows[0].textContent, /已改字/)
    assert.equal(root.querySelector('.wb-command-bar input[type="checkbox"]').indeterminate, true)

    // User explicitly unchecks row 0 -> stays unchecked even on further input
    row0Cb.checked = false
    row0Cb.dispatchEvent(new Event('change'))
    await flushUi()
    assert.equal(row0Cb.checked, false)
    row0Input.value = '谢谢认可，新固件本周补测！'
    row0Input.dispatchEvent(new Event('input'))
    await flushUi()
    assert.equal(row0Cb.checked, false, 'Explicit user uncheck must be respected')

    // Click 全选本页 -> selects only the 2 non-playerReplied rows (skips grayed-out row 2!)
    const selectAllDraftsCb = root.querySelector('.wb-command-bar input[type="checkbox"]')
    selectAllDraftsCb.checked = true
    selectAllDraftsCb.dispatchEvent(new Event('change'))
    await flushUi()
    assert.match(root.querySelector('.wb-command-bar').textContent, /2 \/ 20/)
    assert.equal(draftRows[2].querySelector('input[type="checkbox"]').checked, false)

    // Pagination resets selection across pages
    Array.from(root.querySelectorAll('.wb-pagination button'))
      .find((b) => b.textContent.trim() === '下一页')
      .click()
    await flushUi()
    assert.match(root.querySelector('.wb-command-bar').textContent, /0 \/ 20/)

    // Select all on current page and open anchored batch confirm popover
    const selectAllAgain = root.querySelector('.wb-command-bar input[type="checkbox"]')
    selectAllAgain.checked = true
    selectAllAgain.dispatchEvent(new Event('change'))
    await flushUi()

    const batchSendBtn = Array.from(root.querySelectorAll('.wb-command-bar button')).find((b) =>
      b.textContent.includes('批量发送 (2)')
    )
    batchSendBtn.click()
    await flushUi()
    let pop = root.querySelector('.confirm-popover')
    assert.ok(pop)
    assert.match(pop.textContent, /确认发出 2 条回复？/)
    assert.match(pop.textContent, /含已改字/)

    // Escape closes popover
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushUi()
    assert.equal(root.querySelector('.confirm-popover'), null)

    // Re-open and confirm batch send
    batchSendBtn.click()
    await flushUi()
    pop = root.querySelector('.confirm-popover')
    Array.from(pop.querySelectorAll('button'))
      .find((b) => b.textContent.trim() === '确认发送')
      .click()
    await flushUi()

    assert.ok(calls.some((c) => c.url === '/creator/videos/9001/comment-watch/batch-approve'))

    // Bottom-right toast stack shows 2 active 10s batch countdown toasts + partial-skip receipt toast!
    const stackText = root.querySelector('.wb-toast-stack').textContent
    assert.match(stackText, /第 1 批（1 条）/)
    assert.match(stackText, /第 2 批（1 条）/)
    assert.match(stackText, /已排队 2 条，跳过 2 条（已删 1 · 播放页已回 1）/)

    // Close batch 1 toast via × button -> batch 1 toast disappears from bottom-right, but remains in 已处理 backup undo!
    const batch1Toast = Array.from(root.querySelectorAll('.wb-toast-stack .toast-undo')).find((t) =>
      t.textContent.includes('第 1 批')
    )
    batch1Toast.querySelector('button[aria-label="关闭通知"]').click()
    await flushUi()
    assert.equal(root.querySelector('.wb-toast-stack').textContent.includes('第 1 批'), false)
    assert.equal(root.querySelector('.wb-toast-stack').textContent.includes('第 2 批'), true)

    // 4. Switch to 'history' tab -> batch 2 toast persists across tab switch, AND both batch 1 & batch 2 appear in top backup undo banner!
    root.querySelectorAll('.queue-btn')[3].click()
    await flushUi()
    assert.equal(root.querySelector('.wb-toast-stack').textContent.includes('第 2 批'), true)
    const graceBanner = root.querySelector('.history-grace-banner')
    assert.ok(graceBanner)
    assert.match(graceBanner.textContent, /10 秒倒计时发帖队列/)
    assert.match(graceBanner.textContent, /第 1 批/)
    assert.match(graceBanner.textContent, /第 2 批/)

    // Undo batch 1 from 已处理 top backup undo banner
    Array.from(graceBanner.querySelectorAll('button'))
      .find((b) => b.textContent.trim() === '撤销该批')
      .click()
    await flushUi()
    assert.ok(
      calls.some(
        (c) =>
          c.url === '/creator/videos/9001/comment-watch/batch-undo' &&
          c.data.opType === 'approve' &&
          c.data.commentIds.includes('501')
      )
    )

    // 5. Stop Watch modal & PAUSED flow
    const stopBtn = Array.from(root.querySelectorAll('.wb-top-actions button')).find(
      (b) => b.textContent.trim() === '停止值守'
    )
    stopBtn.click()
    await flushUi()
    const stopModal = root.querySelector('.modal-overlay')
    assert.ok(stopModal)
    assert.match(stopModal.textContent, /停止值守？当前仍有 6 条未处理待办/)
    Array.from(stopModal.querySelectorAll('button'))
      .find((b) => b.textContent.trim() === '确认停止值守')
      .click()
    await flushUi()

    assert.ok(calls.some((c) => c.url === '/creator/videos/9001/comment-watch/stop' && c.method === 'POST'))
    assert.match(root.querySelector('.wb-breadcrumb-bar').textContent, /已停止值守/)
    assert.match(root.querySelector('.wb-top-actions').textContent, /重新开启/)
    assert.match(root.querySelector('.stopped-banner-strip').textContent, /重新开启值守/)

    // Resume watch from slim top notice banner
    watchState = 'ACTIVE'
    Array.from(root.querySelectorAll('.stopped-banner-strip button'))
      .find((b) => b.textContent.trim() === '重新开启值守')
      .click()
    await flushUi()
    assert.ok(calls.some((c) => c.url === '/creator/videos/9001/comment-watch' && c.method === 'PUT' && c.data.enabled === true))
    assert.match(root.querySelector('.wb-breadcrumb-bar').textContent, /值守中 · 18h/)

    // Left-arrow keyboard navigation wraps from 'history' (3) -> 'draft' (2)
    root.querySelectorAll('.queue-btn')[3].dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })
    )
    await flushUi()
    assert.equal(root.querySelectorAll('.queue-btn')[2].getAttribute('aria-pressed'), 'true')

    // Back button navigates to /platform/comment?tab=watch
    root.querySelector('button[title="返回 AI 值守中心"]').click()
    await flushUi()
    assert.equal(router.currentRoute.value.path, '/platform/comment')
    assert.equal(router.currentRoute.value.query.tab, 'watch')
  } finally {
    if (app) app.unmount()
    env.restore()
  }
})

test('CommentManagePortal renders watchPrimaryReason badges for REVIEW/MANUAL and 自动过滤 for DISMISSED fast-path items', async () => {
  const env = installDomEnv()
  let app = null
  try {
    const portalRows = [
      {
        itemId: '9101',
        videoId: '2001',
        title: '测试视频 A',
        content: '加我微信领取资料',
        nickname: '用户1',
        createdAt: '2026-12-18T08:00:00Z',
        authorReplyText: null,
        watchState: 'ACTIVE',
        watchItemState: 'REVIEW',
        watchCategory: 'MANUAL',
        watchPrimaryReason: 'SAFETY',
      },
      {
        itemId: '9102',
        videoId: '2001',
        title: '测试视频 A',
        content: '价格是不是虚标了',
        nickname: '用户2',
        createdAt: '2026-12-18T08:01:00Z',
        authorReplyText: null,
        watchState: 'ACTIVE',
        watchItemState: 'REVIEW',
        watchCategory: 'MANUAL',
        watchPrimaryReason: 'NEGATIVE',
      },
      {
        itemId: '9103',
        videoId: '2001',
        title: '测试视频 A',
        content: '请问续航几小时？',
        nickname: '用户3',
        createdAt: '2026-12-18T08:02:00Z',
        authorReplyText: null,
        watchState: 'ACTIVE',
        watchItemState: 'REVIEW',
        watchCategory: 'MANUAL',
        watchPrimaryReason: 'QUESTION',
      },
      {
        itemId: '9104',
        videoId: '2001',
        title: '测试视频 A',
        content: '前排打卡留名',
        nickname: '用户4',
        createdAt: '2026-12-18T08:03:00Z',
        authorReplyText: null,
        watchState: 'ACTIVE',
        watchItemState: 'REVIEW',
        watchCategory: 'MANUAL',
        watchPrimaryReason: 'CHAT',
      },
      {
        itemId: '9105',
        videoId: '2001',
        title: '测试视频 A',
        content: '模型超时未判定评论',
        nickname: '用户5',
        createdAt: '2026-12-18T08:04:00Z',
        authorReplyText: null,
        watchState: 'ACTIVE',
        watchItemState: 'REVIEW',
        watchCategory: 'MANUAL',
        watchPrimaryReason: 'UNDECIDED',
      },
      {
        itemId: '9106',
        videoId: '2001',
        title: '测试视频 A',
        content: '@小明 快来看',
        nickname: '用户6',
        createdAt: '2026-12-18T08:05:00Z',
        authorReplyText: null,
        watchState: 'ACTIVE',
        watchItemState: 'DISMISSED',
        watchCategory: 'MANUAL',
        watchPrimaryReason: 'AUTO_AT_CHAT',
      },
      {
        itemId: '9107',
        videoId: '2001',
        title: '测试视频 A',
        content: '已三连',
        nickname: '用户7',
        createdAt: '2026-12-18T08:06:00Z',
        authorReplyText: null,
        watchState: 'ACTIVE',
        watchItemState: 'DISMISSED',
        watchCategory: 'THANKS',
        watchPrimaryReason: 'FAST_PRAISE_IGNORE',
      },
    ]

    const api = loadApiModule((cfg) => {
      if (cfg.url === '/creator/comment-watch/videos') {
        return Promise.resolve({
          code: 200,
          data: {
            available: true,
            summary: {
              activeVideoCount: 1,
              totalPendingCount: 5,
              totalFailedCount: 0,
              totalManualCount: 5,
              totalDraftCount: 0,
            },
            items: [],
          },
        })
      }
      if (cfg.url === '/creator/videos') {
        return Promise.resolve({ code: 200, data: { items: [], hasMore: false } })
      }
      if (cfg.url === '/creator/feedback') {
        return Promise.resolve({ code: 200, data: { items: portalRows, hasMore: false } })
      }
      return Promise.resolve({ code: 200, data: {} })
    })

    const userState = Vue.reactive({ isLogin: true, user: { userId: '101' } })
    const CommentManagePortal = loadVueSfc('../src/views/platform/children/CommentManagePortal.vue', {
      vue: Vue,
      'vue-router': VueRouter,
      'element-plus': { ElMessage: { success() {}, error() {} } },
      '@/store/user': { useUserStore: () => userState },
      '@/lib/media': { mediaUrl: (v) => v },
      '@/api/commentWatch': api,
    })

    const router = VueRouter.createRouter({
      history: VueRouter.createMemoryHistory(),
      routes: [
        { path: '/platform/comment', name: 'CommentManage', component: CommentManagePortal },
        { path: '/platform/comment-watch/:videoId', name: 'CommentWatch', component: { render: () => Vue.h('div', 'wb') } },
        { path: '/platform/manuscripts', component: { render: () => Vue.h('div', 'ms') } },
      ],
    })
    await router.push('/platform/comment')
    await router.isReady()

    app = Vue.createApp({ render: () => Vue.h(VueRouter.RouterView) })
    app.use(router)
    const root = document.getElementById('root')
    app.mount(root)
    await flushUi()

    const trList = Array.from(root.querySelectorAll('tbody tr'))
    assert.equal(trList.length, 7)

    const expectedBadges = [
      ['tag-red', '安全拦截'],
      ['tag-red', '负面争议'],
      ['tag-amber', '含提问'],
      ['tag-gray', '闲聊'],
      ['tag-amber', '需人工'],
      ['tag-gray', '自动过滤'],
      ['tag-gray', '自动过滤'],
    ]

    expectedBadges.forEach(([cls, text], idx) => {
      const badge = trList[idx].querySelector('.video-badge-row .tag')
      assert.ok(badge, `Row ${idx} should render watch badge`)
      assert.equal(badge.textContent.trim(), text)
      assert.ok(badge.classList.contains(cls), `Row ${idx} badge expected class ${cls}`)
    })
  } finally {
    if (app) app.unmount()
    env.restore()
  }
})

test('CommentWatchPage PR2: 5 short-reason dual-tags + P0 历史人工, 清闲聊 (N) modal with auto-focused 取消 & 10s batch-undo, 短语池 ¥0 draft source, and 已处理 6-filter 自动过滤 view', async () => {
  const env = installDomEnv()
  let app = null
  try {
    const calls = []
    let watchUpdatedEvents = 0
    window.addEventListener('echoframe:watch-updated', () => { watchUpdatedEvents += 1 })

    let manualItems = [
      {
        commentId: '701',
        content: '加我私信发低价链接，顺便问下续航多久？' + '长'.repeat(600),
        state: 'REVIEW',
        category: 'MANUAL',
        primaryReason: 'SAFETY',
        secondaryReason: 'QUESTION',
        draft: null,
        approvedText: null,
        authorNickname: '广告提问者',
        createdAt: '2026-12-18T07:00:00Z',
        playerReplied: false,
      },
      {
        commentId: '702',
        content: '同芯片贵了一倍，是不是虚高？',
        state: 'REVIEW',
        category: 'MANUAL',
        primaryReason: 'NEGATIVE',
        secondaryReason: 'NEGATIVE',
        draft: null,
        approvedText: null,
        authorNickname: '阿哲同学',
        createdAt: '2026-12-18T06:50:00Z',
        playerReplied: false,
      },
      {
        commentId: '703',
        content: '老哥能对比下去年一代的佩戴压头感吗？',
        state: 'REVIEW',
        category: 'MANUAL',
        primaryReason: null,
        secondaryReason: null,
        draft: null,
        approvedText: null,
        authorNickname: '晓峰老观众',
        createdAt: '2026-12-12T06:40:00Z',
        playerReplied: false,
      },
      {
        commentId: '704',
        content: '短评但模型响应超时退回人工',
        state: 'REVIEW',
        category: 'MANUAL',
        primaryReason: 'UNDECIDED',
        secondaryReason: null,
        draft: null,
        approvedText: null,
        authorNickname: '路人丁',
        createdAt: '2026-12-18T06:30:00Z',
        playerReplied: false,
      },
      {
        commentId: '705',
        content: '评'.repeat(610),
        state: 'REVIEW',
        category: 'MANUAL',
        primaryReason: 'UNDECIDED',
        secondaryReason: null,
        draft: null,
        approvedText: null,
        authorNickname: '长评发烧友',
        createdAt: '2026-12-18T06:20:00Z',
        playerReplied: false,
      },
      {
        commentId: '706',
        content: '路过打个卡，前排占座～',
        state: 'REVIEW',
        category: 'MANUAL',
        primaryReason: 'CHAT',
        secondaryReason: null,
        draft: null,
        approvedText: null,
        authorNickname: '摸鱼打卡人',
        createdAt: '2026-12-18T06:10:00Z',
        playerReplied: false,
      },
      {
        commentId: '707',
        content: '先插个眼，下班回家慢慢看。',
        state: 'REVIEW',
        category: 'MANUAL',
        primaryReason: 'CHAT',
        secondaryReason: null,
        draft: null,
        approvedText: null,
        authorNickname: '深夜刷机党',
        createdAt: '2026-12-18T06:05:00Z',
        playerReplied: false,
      },
    ]
    let totalChatCount = 3

    const draftItems = [
      {
        commentId: '801',
        content: '讲得真好！',
        state: 'REVIEW',
        category: 'THANKS',
        primaryReason: 'FAST_PRAISE_POOL',
        secondaryReason: null,
        draft: '感谢观看和认可～',
        approvedText: null,
        authorNickname: '小陈',
        createdAt: '2026-12-18T07:10:00Z',
        playerReplied: false,
      },
      {
        commentId: '802',
        content: '谢谢分享',
        state: 'REVIEW',
        category: 'THANKS',
        primaryReason: null,
        secondaryReason: null,
        draft: '谢谢支持！',
        approvedText: null,
        authorNickname: '小北',
        createdAt: '2026-12-18T07:08:00Z',
        playerReplied: false,
      },
      {
        commentId: '803',
        content: '这套地铁对比录音真的很有参考价值！',
        state: 'REVIEW',
        category: 'SUGGESTED',
        primaryReason: null,
        secondaryReason: null,
        draft: '实测有帮到你就好，欢迎多交流！',
        approvedText: null,
        authorNickname: '周同学',
        createdAt: '2026-12-18T07:06:00Z',
        playerReplied: false,
      },
    ]

    const allHistoryItems = [
      {
        commentId: '851',
        content: '@小李 快来看这个评测',
        state: 'DISMISSED',
        category: 'MANUAL',
        primaryReason: 'AUTO_AT_CHAT',
        secondaryReason: null,
        authorNickname: '热心老王',
        createdAt: '2026-12-18T05:50:00Z',
        playerReplied: false,
      },
      {
        commentId: '852',
        content: '已三连',
        state: 'DISMISSED',
        category: 'THANKS',
        primaryReason: 'FAST_PRAISE_IGNORE',
        secondaryReason: null,
        authorNickname: '纯水赞观众',
        createdAt: '2026-12-18T05:45:00Z',
        playerReplied: false,
      },
      {
        commentId: '853',
        content: '收藏了！',
        state: 'SENT',
        category: 'THANKS',
        primaryReason: 'FAST_PRAISE_POOL',
        secondaryReason: null,
        approvedText: '感谢点赞收藏！',
        authorNickname: '短语池观众',
        createdAt: '2026-12-18T05:40:00Z',
        playerReplied: false,
      },
      {
        commentId: '854',
        content: '太贵了吧，到底值不值？',
        state: 'DISMISSED',
        category: 'MANUAL',
        primaryReason: 'NEGATIVE',
        secondaryReason: 'QUESTION',
        authorNickname: '争议观众',
        createdAt: '2026-12-18T05:35:00Z',
        playerReplied: false,
      },
      {
        commentId: '855',
        content: '早期无细分原因人工归档',
        state: 'DISMISSED',
        category: 'MANUAL',
        primaryReason: null,
        secondaryReason: null,
        authorNickname: '老观众',
        createdAt: '2026-12-10T05:30:00Z',
        playerReplied: false,
      },
    ]

    let clearedChatStash = []

    const api = loadApiModule((cfg) => {
      calls.push(cfg)
      if (cfg.url === '/creator/videos/9002/comment-watch' && cfg.method === 'GET') {
        const reqTab = cfg.params.tab
        const activeTab = reqTab === 'auto' ? 'manual' : reqTab
        let list = []
        if (activeTab === 'manual') {
          list = manualItems
        } else if (activeTab === 'draft') {
          list = draftItems
        } else if (activeTab === 'history') {
          if (cfg.params.historyFilter === 'auto_filtered') {
            list = allHistoryItems.filter(
              (it) =>
                it.state === 'DISMISSED' &&
                (it.primaryReason === 'AUTO_AT_CHAT' || it.primaryReason === 'FAST_PRAISE_IGNORE')
            )
          } else {
            list = allHistoryItems
          }
        }
        return Promise.resolve({
          code: 200,
          data: {
            available: true,
            videoTitle: 'PR2 原因双标签与清闲聊验证视频',
            published: true,
            state: 'ACTIVE',
            endsAt: new Date(Date.now() + 24 * 3600000).toISOString(),
            activeTab,
            counts: {
              failed: 0,
              manual: manualItems.length + Math.max(0, totalChatCount - manualItems.filter((x) => x.primaryReason === 'CHAT').length),
              draft: draftItems.length,
              history: allHistoryItems.length,
              pending: manualItems.length + draftItems.length,
              chat: totalChatCount,
            },
            activeBatches: [],
            hasMore: totalChatCount > 2,
            page: cfg.params.page || 1,
            items: list,
          },
        })
      }
      if (cfg.url === '/creator/videos/9002/comment-watch/batch-dismiss' && cfg.method === 'POST') {
        if (cfg.data.dismissChatAll === true) {
          clearedChatStash = manualItems.filter((x) => x.primaryReason === 'CHAT')
          manualItems = manualItems.filter((x) => x.primaryReason !== 'CHAT')
          totalChatCount = 0
          return Promise.resolve({
            code: 200,
            data: {
              dismissedCount: 3,
              dismissedIds: ['706', '707', '708'],
            },
          })
        }
        return Promise.resolve({ code: 200, data: { dismissedCount: 0, dismissedIds: [] } })
      }
      if (cfg.url === '/creator/videos/9002/comment-watch/batch-undo' && cfg.method === 'POST') {
        if (cfg.data.opType === 'dismiss') {
          manualItems = [...manualItems, ...clearedChatStash]
          clearedChatStash = []
          totalChatCount = 3
          return Promise.resolve({
            code: 200,
            data: { revertedCount: cfg.data.commentIds.length, alreadySentCount: 0 },
          })
        }
      }
      return Promise.resolve({ code: 200, data: true })
    })

    const userState = Vue.reactive({ isLogin: true, user: { userId: '101' } })
    const CommentWatchPage = loadVueSfc('../src/views/platform/children/CommentWatchPage.vue', {
      vue: Vue,
      'vue-router': VueRouter,
      '@/store/user': { useUserStore: () => userState },
      '@/api/commentWatch': api,
    })

    const router = VueRouter.createRouter({
      history: VueRouter.createMemoryHistory(),
      routes: [
        { path: '/platform/comment-watch/:videoId', name: 'CommentWatch', component: CommentWatchPage, props: true },
      ],
    })
    await router.push('/platform/comment-watch/9002')
    await router.isReady()

    app = Vue.createApp({ render: () => Vue.h(VueRouter.RouterView) })
    app.use(router)
    const root = document.getElementById('root')
    app.mount(root)
    await flushUi()

    // 1. Verify 5 short-reason dual tags, deduplication, max-2 cap, and P0 NULL 历史人工 badge
    const manualRows = Array.from(root.querySelectorAll('.comment-row'))
    assert.equal(manualRows.length, 7)

    // Row 0: SAFETY + QUESTION + >600 chars -> strictly capped at 2 tags: 安全拦截 (tag-red) & 含提问 (tag-amber)
    const r0Tags = Array.from(manualRows[0].querySelectorAll('.comment-tags .tag'))
    assert.equal(r0Tags.length, 2)
    assert.equal(r0Tags[0].textContent.trim(), '安全拦截')
    assert.ok(r0Tags[0].classList.contains('tag-red'))
    assert.equal(r0Tags[1].textContent.trim(), '含提问')
    assert.ok(r0Tags[1].classList.contains('tag-amber'))

    // Row 1: NEGATIVE + duplicate NEGATIVE -> deduplicated to 1 tag: 负面争议 (tag-red)
    const r1Tags = Array.from(manualRows[1].querySelectorAll('.comment-tags .tag'))
    assert.equal(r1Tags.length, 1)
    assert.equal(r1Tags[0].textContent.trim(), '负面争议')
    assert.ok(r1Tags[0].classList.contains('tag-red'))

    // Row 2: P0 NULL primaryReason -> 历史人工 (tag-gray) with title="历史人工项（未细分原因）"
    const r2Tags = Array.from(manualRows[2].querySelectorAll('.comment-tags .tag'))
    assert.equal(r2Tags.length, 1)
    assert.equal(r2Tags[0].textContent.trim(), '历史人工')
    assert.ok(r2Tags[0].classList.contains('tag-gray'))
    assert.equal(r2Tags[0].getAttribute('title'), '历史人工项（未细分原因）')

    // Row 3: UNDECIDED (<=600 chars) -> 系统未判定 (tag-gray)
    const r3Tags = Array.from(manualRows[3].querySelectorAll('.comment-tags .tag'))
    assert.equal(r3Tags.length, 1)
    assert.equal(r3Tags[0].textContent.trim(), '系统未判定')
    assert.ok(r3Tags[0].classList.contains('tag-gray'))

    // Row 4: UNDECIDED (>600 chars) -> merged into single 超长评 (>600字) (tag-gray)
    const r4Tags = Array.from(manualRows[4].querySelectorAll('.comment-tags .tag'))
    assert.equal(r4Tags.length, 1)
    assert.equal(r4Tags[0].textContent.trim(), '超长评 (>600字)')
    assert.ok(r4Tags[0].classList.contains('tag-gray'))

    // Row 5: CHAT -> 闲聊 (tag-gray)
    const r5Tags = Array.from(manualRows[5].querySelectorAll('.comment-tags .tag'))
    assert.equal(r5Tags.length, 1)
    assert.equal(r5Tags[0].textContent.trim(), '闲聊')
    assert.ok(r5Tags[0].classList.contains('tag-gray'))

    // 2. Pre-select row 0, then test 清闲聊 (3) button & confirmation modal
    const row0Checkbox = manualRows[0].querySelector('input[type="checkbox"]')
    row0Checkbox.checked = true
    row0Checkbox.dispatchEvent(new Event('change'))
    await flushUi()
    assert.match(root.querySelector('.wb-command-bar').textContent, /忽略 \(1\)/)

    const clearChatBtn = Array.from(root.querySelectorAll('.wb-command-bar button')).find((b) =>
      b.textContent.includes('清闲聊')
    )
    assert.ok(clearChatBtn)
    assert.equal(clearChatBtn.textContent.trim(), '清闲聊 (3)')
    assert.ok(clearChatBtn.classList.contains('btn-amber-outline'))
    assert.equal(clearChatBtn.disabled, false)

    // Open modal -> verify ARIA attributes, title, subtitle, notice, preview list, cross-page note, and safe focus on 取消
    clearChatBtn.click()
    await flushUi()

    let chatModal = root.querySelector('.clear-chat-modal')
    assert.ok(chatModal)
    assert.equal(chatModal.getAttribute('role'), 'dialog')
    assert.equal(chatModal.getAttribute('aria-modal'), 'true')
    assert.equal(chatModal.getAttribute('aria-labelledby'), 'clear-chat-modal-title')
    assert.equal(
      chatModal.querySelector('#clear-chat-modal-title').textContent.trim(),
      '一键忽略这 3 条纯闲聊？'
    )
    assert.match(chatModal.textContent, /仅移入「已处理」归档，不会向观众公开发出回复/)
    assert.match(
      chatModal.textContent,
      /以下评论均被系统判定为无提问、无批评的纯闲聊，忽略后 10 秒内可通过右下角按钮一键撤销还原。/
    )

    const previewItems = Array.from(chatModal.querySelectorAll('.dialog-preview-item'))
    assert.equal(previewItems.length, 2)
    assert.match(previewItems[0].textContent, /闲聊/)
    assert.match(previewItems[0].textContent, /摸鱼打卡人：路过打个卡，前排占座～/)
    assert.match(previewItems[1].textContent, /深夜刷机党：先插个眼，下班回家慢慢看。/)
    assert.match(chatModal.querySelector('.dialog-preview-more').textContent, /另有 1 条纯闲聊位于其他分页/)

    // Default safe focus lands on 取消
    assert.ok(document.activeElement)
    assert.equal(document.activeElement.textContent.trim(), '取消')

    // Escape closes modal
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushUi()
    assert.equal(root.querySelector('.clear-chat-modal'), null)

    // Re-open & click backdrop closes modal
    clearChatBtn.click()
    await flushUi()
    chatModal = root.querySelector('.clear-chat-modal')
    chatModal.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushUi()
    assert.equal(root.querySelector('.clear-chat-modal'), null)

    // Re-open & confirm clear-chat
    clearChatBtn.click()
    await flushUi()
    chatModal = root.querySelector('.clear-chat-modal')
    const confirmClearBtn = Array.from(chatModal.querySelectorAll('button')).find((b) =>
      b.textContent.includes('确认忽略这 3 条')
    )
    assert.ok(confirmClearBtn)
    const eventsBeforeClear = watchUpdatedEvents
    confirmClearBtn.click()
    await flushUi()

    // Modal closed, API received { dismissChatAll: true }, selectedManualIds cleared, count now 0 (disabled)
    assert.equal(root.querySelector('.clear-chat-modal'), null)
    const clearCall = calls.find(
      (c) => c.url === '/creator/videos/9002/comment-watch/batch-dismiss' && c.method === 'POST'
    )
    assert.ok(clearCall)
    assert.deepEqual(clearCall.data, { dismissChatAll: true })
    assert.match(root.querySelector('.wb-command-bar').textContent, /忽略 \(0\)/)
    const afterClearBtn = Array.from(root.querySelectorAll('.wb-command-bar button')).find((b) =>
      b.textContent.includes('清闲聊')
    )
    assert.equal(afterClearBtn.textContent.trim(), '清闲聊 (0)')
    assert.equal(afterClearBtn.disabled, true)
    assert.ok(watchUpdatedEvents > eventsBeforeClear)

    // 10s undo toast restores all 3 chat items via batch-undo (opType='dismiss')
    const undoToast = Array.from(root.querySelectorAll('.wb-toast-stack .toast-undo')).find((t) =>
      t.textContent.includes('已忽略 3 条记录')
    )
    assert.ok(undoToast)
    Array.from(undoToast.querySelectorAll('button'))
      .find((b) => b.textContent.trim() === '撤销')
      .click()
    await flushUi()

    const undoCall = calls.find(
      (c) => c.url === '/creator/videos/9002/comment-watch/batch-undo' && c.method === 'POST'
    )
    assert.ok(undoCall)
    assert.deepEqual(undoCall.data, {
      commentIds: ['706', '707', '708'],
      opType: 'dismiss',
    })
    const restoredClearBtn = Array.from(root.querySelectorAll('.wb-command-bar button')).find((b) =>
      b.textContent.includes('清闲聊')
    )
    assert.equal(restoredClearBtn.textContent.trim(), '清闲聊 (3)')
    assert.equal(restoredClearBtn.disabled, false)

    // 3. Switch to AI 待确认 queue -> verify 短语池 ¥0 vs 内置规则 vs AI 拟稿
    root.querySelectorAll('.queue-btn')[2].click()
    await flushUi()
    const dRows = Array.from(root.querySelectorAll('.comment-row'))
    assert.equal(dRows.length, 3)
    const d0Tag = dRows[0].querySelector('.comment-tags .tag')
    assert.equal(d0Tag.textContent.trim(), '短语池 ¥0')
    assert.ok(d0Tag.classList.contains('tag-green'))
    const d1Tag = dRows[1].querySelector('.comment-tags .tag')
    assert.equal(d1Tag.textContent.trim(), '内置规则')
    assert.ok(d1Tag.classList.contains('tag-green'))
    const d2Tag = dRows[2].querySelector('.comment-tags .tag')
    assert.equal(d2Tag.textContent.trim(), 'AI 拟稿')
    assert.ok(d2Tag.classList.contains('tag-gray'))

    // 4. Switch to 已处理 queue -> verify 6-option filter bar + 自动过滤 filter & labels
    root.querySelectorAll('.queue-btn')[3].click()
    await flushUi()
    const histFilterBtns = Array.from(root.querySelectorAll('.history-subfilter-bar .seg-btn'))
    assert.deepEqual(
      histFilterBtns.map((b) => b.textContent.trim()),
      ['全部', '待发送', '已发送', '已忽略', '自动过滤', '已失效']
    )

    // Click 自动过滤
    histFilterBtns[4].click()
    await flushUi()
    assert.equal(calls.at(-1).params.historyFilter, 'auto_filtered')
    const autoFilteredRows = Array.from(root.querySelectorAll('.comment-row'))
    assert.equal(autoFilteredRows.length, 2)

    // AUTO_AT_CHAT row: source 'AUTO_AT_CHAT · ¥0' + state '自动过滤 · 纯@好友' (no extra reason tags)
    const af0Tags = Array.from(autoFilteredRows[0].querySelectorAll('.comment-tags .tag'))
    assert.deepEqual(
      af0Tags.map((t) => t.textContent.trim()),
      ['AUTO_AT_CHAT · ¥0', '自动过滤 · 纯@好友']
    )

    // FAST_PRAISE_IGNORE row: source '纯水赞直通 · ¥0' + state '自动过滤 · 纯水赞'
    const af1Tags = Array.from(autoFilteredRows[1].querySelectorAll('.comment-tags .tag'))
    assert.deepEqual(
      af1Tags.map((t) => t.textContent.trim()),
      ['纯水赞直通 · ¥0', '自动过滤 · 纯水赞']
    )

    // Click 全部 -> verify FAST_PRAISE_POOL source ('短语池 ¥0'), MANUAL dual reason tags, and legacy 历史人工 in history
    histFilterBtns[0].click()
    await flushUi()
    const allHistRows = Array.from(root.querySelectorAll('.comment-row'))
    assert.equal(allHistRows.length, 5)
    assert.deepEqual(
      Array.from(allHistRows[2].querySelectorAll('.comment-tags .tag')).map((t) => t.textContent.trim()),
      ['短语池 ¥0', '已发送']
    )
    assert.deepEqual(
      Array.from(allHistRows[3].querySelectorAll('.comment-tags .tag')).map((t) => t.textContent.trim()),
      ['负面争议', '含提问', '人工处理', '已忽略']
    )
    const legacyHistTag = allHistRows[4].querySelector('.comment-tags .tag')
    assert.equal(legacyHistTag.textContent.trim(), '历史人工')
    assert.equal(legacyHistTag.getAttribute('title'), '历史人工项（未细分原因）')
  } finally {
    if (app) app.unmount()
    env.restore()
  }
})
