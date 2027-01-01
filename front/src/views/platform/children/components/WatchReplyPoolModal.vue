<script setup>
/* global defineProps, defineEmits, defineExpose */
import { computed, nextTick, ref, watch } from "vue";
import {
  collapseWatchSpaces,
  findUnsafeDraftMatch,
  hasControlChars,
  hasLoneSurrogate,
} from "@/api/commentWatch";

const props = defineProps({
  open: { type: Boolean, default: false },
  initialPool: { type: Array, default: () => [] },
  defaultReplyPool: { type: Array, default: () => [] },
  detectConflict: { type: Function, required: true },
});

const emit = defineEmits(["close", "save"]);

const cardRef = ref(null);
const closeBtnRef = ref(null);
const poolInputMap = new Map();
const poolDraft = ref([]);
const poolModalError = ref("");
let poolRowSeq = 0;
let backdropPointerInside = false;

const rowConflicts = computed(() =>
  poolDraft.value.map((row) => props.detectConflict(row.text))
);

function setPoolInputRef(rowId, el) {
  if (el) {
    poolInputMap.set(rowId, el);
  } else {
    poolInputMap.delete(rowId);
  }
}

watch(
  () => props.open,
  async (isOpen) => {
    if (!isOpen) {
      poolModalError.value = "";
      poolInputMap.clear();
      backdropPointerInside = false;
      return;
    }
    const sourcePool =
      props.initialPool.length > 0 ? props.initialPool : props.defaultReplyPool;
    poolDraft.value = sourcePool.map((text) => ({ id: ++poolRowSeq, text: String(text || "") }));
    poolModalError.value = "";
    await nextTick();
    closeBtnRef.value?.focus?.();
  },
  { immediate: true }
);

function onOverlayPointerDown(event) {
  backdropPointerInside = event.target !== event.currentTarget;
}

function onOverlayClick(event) {
  const startedInside = backdropPointerInside;
  backdropPointerInside = false;
  if (!startedInside && event.target === event.currentTarget) {
    emit("close");
  }
}

function addPoolPhrase() {
  if (poolDraft.value.length >= 8) return;
  const existing = new Set(poolDraft.value.map((r) => collapseWatchSpaces(r.text)));
  const candidate =
    props.defaultReplyPool.find((p) => !existing.has(collapseWatchSpaces(p))) ?? "";
  const newId = ++poolRowSeq;
  poolDraft.value.push({ id: newId, text: candidate });
  poolModalError.value = "";
  if (poolDraft.value.length >= 8) {
    nextTick(() => {
      poolInputMap.get(newId)?.focus?.();
    });
  }
}

function removePoolPhrase(index) {
  if (poolDraft.value.length <= 3) return;
  poolDraft.value.splice(index, 1);
  poolModalError.value = "";
  nextTick(() => {
    const targetIdx = Math.min(index, poolDraft.value.length - 1);
    if (poolDraft.value.length > 3) {
      const delBtns = cardRef.value?.querySelectorAll?.(".phrase-delete-btn") || [];
      if (delBtns[targetIdx]) {
        delBtns[targetIdx].focus?.();
        return;
      }
    }
    const targetRow = poolDraft.value[targetIdx];
    const targetInput = targetRow ? poolInputMap.get(targetRow.id) : null;
    if (targetInput) {
      targetInput.focus?.();
      return;
    }
    closeBtnRef.value?.focus?.();
  });
}

