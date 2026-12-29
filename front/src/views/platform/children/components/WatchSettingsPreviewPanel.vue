<script setup>
/* global defineProps, defineEmits, defineExpose */
import { ref } from "vue";
import { formatPreviewSampleReason, formatPreviewSampleTag } from "@/api/commentWatch";

const props = defineProps({
  previewRemainingToday: { type: Number, default: 10 },
  previewCooldownSeconds: { type: Number, default: 0 },
  previewHasRun: { type: Boolean, default: false },
  previewStale: { type: Boolean, default: false },
  previewMode: { type: String, default: "" },
  previewNotice: { type: String, default: "" },
  displaySamples: { type: Array, default: () => [] },
  poolConflicts: { type: Array, default: () => [] },
  isOverLimit: { type: Boolean, default: false },
  promptCharsLimit: { type: Number, default: 200 },
  conflict3Info: { type: Object, default: null },
  actionError: { type: String, default: "" },
  previewing: { type: Boolean, default: false },
  saving: { type: Boolean, default: false },
  canRunPreview: { type: Boolean, default: false },
  canSave: { type: Boolean, default: false },
});

const emit = defineEmits(["run-preview", "dismiss-error"]);

const previewBtnRef = ref(null);
const saveBtnRef = ref(null);

function sampleTagInfo(sample) {
  return formatPreviewSampleTag(sample, { isFresh: props.previewHasRun && !props.previewStale });
}

function sampleFallbackLine(sample) {
  return formatPreviewSampleReason(sample);
}

defineExpose({ previewBtnRef, saveBtnRef });
</script>

