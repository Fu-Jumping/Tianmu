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
      <span v-else>每 15 分钟检查，离线时继续，每天最多 6 次模型调用。</span>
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
.schedule { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-top:12px; font-size:14px; }
.schedule span { color:#52627a; }
label { cursor:pointer; }
input { vertical-align:middle; }
</style>
