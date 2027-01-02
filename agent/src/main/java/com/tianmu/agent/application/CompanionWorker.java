package com.tianmu.agent.application;

import com.tianmu.agent.core.StopReason;
import com.tianmu.agent.runtime.control.CancellationToken;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.annotation.Profile;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import java.util.concurrent.*;

@Component
@Profile("business & deepseek")
@ConditionalOnProperty(name={"companion.enabled","companion.background.enabled"},havingValue="true")
public final class CompanionWorker {
    private static final Logger log = LoggerFactory.getLogger(CompanionWorker.class);
    private final CompanionCheckService service;
    private final CancellationToken stop = new CancellationToken();
    private final ScheduledExecutorService executor = Executors.newScheduledThreadPool(2,task -> {
        Thread thread = new Thread(task,"companion-worker");
        thread.setDaemon(true);
        return thread;
    });

    public CompanionWorker(CompanionCheckService service) { this.service = service; }

    @EventListener(ApplicationReadyEvent.class)
    public void start() {
        schedule("check", () -> service.poll(stop));
        schedule("follow-up", () -> service.pollFollowups(stop));
    }

    private void schedule(String kind,Runnable poll) {
        executor.scheduleWithFixedDelay(() -> {
            try { poll.run(); }
            catch (RuntimeException error) {
                if (!stop.cancelled()) log.warn("Companion {} interrupted: {}",kind,error.getClass().getSimpleName());
            }
        },0,10,TimeUnit.SECONDS);
    }

    @PreDestroy
    public void close() {
        stop.cancel(StopReason.SHUTDOWN);
        executor.shutdownNow();
    }
}
