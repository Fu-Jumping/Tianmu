# 前端

- 在 front/ 执行 npm ci、npm run test:agent、npm run build 和 npm run build:pages。隔离真实服务和 Pages 演示数据。
- 复用已有组件和主题变量。核对加载、空数据、失败、键盘操作和窄屏布局。
- 双构建后执行 npx playwright install --only-shell chromium 和 npm run test:browser。检查改动页面截图，在 PR 记录视口和数据模式。
