<template>
  <div v-if="state !== 'DISABLED'" class="schedule">
    <template v-if="error">
      <span role="alert">自动检查状态未确认</span>
      <el-button text :disabled="busy" @click="sync()">刷新</el-button>
    </template>
    <template v-else-if="state">
      <label>
        <input type="checkbox" :checked="enabled" :disabled="busy"
          @change="change" /> 自动检查
      </label>
      <span v-if="state === 'SUSPENDED'">服务暂停，恢复后将继续。可取消勾选。</span>
      <span v-else-if="state === 'PAUSED'">连续失败，已暂停。勾选可重试。</span>
      <span v-else>每 15 分钟查看一次，离线时也会继续。</span>
    </template>
    <span v-else>正在读取自动检查状态…</span>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { companionSchedule } from '@/api/agent'
const props = defineProps({ goal: { type: Object, required: true } })
const busy = ref(false), error = ref(false), state = ref('')
const enabled = computed(() => ['ACTIVE','SUSPENDED'].includes(state.value))
const abort = new AbortController()
async function sync(value) {
  if (busy.value) return
  busy.value = true
  try {
    const result = await companionSchedule(props.goal, abort.signal, value)
    state.value = result.state
    error.value = false
  } catch { error.value = true }
  finally { busy.value = false }
}
function change(event) {
  const next = event.target.checked
  event.target.checked = enabled.value
  sync(next)
}
onMounted(() => sync())
onBeforeUnmount(() => abort.abort())
</script>

<style scoped>
.schedule {display:grid;gap:6px;margin-top:18px;background:var(--workbench-soft);padding:15px 18px;border-radius:15px;font-size:16px;}
.schedule span {color:var(--workbench-muted);}
label {display:flex;align-items:center;justify-content:space-between;cursor:pointer;font-weight:600;}
input {order:1;appearance:none;width:42px;height:24px;padding:3px;border-radius:20px;background:#81858b;cursor:pointer;margin:0;}
input::before {content:"";display:block;width:18px;height:18px;border-radius:50%;background:white;}
input:checked {background:#0089cc;}
input:checked::before {transform:translateX(18px);}
input:disabled {opacity:.5;cursor:wait;}
input:focus-visible {outline:2px solid #075fc0;outline-offset:3px;}
@media(forced-colors:active){input {appearance:auto;}input::before {display:none;}}
</style>
