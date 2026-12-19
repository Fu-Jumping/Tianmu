import { createRouter, createWebHistory } from 'vue-router'
import { ElMessage } from 'element-plus'
import { hasAuthToken } from '@/lib/auth'


const routes = [
  { path: '/trace', name: 'TraceWorkspace', component: () => import('@/views/trace/TraceWorkspace.vue'), meta: { requestAuth: false } },
  { path: '/agent', name: 'AgentWorkspace', component: () => import('@/views/agent/AssistantPage.vue'), meta: { requestAuth: true } },
  { path: '/', redirect: '' },
  { path: '', name: 'Index', component: () => import('@/views/IndexVue.vue'), meta: { requestAuth: false } },
  { path: '/category/:categoryId', name: 'Category', component: () => import('@/views/category/CategoryVideo.vue'), meta: { requestAuth: false } },
  { path: '/history', component: () => import('@/views/user/WatchHistory.vue'), meta: { requestAuth: true } },
  { path: '/user/:userId/history', redirect: '/history' },
  // 创作中心、投稿路由
  {
    path: '/platform',
    redirect: '/platform/home',
    component: () => import('@/views/platform/PlatformView.vue'),
    children: [
      { path: '/platform/manuscripts', component: () => import('@/views/platform/children/PlatformManage.vue'), props: { kind: 'videos' }, meta: { requestAuth: true, title: '稿件管理 - EchoFrame' } },
      { path: '/platform/comment', name: 'CommentManage', component: () => import('@/views/platform/children/CommentManagePortal.vue'), meta: { requestAuth: true, title: '评论管理 - EchoFrame' } },
      { path: '/platform/comment-watch/settings', name: 'CommentWatchSettings', component: () => import('@/views/platform/children/CommentWatchSettingsPage.vue'), meta: { requestAuth: true, title: 'AI 值守设置 - EchoFrame' } },
      { path: '/platform/admin/comment-watch', name: 'CommentWatchAdmin', component: () => import('@/views/platform/children/CommentWatchAdminPage.vue'), meta: { requestAuth: true, title: '系统监控 · AI 值守 - EchoFrame' } },
      {
        path: '/platform/comment-watch/:videoId',
        name: 'CommentWatch',
        component: () => import('@/views/platform/children/CommentWatchPage.vue'),
        props: true,
        meta: { requestAuth: true, title: 'AI 值守工作台 - EchoFrame' },
        beforeEnter: (to) => {
          const raw = String(to.params?.videoId || '').trim();
          const valid = /^[1-9]\d{0,18}$/.test(raw) && (raw.length < 19 || raw <= '9223372036854775807');
          if (!valid) {
            ElMessage.warning('视频参数无效');
            return { path: '/platform/comment', query: { tab: 'watch' } };
          }
          return true;
        },
      },
      { path: '/platform/danmu', component: () => import('@/views/platform/children/PlatformManage.vue'), props: { kind: 'DANMAKU' }, meta: { requestAuth: true, title: '弹幕管理 - EchoFrame' } },
      { path: '/platform/home', redirect: '/platform/manuscripts', meta: { requestAuth: true } },
      {
        path: '/platform/upload',
        component: () => import('@/views/platform/children/PlatformUpload.vue'),
        redirect: '/platform/upload/video',
        children: [
          { path: '/platform/upload/video', component: () => import('@/views/platform/children/uploadChildren/VideoUpload.vue'), meta: { requestAuth: true } },
        ]
      },
    ]
  },
  // 视频详情路由
  { path: '/video/:videoId', component: () => import('@/views/detail/VideoDetail.vue'), meta: { requestAuth: false } },
  {
    path: '/user', name: 'User', component: () => import('@/views/user/UserView.vue'), meta: {
      requestAuth: true,
    },
    children: [
      { path: '/user/:userId', component: () => import('@/views/user/children/UserHome.vue'), meta: { requestAuth: false } },
      { path: '/user/:userId/upload', component: () => import('@/views/user/children/UserUpload.vue'), meta: { requestAuth: false } },
      { path: '/user/:userId/favlist', component: () => import('@/views/user/children/UserFavlist.vue'), meta: { requestAuth: false } },
      { path: '/user/:userId/relation/follow', component: () => import('@/views/user/children/UserFollow.vue'), meta: { requestAuth: false } },
      { path: '/user/:userId/relation/fans', component: () => import('@/views/user/children/UserFans.vue'), meta: { requestAuth: false } },
    ]
  },
  {
    path: '/search',
    component: () => import('@/views/search/SearchIndex.vue'),
    meta: { requestAuth: false },
    props: route => ({ keyword: route.query.keyword }),
    children: [
      { path: '/search/video', component: () => import('@/views/search//children/SearchVideo.vue'), meta: { requestAuth: false }, props: route => ({ keyword: route.query.keyword }) },
      { path: '/search/user', component: () => import('@/views/search//children/SearchUser.vue'), meta: { requestAuth: false }, props: route => ({ keyword: route.query.keyword }) },
    ]
  },
]

const router = createRouter({
  history: createWebHistory(process.env.BASE_URL),
  routes
})
// 本地没有用户信息就不跳转
router.beforeEach(async (to, from, next) => {
  if (to.meta.requestAuth && !hasAuthToken()) {
    ElMessage.warning("请先登录");
    return next("/");
  }
  return next();
});
router.afterEach((to) => {
  document.documentElement.classList.toggle(
    'creator-workspace-page',
    ['CommentWatch', 'CommentManage', 'CommentWatchSettings', 'CommentWatchAdmin'].includes(to.name) ||
      [
        '/history',
        '/platform/home',
        '/platform/manuscripts',
        '/platform/comment',
        '/platform/comment-watch/settings',
        '/platform/admin/comment-watch',
        '/platform/danmu',
      ].includes(to.path)
  )
  document.documentElement.classList.toggle('home-page', to.name === 'Index')
  document.documentElement.classList.toggle('agent-workspace-page', to.name === 'AgentWorkspace')
  document.documentElement.classList.toggle('trace-workspace-page', to.name === 'TraceWorkspace')
  if (typeof document !== 'undefined') {
    if (to.meta?.title) {
      document.title = String(to.meta.title)
    } else if (to.name !== 'TraceWorkspace') {
      document.title = 'EchoFrame'
    }
  }
})
export default router
