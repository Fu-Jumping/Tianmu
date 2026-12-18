import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { compile, createRenderer } from 'vue'

test('CommentWatchPage renders MANUAL, SUGGESTED, and THANKS review source labels', () => {
  const sfc = fs.readFileSync(new URL('../src/views/platform/children/CommentWatchPage.vue', import.meta.url), 'utf8')
  const templateMatch = sfc.match(/<template>([\s\S]*)<\/template>/)
  assert.ok(templateMatch, 'Expected <template> block in CommentWatchPage.vue')

  const texts = []
  const renderer = createRenderer({
    createElement: (tag) => ({ tag, children: [] }),
    createText: (text) => {
      if (text && text.trim()) texts.push(text.trim())
      return { text }
    },
    createComment: () => ({}),
    insert: (child, parent) => { if (parent && parent.children) parent.children.push(child) },
    remove: () => {},
    setText: () => {},
    setElementText: (el, text) => { if (text && text.trim()) texts.push(text.trim()) },
    parentNode: () => null,
    nextSibling: () => null,
    patchProp: () => {},
  })

  const render = compile(templateMatch[1])
  const app = renderer.createApp({
    data() {
      return {
        loading: false,
        saving: false,
        error: '',
        previous: [],
        edits: {},
        labels: { REVIEW: '待确认' },
        planLabels: { ACTIVE: '值守中' },
        data: {
          available: true,
          published: true,
          state: 'ACTIVE',
          videoTitle: '测试视频',
          nextRunAt: '2026-12-16T00:00:00Z',
          endsAt: '2026-12-19T00:00:00Z',
          nextBefore: null,
          items: [
            { commentId: '1', content: '为什么这样做？', state: 'REVIEW', category: 'MANUAL', draft: null },
            { commentId: '2', content: '交作业！', state: 'REVIEW', category: 'SUGGESTED', draft: '收到作业啦！' },
            { commentId: '3', content: '谢谢分享', state: 'REVIEW', category: 'THANKS', draft: '谢谢支持！' },
          ],
        },
      }
    },
    methods: {
      formatTime: (v) => v,
      replyFor: (item) => item.draft ?? '',
      setEnabled: () => {},
      load: () => {},
      approve: () => {},
      dismiss: () => {},
      paginate: () => {},
    },
    render,
  })
  app.component('RouterLink', { template: '<a><slot /></a>' })
  app.component('ElButton', { template: '<button><slot /></button>' })
  app.mount({ children: [] })

  const joined = texts.join('\n')
  assert.match(joined, /需要人工处理/)
  assert.match(joined, /模型拟稿，待确认/)
  assert.match(joined, /固定规则匹配，待确认/)
  app.unmount()
})
