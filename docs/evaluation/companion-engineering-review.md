# Phase 7.3 · 工程复用与维护成本评审

基线 `5f8cb25` · 2027-01-02 · 关联 [#109](https://github.com/Hanaroku152/EchoFrame/issues/109)、[#110](https://github.com/Hanaroku152/EchoFrame/issues/110)、[状态恢复评审 #144](https://github.com/Hanaroku152/EchoFrame/pull/144)

**结论。保留两条执行路径和现有工具协议。优先合并改变时必须同步的规则，减少只给测试使用的生产入口。** 本轮没有发现需要更换框架的理由。状态恢复问题仍优先于一般清理工作。

## 1. 应该共用的代码

| 位置 | 观察 | 最小调整和验证 |
| --- | --- | --- |
| [PreparationService](../../agent/src/main/java/com/tianmu/agent/preparation/PreparationService.java#L391) 与 [PreparationResolver](../../agent/src/main/java/com/tianmu/agent/preparation/PreparationResolver.java#L80) | adaptive 路径委托给解析器，另一条路径保留独立编排。两边有 8 个相同的方法体，包含任务授权和模型条件校验。新增意图或修改条件时容易只改一边。 | 复用解析器内的包级方法。保留各自的候选查找、校验时机、情绪分支和超时。下一步消除解析器反向调用服务的 safeRewrite，连同它依赖的纯函数一起调整。 |
| [DeepSeekClient](../../agent/src/main/java/com/tianmu/agent/model/deepseek/DeepSeekClient.java#L465) 与 [VideoModelClient](../../agent/src/main/java/com/tianmu/agent/video/VideoModelClient.java#L463) | stripCodeFence 和 repairInnerQuotes 两份实现相同，分别为 10 行和 42 行。调用方对失败、视频字幕恢复、工具协议有不同要求。 | 只共享这两个纯文本函数，覆盖嵌套引号、反斜线、代码围栏和无法修复的输入。原生工具参数继续走严格解析。不要合并 HTTP 客户端。 |
| [扫描](../../agent/src/main/java/com/tianmu/agent/adapters/storage/MysqlCompanionChecks.java#L114) 与 [回访](../../agent/src/main/java/com/tianmu/agent/adapters/storage/MysqlCompanionFollowup.java#L130) | 共用了 callsToday，但两处分别写自动额度 6。扫描允许接管过期占用，回访要求 running 为空。后一处差异已经造成到期回访等待。 | 修复恢复逻辑时共用扫描行准入与过期处理。自动额度只定义一次，保留手动第 7 次的特殊语义。并发覆盖最后一个额度、正常占用、过期占用和旧任务迟到。 |

**做过一次隔离试改。** 将 validIntent、authorizeTask、missingSatisfied、sameTask、intentFor、hostSelection、defaultFields、validConditions 收到现有 PreparationResolver。两个文件新增 25 行、删除 84 行，净减 59 行。没有引入接口、模块或依赖。编译全部 Agent 主代码和测试代码，定向运行 190 项，失败、错误、跳过均为 0。试改仅在临时副本运行，未合入。测试通过不能证明两种路径在所有输入下等价，正式改动前应补同一请求的双路径断言，区分预期差异。

## 2. 可以简化的抽象

### 报告投影有两套输入语义

[ReportTaskStateView](../../agent/src/main/java/com/tianmu/agent/application/ReportTaskStateView.java#L9) 用 Supplier 兼容两种构造方式。仓库主代码唯一调用点 [BusinessTaskExecutionPolicy.project](../../agent/src/main/java/com/tianmu/agent/application/BusinessTaskExecutionPolicy.java#L159) 传入构造时的 Input；[单测](../../agent/src/test/java/com/tianmu/agent/application/ReportTaskStateViewTest.java) 的四个构造点都从可变执行状态重新取快照。测试能验证映射规则，但输入生命周期与实际调用不同。

建议让投影只接收 Input。先将单测改成分别传入执行前后的快照，确认旧快照不发生变化，再核对外部使用情况，移除无调用的旧入口。无需再为投影引入工厂。

### 上下文的便利构造方法主要服务测试

[ModelContext](../../agent/src/main/java/com/tianmu/agent/core/AgentTypes.java#L114) 有 16 个字段，除规范构造器外还有 8 个重载。主代码里直接使用 new ModelContext 的 5 个位置，有 3 个在类型自身的复制方法中。测试中检出 43 个直接构造点。这个数量描述修改波及面，不能直接说明某个重载可删。

建议先在测试目录用具名样例收敛常见构造方式。保留不可变拷贝、工具约束和版本兼容。新增能力时避免为每个可选字段再补一个生产重载，也不要把类型改成无约束的 Map。

## 3. 容易被绿灯掩盖的工程问题

**P1 · 前端专项没有进入常规 CI。** [工作流](../../.github/workflows/ci.yml#L30)运行单测、站点构建、Pages 构建和 Playwright。[Playwright 配置](../../front/playwright.config.cjs)仅发现 tests/browser 下的测试，并启动 Pages 预览。搭档路由只在非 Pages 且开关开启时注册。[专项脚本](../../front/scripts/check-companion.cjs)在 scripts 下，未找到工作流调用。建议安装浏览器后单独构建开启搭档的站点，紧接着执行该脚本，之后再构建 Pages 运行原测试。保留默认关闭的发布行为。增加多目标切换和发布返回案例，避免脚本只验证顺利路径。

**P1 · 场景措辞被写成通用拦截规则。** [草稿校验](../../agent/src/main/java/com/tianmu/agent/interaction/CreatorDraftPreparation.java#L10)在模型保存前触发纠正。用 JDK 17 提取同一组表达式并按原规则去空白，观察到以下结果。这是规则命中测试，不代表最终实际发送内容。

| 合成输入 | 当前规则 | 评价 |
| --- | --- | --- |
| Path 必须加到系统环境变量。 | 命中 | 符合已有用例 |
| “Path 必须加到系统环境变量”这个说法不准确。 | 命中 | 反驳也被要求纠正 |
| 把 Path 放在用户变量里肯定不行，得改成系统级。 | 未命中 | 换一种措辞即遗漏 |
| 我没说下一期会补拍。 | 命中 | 忽略否定语义 |

建议将确定性校验与语义提醒分级。编号、权限、时间范围、人工确认仍强制校验。先将引述、否定、同义改写、跨领域样例加入回归集，统计误拦与漏拦，再决定哪些低置信度提示可改成作者核对。保留现有发布保护，避免为每个教程主题追加运行时正则。

**P2 · 独立装配和 Spring 装配可能漂移。** [AgentRuntimeFactory](../../agent/src/main/java/com/tianmu/agent/application/AgentRuntimeFactory.java) 在测试里有 36 处直接调用，主代码未检出调用。独立装配使用无参业务策略和默认完成规则，省略的制品校验器使用 NONE；Spring 运行时注入策略、校验器与可选组件。[DeliveryService](../../agent/src/main/java/com/tianmu/agent/application/DeliveryService.java#L21) 还带有手动创建的默认完成规则。没有证明现在行为冲突。建议为同一合成报告、空材料和草稿各跑两种装配，明确哪些差异是允许的。生产新增完成规则时同步检验测试装配。

**P2 · 后台故障信息难以定位。** [CompanionWorker](../../agent/src/main/java/com/tianmu/agent/application/CompanionWorker.java#L29) 最外层只记录异常类名。检查和回访共享一次轮询，单看这一条日志无法识别失败阶段。优先补阶段、稳定错误码、耗时和最老待执行时间。日志不得记录原话、密钥或模型请求体。先用模拟回源超时验证能区分检查失败与回访失败。

## 4. 这些边界值得保留

- [AgentLoop](../../agent/src/main/java/com/tianmu/agent/runtime/loop/AgentLoop.java) 的宿主协议有独立最小示例和测试。ContextAuthority 有转写、视频回答和记忆三种实现，OperationHandler 承接两类异步工作。不能只数接口实现个数来判断是否多余。
- 评论和弹幕分别暴露工具，共享 CreatorDraftPreparation。种类、参数及时间约束可独立演进。两个薄入口无需合成一个带更多可选参数的工具。
- Agent 端与业务端都校验发布内容。两端分别对预览和实际写入负责，应共享边界用例，不能删除业务端校验。
- 先按共同变化原因整理代码。文件长度只用于定位阅读入口，不据此拆出更多服务、策略层或基础类。

## 5. 执行顺序

1. 先处理已复现的状态恢复问题，并把真实失败场景纳入自动回归。前端专项单独接入 CI。
2. 单独提交准备阶段八个方法的复用。下一次独立处理模型文本修复，避免解析行为与路由行为同时变化。
3. 为草稿规则建立反例集。统一报告快照测试入口，补装配差异测试。收敛上下文重载只随实际调用迁移进行。

本轮以静态调用点、源代码方法体对照和隔离试改为依据。调用点统计未分析仓库外消费者、反射或所有方法引用。仅评审文档进入仓库。没有全量 verify、真实模型复跑、在线发布或部署。
