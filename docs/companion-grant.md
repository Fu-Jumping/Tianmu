# 常驻搭档只读授权

#119 提供授权管理和受限读取，#120 接入手动检查。默认关闭，尚未安排自动检查或通知。每个目标固定一条创作者自己的视频，只读评论、同视频父评论及弹幕，期限为 30 天。新增视频要单独授权。当前授权文案限定 DeepSeek，切换服务商前须重新取得同意。

业务服务须先启用现有 Agent bridge，再配置 COMPANION_ENABLED=true 和独立随机生成的 COMPANION_READ_TOKEN（至少 32 个字符）。令牌仅供服务器使用，禁止复用登录凭据、发布令牌或写入前端构建。前端构建开关为 VUE_APP_COMPANION=true，Pages 不提供此入口。新库使用 deploy/site/business-schema.sql，存量库运行 deploy/site/migrations/20270102_companion_goal.sql。回滚时关闭前后端开关并保留表，已有授权仍按原时间到期，重新启用前核对是否需要撤销。

登录用户通过 GET /creator/companion 查看自己的目标，POST 同一路径提交 video 与 consent，POST /creator/companion/{id} 提交 version 和 state。状态变更递增版本，撤销不可逆。业务服务持有权威记录，Agent 仅应保存引用和版本。

后台仅 POST /internal/agent/companion/page，使用 X-Companion-Token，请求体含 id、version、source（COMMENT 或 DANMAKU）和 after（初始 0，后续传末条编号）。每页最多 100 条，排除作者与无有效身份的记录。返回文本最多 300 个 UTF-16 代码单元，过滤电话号码和邮箱。观众摘要按目标和来源隔离。没有可靠变更序号，不能仅凭最大编号推断删除或修改，检查流程需定期从头核对。

业务库对每页读取与状态变更加锁排序。暂停或撤销后旧版本不能再取页，已取得的内容和已发送给模型的数据无法收回。Agent 在调用前、提交前和展示时复核目标，提交前还会重读本批证据。最后一次复核到本地提交之间仍有时间窗口，没有跨库原子撤销保证。

## 手动检查

Agent 端使用 business 和 deepseek 配置、MySQL 存储和 Flyway V40。设置相同的 COMPANION_ENABLED 和 COMPANION_READ_TOKEN。模型服务限 DeepSeek 官方地址，复用 analysisModel。业务地址须包含业务服务上下文路径。新开关默认关闭，重启生效。关闭后保留台账，旧授权仍按业务库时间过期。

POST /api/agent/companion/{id}/checks 传 version 和客户端生成的 request UUID。相同编号只执行一次，失败后使用新编号续查。目标同时只运行一次，超时 2 分钟后允许接管。每次最多取评论和弹幕各 100 条，读页与进度在同一事务中提交。未处理完的页重复读取，已归类项按指纹跳过。每次至多调用一次模型，最多 12 条，单次预算 36864 token，每目标每 UTC 日最多 7 批，失败尝试也占额度。

GET /api/agent/companion/{id} 传 version 查看最近 24 个仍有证据的发现和 10 次活动。MORE 表示仍需继续，DONE 表示本轮读到末页。每次统计包含复查，不能相加作为新增人数。迟到、修改和删除最迟要等下一轮扫到相应页，超出截取长度的改动不参与归类。

POST /api/agent/companion/{id}/evidence/{finding} 传 version，实时核对前 12 条依据并撤销失效记录。人数只统计返回的证据，按来源分别去重。仅弹幕有播放时间，回看链接使用秒数。运行前端普通构建后可用 node scripts/check-companion.cjs 检查 390 与 1280 像素下的模拟授权、检查与回看流程。
