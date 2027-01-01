# 离线运行最小 Agent

在 `agent/` 目录使用 JDK 17。将 Jackson 2.19.2 的 annotations、core 和 databind 三个 JAR 放在同一目录，替换下方的 `/path/to/jackson`。无需启动 Spring、数据库、视频服务或模型服务。

```sh
javac -encoding UTF-8 -cp "/path/to/jackson/*" -sourcepath src/main/java -d target/minimal examples/MinimalAgent.java
java -cp target/minimal MinimalAgent 19 23
```

```text
Tool: add(19, 23) -> 42
Answer: 42
```

省略参数时使用 19 和 23。两个输入均为 Java int，求和使用 long。程序自检两轮决策、一次工具调用以及最终答案。

## 验证范围

[示例](MinimalAgent.java) 实现 [AgentLoop](../src/main/java/com/tianmu/agent/runtime/loop/AgentLoop.java) 的 Host 和 Turn。第一轮用确定性决策请求 add，工具读取调用参数并提交 ToolResult。第二轮从结果生成回答。循环推进和终态提案由生产代码处理，宿主只把答案写到控制台。

在 b2aa794 上，仅编译 AgentLoop 就生成了 161 个 class 文件，含内部类。它引用的 [AgentTypes](../src/main/java/com/tianmu/agent/core/AgentTypes.java) 同时声明工具协议、访问范围和模型上下文，编译会涉及视频、弹幕、反馈分析类型及 Jackson。运行以上示例时类路径无需 Jackson。可用 `java -verbose:class -cp target/minimal MinimalAgent` 检查实际加载的类。

本例只测循环边界，未调用 ModelPort、生产工具调度、审批、持久化或 ResponseDelivery。它不提供对外发布能力。若要提取独立内核，先隔离循环所需的消息类型，再用相同命令移除编译类路径验证。