function savePhrasePoolModal() {
  const seen = new Set();
  const cleaned = [];
  for (let i = 0; i < poolDraft.value.length; i += 1) {
    const rawText = String(poolDraft.value[i]?.text || "");
    if (hasControlChars(rawText) || hasLoneSurrogate(rawText)) {
      poolModalError.value = `第 ${i + 1} 句包含控制字符或非法字符，请清理后再保存`;
      return;
    }
    const normalized = collapseWatchSpaces(rawText);
    if (!normalized) {
      poolModalError.value = `第 ${i + 1} 句不能为空，请填写或删除空白行`;
      return;
    }
    if (normalized.length > 50) {
      poolModalError.value = "每条短语最多 50 个字";
      return;
    }
    if (seen.has(normalized)) {
      poolModalError.value = `第 ${i + 1} 句与前面短语重复，请保持 3～8 句互不重复`;
      return;
    }
    seen.add(normalized);
    cleaned.push(normalized);
  }
  if (cleaned.length < 3 || cleaned.length > 8) {
    poolModalError.value = "短语池需保留 3～8 条不重复的非空短语";
    return;
  }
  for (let i = 0; i < cleaned.length; i += 1) {
    const conflict = props.detectConflict(cleaned[i]);
    if (conflict) {
      const msg = String(conflict.message || "").replace(/，请修改或删去$/, "");
      poolModalError.value = `第 ${i + 1} 句${msg}，请修改后再保存`;
      return;
    }
    if (findUnsafeDraftMatch(cleaned[i])) {
      poolModalError.value = `第 ${i + 1} 句包含网址、联系方式或越权承诺，请修改后再保存`;
      return;
    }
  }
  emit("save", cleaned);
}

defineExpose({
  cardRef,
});
</script>

