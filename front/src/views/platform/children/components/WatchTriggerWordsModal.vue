<script setup>
/* global defineProps, defineEmits, defineExpose */
import { computed, nextTick, reactive, ref, watch } from "vue";
import {
  codePointLength,
  hasControlChars,
  hasInvisibleChars,
  hasLoneSurrogate,
  isImeComposing,
  isUnsafeCustomTriggerWord,
} from "@/api/commentWatch";

const props = defineProps({
  open: { type: Boolean, default: false },
  builtinPraiseWords: { type: Array, default: () => [] },
  initialDisabledWords: { type: Array, default: () => [] },
  initialCustomWords: { type: Array, default: () => [] },
});

const emit = defineEmits(["close", "save"]);

const RISKY_IRONIC_WORDS = new Set(["绝了", "牛"]);
const BLOCKED_IRONIC_WORDS = new Set(["呵呵", "真行", "服了"]);
const INVALID_TRIGGER_CHAR_PATTERN = /[\s\p{Z}\p{P}\p{S}]/u;

const cardRef = ref(null);
const closeBtnRef = ref(null);
const wlInputRef = ref(null);
const wlDraftDisabled = reactive(new Set());
const wlDraftCustom = ref([]);
const wlInput = ref("");
const wlError = ref("");
const wlPendingRiskWord = ref("");
let backdropPointerInside = false;

const modalEnabledBuiltinCount = computed(
  () => props.builtinPraiseWords.filter((w) => !wlDraftDisabled.has(w)).length
);

const modalTotalActiveWords = computed(
  () => modalEnabledBuiltinCount.value + wlDraftCustom.value.length
);

