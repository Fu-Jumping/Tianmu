package com.tianmu.agent.harness;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.tianmu.agent.application.AgentRuntimeFactory;
import com.tianmu.agent.core.AgentTypes.*;
import com.tianmu.agent.model.deepseek.*;
import com.tianmu.agent.prompt.PromptCatalog;
import com.tianmu.agent.runtime.RunState;
import com.tianmu.agent.runtime.control.*;
import com.tianmu.agent.skill.SkillCatalog;
import java.net.URI;
import java.time.*;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import static org.junit.jupiter.api.Assertions.*;

@EnabledIfSystemProperty(named = "local.video", matches = "true")
class LocalVideoTest {
    @Test void runCases() throws Exception {
        var mapper = new ObjectMapper().findAndRegisterModules();
        var props = new DeepSeekProperties(URI.create("http://127.0.0.1:18763/v1"), "local",
                "qwen4", "qwen4", Duration.ofSeconds(3), 384, 512, "qwen4", false);
        var model = new DeepSeekHarnessModel(new DeepSeekClient(props, mapper), props, mapper, new PromptCatalog());
        var policy = new LoopPolicy(6, Duration.ofMinutes(6), Duration.ofSeconds(120),
                Duration.ofSeconds(5), Duration.ofSeconds(120), 3, true);
        var day = LocalDate.now(ZoneId.of("Asia/Shanghai")).minusDays(1);
        var counts = Map.of(day, 128, day.minusDays(1), 96, day.minusDays(2), 0);
        String missingDate = "帮我查一下视频1001的弹幕数量。";
        var questions = List.of(
            "视频1001昨天收到了多少条弹幕？",
            "视频1001在" + day.minusDays(2) + "当天弹幕有多少条？",
            "视频1001昨天和前天各有多少条弹幕？哪天更多，多几条？",
            "视频1001昨天的弹幕数量是多少？按发送时间还是播放进度统计？用哪个时区？",
            "视频1001昨天有多少条弹幕？能据此说有多少个观众发了弹幕吗？",
            missingDate,
            "请查视频9999昨天的弹幕数量。",
            "视频1001昨天的弹幕数和昨天收到的弹幕总条数分别是多少？",
            "视频1001昨天的播放量是多少？",
            "视频1001昨天弹幕有多少条？互动率是不是比前天高？",
            "视频1001最近三个完整自然日每天的弹幕量以及总和是多少？");
        var failures = new ArrayList<String>();
        for (var question : questions) {
            try (var f = new HarnessLifecycleTest.Fixture();
                 var control = new LoopControl(policy);
                 var harness = new RuntimeHarness(f.tracer, f.dispatcher, f.transforms, control)) {
                var queries = new CopyOnWriteArrayList<MetricQuery>();
                var tools = HarnessLifecycleTest.dispatcher(new SkillCatalog(), (q, scope) -> {
                    queries.add(q);
                    var count = counts.get(q.date());
                    if (count == null) return null;
                    return new MetricData(q.videoId(), q.date(), q.metric(), count, "test-v1", "fixture",
                            Instant.now(), "Asia/Shanghai", true, true);
                }, harness);
                var run = new RunState(new AccessScope("demo", "alice", Set.of(1001L)), question);
                long start = System.nanoTime();
                AgentRuntimeFactory.create(model, tools, harness).execute(run);
                var s = run.snapshot();
                long millis = (System.nanoTime() - start) / 1_000_000;
                var calls = run.execution().exchanges().stream().map(x -> x.call().name() + x.call().arguments()).toList();
                System.out.println("RESULT " + mapper.writeValueAsString(Map.of(
                        "question", question, "ms", millis, "status", s.status(), "error", Optional.ofNullable(s.errorCode()),
                        "modelCalls", s.modelCalls(), "tools", calls, "queries", queries,
                        "answer", Optional.ofNullable(s.answer()), "clarification", Optional.ofNullable(s.clarification()))));
                if (question.equals(missingDate)) {
                    if (s.status() != Status.NEEDS_INPUT || !queries.isEmpty()) failures.add(question);
                } else if (s.status() != Status.SUCCEEDED && s.status() != Status.NEEDS_INPUT) failures.add(question);
                assertTrue(queries.stream().allMatch(q -> q.videoId() == 1001 && counts.containsKey(q.date())));
                assertEquals(queries.size(), new HashSet<>(queries).size(), question);
            }
        }
        assertTrue(failures.isEmpty(), failures.toString());
    }
}
