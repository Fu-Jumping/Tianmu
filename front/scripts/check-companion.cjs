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
      let checked = false
      let automatic = false
      await page.route('**/*', async route => {
        const request = route.request()
        const { pathname, hostname } = new URL(request.url())
        if (hostname !== 'localhost') return route.abort()
        if (pathname.startsWith('/api/agent/videos/mine'))
          return route.fulfill({ json: { items: [{ videoId: '123', title: 'Java 入门 · 环境安装' }] } })
        if (pathname === '/api/agent/companion/goal/schedule') {
          const params = new URL(request.url()).searchParams
          expect(params.get('version')).toBe(String(goals[0].version))
          if (request.method() === 'POST') automatic = params.get('enabled') === 'true'
          return route.fulfill({ json: { state: automatic ? 'ACTIVE' : 'OFF' } })
        }
        if (pathname === '/api/agent/companion/goal/checks') {
          expect(request.method()).toBe('POST')
          expect(new URL(request.url()).searchParams.get('request')).toBeTruthy()
          checked = true
          return route.fulfill({ status: 200, body: '' })
        }
        if (pathname === '/api/agent/companion/goal') return route.fulfill({ json: checked ? {
          findings: { first: '环境变量的配置步骤不清楚' },
          activity: [{ started: '2027-01-02 10:17:00', outcome: 'DONE', scanned: 2, pending: 0 }]
        } : { findings: {}, activity: [] } })
        if (pathname === '/api/agent/companion/goal/evidence/first') return route.fulfill({ json: {
          quotes: [{ source: 'COMMENT', text: 'JAVA_HOME 应该填什么？', playbackMs: null },
            { source: 'DANMAKU', text: '这一步怎么设置？', playbackMs: 125000 }], comments: 1, danmaku: 1
        } })
        if (pathname.startsWith('/api/creator/companion')) {
          if (request.method() === 'GET') return route.fulfill({ json: goals })
          const data = request.postDataJSON()
          if (!goals.length) {
            expect(data).toEqual({ consent: true, video: '123' })
            goals.push({ id: 'goal', video: data.video, title: 'Java 入门 · 环境安装', expiresUtc: '2027-02-01 12:00', version: 1, state: 'ACTIVE' })
          } else {
            expect(data.version).toBe(goals[0].version)
            automatic = false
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
      await button('立即检查').click()
      await page.getByText('查看依据').click()
      await expect(page.getByText('02:05 附近')).toHaveAttribute('href','/video/123?t=125')
      await expect(page.locator('blockquote a')).toHaveCount(1)
      await expect(page.locator('blockquote').first()).toContainText('JAVA_HOME')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      if (process.env.COMPANION_SHOTS) await page.screenshot({ path: path.join(process.env.COMPANION_SHOTS, 'findings-' + width + '.png') })
      await page.locator('summary').filter({ hasText: '上次检查' }).click()
      await expect(page.getByText(/本页读取 2 条/)).toBeVisible()
      await button('设置').click()
      const auto = page.getByRole('checkbox', { name: '自动检查' })
      await expect(auto).not.toBeChecked()
      await auto.click()
      await expect(auto).toBeChecked()
      expect(automatic).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      if (process.env.COMPANION_SHOTS) await page.screenshot({ path: path.join(process.env.COMPANION_SHOTS, 'schedule-' + width + '.png') })
      await auto.click()
      await expect(auto).not.toBeChecked()
      expect(automatic).toBe(false)
      await auto.click()
      await expect(auto).toBeChecked()
      await button('暂停').click()
      await button('恢复').click()
      await expect(button('暂停')).toBeVisible()
      await expect(auto).not.toBeChecked()
      page.once('dialog', dialog => dialog.accept())
      await button('撤销授权').click()
      await expect(page.locator('article')).toContainText('已撤销')
      await page.close()
    }
  } finally { await browser.close() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
