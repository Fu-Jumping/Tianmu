<template>
  <section :aria-busy="busy">
    <div class="bar">
      <h2 v-if="showTitle">{{ goal.title }}</h2>
      <el-button type="primary" :loading="busy" :disabled="last?.outcome === 'DEFERRED' && sameDay" @click="load(true)">
        {{ retry ? '核对检查结果' : last?.outcome === 'MORE' ? '继续检查' : '立即检查' }}
      </el-button>
    </div>
    <p v-if="error" role="alert">{{ error }} <button @click="load(false)">刷新</button></p>
    <p v-else-if="busy" role="status">正在读取反馈…</p>
    <template v-if="data">
      <p v-if="message" role="status">{{ message }}</p>
      <div v-if="data.inbox" class="bar">
        <h2 aria-live="polite">{{ pending.length ? '待处理 ' + pending.length : '暂无待处理' }}</h2>
        <el-button v-if="others.length" text :aria-expanded="showOthers" @click="showOthers = !showOthers">
          {{ showOthers ? '收起其他发现' : '其他发现 ' + others.length }}
        </el-button>
      </div>
      <article v-for="[id, item] in visible" :key="id">
        <button class="finding" :aria-expanded="opened === id" @click="expand(id)">
          <strong>
            <small v-if="item.unread">新提醒</small>
            {{ item.title }}
            <small v-if="item.response && item.response !== 'OPEN'">{{ responses[item.response] }}</small>
            <small v-else-if="item.verifyOnly">待核实</small>
          </strong>
          <span>{{ opened === id ? '收起' : '查看依据' }}</span>
        </button>
        <div v-if="opened === id" class="quotes" aria-live="polite">
          <p v-if="detailError" role="alert">原话暂时无法核对，请重新展开。</p>
          <p v-else-if="!detail">正在核对原话…</p>
          <template v-else>
            <p v-if="detail.incomplete">只显示本次核实的依据，最多 12 条。已删除或变更的内容不计入。</p>
            <p v-if="!detail.quotes.length">原依据已失效，请重新检查。</p>
            <template v-else>
              <p>本次核实 · 评论 {{ detail.comments }} 人 · 弹幕 {{ detail.danmaku }} 人</p>
              <blockquote v-for="(quote,i) in detail.quotes" :key="i">
                <router-link v-if="quote.playbackMs != null" :to="'/video/' + goal.video + '?t=' + Math.floor(quote.playbackMs/1000)">
                  {{ timestamp(quote.playbackMs) }} 附近
                </router-link>
                <span v-else>{{ quote.source === 'COMMENT' ? '评论' : '弹幕' }}</span>
                {{ quote.text }}
              </blockquote>
              <router-link :to="'/video/' + goal.video">回看视频</router-link>
              <div v-if="item.response" class="actions">
                <template v-if="item.response === 'OPEN'">
                  <el-button size="small" @click="respond(id, 'DONE')">已处理</el-button>
                  <el-button size="small" @click="respond(id, 'INACCURATE')">不准确</el-button>
                  <el-button size="small" @click="respond(id, 'MUTED')">别再提醒</el-button>
                </template>
                <el-button v-else size="small" @click="respond(id, 'OPEN')">恢复待办</el-button>
              </div>
            </template>
          </template>
        </div>
      </article>
      <details v-if="last">
        <summary>上次检查 · {{ last.started.slice(0,16) }} UTC</summary>
        <p v-for="item in data.activity" :key="item.started">
          {{ item.started.slice(0,16) }} · {{ labels[item.outcome] }}
          <template v-if="!['FAILED','RUNNING'].includes(item.outcome)"> · 本页读取 {{ item.scanned }} 条，待归类 {{ item.pending }} 条</template>
        </p>
      </details>
    </template>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { companionCheck, companionInbox } from '@/api/agent'

