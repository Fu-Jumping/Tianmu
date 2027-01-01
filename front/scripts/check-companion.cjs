// Run after the normal site build with VUE_APP_COMPANION=true. All requests stay in this test.
const { chromium, expect } = require('@playwright/test')
const path = require('node:path')
const root = path.resolve(__dirname, '../dist')

async function run() {
  const browser = await chromium.launch()
  try {
    for (const width of [390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } })
      await page.addInitScript(() => localStorage.setItem('TIANMU_USER', JSON.stringify({ userId: '9', token: 'fixture', nickname: '测试创作者' })))
      const goals = []
      await page.route('**/*', async route => {
        const request = route.request()
        const { pathname, hostname } = new URL(request.url())
        if (hostname !== 'localhost') return route.abort()
        if (pathname.startsWith('/api/agent/videos/mine'))
          return route.fulfill({ json: { items: [{ videoId: '123', title: 'Java 入门 · 环境安装' }] } })
        if (pathname.startsWith('/api/creator/companion')) {
          if (request.method() === 'GET') return route.fulfill({ json: goals })
          const data = request.postDataJSON()
          if (!goals.length) {
            expect(data).toEqual({ consent: true, video: '123' })
            goals.push({ id: 'goal', video: data.video, title: 'Java 入门 · 环境安装', expiresUtc: '2027-02-01 12:00', version: 1, state: 'ACTIVE' })
          } else {
            expect(data.version).toBe(goals[0].version)
            Object.assign(goals[0], { state: data.state, version: data.version + 1 })
          }
          return route.fulfill({ json: {} })
        }
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { code: 200, data: {} } })
        const file = path.resolve(root, request.isNavigationRequest() ? 'index.html' : '.' + pathname)
        if (!file.startsWith(root + path.sep)) return route.abort()
        return route.fulfill({ path: file }).catch(() => route.abort())
      })
      page.on('pageerror', error => console.error(error.message))
      await page.goto('http://localhost/platform/companion')
      const button = name => page.getByRole('button', { name, exact: true })
      await button('新建目标').click({ timeout: 8000 })
      await page.getByLabel('授权视频').selectOption('123', { timeout: 6000 })
      await expect(button('授权并创建')).toBeDisabled()
      await page.getByRole('checkbox').check()
      await expect(page.locator('.companion')).toContainText('DeepSeek')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      if (process.env.COMPANION_SHOTS) await page.screenshot({ path: path.join(process.env.COMPANION_SHOTS, 'grant-' + width + '.png') })
      await button('授权并创建').click()
      await button('暂停').click()
      await button('恢复').click()
      await expect(button('暂停')).toBeVisible()
      page.once('dialog', dialog => dialog.accept())
      await button('撤销授权').click()
      await expect(page.locator('article')).toContainText('已撤销')
      await page.close()
    }
  } finally { await browser.close() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