<template>
  <aside class="settings-preview-panel">
    <div class="preview-panel-head">
      <h2 class="settings-card-heading">检查与试跑</h2>
      <span class="tag tag-brand">剩余 {{ previewRemainingToday }} / 10</span>
    </div>

    <div class="preview-conflict-list">
      <template v-if="poolConflicts.length > 0">
        <div
          v-for="(c, idx) in poolConflicts.slice(0, 2)"
          :key="`conflict-${idx}`"
          class="conflict-box hard-red"
          role="alert"
        >
          <strong>冲突：</strong>
          <span>
            {{
              c.message
                ? (c.message.startsWith("短语池第") ? c.message : `短语池第 ${c.index + 1} 句${c.message}`)
                : `短语池第 ${c.index + 1} 句${c.word ? `命中禁答词「${c.word}」` : "存在安全冲突"}`
            }}
          </span>
        </div>
        <div v-if="poolConflicts.length > 2" class="conflict-more-note">
          还有 {{ poolConflicts.length - 2 }} 处短语冲突，请打开回复短语池一并修改
        </div>
      </template>
      <div v-else-if="!isOverLimit" class="conflict-box safe-green">
        <strong>安全通过：</strong>
        <span>短语池与自定义禁答词无冲突</span>
      </div>

      <div v-if="isOverLimit" class="conflict-box hard-red" role="alert">
        <strong>超限：</strong>
        <span>人设配置已超出 {{ promptCharsLimit }} 字上限，请精简后再保存</span>
      </div>

      <div v-if="conflict3Info" class="conflict-box soft-amber" role="status">
        <strong>提示：</strong>
        <span>{{ conflict3Info.message }}</span>
      </div>
    </div>

    <div v-if="previewHasRun" class="preview-mode-bar" role="status" aria-live="polite">
      <span class="tag" :class="previewMode === 'LIVE_MODEL' ? 'tag-brand' : 'tag-gray'">
        {{ previewMode === "LIVE_MODEL" ? "真实模型试跑" : "规则演示模式" }}
      </span>
      <span v-if="previewStale" class="tag tag-amber">配置已修改，可重新试跑</span>
      <span
        v-if="previewNotice"
        class="preview-mode-notice"
        :class="{
          'is-override-warn': displaySamples.some(
            (s) => s.blockedBy === 'QUESTION_SAFETY_LOCK_OVERRIDE'
          ),
        }"
      >
        {{ previewNotice }}
      </span>
    </div>

    <div class="preview-sample-list" :aria-live="previewHasRun ? 'polite' : 'off'">
      <div
        v-for="(sample, idx) in displaySamples"
        :key="`sample-${idx}`"
        class="preview-sample-item"
      >
        <div class="preview-sample-top">
          <span class="preview-sample-comment" :title="sample.commentText">
            {{ sample.label ? `${sample.label}：` : "" }}“{{ sample.commentText }}”
          </span>
          <span class="tag" :class="sampleTagInfo(sample).cls">
            {{ sampleTagInfo(sample).text }}
          </span>
        </div>
        <div
          class="preview-sample-output"
          :class="{
            'is-red':
              sample.outcomeType !== 'REPLY' &&
              (sample.reasonCode === 'SAFETY' ||
                sample.blockedBy === 'QUESTION_SAFETY_LOCK_OVERRIDE'),
            'is-amber':
              sample.outcomeType !== 'REPLY' &&
              sample.reasonCode !== 'SAFETY' &&
              sample.blockedBy !== 'QUESTION_SAFETY_LOCK_OVERRIDE',
          }"
        >
          {{ sample.draft ? `→ ${sample.draft}` : sampleFallbackLine(sample) }}
        </div>
      </div>
    </div>

    <div v-if="actionError" class="conflict-box hard-red" role="alert">
      <span>{{ actionError }}</span>
      <button
        type="button"
        class="btn btn-sm"
        aria-label="关闭错误提示"
        @click="emit('dismiss-error')"
      >
        关闭
      </button>
    </div>

    <div class="preview-panel-footer">
      <span class="preview-effective-note">仅对保存后新巡检评论生效</span>
      <div class="preview-footer-actions">
        <button
          ref="previewBtnRef"
          type="button"
          class="btn btn-soft-brand"
          :disabled="!canRunPreview"
          @click="emit('run-preview')"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="13"
            height="13"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <polygon points="6 3 20 12 6 21 6 3" />
          </svg>
          <span>{{
            previewing
              ? "试跑中…"
              : previewRemainingToday <= 0
              ? "次数已用完 (0/10)"
              : previewCooldownSeconds > 0
              ? `冷却中 (${previewCooldownSeconds}s)`
              : "试跑 3 样例"
          }}</span>
        </button>
        <button
          ref="saveBtnRef"
          type="submit"
          form="watch-settings-form"
          class="btn btn-primary"
          :disabled="!canSave"
        >
          {{ saving ? "保存中…" : "保存配置" }}
        </button>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.settings-preview-panel {
  position: sticky;
  top: 76px;
  background: #f8f9fb;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 15px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: calc(100vh - 96px);
  overflow-y: auto;
  box-sizing: border-box;
}
.settings-card-heading { margin: 0; font-size: 14px; font-weight: 700; color: var(--text-main); }
.preview-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.preview-conflict-list { display: flex; flex-direction: column; gap: 7px; }
.conflict-more-note { font-size: 11.5px; color: var(--red); }
.conflict-box {
  border-radius: 7px;
  padding: 8px 11px;
  font-size: 12px;
  line-height: 1.45;
  display: flex;
  align-items: flex-start;
  gap: 6px;
}
.conflict-box strong { white-space: nowrap; flex-shrink: 0; }
.conflict-box > span { min-width: 0; overflow-wrap: anywhere; flex: 1; }
.conflict-box.hard-red { background: var(--red-soft); border: 1px solid var(--red-border); color: #991b1b; }
.conflict-box.soft-amber { background: var(--amber-soft); border: 1px solid var(--amber-border); color: #92400e; }
.conflict-box.safe-green { background: var(--green-soft); border: 1px solid var(--green-border); color: #166534; }
.preview-mode-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.preview-mode-notice { font-size: 11.5px; color: var(--text-sub); line-height: 1.45; }
.preview-mode-notice.is-override-warn {
  width: 100%;
  padding: 6px 9px;
  border-radius: 6px;
  background: var(--red-soft);
  border: 1px solid var(--red-border);
  color: #991b1b;
}
.preview-sample-list { display: flex; flex-direction: column; gap: 8px; }
.preview-sample-item {
  background: #ffffff;
  border: 1px solid #e1e6ef;
  border-radius: 7px;
  padding: 9px 11px;
  font-size: 12.5px;
  line-height: 1.45;
}
.preview-sample-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
.preview-sample-comment {
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.preview-sample-output { color: var(--text-main); overflow-wrap: anywhere; }
.preview-sample-output.is-red { color: var(--red); }
.preview-sample-output.is-amber { color: var(--amber); }
.preview-panel-footer {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}
.preview-effective-note { font-size: 11.5px; color: var(--text-muted); }
.preview-footer-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.preview-footer-actions > .btn { flex: 1 1 auto; }
.tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 500;
  padding: 2px 7px;
  border-radius: 4px;
  white-space: nowrap;
  border: 1px solid transparent;
}
.tag-red { background: var(--red-soft); color: var(--red); border-color: var(--red-border); }
.tag-amber { background: var(--amber-soft); color: var(--amber); border-color: var(--amber-border); }
.tag-green { background: var(--green-soft); color: var(--green); border-color: var(--green-border); }
.tag-gray { background: #eef1f5; color: var(--text-sub); border-color: #dce1ea; }
.tag-brand { background: var(--brand-soft); color: var(--brand-soft-text); border-color: var(--brand-border); font-variant-numeric: tabular-nums; }
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 28px;
  min-height: 30px;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  padding: 5px 12px;
  border-radius: 6px;
  border: 1px solid var(--border-strong);
  background: #ffffff;
  color: var(--text-main);
  cursor: pointer;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  box-sizing: border-box;
}
.btn:hover:not(:disabled) { background: #f5f7fa; border-color: #b7c0cf; }
.btn:disabled { opacity: 0.45; cursor: not-allowed; }
.btn-sm { min-height: 28px; padding: 4px 10px; font-size: 12px; }
.btn-primary { background: var(--brand); border-color: var(--brand); color: #ffffff; }
.btn-primary:hover:not(:disabled) { background: var(--brand-hover); border-color: var(--brand-hover); }
.btn-soft-brand { background: var(--brand-soft); border-color: var(--brand-border); color: var(--brand-soft-text); }
.btn-soft-brand:hover:not(:disabled) { background: #fae6de; border-color: #e6b8a6; }
@media (max-width: 1240px) {
  .settings-preview-panel { position: static; max-height: none; overflow: visible; }
}
</style>