const props = defineProps({ goal: { type: Object, required: true }, showTitle: Boolean })
const labels = { AUTO_LIMIT: '自动检查额度已用完，仍可手动检查', FAILED: '检查失败，请重试', RUNNING: '检查尚未确认完成', MORE: '还有反馈待核对', DEFERRED: '今日模型额度已用完，次日可继续', DONE: '本轮已完成' }
const data = ref(null), detail = ref(null), opened = ref(''), detailError = ref(false)
const busy = ref(false), retry = ref(''), error = ref('')
const session = new AbortController()
let lookup
const responses = { DONE: '已处理', INACCURATE: '不准确', MUTED: '已静音' }
const showOthers = ref(false)
const pending = computed(() => Object.entries(data.value?.inbox || {})
  .filter(([, item]) => item.response === 'OPEN')
  .sort((a, b) => Number(!!b[1].unread) - Number(!!a[1].unread)))
const others = computed(() => {
  const { findings, inbox } = data.value
  const entries = Object.entries(findings).map(([id, title]) => [id, { title }])
  if (!inbox) return entries
  return [...Object.entries(inbox).filter(([, item]) => item.response !== 'OPEN'),
    ...entries.filter(([id]) => !inbox[id])]
})
const visible = computed(() => data.value.inbox && !showOthers.value ? pending.value : [...pending.value, ...others.value])
const last = computed(() => data.value?.activity[0])
const sameDay = computed(() => last.value?.started.slice(0,10) === new Date().toISOString().slice(0,10))
const message = computed(() => {
  if (data.value?.automaticPaused) return '自动检查连续失败，已暂停。可在设置中重新开启。'
  if (!last.value) return '还没有检查过。点击「立即检查」查看评论和弹幕。'
  if (last.value.outcome !== 'DONE') return labels[last.value.outcome]
  if (data.value.inbox || Object.keys(data.value.findings).length) return ''
  return last.value.scanned ? '本次检查暂未发现需要处理的问题。' : '本页没有可读取的反馈。'
})
function timestamp(ms) {
  return [Math.floor(ms/60000), Math.floor(ms/1000)%60].map(n => String(n).padStart(2,'0')).join(':')
}
async function load(check, id, response) {
  if (busy.value) return
  busy.value = true
  lookup?.abort()
  opened.value = ''
  error.value = ''
  data.value = null
  try {
    if (id) await companionInbox(props.goal, session.signal, id, { response })
    if (check) {
      retry.value ||= crypto.randomUUID()
      await companionCheck(props.goal, session.signal, { requestId: retry.value })
    }
    const result = await companionCheck(props.goal, session.signal)
    if (result.inboxEnabled) result.inbox = await companionInbox(props.goal, session.signal)
    data.value = result
    retry.value = ''
  } catch {
    error.value = '检查状态未确认，请刷新或在设置中核对授权。'
  } finally { busy.value = false }
}
function respond(id, response) {
  showOthers.value = false
  load(false, id, response)
}
async function expand(id) {
  lookup?.abort()
  opened.value = opened.value === id ? '' : id
  detail.value = null
  detailError.value = false
  if (!opened.value) return
  lookup = new AbortController()
  const { signal } = lookup
  try {
    const result = await companionCheck(props.goal, signal, { finding: id })
    if (signal.aborted) return
    const item = data.value.inbox?.[id]
    if (item?.unread && result.quotes.length) {
      await companionInbox(props.goal, signal, id, { seen: item.unread })
      if (!signal.aborted) item.unread = 0
    }
    if (!signal.aborted) detail.value = result
  } catch { if (!signal.aborted) detailError.value = true }
}
onMounted(() => load(false))
onBeforeUnmount(() => { session.abort(); lookup?.abort() })
</script>

<style scoped>
.bar,.finding { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:16px; }
.actions .el-button { margin:0; }
small { color:#255e95; font-size:13px; font-weight:500; }
.bar { flex-wrap:wrap; margin:16px 0; }
h2 { font-size:16px; margin:0; }
.finding { text-align:left; width:100%; padding:20px 0; color:inherit; background:none; border:0; border-top:1px solid #e0e5eb; cursor:pointer; font-size:16px; }
.finding span,a { color:#255e95; flex-shrink:0; font-size:14px; }
p,details,blockquote span { color:#52627a; font-size:14px; }
.quotes { margin-bottom:18px; padding:16px; background:#f6f8fb; border-radius:10px; }
blockquote { margin:12px 0; line-height:1.7; white-space:pre-wrap; }
details { margin-top:20px; }
summary { cursor:pointer; }
[role=alert] { color:#a12b2b; }
</style>
