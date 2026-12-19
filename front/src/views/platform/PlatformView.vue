<template>
  <div class="platform-view">
    <header class="platform-header">
      <div class="header-content">
        <div class="left-block">
          <router-link to="/platform/manuscripts" class="creator-brand"
            ><strong>EchoFrame</strong><span>创作中心</span></router-link
          ><router-link to="/" class="entry" aria-label="返回主站" title="返回主站"
            ><ArrowLeft aria-hidden="true" /><span class="entry-text"
              >返回主站</span
            ></router-link
          >
        </div>
        <div class="right-block">
          <span
            v-if="isAdmin && isAdminMonitorActive"
            class="admin-badge-pill"
          >站点管理员</span>
          <span v-if="isLogin" class="creator-account-name">{{
            user.nickname
          }}</span>
          <div v-if="isLogin" ref="accountMenuWrap" class="account-menu-wrap">
            <button
              ref="accountMenuBtn"
              type="button"
              class="avatar-btn"
              aria-label="账号菜单"
              aria-haspopup="menu"
              :aria-expanded="accountMenuOpen ? 'true' : 'false'"
              aria-controls="platform-account-menu"
              @click="toggleAccountMenu"
              @keydown="onAccountBtnKeydown"
            >
              <img
                :src="platformAvatarUrl"
                alt=""
                @error="platformAvatarFailed = true"
              />
            </button>
            <div
              v-if="accountMenuOpen"
              id="platform-account-menu"
              class="account-menu-pop"
              role="menu"
              aria-label="账号操作"
            >
              <button
                ref="logoutBtn"
                class="logout"
                type="button"
                role="menuitem"
                :disabled="loggingOut"
                @click="handleLogout"
              >
                {{ loggingOut ? "退出中…" : "退出登录" }}
              </button>
            </div>
          </div>
          <span v-else class="not-login-text">未登录</span>
        </div>
      </div>
    </header>
    <nav class="creator-navigation" aria-label="创作中心">
      <span class="navigation-section">内容管理</span
      ><router-link to="/platform/manuscripts"
        ><VideoCamera aria-hidden="true" /><span>稿件管理</span></router-link
      ><router-link to="/platform/upload/video"
        ><Upload aria-hidden="true" /><span>发布视频</span></router-link
      ><router-link
        to="/platform/comment"
        :class="{ 'router-link-active': isCommentNavActive }"
        :aria-current="isCommentNavActive ? 'page' : undefined"
        class="comment-nav-link"
        ><span class="nav-link-main"
          ><ChatDotRound aria-hidden="true" /><span>评论管理</span></span
        ><span v-if="pendingBadgeText" class="nav-pending-badge">{{
          pendingBadgeText
        }}</span></router-link
      ><router-link to="/platform/danmu"
        ><Comment aria-hidden="true" /><span>弹幕管理</span></router-link
      >
      <div class="navigation-divider" />
      <router-link to="/history"
        ><Clock aria-hidden="true" /><span>观看历史</span></router-link
      >
      <div v-if="isAdmin" class="nav-admin-group">
        <div class="nav-admin-label">
          <span>站点管理</span>
          <span>仅管理员</span>
        </div>
        <router-link
          to="/platform/admin/comment-watch"
          class="admin-nav-link"
          :class="{ 'admin-active': isAdminMonitorActive }"
          :aria-current="isAdminMonitorActive ? 'page' : undefined"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M3 3v18h18" />
            <path d="m7 14 4-4 4 3 5-6" />
          </svg>
          <span>系统监控·AI</span>
        </router-link>
      </div>
    </nav>
    <main class="platform-main">
      <div
        class="content-body"
        :class="{ 'content-body--canvas': isCommentNavActive || isAdminMonitorActive }"
      >
        <router-view />
      </div>
    </main>
  </div>
</template>

