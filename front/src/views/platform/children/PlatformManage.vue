<script setup>
/* global defineProps */
import { nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { useRouter } from "vue-router";
import {
  VideoCamera,
  ChatDotRound,
  EditPen,
  Delete,
  ArrowLeft,
  ArrowRight,
  Plus,
  VideoPlay,
  Clock,
} from "@element-plus/icons-vue";
import { ElMessage, ElMessageBox } from "element-plus";
import request from "@/lib/request";
import { useUserStore } from "@/store/user";
import { mediaUrl } from "@/lib/media";
import {
  extractRequestError,
  fetchCommentWatchPendingImpact,
  fetchCommentWatchVideos,
  formatRemainingHours,
  isAbortError,
  isImeComposing,
  lockBodyScroll,
  notifyCommentWatchUpdated,
  setVideoCommentWatchEnabled,
  subscribeCommentWatchUpdates,
  trapDialogTabKey,
  unlockBodyScroll,
} from "@/api/commentWatch";

const props = defineProps({ kind: { type: String, default: "videos" } });
const router = useRouter();
const users = useUserStore();

const items = ref([]);
const page = ref(1);
const hasMore = ref(false);
const busy = ref(false);
const error = ref("");
const watchAvailable = ref(true);
const editing = ref(null);
const statusFilter = ref("all");
const impactWarning = ref(null);
const impactSubmitting = ref(false);
const impactError = ref("");
const manageHeadingRef = ref(null);
const impactBoxRef = ref(null);
const impactSafeBtnRef = ref(null);
const brokenCovers = reactive({});
let impactTriggerEl = null;
let impactBackdropPointerInside = false;
let bodyScrollLocked = false;

const VIDEO_STATUS_TABS = [
  { id: "all", label: "全部", param: undefined },
  { id: "published", label: "已发布", param: 2 },
  { id: "reviewing", label: "审核中", param: 1 },
  { id: "offline", label: "已下架", param: 0 },
];

let controller;
let generation = 0;
let scopeGeneration = 0;
const confirming = ref(false);
let activeConfirmBox = null;
let unsubscribeWatch = null;
let selfEmittingWatchUpdate = false;

function emitWatchUpdate() {
  selfEmittingWatchUpdate = true;
  try {
    notifyCommentWatchUpdated();
  } finally {
    selfEmittingWatchUpdate = false;
  }
}

const statusText = (value) =>
  ({ 0: "已下架", 1: "审核中", 2: "已发布" }[value] || "状态未知");

function activeStatusParam() {
  const found = VIDEO_STATUS_TABS.find((tab) => tab.id === statusFilter.value);
  return found ? found.param : undefined;
}

function markCoverBroken(url) {
  if (url) brokenCovers[url] = true;
}

function badgeCountText(count) {
  const num = Number(count) || 0;
  return num > 99 ? "99+" : String(num);
}

function syncImpactScrollLock(open) {
  if (open && !bodyScrollLocked) {
    lockBodyScroll();
    bodyScrollLocked = true;
  } else if (!open && bodyScrollLocked) {
    unlockBodyScroll();
    bodyScrollLocked = false;
  }
}

async function load({ keepItems = false } = {}) {
  controller?.abort();
  controller = new AbortController();
  const version = ++generation;
  if (!keepItems) {
    items.value = [];
    editing.value = null;
    if (!impactSubmitting.value) {
      impactWarning.value = null;
      impactError.value = "";
    }
    error.value = "";
    busy.value = true;
  }
  if (!users.isLogin) {
    busy.value = false;
    return version;
  }
  try {
    const params =
      props.kind === "videos"
        ? {
            page: page.value,
            ...(activeStatusParam() !== undefined ? { status: activeStatusParam() } : {}),
          }
        : { page: page.value, source: props.kind };
    const mainReq = request({
      url: props.kind === "videos" ? "/creator/videos" : "/creator/feedback",
      params,
      signal: controller.signal,
      authUserId: users.user?.userId,
    });
    const overviewReq =
      props.kind === "videos"
        ? fetchCommentWatchVideos({
            signal: controller.signal,
            authUserId: users.user?.userId,
          }).catch(() => null)
        : Promise.resolve(null);
    const [result, overviewRes] = await Promise.all([mainReq, overviewReq]);
    if (version === generation) {
      error.value = "";
      items.value = Array.isArray(result?.data?.items) ? result.data.items : [];
      hasMore.value = Boolean(result?.data?.hasMore);
      if (props.kind === "videos" && overviewRes?.data && typeof overviewRes.data.available === "boolean") {
        watchAvailable.value = overviewRes.data.available;
      }
    }
  } catch (failure) {
    if (!isAbortError(failure) && version === generation && !keepItems) {
      error.value = extractRequestError(failure, "加载失败，请重试");
    }
  } finally {
    if (version === generation && !keepItems) busy.value = false;
  }
  return version;
}

function selectStatusTab(tabId) {
  if (busy.value || impactSubmitting.value || statusFilter.value === tabId) return;
  statusFilter.value = tabId;
  page.value = 1;
  load();
}

async function executeMutation(action, successText = "已保存") {
  const version = generation;
  if (!users.isLogin) return { ok: false, message: "登录状态已失效，请重新登录" };
  busy.value = true;
  try {
    await action(controller?.signal);
    if (version !== generation) return { ok: false, message: "" };
    ElMessage.success(successText);
    if (props.kind !== "DANMAKU") {
      emitWatchUpdate();
    }
    const loadVersion = await load();
    if (loadVersion === generation && !error.value && items.value.length === 0 && page.value > 1) {
      page.value -= 1;
      await load();
    }
    return { ok: true, message: "" };
  } catch (failure) {
    if (!isAbortError(failure) && version === generation) {
      const msg = extractRequestError(failure, "操作失败，请重试");
      ElMessage.error(msg);
      return { ok: false, message: msg };
    }
    return { ok: false, message: "" };
  } finally {
    if (version === generation) busy.value = false;
  }
}

async function mutateWithNormalConfirm(action, confirmation, successText = "已保存") {
  const scope = scopeGeneration;
  if (busy.value || impactSubmitting.value || confirming.value) return;
  if (confirmation) {
    confirming.value = true;
    const box = { settled: false };
    activeConfirmBox = box;
    try {
      await ElMessageBox.confirm(confirmation, "确认操作", {
        type: "warning",
        confirmButtonText: "确认",
        cancelButtonText: "取消",
      });
    } catch {
      return;
    } finally {
      box.settled = true;
      if (activeConfirmBox === box) activeConfirmBox = null;
      confirming.value = false;
    }
  }
  if (scope !== scopeGeneration || !users.isLogin) return;
  await executeMutation(action, successText);
}

async function guardVideoMutation({ videoId, title, mode, normalConfirmation, successText = "已保存", action }) {
  if (busy.value || impactSubmitting.value || confirming.value) return;
  const triggerSnapshot = typeof document !== "undefined" ? document.activeElement : null;
  const version = generation;
  busy.value = true;
  let activePendingCount = 0;
  try {
    const res = await fetchCommentWatchPendingImpact(videoId, {
      signal: controller?.signal,
      authUserId: users.user?.userId,
    });
    activePendingCount = Number(res?.data?.activePendingCount) || 0;
  } catch (failure) {
    if (!isAbortError(failure) && version === generation) {
      ElMessage.error(extractRequestError(failure, "校验评论值守待办失败，请重试"));
    }
    return;
  } finally {
    if (version === generation) {
      busy.value = false;
    }
  }
  if (version !== generation) return;

  if (activePendingCount > 0) {
    impactTriggerEl = triggerSnapshot;
    impactError.value = "";
    impactWarning.value = {
      videoId: String(videoId),
      title: title || "",
      mode,
      count: activePendingCount,
      successText,
      action,
    };
    await nextTick();
    impactSafeBtnRef.value?.focus?.();
    return;
  }

  await mutateWithNormalConfirm(action, normalConfirmation, successText);
}

function impactModalTitle(modal) {
  if (!modal) return "";
  if (modal.mode === "unpublish") {
    return `下架将作废 ${modal.count} 条未发值守待办`;
  }
  if (modal.mode === "delete") {
    return `删除将作废 ${modal.count} 条未发值守待办`;
  }
  return `修改将作废 ${modal.count} 条未发值守待办`;
}

function impactForceLabel(modal) {
  if (!modal) return "仍要执行";
  if (modal.mode === "unpublish") return "仍要下架";
  if (modal.mode === "delete") return "仍要删除";
  return "仍要保存";
}

function impactBodyDesc(modal) {
  if (!modal) return "";
  if (modal.mode === "unpublish") {
    return "下架已发布稿件后观众将无法观看";
  }
  if (modal.mode === "delete") {
    return "删除这份稿件后视频与评论关联记录将被移除";
  }
  return "修改已发布稿件后将重新进入审核";
}

function onEditDialogCloseAutoFocus() {
  if (impactWarning.value) {
    nextTick(() => {
      impactSafeBtnRef.value?.focus?.();
    });
  }
}

function closeImpactModal() {
  if (impactSubmitting.value) return;
  impactWarning.value = null;
  impactError.value = "";
  impactBackdropPointerInside = false;
  const target = impactTriggerEl;
  impactTriggerEl = null;
  if (!editing.value) {
    nextTick(() => {
      target?.focus?.();
    });
  }
}

function onImpactOverlayPointerDown(event) {
  impactBackdropPointerInside = event.target !== event.currentTarget;
}

function onImpactOverlayClick(event) {
  const startedInside = impactBackdropPointerInside;
  impactBackdropPointerInside = false;
  if (!startedInside && event.target === event.currentTarget) {
    closeImpactModal();
  }
}

function handlePendingFirst() {
  if (!impactWarning.value || impactSubmitting.value) return;
  const targetVideoId = impactWarning.value.videoId;
  impactWarning.value = null;
  impactError.value = "";
  editing.value = null;
  impactTriggerEl = null;
  router?.push({
    name: "CommentWatch",
    params: { videoId: String(targetVideoId) },
  });
}

async function confirmForceMutation() {
  if (!impactWarning.value || impactSubmitting.value) return;
  const current = impactWarning.value;
  impactError.value = "";
  impactSubmitting.value = true;
  try {
    const res = await executeMutation(current.action, current.successText || "已保存");
    if (res?.ok) {
      impactWarning.value = null;
      editing.value = null;
      impactTriggerEl = null;
      nextTick(() => {
        manageHeadingRef.value?.focus?.();
      });
    } else if (res?.message) {
      impactError.value = res.message;
    }
  } finally {
    impactSubmitting.value = false;
    if (
      impactWarning.value &&
      typeof document !== "undefined" &&
      document.activeElement === document.body
    ) {
      nextTick(() => {
        impactSafeBtnRef.value?.focus?.();
      });
    }
  }
}

function save() {
  if (!editing.value) return;
  const trimmedTitle = String(editing.value.title || "").trim();
  if (!trimmedTitle) {
    ElMessage.warning("请填写视频标题");
    return;
  }
  const input = { ...editing.value, title: trimmedTitle };
  const patchAction = (signal) =>
    request({
      url: `/creator/videos/${encodeURIComponent(String(input.videoId))}`,
      method: "PATCH",
      data: input,
      signal,
      authUserId: users.user?.userId,
    });
  if (input.status === 2) {
    return guardVideoMutation({
      videoId: input.videoId,
      title: input.expectedTitle || input.title,
      mode: "edit",
      normalConfirmation: "修改已发布稿件后将重新进入审核，确认保存？",
      successText: "已保存修改",
      action: patchAction,
    });
  }
  return mutateWithNormalConfirm(patchAction, "", "已保存修改");
}

function changeStatus(item) {
  const statusAction = (signal) =>
    request({
      url: `/creator/videos/${encodeURIComponent(String(item.videoId))}/status`,
      method: "PUT",
      data: {
        expectedStatus: item.status,
        status: item.status === 2 ? 0 : 1,
      },
      signal,
      authUserId: users.user?.userId,
    });
  if (item.status === 2) {
    return guardVideoMutation({
      videoId: item.videoId,
      title: item.title,
      mode: "unpublish",
      normalConfirmation: "下架后观众将无法观看，确认下架？",
      successText: "已下架稿件",
      action: statusAction,
    });
  }
  return mutateWithNormalConfirm(statusAction, "确认重新提交审核？", "已重新提交审核");
}

function remove(item) {
  if (props.kind === "videos") {
    const deleteAction = (signal) =>
      request({
        url: `/creator/videos/${encodeURIComponent(String(item.videoId))}`,
        method: "DELETE",
        signal,
        authUserId: users.user?.userId,
      });
    return guardVideoMutation({
      videoId: item.videoId,
      title: item.title,
      mode: "delete",
      normalConfirmation: "确认删除这份稿件？",
      successText: "已删除稿件",
      action: deleteAction,
    });
  }

  const url = `/creator/feedback/${encodeURIComponent(String(props.kind))}/${encodeURIComponent(String(item.itemId))}`;
  return mutateWithNormalConfirm(
    (signal) =>
      request({
        url,
        method: "DELETE",
        signal,
        authUserId: users.user?.userId,
      }),
    props.kind === "COMMENT"
      ? "确认删除这条评论及其所有回复？"
      : "确认删除这条弹幕？",
    props.kind === "COMMENT" ? "已删除评论" : "已删除弹幕"
  );
}

async function enableWatch(item) {
  if (busy.value) return;
  await executeMutation(
    (signal) =>
      setVideoCommentWatchEnabled(item.videoId, true, {
        signal,
        authUserId: users.user?.userId,
      }),
    "已开启 72 小时评论值守"
  );
}

function goWatchPage(videoId) {
  router?.push({
    name: "CommentWatch",
    params: { videoId: String(videoId) },
  });
}

function edit(item) {
  editing.value = {
    ...item,
    description: item.description || "",
    expectedTitle: item.title,
    expectedDescription: item.description || "",
  };
}

function navigate(delta) {
  if (busy.value || impactSubmitting.value) return;
  const next = page.value + delta;
  if (next < 1 || (delta > 0 && !hasMore.value)) return;
  page.value = next;
  load();
}

function handleDocumentKeydown(event) {
  if (editing.value && event.key === "Escape" && isImeComposing(event)) {
    event.stopPropagation();
    return;
  }
  if (!impactWarning.value) return;
  if (event.defaultPrevented || isImeComposing(event)) return;
  if (event.key === "Tab") {
    trapDialogTabKey(impactBoxRef.value, event);
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeImpactModal();
  }
}

watch(
  () => Boolean(impactWarning.value),
  (open) => {
    syncImpactScrollLock(open);
  }
);

watch(
  () => [props.kind, users.user?.userId, users.isLogin],
  () => {
    scopeGeneration++;
    if (confirming.value || activeConfirmBox) {
      const box = activeConfirmBox;
      activeConfirmBox = null;
      confirming.value = false;
      nextTick(() => {
        if (!box || !box.settled) ElMessageBox.close?.();
      });
    }
    page.value = 1;
    statusFilter.value = "all";
    impactWarning.value = null;
    impactError.value = "";
    load();
  },
  { immediate: true }
);

function refreshQuietly() {
  if (
    props.kind !== "videos" ||
    !users.isLogin ||
    busy.value ||
    confirming.value ||
    editing.value ||
    impactWarning.value ||
    impactSubmitting.value
  ) {
    return;
  }
  load({ keepItems: true });
}

function handleVisibilityChange() {
  if (typeof document !== "undefined" && !document.hidden) {
    refreshQuietly();
  }
}

onMounted(() => {
  unsubscribeWatch = subscribeCommentWatchUpdates(() => {
    if (selfEmittingWatchUpdate) return;
    refreshQuietly();
  });
  if (typeof document !== "undefined") {
    document.addEventListener("keydown", handleDocumentKeydown, true);
    document.addEventListener("visibilitychange", handleVisibilityChange);
  }
});

onBeforeUnmount(() => {
  scopeGeneration++;
  generation++;
  if (confirming.value || activeConfirmBox) {
    const box = activeConfirmBox;
    activeConfirmBox = null;
    confirming.value = false;
    nextTick(() => {
      if (!box || !box.settled) ElMessageBox.close?.();
    });
  }
  controller?.abort();
  unsubscribeWatch?.();
  unsubscribeWatch = null;
  syncImpactScrollLock(false);
  if (typeof document !== "undefined") {
    document.removeEventListener("keydown", handleDocumentKeydown, true);
    document.removeEventListener("visibilitychange", handleVisibilityChange);
  }
});
</script>

<template>
  <section class="creator-manage">
    <header class="manage-heading">
      <div>
        <h1 ref="manageHeadingRef" tabindex="-1">
          {{
            kind === "videos"
              ? "稿件管理"
              : kind === "COMMENT"
              ? "评论管理"
              : "弹幕管理"
          }}
        </h1>
      </div>
      <router-link class="publish-action" to="/platform/upload/video"
        ><Plus aria-hidden="true" />发布视频</router-link
      >
    </header>
    <div class="manage-tabbar">
      <div v-if="kind === 'videos'" class="status-seg-group" role="group" aria-label="稿件状态筛选">
        <button
          v-for="tab in VIDEO_STATUS_TABS"
          :key="tab.id"
          type="button"
          class="status-seg-btn"
          :class="{ active: statusFilter === tab.id }"
          :aria-pressed="statusFilter === tab.id"
          :disabled="busy || impactSubmitting"
          @click="selectStatusTab(tab.id)"
        >
          {{ tab.label }}
        </button>
      </div>
      <span v-else class="manage-current">{{
        kind === "COMMENT" ? "全部评论" : "全部弹幕"
      }}</span>
      <span v-if="!busy && items.length" class="page-count"
        >本页 {{ items.length }} {{ kind === "videos" ? "份稿件" : "条" }}</span
      >
    </div>
    <div v-if="!users.isLogin" class="manage-empty" role="alert">
      <VideoCamera aria-hidden="true" />
      <h2>登录状态已失效，请重新登录</h2>
      <router-link class="publish-action" to="/">返回首页</router-link>
    </div>
    <div v-else-if="busy && !items.length" class="manage-loading" role="status">
      <div v-for="index in 3" :key="index"><i /><span /></div>
      <span class="loading-label">正在加载</span>
    </div>
    <div v-else-if="error" class="manage-empty" role="alert">
      <VideoCamera aria-hidden="true" />
      <h2>暂时无法加载内容</h2>
      <p>{{ error }}</p>
      <button class="action-btn" type="button" @click="load">重试</button>
    </div>
    <div v-else-if="!items.length" class="manage-empty">
      <VideoCamera v-if="kind === 'videos'" aria-hidden="true" /><ChatDotRound v-else aria-hidden="true" />
      <h2>
        {{
          kind === "videos"
            ? "还没有符合条件的稿件"
            : kind === "COMMENT"
            ? "还没有收到评论"
            : "还没有收到弹幕"
        }}
      </h2>
      <router-link
        v-if="kind === 'videos' && statusFilter === 'all'"
        class="publish-action"
        to="/platform/upload/video"
        ><Plus aria-hidden="true" />发布视频</router-link
      >
      <button
        v-else-if="kind === 'videos'"
        type="button"
        class="action-btn"
        @click="selectStatusTab('all')"
      >
        查看全部稿件
      </button>
    </div>
    <template v-else>
      <div v-if="kind === 'videos'" class="manuscript-columns">
        <span>视频信息</span><span>状态</span><span>评论值守</span><span>操作</span>
      </div>
      <ul class="manage-items">
        <li
          v-for="item in items"
          :key="item.videoId + ':' + (item.itemId || '')"
          :class="kind === 'videos' ? 'manuscript-row' : 'feedback-row'"
        >
          <template v-if="kind === 'videos'">
            <div class="manuscript-content">
              <div class="manuscript-cover">
                <img
                  v-if="item.coverUrl && !brokenCovers[item.coverUrl]"
                  :src="mediaUrl(item.coverUrl, 320)"
                  alt=""
                  loading="lazy"
                  @error="markCoverBroken(item.coverUrl)"
                /><VideoPlay v-else aria-hidden="true" />
              </div>
              <div class="manuscript-info">
                <h2>
                  <router-link
                    v-if="item.status === 2"
                    :to="`/video/${item.videoId}`"
                    >{{ item.title }}</router-link
                  ><template v-else>{{ item.title }}</template>
                </h2>
                <p v-if="item.description" class="manuscript-description">
                  {{ item.description }}
                </p>
                <span v-if="item.updatedAt" class="manuscript-date"
                  >最近编辑 {{ item.updatedAt.slice(0, 16) }}</span
                >
              </div>
            </div>
            <div class="manuscript-state">
              <span class="status-label" :class="`status-${item.status}`"
                ><i />{{ statusText(item.status) }}</span
              >
            </div>
            <div class="manuscript-watch">
              <template v-if="item.status === 2 && !watchAvailable">
                <span class="watch-not-applicable">—</span>
              </template>
              <template v-else-if="item.status === 2">
                <button
                  v-if="!item.watchState || item.watchState === 'NONE' || item.watchState === 'STOPPED'"
                  type="button"
                  class="action-btn"
                  :disabled="busy"
                  @click="enableWatch(item)"
                >
                  开启值守
                </button>
                <button
                  v-else-if="item.watchState === 'ACTIVE'"
                  type="button"
                  class="badge-combo"
                  @click="goWatchPage(item.videoId)"
                >
                  <span>值守中 · {{ formatRemainingHours(item.watchEndsAt) }}</span>
                  <span
                    v-if="item.watchPendingCount > 0"
                    class="badge-combo-dot"
                    :class="item.watchUrgentCount > 0 ? 'red' : 'green'"
                  >{{ badgeCountText(item.watchPendingCount) }}</span>
                </button>
                <button
                  v-else-if="item.watchState === 'PAUSED'"
                  type="button"
                  class="badge-combo badge-paused"
                  @click="goWatchPage(item.videoId)"
                >
                  <span>已暂停</span>
                  <span
                    v-if="item.watchPendingCount > 0"
                    class="badge-combo-dot"
                    :class="item.watchUrgentCount > 0 ? 'red' : 'green'"
                  >{{ badgeCountText(item.watchPendingCount) }}</span>
                </button>
                <button
                  v-else-if="item.watchState === 'ENDED' && item.watchPendingCount > 0"
                  type="button"
                  class="badge-combo badge-amber"
                  @click="goWatchPage(item.videoId)"
                >
                  <span>待处理</span>
                  <span
                    class="badge-combo-dot"
                    :class="item.watchUrgentCount > 0 ? 'red' : 'green'"
                  >{{ badgeCountText(item.watchPendingCount) }}</span>
                </button>
                <button
                  v-else
                  type="button"
                  class="badge-combo badge-ended"
                  @click="goWatchPage(item.videoId)"
                >
                  <span>72h 已结束</span>
                </button>
              </template>
              <span v-else class="watch-not-applicable">—</span>
            </div>
            <div class="manuscript-actions">
              <button type="button" class="action-btn edit-action" :disabled="busy" @click="edit(item)">
                <EditPen aria-hidden="true" />编辑</button
              ><button
                v-if="item.status === 0 || item.status === 2"
                type="button"
                class="action-btn"
                :disabled="busy"
                @click="changeStatus(item)"
              >
                {{ item.status === 2 ? "下架" : "提交审核" }}</button
              ><button
                type="button"
                class="action-btn delete-action"
                :disabled="busy"
                @click="remove(item)"
              >
                删除
              </button>
            </div>
          </template>
          <template v-else
            ><span class="feedback-avatar" aria-hidden="true">{{
              Array.from(item.nickname || "用户")[0]
            }}</span>
            <div class="feedback-info">
              <div class="feedback-author">
                <strong>{{ item.nickname || "用户" }}</strong
                ><time>{{ item.createdAt }}</time>
              </div>
              <p class="feedback-content">{{ item.content }}</p>
              <div class="feedback-context">
                <VideoCamera aria-hidden="true" /><span>{{ item.title }}</span
                ><span
                  v-if="item.positionSeconds != null"
                  class="feedback-position"
                  ><Clock aria-hidden="true" />{{ Math.floor(item.positionSeconds / 60) }}:{{
                    String(Math.floor(item.positionSeconds % 60)).padStart(
                      2,
                      "0"
                    )
                  }}</span
                >
              </div>
            </div>
            <button
              type="button"
              class="action-btn feedback-delete"
              :disabled="busy"
              @click="remove(item)"
            >
              <Delete aria-hidden="true" /><span
                >删除{{ kind === "COMMENT" ? "评论" : "弹幕" }}</span
              >
            </button></template
          >
        </li>
      </ul>
    </template>
    <footer v-if="items.length || page > 1" class="manage-pagination">
      <button type="button" class="action-btn" :disabled="busy || page <= 1" @click="navigate(-1)">
        <ArrowLeft aria-hidden="true" />上一页</button
      ><span>{{ page }}</span
      ><button type="button" class="action-btn" :disabled="busy || !hasMore" @click="navigate(1)">
        下一页<ArrowRight aria-hidden="true" />
      </button>
    </footer>

    <el-dialog
      :model-value="!!editing && !impactWarning"
      title="编辑稿件"
      width="min(560px, calc(100vw - 32px))"
      class="creator-edit-dialog"
      :close-on-click-modal="false"
      :close-on-press-escape="!impactWarning && !busy && !impactSubmitting"
      :show-close="!impactWarning && !busy && !impactSubmitting"
      align-center
      @close="if (!impactWarning && !busy && !impactSubmitting) editing = null;"
      @close-auto-focus="onEditDialogCloseAutoFocus"
    >
      <form v-if="editing" class="creator-edit-form" @submit.prevent="save">
        <label for="creator-edit-title">标题</label>
        <input
          id="creator-edit-title"
          v-model="editing.title"
          maxlength="255"
          required
          placeholder="给视频起个标题"
          @keydown.enter="isImeComposing($event) && $event.preventDefault()"
        />
        <label for="creator-edit-desc">简介</label>
        <textarea
          id="creator-edit-desc"
          v-model="editing.description"
          maxlength="4096"
          rows="5"
          placeholder="介绍一下这份创作"
        ></textarea>
        <p v-if="editing.status === 2">已发布稿件修改后会重新进入审核。</p>
        <div class="edit-form-actions">
          <button :disabled="busy || impactSubmitting" type="button" @click="editing = null">
            取消</button
          ><button class="save-edit" :disabled="busy || impactSubmitting" type="submit">
            保存
          </button>
        </div>
      </form>
    </el-dialog>

    <div
      v-if="impactWarning"
      class="impact-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="impact-modal-title"
      @pointerdown="onImpactOverlayPointerDown"
      @click="onImpactOverlayClick"
    >
      <div ref="impactBoxRef" class="impact-modal-box" tabindex="-1">
        <div class="impact-warn-head">
          <div class="impact-warn-icon" aria-hidden="true">!</div>
          <div class="impact-warn-head-text">
            <h3 id="impact-modal-title" class="impact-warn-title">
              {{ impactModalTitle(impactWarning) }}
            </h3>
            <div v-if="impactWarning.title" class="impact-warn-sub">
              {{ impactWarning.title }}
            </div>
          </div>
        </div>
        <div class="impact-warn-body">
          {{ impactBodyDesc(impactWarning) }}，同时会<strong>停止当前评论值守，尚未发送的 {{ impactWarning.count }} 条待处理记录将全部失效无法发出</strong>。
        </div>
        <div v-if="impactError" class="impact-warn-error" role="alert">
          {{ impactError }}
        </div>
        <div class="impact-modal-actions">
          <button
            ref="impactSafeBtnRef"
            type="button"
            class="impact-btn impact-btn-primary"
            :disabled="impactSubmitting"
            @click="handlePendingFirst"
          >
            先处理这 {{ impactWarning.count }} 条
          </button>
          <button
            type="button"
            class="impact-btn"
            :disabled="impactSubmitting"
            @click="closeImpactModal"
          >
            取消
          </button>
          <button
            type="button"
            class="impact-btn impact-btn-danger"
            :disabled="busy || impactSubmitting"
            @click="confirmForceMutation"
          >
            {{ impactSubmitting ? "处理中…" : impactForceLabel(impactWarning) }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.creator-manage {
  font-family: "Harmony Font", "Microsoft YaHei", sans-serif;
  padding: 28px 32px;
  color: #25272b;
  --manage-accent: #b45538;
  box-sizing: border-box;
}
.manage-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 24px;
  margin-bottom: 20px;
}
.manage-heading h1 {
  font-size: 24px;
  font-weight: 500;
  line-height: 32px;
  margin: 0;
}
.publish-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background: var(--manage-accent);
  color: #fff;
  text-decoration: none;
  font-size: 13px;
  line-height: 20px;
  padding: 10px 16px;
  border-radius: 6px;
  white-space: nowrap;
}
.publish-action svg {
  width: 16px;
  height: 16px;
}
.publish-action:hover {
  background: #9f472f;
}
.manage-tabbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  min-height: 48px;
  padding-bottom: 10px;
  border-bottom: 1px solid #e9ecf0;
  gap: 12px;
  flex-wrap: wrap;
}
.status-seg-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  background: #f1f3f6;
  border: 1px solid #dfe4ec;
  border-radius: 7px;
}
.status-seg-btn {
  font: inherit;
  font-size: 13px;
  color: #525965;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 5px;
  padding: 5px 12px;
  cursor: pointer;
  white-space: nowrap;
}
.status-seg-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.72);
  color: #181b20;
}
.status-seg-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.status-seg-btn.active {
  background: #ffffff;
  color: var(--manage-accent);
  border-color: #dce1ea;
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06);
}
.manage-current {
  align-self: stretch;
  display: flex;
  align-items: center;
  border-bottom: 2px solid var(--manage-accent);
  color: var(--manage-accent);
  font-weight: 500;
  font-size: 14px;
  padding: 0 4px;
}
.page-count {
  font-size: 12px;
  color: #5c6472;
}
.manuscript-columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 92px 158px 200px;
  gap: 20px;
  background: #fafbfc;
  padding: 12px 16px;
  margin-top: 16px;
  font-size: 12px;
  color: #5c6472;
  border-radius: 4px;
}
.manuscript-columns span:last-child {
  text-align: right;
}
.manage-items {
  list-style: none;
  margin: 0;
  padding: 0;
}
.manuscript-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 92px 158px 200px;
  gap: 20px;
  align-items: center;
  padding: 22px 16px;
  border-bottom: 1px solid #f0f2f5;
}
.manuscript-content {
  display: flex;
  gap: 16px;
  min-width: 0;
}
.manuscript-cover {
  width: 168px;
  aspect-ratio: 16/9;
  display: grid;
  place-items: center;
  flex: none;
  align-self: flex-start;
  border-radius: 6px;
  overflow: hidden;
  background: #edf0f4;
}
.manuscript-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.manuscript-cover > svg {
  width: 32px;
  height: 32px;
  color: #b0bac7;
}
.manuscript-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 4px 0;
}
.manuscript-info h2 {
  font-size: 14px;
  font-weight: 500;
  line-height: 22px;
  margin: 0 0 8px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.manuscript-info h2 a {
  color: inherit;
  text-decoration: none;
}
.manuscript-info h2 a:hover {
  color: var(--manage-accent);
}
.manuscript-description {
  font-size: 12px;
  line-height: 18px;
  margin: 0 0 8px;
  color: #5c6472;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.manuscript-date {
  font-size: 11px;
  line-height: 18px;
  color: #5c6472;
  font-variant-numeric: tabular-nums;
}
.status-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  white-space: nowrap;
  color: #5c6472;
}
.status-label i {
  height: 5px;
  width: 5px;
  border-radius: 50%;
  background: currentColor;
}
.status-2 {
  color: #1f6f54;
}
.status-1 {
  color: #856224;
}
.manuscript-watch {
  display: flex;
  align-items: center;
}
.watch-not-applicable {
  color: #666d78;
  font-size: 12px;
}
.badge-combo {
  font: inherit;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
  border: 1px solid #f0cfc3;
  background: #fdf2ee;
  color: #a84c31;
  cursor: pointer;
  white-space: nowrap;
}
.badge-combo:hover {
  background: #fae6de;
  border-color: #e5b7a5;
}
.badge-combo.badge-paused {
  background: #f3f4f6;
  border-color: #d1d5db;
  color: #4b5563;
}
.badge-combo.badge-paused:hover {
  background: #e5e7eb;
}
.badge-combo.badge-amber {
  background: #fffbeb;
  border-color: #fde68a;
  color: #92400e;
}
.badge-combo.badge-amber:hover {
  background: #fef3c7;
}
.badge-combo.badge-ended {
  background: #eef1f5;
  border-color: #dce1ea;
  color: #525965;
}
.badge-combo.badge-ended:hover {
  background: #e2e7ef;
}
.badge-combo-dot {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: #ffffff;
  line-height: 15px;
}
.badge-combo-dot.red {
  background: #d93025;
}
.badge-combo-dot.green {
  background: #15803d;
}
.manuscript-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}
.action-btn {
  font: inherit;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  cursor: pointer;
  background: #ffffff;
  border: 1px solid #cdd4e0;
  color: #25272b;
  border-radius: 6px;
  padding: 5px 10px;
  font-size: 12px;
  white-space: nowrap;
}
.action-btn svg {
  width: 14px;
  height: 14px;
}
.action-btn:hover:not(:disabled) {
  background: #f5f7fa;
  border-color: #b4becf;
}
.action-btn:disabled {
  opacity: 0.44;
  cursor: not-allowed;
}
.edit-action {
  color: var(--manage-accent);
  border-color: #f0cfc3;
  background: #fdf2ee;
}
.edit-action:hover:not(:disabled) {
  background: #fae6de;
  border-color: #e5b7a5;
}
.delete-action,
.feedback-delete {
  color: #d93025;
  border-color: #f5a8a1;
}
.delete-action:hover:not(:disabled),
.feedback-delete:hover:not(:disabled) {
  background: #fef2f2;
  border-color: #ef867c;
}
.manage-pagination {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16px;
  margin-top: 28px;
}
.manage-pagination > span {
  font-size: 13px;
  color: #727985;
  min-width: 24px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.feedback-row {
  display: flex;
  gap: 12px;
  padding: 24px 4px;
  border-bottom: 1px solid #eef0f3;
}
.feedback-avatar {
  width: 36px;
  height: 36px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: #eceff3;
  color: #727985;
  font-size: 14px;
}
.feedback-info {
  flex: 1;
  min-width: 0;
}
.feedback-author {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 16px;
  font-size: 12px;
  line-height: 20px;
}
.feedback-author strong {
  font-weight: 500;
  color: #49515c;
}
.feedback-author time {
  color: #5c6472;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.feedback-content {
  font-size: 14px;
  line-height: 23px;
  margin: 8px 0 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.feedback-context {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #5c6472;
  font-size: 12px;
  line-height: 20px;
}
.feedback-context > svg {
  width: 14px;
  height: 14px;
  flex: none;
}
.feedback-context > span:first-of-type {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.feedback-position {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  margin-left: 8px;
  font-variant-numeric: tabular-nums;
}
.feedback-position svg {
  height: 13px;
  width: 13px;
}
.feedback-delete {
  align-self: center;
}
.manage-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  min-height: 320px;
  gap: 12px;
}
.manage-empty > svg {
  width: 44px;
  height: 44px;
  color: #b8c1cc;
}
.manage-empty h2 {
  font-size: 17px;
  line-height: 24px;
  font-weight: 400;
  margin: 0;
}
.manage-empty p {
  font-size: 13px;
  color: #727985;
  margin: 0;
  line-height: 20px;
}
.manage-empty .publish-action {
  margin-top: 8px;
}
.manage-loading {
  padding-top: 24px;
}
.manage-loading > div {
  display: flex;
  gap: 16px;
  margin-bottom: 24px;
}
.manage-loading i {
  display: block;
  width: 168px;
  height: 94px;
  border-radius: 6px;
  background: #f0f2f6;
}
.manage-loading span:not(.loading-label) {
  height: 56px;
  flex: 1;
  background: #f7f8fa;
  border-radius: 4px;
}
.loading-label {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.creator-edit-form label {
  display: block;
  margin: 14px 0 6px;
  color: #434b56;
  font-size: 13px;
}
.creator-edit-form input,
.creator-edit-form textarea {
  display: block;
  box-sizing: border-box;
  width: 100%;
  margin-bottom: 12px;
  padding: 10px 12px;
  border: 1px solid #dfe3e9;
  border-radius: 6px;
  background: #fff;
  font: inherit;
  color: #25272b;
  line-height: 22px;
  resize: vertical;
}
.creator-edit-form input:focus,
.creator-edit-form textarea:focus {
  border-color: var(--manage-accent);
}
.creator-edit-form :is(input, textarea, button):focus-visible {
  outline: 2px solid var(--manage-accent);
  outline-offset: 2px;
}
.creator-edit-form > p {
  font-size: 12px;
  line-height: 20px;
  color: #856224;
}
.edit-form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 24px;
}
.edit-form-actions button {
  font-family: inherit;
  border-radius: 6px;
  cursor: pointer;
  padding: 8px 20px;
  border: 1px solid #cdd4e0;
  background: #ffffff;
  color: #25272b;
  font-size: 13px;
}
.edit-form-actions button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.edit-form-actions button:hover:not(:disabled) {
  background: #f5f7fa;
}
.edit-form-actions .save-edit {
  color: #fff;
  background: var(--manage-accent);
  border-color: var(--manage-accent);
}
.edit-form-actions .save-edit:hover:not(:disabled) {
  background: #9f462b;
}
.impact-modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.48);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1240;
  padding: 16px;
  overscroll-behavior: contain;
}
.impact-modal-box {
  width: 100%;
  max-width: 500px;
  max-height: calc(100dvh - 32px);
  overflow-y: auto;
  overscroll-behavior: contain;
  background: #ffffff;
  border-radius: 10px;
  border: 2px solid #fca5a5;
  box-shadow: 0 20px 50px rgba(15, 23, 42, 0.24);
  padding: 20px 22px;
  box-sizing: border-box;
}
.impact-warn-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 12px;
}
.impact-warn-head-text {
  min-width: 0;
}
.impact-warn-icon {
  width: 34px;
  height: 34px;
  border-radius: 8px;
  background: #fef2f2;
  color: #c5221f;
  border: 1px solid #fecaca;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 800;
  font-size: 17px;
  flex-shrink: 0;
}
.impact-warn-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: #991b1b;
}
.impact-warn-sub {
  font-size: 12px;
  color: #7f1d1d;
  margin-top: 2px;
  overflow-wrap: anywhere;
}
.impact-warn-error {
  background: #fef2f2;
  border: 1px solid #f5a8a1;
  color: #991b1b;
  border-radius: 6px;
  padding: 8px 10px;
  font-size: 12.5px;
  margin-bottom: 12px;
  overflow-wrap: anywhere;
}
.impact-warn-body {
  background: #fef2f2;
  border: 1px solid #fecaca;
  border-radius: 7px;
  padding: 10px 12px;
  font-size: 13px;
  color: #7f1d1d;
  line-height: 1.55;
  margin-bottom: 16px;
}
.impact-modal-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}
.impact-btn {
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  padding: 6px 14px;
  border-radius: 6px;
  border: 1px solid #cdd4e0;
  background: #ffffff;
  color: #181b20;
  cursor: pointer;
}
.impact-btn:hover:not(:disabled) {
  background: #f5f7fa;
}
.impact-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.impact-btn-primary {
  background: #b45538;
  border-color: #b45538;
  color: #ffffff;
}
.impact-btn-primary:hover:not(:disabled) {
  background: #9f462b;
  border-color: #9f462b;
}
.impact-btn-danger {
  background: #ffffff;
  border-color: #f5a8a1;
  color: #d93025;
}
.impact-btn-danger:hover:not(:disabled) {
  background: #fef2f2;
  border-color: #ef867c;
}
:global(.creator-edit-dialog) {
  background: #fff !important;
  --manage-accent: #b45538;
  border-radius: 10px !important;
}
.creator-manage :focus-visible {
  outline: 2px solid var(--manage-accent);
  outline-offset: 3px;
}
@media (max-width: 1180px) {
  .creator-manage {
    padding: 24px 20px;
  }
  .manuscript-cover {
    width: 120px;
  }
  .manuscript-row,
  .manuscript-columns {
    grid-template-columns: minmax(0, 1fr) 72px 150px 168px;
    gap: 12px;
  }
}
@media (max-width: 980px) {
  .manuscript-columns {
    display: none;
  }
  .manuscript-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    padding: 20px 0;
    gap: 12px;
  }
  .manuscript-content {
    grid-column: 1 / -1;
    gap: 12px;
  }
  .manuscript-cover {
    width: 140px;
  }
  .manuscript-actions {
    grid-column: 1 / -1;
    justify-content: flex-end;
  }
}
@media (max-width: 699px) {
  .creator-manage {
    padding: 20px 16px;
  }
  .manuscript-cover {
    width: 124px;
  }
  .feedback-row {
    flex-wrap: wrap;
  }
  .feedback-delete {
    margin-left: auto;
  }
}
</style>