<template>
  <div
    v-if="open"
    class="modal-overlay"
    role="dialog"
    aria-modal="true"
    aria-labelledby="pool-modal-title"
    @pointerdown="onOverlayPointerDown"
    @click="onOverlayClick"
  >
    <div ref="cardRef" class="dialog-card wide" tabindex="-1">
      <div class="dialog-head">
        <div>
          <h2 id="pool-modal-title" class="dialog-title">
            回复短语池编辑（{{ poolDraft.length }} / 8 句）
          </h2>
          <div class="dialog-sub">
            需保留 3～8 句（每句 ≤50 字），将自动校验禁答词与外链/联系方式
          </div>
        </div>
        <button
          ref="closeBtnRef"
          type="button"
          class="btn btn-icon"
          aria-label="关闭短语池编辑窗口"
          title="关闭"
          @click="emit('close')"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div class="dialog-body">
        <div class="phrase-edit-list">
          <div v-for="(row, idx) in poolDraft" :key="row.id" class="phrase-edit-row">
            <span class="phrase-idx" aria-hidden="true">{{ idx + 1 }}.</span>
            <div class="phrase-input-box">
              <div
                class="field-input-well"
                :class="{ 'has-conflict': Boolean(rowConflicts[idx]) }"
              >
                <input
                  :ref="(el) => setPoolInputRef(row.id, el)"
                  v-model="row.text"
                  class="well-text-input"
                  maxlength="50"
                  :aria-label="`回复短语第 ${idx + 1} 句`"
                  :aria-invalid="rowConflicts[idx] ? 'true' : undefined"
                  :aria-describedby="rowConflicts[idx] ? `pool-conflict-${row.id}` : undefined"
                  placeholder="输入回复短语（≤50字）…"
                  @input="poolModalError = ''"
                />
                <span class="input-count-inline" aria-hidden="true">{{ String(row.text || "").length }}/50</span>
              </div>
              <div
                v-if="rowConflicts[idx]"
                :id="`pool-conflict-${row.id}`"
                class="phrase-conflict-tip"
              >
                {{ rowConflicts[idx].message }}
              </div>
            </div>
            <button
              type="button"
              class="btn btn-icon phrase-delete-btn"
              :disabled="poolDraft.length <= 3"
              :aria-label="`删除第 ${idx + 1} 句`"
              :title="poolDraft.length <= 3 ? '至少保留 3 句' : '删除该句'"
              @click="removePoolPhrase(idx)"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0-1 14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2L4 6h16Z" />
              </svg>
            </button>
          </div>
        </div>

        <div v-if="poolModalError" class="field-error-text" role="alert">
          {{ poolModalError }}
        </div>
      </div>

      <div class="dialog-footer space-between">
        <button
          type="button"
          class="btn btn-sm"
          :disabled="poolDraft.length >= 8"
          @click="addPoolPhrase"
        >
          + 添加短语
        </button>
        <div class="dialog-footer-actions">
          <button type="button" class="btn" @click="emit('close')">取消</button>
          <button type="button" class="btn btn-primary" @click="savePhrasePoolModal">
            保存短语池
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.46);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1200;
  padding: 16px;
  overscroll-behavior: contain;
}
.dialog-card {
  width: 100%;
  max-width: 500px;
  max-height: calc(100dvh - 32px);
  display: flex;
  flex-direction: column;
  background: #ffffff;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  box-shadow: 0 20px 50px rgba(15, 23, 42, 0.22);
  overflow: hidden;
}
.dialog-card.wide { max-width: 600px; }
.dialog-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px 12px;
  border-bottom: 1px solid #eef2f6;
}
.dialog-head > div { min-width: 0; }
.dialog-title { margin: 0; font-size: 16px; font-weight: 700; color: var(--text-main); }
.dialog-sub { margin-top: 2px; font-size: 12px; color: var(--text-muted); overflow-wrap: anywhere; }
.dialog-body {
  flex: 1;
  min-height: 0;
  padding: 14px 20px;
  overflow-y: auto;
  overscroll-behavior: contain;
  font-size: 13px;
  line-height: 1.55;
}
.dialog-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 10px;
  padding: 12px 20px 16px;
  border-top: 1px solid #eef2f6;
  background: #fafbfd;
}
.dialog-footer.space-between { justify-content: space-between; }
.dialog-footer-actions { display: flex; align-items: center; gap: 8px; }
.phrase-edit-list { display: flex; flex-direction: column; gap: 9px; }
.phrase-edit-row { display: flex; align-items: flex-start; gap: 8px; }
.phrase-edit-row > .btn-icon { width: 34px; height: 34px; min-width: 34px; min-height: 34px; }
.phrase-idx {
  width: 22px;
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  flex-shrink: 0;
}
.phrase-input-box { flex: 1; min-width: 0; }
.field-input-well {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 11px;
  height: 34px;
  background: #f0f3f8;
  border: 1px solid transparent;
  border-radius: 7px;
  box-sizing: border-box;
}
.field-input-well:hover:not(:focus-within) { background: #e9eef6; }
.field-input-well:focus-within {
  background: #ffffff;
  border-color: var(--brand);
  box-shadow: 0 0 0 3px rgba(180, 85, 56, 0.12);
}
.field-input-well.has-conflict {
  background: #fef2f2;
  border-color: #f87171;
}
.well-text-input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-main);
  padding: 0;
}
.field-input-well:has(:focus-visible) {
  outline: 2px solid rgba(180, 85, 56, 0.35);
  outline-offset: 1px;
}
.well-text-input:focus { outline: none; }
#app .modal-overlay .well-text-input:focus-visible { outline: none; }
.input-count-inline {
  font-size: 11px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}
.phrase-conflict-tip { margin-top: 4px; font-size: 11.5px; color: var(--red); font-weight: 500; }
.field-error-text { font-size: 12px; color: var(--red); margin-top: 6px; }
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
  box-sizing: border-box;
}
.btn:hover:not(:disabled) { background: #f5f7fa; border-color: #b7c0cf; }
.btn:disabled { opacity: 0.45; cursor: not-allowed; }
.btn-sm { min-height: 28px; padding: 4px 10px; font-size: 12px; }
.btn-icon { width: 30px; height: 30px; min-width: 30px; min-height: 30px; padding: 0; }
.btn-primary { background: var(--brand); border-color: var(--brand); color: #ffffff; }
.btn-primary:hover:not(:disabled) { background: var(--brand-hover); border-color: var(--brand-hover); }
</style>