<script>
import {
  ArrowLeft,
  VideoCamera,
  Upload,
  ChatDotRound,
  Comment,
  Clock,
} from "@element-plus/icons-vue";
import { ElMessage } from "element-plus";
import { useUserStore } from "@/store/user";
import { mapState, mapActions } from "pinia";
import { fetchLogout } from "@/api/user.js";
import {
  extractRequestError,
  fetchCommentWatchVideos,
  isAbortError,
  isImeComposing,
  subscribeCommentWatchUpdates,
} from "@/api/commentWatch";
import { mediaUrl } from "@/lib/media";
import defaultAvatar from "@/assets/img/default-avatar.svg";

export default {
  name: "PlatformView",
  components: {
    ArrowLeft,
    VideoCamera,
    Upload,
    ChatDotRound,
    Comment,
    Clock,
  },
  data() {
    return {
      platformAvatarFailed: false,
      accountMenuOpen: false,
      loggingOut: false,
      totalPendingCount: 0,
      isAdmin: false,
      badgeLoaded: false,
      badgeController: null,
      badgeSeq: 0,
      unsubscribeWatchUpdates: null,
    };
  },
  computed: {
    ...mapState(useUserStore, ["user", "isLogin"]),
    authWatchKey() {
      return `${this.isLogin ? 1 : 0}:${this.user?.userId ?? ""}`;
    },
    platformAvatarUrl() {
      return this.user?.avatar && !this.platformAvatarFailed
        ? mediaUrl(this.user.avatar)
        : defaultAvatar;
    },
    isCommentNavActive() {
      const name = this.$route?.name;
      const path = this.$route?.path || "";
      return (
        name === "CommentManage" ||
        name === "CommentWatch" ||
        name === "CommentWatchSettings" ||
        path === "/platform/comment" ||
        path === "/platform/comment-watch/settings" ||
        path.startsWith("/platform/comment-watch/")
      );
    },
    isAdminMonitorActive() {
      const name = this.$route?.name;
      const path = this.$route?.path || "";
      return (
        name === "CommentWatchAdmin" ||
        path === "/platform/admin/comment-watch"
      );
    },
    pendingBadgeText() {
      const count = Number(this.totalPendingCount) || 0;
      if (count <= 0) return "";
      return count > 99 ? "99+" : String(count);
    },
  },
  watch: {
    authWatchKey() {
      this.platformAvatarFailed = false;
      this.accountMenuOpen = false;
      this.totalPendingCount = 0;
      this.isAdmin = false;
      this.badgeLoaded = false;
      this.refreshWatchBadge();
    },
    "$route.path"() {
      this.accountMenuOpen = false;
      if (this.isLogin && !this.badgeLoaded) {
        this.refreshWatchBadge();
      }
    },
  },
  mounted() {
    this.unsubscribeWatchUpdates = subscribeCommentWatchUpdates(() => {
      this.refreshWatchBadge();
    });
    if (typeof document !== "undefined") {
      document.addEventListener("pointerdown", this.handleDocumentPointerDown);
      document.addEventListener("focusin", this.handleDocumentFocusIn);
      document.addEventListener("keydown", this.handleDocumentKeydown);
      document.addEventListener("visibilitychange", this.handleVisibilityChange);
    }
    this.refreshWatchBadge();
  },
  beforeUnmount() {
    this.badgeSeq += 1;
    this.badgeController?.abort();
    this.unsubscribeWatchUpdates?.();
    if (typeof document !== "undefined") {
      document.removeEventListener("pointerdown", this.handleDocumentPointerDown);
      document.removeEventListener("focusin", this.handleDocumentFocusIn);
      document.removeEventListener("keydown", this.handleDocumentKeydown);
      document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    }
  },
  methods: {
    ...mapActions(useUserStore, ["logout"]),

    toggleAccountMenu() {
      this.accountMenuOpen = !this.accountMenuOpen;
      if (this.accountMenuOpen) {
        this.$nextTick(() => {
          this.$refs.logoutBtn?.focus?.();
        });
      }
    },

    onAccountBtnKeydown(event) {
      if (event.key === "ArrowDown" && !this.accountMenuOpen) {
        event.preventDefault();
        this.accountMenuOpen = true;
        this.$nextTick(() => {
          this.$refs.logoutBtn?.focus?.();
        });
      }
    },

    closeAccountMenu({ restoreFocus = false } = {}) {
      if (!this.accountMenuOpen) return;
      this.accountMenuOpen = false;
      if (restoreFocus) {
        this.$nextTick(() => {
          this.$refs.accountMenuBtn?.focus?.();
        });
      }
    },

    handleDocumentPointerDown(event) {
      if (!this.accountMenuOpen) return;
      const wrap = this.$refs.accountMenuWrap;
      if (wrap && !wrap.contains(event.target)) {
        this.closeAccountMenu();
      }
    },

    handleDocumentFocusIn(event) {
      if (!this.accountMenuOpen) return;
      const wrap = this.$refs.accountMenuWrap;
      if (wrap && !wrap.contains(event.target)) {
        this.closeAccountMenu();
      }
    },

    handleDocumentKeydown(event) {
      if (isImeComposing(event)) return;
      if (this.accountMenuOpen && event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.closeAccountMenu({ restoreFocus: true });
      }
    },

    handleVisibilityChange() {
      if (typeof document !== "undefined" && !document.hidden && this.isLogin) {
        this.refreshWatchBadge();
      }
    },

    async refreshWatchBadge() {
      this.badgeController?.abort();
      const seq = ++this.badgeSeq;
      if (!this.isLogin) {
        this.totalPendingCount = 0;
        this.isAdmin = false;
        this.badgeLoaded = false;
        return;
      }
      const controller = new AbortController();
      this.badgeController = controller;
      try {
        const res = await fetchCommentWatchVideos({
          signal: controller.signal,
          authUserId: this.user?.userId,
        });
        if (seq === this.badgeSeq) {
          this.totalPendingCount = Number(res?.data?.summary?.totalPendingCount) || 0;
          this.isAdmin = Boolean(res?.data?.admin);
          this.badgeLoaded = true;
        }
      } catch (err) {
        if (!isAbortError(err) && seq === this.badgeSeq) {
          // Keep existing badge state on transient failure without disrupting navigation
        }
      }
    },

    // 退出登录
    async handleLogout() {
      if (this.loggingOut) return;
      this.loggingOut = true;
      const actor = this.user?.userId;
      try {
        const res = await fetchLogout(actor);
        if (String(this.user?.userId) !== String(actor)) return;
        if (res.code === 200) {
          this.badgeSeq += 1;
          this.badgeController?.abort();
          this.accountMenuOpen = false;
          this.logout();
          this.totalPendingCount = 0;
          this.isAdmin = false;
          this.badgeLoaded = false;
          ElMessage.success("退出成功");
          this.$router?.replace?.("/");
        }
      } catch (error) {
        if (String(this.user?.userId) !== String(actor)) return;
        ElMessage.error(extractRequestError(error, "退出失败，请重试"));
      } finally {
        this.loggingOut = false;
      }
    },
  },
};
</script>

