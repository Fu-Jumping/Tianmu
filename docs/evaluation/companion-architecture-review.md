# Phase 7.3 · 常驻搭档技术架构评审

2027-01-02 · 基线 `f76d58f` · [双执行架构 #108](https://github.com/Hanaroku152/EchoFrame/issues/108) · [前台 #109](https://github.com/Hanaroku152/EchoFrame/issues/109) · [常驻搭档 #110](https://github.com/Hanaroku152/EchoFrame/issues/110)

**建议保留双执行架构，状态恢复验收未通过。** 先修暂停与回访，再处理长事务和容量。当前没有证据支持引入工作流引擎、拆分部署或重写 Agent Loop。

## 一、执行边界

| 路径 | 现状 | 判断 |
| --- | --- | --- |
| 后台检查 | [Worker](../../agent/src/main/java/com/tianmu/agent/application/CompanionWorker.java) 固定延迟轮询，事件租约与目标扫描分别负责领取和准入。[检查服务](../../agent/src/main/java/com/tianmu/agent/application/CompanionCheckService.java)通过服务令牌和目标版本读取，模型仅返回结构化归类。 | 保留。模型不选工具，检查不依赖用户登录会话。后台回访也走这个执行器。 |
| 手动检查 | 核验登录身份和目标权限后复用同一检查与台账。 | 保留。手动与定时共用目标级准入和额度。 |
| 前台处理 | 打开待办后重新核对依据，最多三条原话进入独立运行。由 [AgentLoop](../../agent/src/main/java/com/tianmu/agent/runtime/loop/AgentLoop.java) 推进轮次，[AgentRuntime](../../agent/src/main/java/com/tianmu/agent/runtime/AgentRuntime.java) 管理预算、权限、工具与交付。 | 保留。后台不保存原文的约束不能直接套用到用户主动创建的对话。 |
| 对外发布 | [确认服务](../../agent/src/main/java/com/tianmu/agent/interaction/CreatorPublicationService.java)核对作者、视频、版本及所选条目，只有成功冻结草稿的一方可写。[业务端](../../src/main/java/com/orangecode/tianmu/agentbridge/CreatorPublication.java)检查作者与内容，另提供只读结果核对。 | 保留。未知结果禁止自动重发。冻结成功后、请求发出前崩溃仍缺明确的用户恢复路径。 |

两路在同一 Agent 进程内，后台独立线程不等于数据库与模型容量隔离。后台类别判断调用 [DeepSeekCompanionModel](../../agent/src/main/java/com/tianmu/agent/model/deepseek/DeepSeekCompanionModel.java) 一次。模型推理在台账结果事务外，[提交](../../agent/src/main/java/com/tianmu/agent/adapters/storage/MysqlCompanionLedger.java)中检查证据版本、写入归属并调用完成回调。崩溃后可重新读取待归类反馈，不能据此承诺输入完全相同或只计费一次。

## 二、已用 MySQL 复现

### P0 · 暂停恢复会让处理记录不可见，并使静音失效

[业务授权](../../src/main/java/com/orangecode/tianmu/agentbridge/CompanionController.java)每次改变状态都递增版本。[待办主键](../../agent/src/main/resources/db/migration/V43__companion_inbox.sql)包含版本，[刷新待办](../../agent/src/main/java/com/tianmu/agent/adapters/storage/MysqlCompanionInbox.java)按版本查询处理决定，却按目标读取历史发现。版本既用来拒绝旧执行，又决定是否能找回用户的决定。

用同一租户、作者、目标、视频及合成反馈，版本 1 静音一项并保存另一项。在存储层传入相当于暂停再恢复的版本 3。另用已经完成的回访核对状态。

| 记录 | 版本 1 | 版本 3 |
| --- | --- | --- |
| 静音发现 | MUTED | OPEN，未读序号 1 |
| 已记修改项 | DONE，有内容 | OPEN，内容为空。原版本记录仍在库中 |
| 回访索引 | READY | 无此记录 |

**最小整改**。授权版本继续约束执行。对同一作者、同一目标、相同视频和范围，单独保留处理决定与修改记录。只有重新验证当前授权后才能加载，旧回访只展示历史状态，重新读原话需要新授权。不要移除全局版本条件或直接延续旧租约。

**复验**。串联业务暂停和恢复接口，验证旧任务不能读取或提交，新版本不会重复提醒，修改项可找回，自动检查仍关闭。撤销、换作者、换视频不得复用旧访问权限。

### P1 · 过期的扫描仍可能阻塞到期回访

[检查领取](../../agent/src/main/java/com/tianmu/agent/adapters/storage/MysqlCompanionChecks.java)允许接管过期扫描。[回访领取](../../agent/src/main/java/com/tianmu/agent/adapters/storage/MysqlCompanionFollowup.java)只接受 running 为空。模拟进程中断，写入已过期三分钟的非空占用。到期轮询后回访保持 WAITING，未调用模型。清除占用后再次轮询可达 READY。仅手动检查的目标可能没有下一次扫描替它清理。

**整改与复验**。两条路径共用扫描失效判定，在同一行锁内收回过期占用并结束遗留检查。回放无下一次扫描、正常租约仍有效、两个领取方并发、旧执行迟到四种情形。不得重复扣费或允许旧任务写入。

### P1 · 新一次修改无法正常重新安排回访

回访已 READY 后恢复待办，再保存不同修改项。用相同目标、时间和来源重新安排，数据库仍为 CHANGED。原因是恢复待办使旧回访失效，安排时相同主键只保留旧行。重复提交同一次计划与修改后重建计划缺少区分。

**整改与复验**。同一修改重复提交仍只创建一次计划。修改后由作者明确重建，旧任务不能覆盖新结果。若产品只允许一次，界面和接口均需明确拒绝并给出下一步，不能返回旧状态表示新安排。

## 三、代码走查风险，尚未压测或注入故障

| 优先级 | 证据和后果 | 建议与验收 |
| --- | --- | --- |
| P1 | 待办 refresh 先锁扫描行，再逐页访问业务服务。定时检查的完成回调还在提交事务内刷新待办。慢页可能延长持锁时间，令已经完成的模型结果回滚。 | 先记录持锁时长、回源页数、回滚和计费次数。优先将通知刷新改成可重试的独立步骤，保留可恢复的刷新标记。模拟回源超时，验证已归类结果不重复计费。 |
| P1 | [归类上限](../../agent/src/main/java/com/tianmu/agent/feedback/CompanionClassifier.java)每批 12 条。检查按评论、弹幕顺序累积后取前 12 条。每天 6 次自动额度在全部满批、无失败、无回访或手动占用时至多处理 72 条。单页读取 100 条不代表处理 100 条。 | 用连续新增评论和少量弹幕测两类最老待处理时间，评估交替取样。展示真实积压，不直接提高调用上限。 |
| P1 | Worker 每轮至多运行一次定时检查和一次回访，检查抛错会跳过当轮回访。固定延迟 10 秒，仅按空执行估算，每 15 分钟约 90 次定时检查，实际更少。不同目标没有按用户排他的执行约束。 | 先测到期延迟与最老事件年龄。让两类任务的单次失败互不阻塞。若确需每位用户仅一个任务，补用户维度并发测试，不能仅依赖单线程。 |
| P1 | 发布从 DRAFT 冻结为 PUBLISHING 后，若进程在调用业务端前退出，查询未命中仍保持冻结。 | 对“调用前中断”和“发出后丢回执”分别注入故障。结果不明确时仍只查不发，增加可追溯的人工核对路径。 |
| P2 | 处理时请求以随机请求号去重，传入标题与原话。已查看的创建与确认路径没有将目标、发现、运行和发布结果持久关联。 | 为创作者提供返回原发现的关联。以稳定发现编号计算采纳，不能从文本或标题猜测对应关系。 |

## 四、内核解耦判断

- **循环层已经可以独立保留。** AgentLoop 依赖宿主和协议，不解析视频、报告或草稿。业务的技能选择和异常提示在 [BusinessTaskExecutionPolicy](../../agent/src/main/java/com/tianmu/agent/application/BusinessTaskExecutionPolicy.java)，派发仍走统一工具校验。
- **运行接口还带业务类型。** [TaskExecutionPolicy.project](../../agent/src/main/java/com/tianmu/agent/runtime/spi/TaskExecutionPolicy.java)直接返回 ReportTaskState，[ModelContext](../../agent/src/main/java/com/tianmu/agent/core/AgentTypes.java)也携带报告状态。新增能力先留在任务策略和已有业务投影中。出现第二个同类需求时再提取最小协议，不扩展通用上下文里的业务字段。
- **后台编排与存储耦合更值得处理。** MysqlCompanionChecks 同时负责读取、预算、批次、模型和事务，MysqlCompanionFollowup 还决定提示词与趋势。先抽出扫描准入与回访状态转换的共享规则，保留事务边界和现有 MySQL 表，不做全模块重写。

## 五、验证边界

使用隔离的 MySQL 8.4.13 和 Redis 7.4.9，数据库按 [CI](../../.github/workflows/ci.yml) 使用 utf8mb4_bin。默认排序规则建库曾在 Flyway V7 外键处失败。测试包含 [存储集成测试](../../agent/src/test/java/com/tianmu/agent/MysqlStorageIntegrationTest.java) 的 companion 方法、两类架构约束、循环、运行时、草稿、发布、归类和回访。原代码 64 项通过，零跳过。另在隔离副本扩展两个存储用例，31 项通过，包含重复覆盖，不能与 64 相加。扩展断言用于确认异常现状，整改时需改为期望行为。

未执行全量 Maven verify、跨服务真实暂停、真实模型、真实发布、多实例压测或崩溃注入。评审不修改运行时。下一步先以业务接口串起版本变更，再对两个回访场景建立修复前失败的回归测试。
