<template>
  <AgentWorkspace companion creator>
    <template #controls>
      <button class="gear" aria-label="设置" :aria-expanded="settings || editing" @click="toggle">
        {{ settings || editing ? '返回发现' : active.length ? '已授权 · ' + active.length + ' 期' : '设置' }}
      </button>
    </template>
    <template #opening="{ busy: chatting }">
    <section ref="home" class="companion" aria-label="常驻搭档">
    <p v-if="error" role="alert">{{ error }} <button @click="refresh" :disabled="busy">刷新</button></p>
    <template v-if="!settings && !editing && !busy && !error">
      <CompanionFindings v-if="active.length" :goals="active" :chatting="chatting" />
      <p v-else class="empty">{{ goals.length ? '没有可检查的目标。请在设置里恢复目标或重新授权。' : '选择一期教程，看看观众在哪些地方遇到了问题。' }}</p>
    </template>
    <el-button v-if="!editing && !busy && !error && (settings || !goals.length)" type="primary" @click="start">新建目标</el-button>
    <form v-if="editing" @submit.prevent="create">
      <h2>跟踪一个视频里的问题</h2>
      <label for="search-video">选择自己的视频</label>
      <input id="search-video" v-model="query" type="search" placeholder="按标题搜索" maxlength="120"
        @input="search" @keydown.enter.prevent="search" />
      <select v-model="video" aria-label="授权视频" required @change="consent = false">
        <option disabled value="">请选择视频</option>
        <option v-for="v in picker.items" :key="v.videoId" :value="String(v.videoId)">{{ v.title }} · {{ v.videoId }}</option>
      </select>
      <p role="status" v-if="picker.loading">正在读取视频…</p>
      <p v-else-if="picker.errorMessage" role="alert">{{ picker.errorMessage }}</p>
      <p v-else-if="!picker.items.length">没有找到视频，请更换关键词。</p>
      <el-button v-if="picker.hasMore" :disabled="picker.loading" @click="videos.fetchPage(query,true)">加载更多</el-button>
      <p>授权期为 30 天。搭档会读取该视频的评论、父评论和弹幕，归纳观众遇到的问题。默认手动检查，在设置中开启自动检查后，退出登录也会继续。</p>
      <p>反馈原文片段及弹幕播放位置将发送给 DeepSeek 模型服务。暂停或撤销可阻止后续读取，已发送的数据无法收回。搭档无权回复或发布。</p>
      <label><input type="checkbox" v-model="consent" required /> 我同意以上用途和范围</label>
      <div class="actions">
        <el-button native-type="submit" type="primary" :disabled="busy || !consent || !video">授权并创建</el-button>
        <el-button :disabled="busy" @click="close">取消</el-button>
      </div>
    </form>
    <p v-if="busy" role="status">正在更新目标…</p>
    <article v-for="g in settings && !editing ? goals : []" :key="g.id">
      <div>
        <h2>{{ g.title || '视频已不可用' }}</h2>
        <p>视频 {{ g.video }} · 评论和弹幕</p>
        <p>{{ labels[g.state] }} · 授权截止 {{ g.expiresUtc.slice(0,16) }} UTC</p>
        <CompanionSchedule v-if="g.state === 'ACTIVE'" :key="g.version" :goal="g" />
        <p v-if="g.state === 'PAUSED'">恢复后如需自动检查，请重新开启。</p>
      </div>
      <div class="actions">
        <el-button v-if="g.state === 'ACTIVE'" :disabled="busy" @click="change(g,'PAUSED')">暂停</el-button>
        <el-button v-if="g.state === 'PAUSED'" :disabled="busy" @click="change(g,'ACTIVE')">恢复</el-button>
        <el-button v-if="g.state !== 'REVOKED'" type="danger" plain :disabled="busy" @click="change(g,'REVOKED')">撤销授权</el-button>
      </div>
    </article>
  </section>
    </template>
  </AgentWorkspace>
</template>

<script setup>
import AgentWorkspace from '@/views/agent/AgentWorkspace.vue'
import { nextTick, computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import CompanionFindings from './CompanionFindings.vue'
import CompanionSchedule from './CompanionSchedule.vue'
import { agentUser, companionGoals, getMyVideos } from '@/api/agent'
import { createVideoPickerSearch } from '@/agent/video-picker.mjs'

const labels = { ACTIVE: '已授权', PAUSED: '已暂停', REVOKED: '已撤销', EXPIRED: '已过期，请重新创建', UNAVAILABLE: '不可用' }
const goals = ref([]), busy = ref(false), error = ref(''), editing = ref(false)
const settings = ref(false), home = ref(null)
const active = computed(() => goals.value.filter(g => g.state === 'ACTIVE'))
function toggle() {
  settings.value = !settings.value && !editing.value
  close()
  nextTick(() => home.value?.scrollIntoView({ block: 'start' }))
}
const query = ref(''), video = ref(''), consent = ref(false)
const picker = reactive({ items: [] })
const videos = createVideoPickerSearch(picker, getMyVideos)
let controller, timer

function search() {
  consent.value = false
  video.value = ''
  videos.reset()
  clearTimeout(timer)
  timer = setTimeout(() => videos.fetchPage(query.value), 250)
}
function start() {
  editing.value = true
  query.value = ''
  search()
}
function close() {
  clearTimeout(timer)
  videos.cancel()
  editing.value = false
}
async function update(body, id) {
  if (busy.value) return
  controller = new AbortController()
  const { signal } = controller
  busy.value = true
  error.value = ''
  try {
    if (body) {
      await companionGoals(body, id, signal)
      if (signal.aborted) return
      close()
    }
    const data = await companionGoals(null, null, signal)
    if (!signal.aborted) {
      goals.value = data
      if (body?.consent) settings.value = false
    }
  } catch {
    if (!signal.aborted) {
      goals.value = []
      close()
      error.value = '目标状态未确认，请刷新后核对。'
    }
  } finally {
    if (!signal.aborted) busy.value = false
  }
}
function create() {
  if (consent.value && video.value) update({ video: video.value, consent: true })
}
function change(goal, state) {
  if (state === 'REVOKED' && !window.confirm('撤销后无法恢复，需要重新创建目标。确认撤销？')) return
  update({ version: goal.version, state }, goal.id)
}
function refresh() { update() }
function reset() {
  controller?.abort()
  settings.value = false
  close()
  busy.value = false
  goals.value = []
}
watch(() => agentUser().token, token => { reset(); if (token) refresh() }, { immediate: true })
onBeforeUnmount(reset)
</script>

<style scoped>
.companion { color:var(--workbench-ink); overflow-wrap:anywhere; line-height:1.6; margin:12px 0 24px; }
.gear { font:inherit; font-size:13px; background:none; border:0; cursor:pointer; padding:8px; color:var(--workbench-muted); }
.gear:hover { color:var(--workbench-accent); }
article,.actions {display:flex; align-items:center; gap:12px; flex-wrap:wrap;}
article {justify-content:space-between;}
article { border-top: 1px solid #e4e9f0; padding: 22px 0; }
h2 { margin:0; line-height:1.4; }
h2 { font-size: 17px; }
p { font-size: 14px; line-height: 1.7; color: #52627a; margin: 6px 0; }
form, .empty { border-radius: 12px; background: #f5f8fc; padding: 20px; margin-bottom: 24px; }
form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
select, input[type=search] { width: 100%; background: white; color: inherit; border: 1px solid #abb8ca; padding: 10px; border-radius: 6px; }
[role=alert] { color: #a12b2b; }
.actions .el-button { margin: 0; }
</style>