watch(
  () => props.open,
  async (isOpen) => {
    if (!isOpen) {
      wlPendingRiskWord.value = "";
      wlError.value = "";
      backdropPointerInside = false;
      return;
    }
    wlDraftDisabled.clear();
    for (const w of props.initialDisabledWords || []) {
      wlDraftDisabled.add(w);
    }
    wlDraftCustom.value = [...(props.initialCustomWords || [])];
    wlInput.value = "";
    wlError.value = "";
    wlPendingRiskWord.value = "";
    await nextTick();
    if (wlInputRef.value && typeof wlInputRef.value.focus === "function") {
      wlInputRef.value.focus();
    } else {
      closeBtnRef.value?.focus?.();
    }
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

function toggleBuiltinWord(word) {
  if (wlDraftDisabled.has(word)) {
    wlDraftDisabled.delete(word);
  } else {
    wlDraftDisabled.add(word);
  }
}

function removeCustomTriggerWord(index) {
  wlDraftCustom.value.splice(index, 1);
  nextTick(() => {
    const btns = cardRef.value?.querySelectorAll?.(".token-remove") || [];
    if (btns.length > 0) {
      btns[Math.min(index, btns.length - 1)]?.focus?.();
    } else {
      wlInputRef.value?.focus?.();
    }
  });
}

function addCustomTriggerWord() {
  const raw = wlInput.value.trim();
  wlError.value = "";
  wlPendingRiskWord.value = "";
  if (!raw) {
    wlError.value = "请输入触发词";
    return;
  }
  if (
    hasControlChars(wlInput.value) ||
    hasInvisibleChars(wlInput.value) ||
    hasLoneSurrogate(wlInput.value)
  ) {
    wlError.value = "触发词严禁包含空格、标点、符号或不可见字符";
    return;
  }
  if (codePointLength(raw) > 8) {
    wlError.value = "自定义触发词最多 8 个字";
    return;
  }
  if (INVALID_TRIGGER_CHAR_PATTERN.test(wlInput.value)) {
    wlError.value = "触发词严禁包含空格、标点或问号";
    return;
  }
  if (
    wlDraftCustom.value.some((w) => w.toLowerCase() === raw.toLowerCase()) ||
    props.builtinPraiseWords.some((w) => w.toLowerCase() === raw.toLowerCase())
  ) {
    wlError.value = "词库中已存在该触发词";
    return;
  }
  if (wlDraftCustom.value.length >= 15) {
    wlError.value = "自定义触发词已达 15 词上限";
    return;
  }
  if (BLOCKED_IRONIC_WORDS.has(raw)) {
    wlError.value = `「${raw}」属于常见反讽或负面词，系统安全锁禁止将其设为夸赞触发词`;
    return;
  }
  if (isUnsafeCustomTriggerWord(raw)) {
    wlError.value = "自定义触发词不能包含负面、提问、投诉或风险引导词";
    return;
  }
  if (RISKY_IRONIC_WORDS.has(raw)) {
    wlPendingRiskWord.value = raw;
    return;
  }
  wlDraftCustom.value.push(raw);
  wlInput.value = "";
}

function onTriggerInputEnter(event) {
  if (isImeComposing(event)) return;
  event.preventDefault();
  addCustomTriggerWord();
}

function cancelPendingRisk() {
  wlPendingRiskWord.value = "";
  wlInput.value = "";
  nextTick(() => {
    wlInputRef.value?.focus?.();
  });
}

function confirmRiskyTriggerWord() {
  const word = wlPendingRiskWord.value;
  if (word && !wlDraftCustom.value.includes(word) && wlDraftCustom.value.length < 15) {
    wlDraftCustom.value.push(word);
  }
  wlPendingRiskWord.value = "";
  wlInput.value = "";
  nextTick(() => {
    wlInputRef.value?.focus?.();
  });
}

function handleSave() {
  emit("save", {
    disabledWords: Array.from(wlDraftDisabled),
    customWords: [...wlDraftCustom.value],
  });
}

defineExpose({
  cardRef,
  hasPendingRisk: () => Boolean(wlPendingRiskWord.value),
  cancelPendingRisk,
});
</script>

<template>
  <div
    v-if="open"
    class="modal-overlay"
    role="dialog"
    aria-modal="true"
    aria-labelledby="wl-modal-title"
    @pointerdown="onOverlayPointerDown"
    @click="onOverlayClick"
  >
    <div ref="cardRef" class="dialog-card wide" tabindex="-1">
      <div class="dialog-head">
        <div>
          <h2 id="wl-modal-title" class="dialog-title">
            触发词库管理（共启用 {{ modalTotalActiveWords }} 词）
          </h2>
          <div class="dialog-sub">
            评论去除空格、标点与表情后与词条完全一致时触发；点击内置词可停用或恢复
          </div>
        </div>
        <button
          ref="closeBtnRef"
          type="button"
          class="btn btn-icon"
          aria-label="关闭触发词库窗口"
          title="关闭"
          @click="emit('close')"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div class="dialog-body">
        <div class="modal-section-label">
          内置白名单安全词（{{ modalEnabledBuiltinCount }} / {{ builtinPraiseWords.length }} 启用）
        </div>
        <div class="wl-grid">
          <button
            v-for="word in builtinPraiseWords"
            :key="word"
            type="button"
            class="wl-chip"
            :class="{ disabled: wlDraftDisabled.has(word) }"
            :aria-pressed="!wlDraftDisabled.has(word)"
            @click="toggleBuiltinWord(word)"
          >
            {{ word }}
          </button>
        </div>

        <div class="modal-section-label modal-section-spaced">
          自定义触发词（{{ wlDraftCustom.length }} / 15）
        </div>
        <div v-if="wlDraftCustom.length > 0" class="wl-grid">
          <span
            v-for="(cw, idx) in wlDraftCustom"
            :key="`${cw}-${idx}`"
            class="token-chip"
          >
            <span>{{ cw }}</span>
            <button
              type="button"
              class="token-remove"
              :aria-label="`移除自定义触发词 ${cw}`"
              title="移除"
              @click="removeCustomTriggerWord(idx)"
            >
              ×
            </button>
          </span>
        </div>

        <div class="wl-custom-row">
          <input
            ref="wlInputRef"
            v-model="wlInput"
            class="input-box wl-custom-input"
            maxlength="8"
            aria-label="输入自定义触发词"
            :aria-invalid="wlError ? 'true' : undefined"
            :aria-describedby="wlError ? 'ws-wl-error' : undefined"
            placeholder="输入自定义词（例如：太棒了）…"
            @input="wlError = ''; wlPendingRiskWord = ''"
            @keydown.enter="onTriggerInputEnter"
          />
          <button
            type="button"
            class="btn btn-soft-brand btn-sm"
            @click="addCustomTriggerWord"
          >
            添加词条
          </button>
        </div>

        <div v-if="wlError" id="ws-wl-error" class="field-error-text" role="alert">
          {{ wlError }}
        </div>

        <div v-if="wlPendingRiskWord" class="risk-word-confirm" role="alert">
          <div class="risk-word-text">
            <strong>高风险提醒：</strong>「{{ wlPendingRiskWord }}」常被用于反讽语境。即便确认添加反讽高频短词，后端安全锁遇到混合批评、否定或疑问语境时仍会保底交人工，不强行跳过安全防线。
          </div>
          <div class="risk-word-actions">
            <button type="button" class="btn btn-sm" @click="cancelPendingRisk">
              放弃
            </button>
            <button type="button" class="btn btn-danger-outline btn-sm" @click="confirmRiskyTriggerWord">
              仍要添加
            </button>
          </div>
        </div>
      </div>

      <div class="dialog-footer space-between">
        <span class="dialog-footer-hint">仅在「自动忽略 ¥0」或「短语池拟稿 ¥0」档位生效</span>
        <div class="dialog-footer-actions">
          <button type="button" class="btn" @click="emit('close')">取消</button>
          <button type="button" class="btn btn-primary" @click="handleSave">
            保存词库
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
.dialog-footer-hint { font-size: 12px; color: var(--text-muted); }
.dialog-footer-actions { display: flex; align-items: center; gap: 8px; }
.modal-section-label { font-size: 12px; font-weight: 600; color: var(--text-sub); }
.modal-section-spaced { margin-top: 16px; }
.wl-grid { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.wl-chip {
  display: inline-flex;
  align-items: center;
  min-height: 26px;
  padding: 4px 10px;
  border-radius: 999px;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  border: 1px solid #bbf7d0;
  background: #f0fdf4;
  color: #166534;
}
.wl-chip:hover { border-color: #86efac; }
.wl-chip.disabled {
  border-color: #dde3ec;
  background: #f1f5f9;
  color: #5c6472;
  text-decoration: line-through;
}
.token-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 5px 2px 9px;
  border-radius: 999px;
  background: #ffffff;
  border: 1px solid rgba(15, 23, 42, 0.1);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
  font-size: 12px;
  color: var(--text-main);
}
.token-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  min-width: 24px;
  min-height: 24px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid transparent;
  background: #eef1f6;
  color: var(--text-sub);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}
.token-remove:hover:not(:disabled) {
  background: #e2e6ef;
  border-color: #cbd5e1;
  color: var(--text-main);
}
.wl-custom-row { display: flex; gap: 8px; align-items: center; margin-top: 10px; }
.input-box {
  border: 1px solid var(--border-strong);
  border-radius: 7px;
  padding: 7px 11px;
  font: inherit;
  font-size: 13px;
  background: #ffffff;
  color: var(--text-main);
  box-sizing: border-box;
}
.input-box:focus { border-color: var(--brand); outline: 2px solid rgba(180, 85, 56, 0.25); outline-offset: 0; }
.wl-custom-input { flex: 1; min-width: 0; }
.field-error-text { font-size: 12px; color: var(--red); margin-top: 6px; }
.risk-word-confirm {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  background: #fef2f2;
  border: 1.5px solid #f87171;
  font-size: 12.5px;
  color: #991b1b;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.risk-word-text { line-height: 1.5; }
.risk-word-actions { display: flex; gap: 6px; flex-shrink: 0; }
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
.btn-soft-brand { background: var(--brand-soft); border-color: var(--brand-border); color: var(--brand-soft-text); }
.btn-soft-brand:hover:not(:disabled) { background: #fae6de; border-color: #e6b8a6; }
.btn-danger-outline { background: #ffffff; border-color: #f5a8a1; color: var(--red); }
.btn-danger-outline:hover:not(:disabled) { background: var(--red-soft); border-color: #ef867c; }
@media (max-width: 699px) {
  .risk-word-confirm { flex-direction: column; align-items: flex-start; }
}
</style>
