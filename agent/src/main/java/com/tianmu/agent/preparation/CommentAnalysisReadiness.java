package com.tianmu.agent.preparation;

import com.tianmu.agent.core.PreparationTypes.*;
import org.springframework.stereotype.Component;
import java.time.*;
import java.util.*;

@Component
public final class CommentAnalysisReadiness implements QueryReadinessPolicy {
    public Optional<Clarification> validate(Input input) {
        if (!CommentAnalysisTask.requested(input.targetedQuery())) return Optional.empty();
        try {
            DanmakuReportTask.parse(input.targetedQuery(), input.businessDate(), input.requestedAt().atZone(ZoneId.of("Asia/Shanghai"))).checkTime(input.requestedAt());
            return Optional.empty();
        } catch (RuntimeException e) {
            return Optional.of(new Clarification(true, "想分析哪一期的评论？请提供一个视频编号，指定时间范围时请写明起止时间。"));
        }
    }
}
