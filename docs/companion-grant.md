# 常驻搭档只读授权

#119 仅提供授权管理和受限读取。默认关闭，尚未安排自动检查或通知。每个目标固定一条创作者自己的视频，只读评论、同视频父评论及弹幕，期限为 30 天。新增视频要单独授权。当前授权文案限定 DeepSeek，切换服务商前须重新取得同意。

业务服务须先启用现有 Agent bridge，再配置 COMPANION_ENABLED=true 和独立随机生成的 COMPANION_READ_TOKEN（至少 32 个字符）。令牌仅供服务器使用，禁止复用登录凭据、发布令牌或写入前端构建。前端构建开关为 VUE_APP_COMPANION=true，Pages 不提供此入口。新库使用 deploy/site/business-schema.sql，存量库运行 deploy/site/migrations/20270102_companion_goal.sql。回滚时关闭前后端开关并保留表，已有授权仍按原时间到期，重新启用前核对是否需要撤销。

登录用户通过 GET /creator/companion 查看自己的目标，POST 同一路径提交 video 与 consent，POST /creator/companion/{id} 提交 version 和 state。状态变更递增版本，撤销不可逆。业务服务持有权威记录，Agent 仅应保存引用和版本。

后台仅 POST /internal/agent/companion/page，使用 X-Companion-Token，请求体含 id、version、source（COMMENT 或 DANMAKU）和 after（初始 0，后续传末条编号）。每页最多 100 条，排除作者与无有效身份的记录。返回文本最多 300 个 UTF-16 代码单元，过滤电话号码和邮箱。观众摘要按目标和来源隔离。没有可靠变更序号，不能仅凭最大编号推断删除或修改，检查流程需定期从头核对。

业务库对每页读取与状态变更加锁排序。暂停或撤销后旧版本不能再取页，已取得的内容和已发送给模型的数据无法收回。业务库事务不能覆盖模型调用和 Agent 库，后续接入时须在模型调用前、提交前、展示及投递前重新核对版本。当前没有跨库原子撤销保证。