<style scoped>
#app .platform-view .platform-header {
  background: #fff;
  border-bottom-color: #edf0f3;
}
#app .platform-view .content-body {
  background: #fff;
}
#app .platform-view .content-body.content-body--canvas {
  background: transparent;
  border: 0;
  border-radius: 0;
  min-height: 0;
}
#app .platform-view :deep(strong) {
  font-weight: 600;
}
#app .platform-view {
  font-family: "Harmony Font", "Microsoft YaHei", sans-serif;
  min-height: 100vh;
  background: #f7f8fa;
  color: #25272b;
}
.platform-header {
  height: 64px;
  position: fixed;
  inset: 0 0 auto;
  z-index: 900;
  background: #fff;
  border-bottom: 1px solid #edf0f3;
}
.header-content {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 28px;
  gap: 24px;
  box-sizing: border-box;
}
.left-block,
.right-block {
  display: flex;
  align-items: center;
  gap: 28px;
}
.right-block {
  gap: 12px;
}
.creator-brand {
  display: flex;
  align-items: center;
  gap: 16px;
  text-decoration: none;
  color: #25272b;
  white-space: nowrap;
}
.creator-brand strong {
  font-family: Georgia, serif;
  font-size: 24px;
  font-weight: 600;
  line-height: 32px;
}
.creator-brand span {
  font-size: 14px;
  color: #666d78;
  border-left: 1px solid #e3e7ed;
  padding-left: 16px;
  line-height: 20px;
}
.entry {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 4px 6px;
  border-radius: 6px;
  color: #5c6472;
  text-decoration: none;
  font-size: 12px;
  white-space: nowrap;
}
.entry svg {
  height: 15px;
  width: 15px;
}
.entry:hover {
  color: #b45538;
  background: #fdf2ee;
}
.creator-account-name {
  font-size: 12px;
  color: #5c6472;
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.admin-badge-pill {
  background: #eef2ff;
  color: #3730a3;
  border: 1px solid #c7d2fe;
  font-size: 12px;
  font-weight: 600;
  padding: 3px 10px;
  border-radius: 999px;
  white-space: nowrap;
}
.account-menu-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}
.avatar-btn {
  height: 32px;
  width: 32px;
  padding: 0;
  border: 1px solid #e3e7ed;
  border-radius: 50%;
  overflow: hidden;
  background: #edf0f4;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.avatar-btn img {
  height: 100%;
  width: 100%;
  object-fit: cover;
  display: block;
}
.account-menu-pop {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  left: auto;
  z-index: 950;
  background: #ffffff;
  border: 1px solid #dfe4ec;
  border-radius: 8px;
  padding: 6px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
}
.logout {
  border: 1px solid #e3e7ed;
  border-radius: 6px;
  background: #fff;
  font: inherit;
  font-size: 13px;
  color: #525965;
  min-width: 112px;
  min-height: 32px;
  padding: 6px 14px;
  cursor: pointer;
  white-space: nowrap;
}
.logout:hover:not(:disabled) {
  color: #b45538;
  border-color: #f0cfc3;
  background: #fdf2ee;
}
.logout:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.not-login-text {
  font-size: 12px;
  color: #5c6472;
}
.creator-navigation {
  position: fixed;
  top: 64px;
  bottom: 0;
  left: 0;
  width: 184px;
  padding: 28px 12px;
  background: #fff;
  border-right: 1px solid #edf0f3;
  box-sizing: border-box;
  overflow-y: auto;
  z-index: 800;
}
.navigation-section {
  display: block;
  color: #5c6472;
  font-size: 11px;
  line-height: 20px;
  padding: 0 16px;
  margin-bottom: 12px;
}
.creator-navigation a {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 44px;
  margin-bottom: 4px;
  padding: 0 16px;
  border-radius: 6px;
  color: #606874;
  text-decoration: none;
  font-size: 13px;
  white-space: nowrap;
}
.creator-navigation a svg {
  height: 18px;
  width: 18px;
  flex: none;
}
.creator-navigation a:hover {
  background: #f6f7f9;
  color: #25272b;
}
.creator-navigation .comment-nav-link {
  justify-content: space-between;
}
.nav-link-main {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.nav-pending-badge {
  background: #d93025;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  padding: 1px 6px;
  border-radius: 999px;
  line-height: 15px;
  flex: none;
}
.creator-navigation .router-link-active {
  background: #fdf2ee;
  color: #b45538;
  font-weight: 600;
}
.navigation-divider {
  height: 1px;
  background: #eef0f3;
  margin: 20px 16px;
}
.nav-admin-group {
  margin-top: 14px;
  padding: 10px 6px 6px;
  border-top: 1px dashed #dce1ea;
  border-radius: 8px;
  background: #f8f9fc;
}
.nav-admin-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: #4f46e5;
  font-size: 11px;
  font-weight: 700;
  padding: 0 10px 6px;
}
.creator-navigation .admin-nav-link {
  margin-bottom: 0;
  padding: 0 10px;
  border: 1px solid transparent;
}
.creator-navigation .admin-nav-link.router-link-active,
.creator-navigation .admin-nav-link.admin-active {
  background: #eef2ff;
  color: #3730a3;
  border-color: #c7d2fe;
  font-weight: 600;
}
.platform-main {
  margin-left: 184px;
  padding: 88px 28px 32px;
  box-sizing: border-box;
}
.content-body {
  max-width: 1280px;
  margin: 0 auto;
  background: #fff;
  border: 1px solid #e9ecf1;
  border-radius: 10px;
  min-height: calc(100vh - 120px);
  box-sizing: border-box;
}
.platform-view :focus-visible,
#app .platform-view :deep(:is(button, a, input, textarea, select, summary):focus-visible) {
  outline: 2px solid #b45538;
  outline-offset: 2px;
}
@media (max-width: 1100px) {
  .creator-navigation {
    width: 160px;
    padding: 24px 8px;
  }
  .creator-navigation a {
    padding: 0 10px;
    gap: 6px;
    font-size: 13px;
  }
  .nav-link-main {
    gap: 8px;
  }
  .platform-main {
    margin-left: 160px;
    padding-left: 20px;
    padding-right: 20px;
  }
  .creator-brand strong {
    font-size: 22px;
  }
  .header-content {
    padding: 0 24px;
  }
}
@media (max-width: 699px) {
  .header-content {
    padding: 0 16px;
    gap: 12px;
  }
  .left-block {
    gap: 12px;
  }
  .creator-brand {
    gap: 10px;
  }
  .creator-brand strong {
    font-size: 21px;
  }
  .creator-brand span {
    font-size: 12px;
    padding-left: 10px;
  }
  .entry {
    padding: 4px;
  }
  .entry-text {
    display: none;
  }
  .admin-badge-pill,
  .creator-account-name {
    display: none;
  }
  .creator-navigation {
    position: relative;
    inset: auto;
    width: 100%;
    margin-top: 64px;
    height: 52px;
    display: flex;
    align-items: center;
    gap: 20px;
    overflow-x: auto;
    scrollbar-width: none;
    padding: 0 28px 0 16px;
    border-right: 0;
    border-bottom: 1px solid #edf0f3;
    -webkit-mask-image: linear-gradient(to right, #000 88%, transparent);
    mask-image: linear-gradient(to right, #000 88%, transparent);
  }
  .navigation-section,
  .navigation-divider,
  .nav-admin-label {
    display: none;
  }
  .nav-admin-group {
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    display: flex;
    align-items: center;
    flex: none;
  }
  .creator-navigation a {
    height: 52px;
    min-height: 0;
    margin: 0;
    padding: 0;
    gap: 6px;
    border-radius: 0;
    font-size: 12px;
    flex: none;
  }
  .creator-navigation a svg {
    height: 15px;
    width: 15px;
  }
  .creator-navigation .router-link-active {
    border-bottom: 2px solid #b45538;
    background: none;
    box-sizing: border-box;
  }
  .creator-navigation .admin-nav-link {
    padding: 0;
    border: 0;
    border-bottom: 2px solid transparent;
    box-sizing: border-box;
  }
  .creator-navigation .admin-nav-link.router-link-active,
  .creator-navigation .admin-nav-link.admin-active {
    background: none;
    border-color: transparent;
    border-bottom-color: #3730a3;
  }
  .platform-main {
    margin: 0;
    padding: 16px 12px 24px;
  }
  .content-body {
    border-radius: 8px;
    min-height: calc(100vh - 156px);
  }
}
</style>
