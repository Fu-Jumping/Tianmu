# 离线运行最小 Agent

在 `agent/` 目录使用 JDK 17 即可。编译和运行都无需 Jackson、Maven 或外部服务。

```sh
javac -encoding UTF-8 -sourcepath src/main/java -d target/minimal examples/MinimalAgent.java
java -cp target/minimal MinimalAgent 19 23
```

```text
Tool: add(19, 23) -> 42
Answer: 42
```

省略参数时使用 19 和 23。两个输入均为 Java int，求和使用 long。程序自检两轮决策、一次工具调用以及最终答案。

## 验证范围

[示例](MinimalAgent.java) 实现 [AgentLoop](../src/main/java/com/tianmu/agent/runtime/loop/AgentLoop.java) 的 Host 和 Turn。第一轮用确定性决策请求 add，工具读取调用参数并提交 Sum。第二轮从结果生成回答。循环推进和终态提案由生产代码处理，宿主只把答案写到控制台。

示例通过 [LoopProtocol](../src/main/java/com/tianmu/agent/core/LoopProtocol.java) 接入自己的 Add、Sum 和字符串答案。CI 只允许编译示例、AgentLoop、LoopProtocol、AgentException 和 StopReason，避免引入业务类型。

本例只测循环边界，未调用真实模型、生产工具调度、审批、持久化或 ResponseDelivery。
