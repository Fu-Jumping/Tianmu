package com.orangecode.tianmu.application;

import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

@Component
@ConditionalOnProperty(name = "tianmu.comment-watch.enabled", havingValue = "true")
public class CommentWatchWorker {
    private static final Logger log = LoggerFactory.getLogger(CommentWatchWorker.class);
    private final CommentWatch watch;
    private final CommentWatchModel model;
    private final ScheduledExecutorService scheduler = Executors.newScheduledThreadPool(3, job -> {
        var thread = new Thread(job, "comment-watch-worker");
        thread.setDaemon(true);
        return thread;
    });

    public CommentWatchWorker(CommentWatch watch, CommentWatchModel model) {
        this.watch = watch;
        this.model = model;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void start() {
        scheduler.scheduleWithFixedDelay(this::autoEnable, 0, 5, TimeUnit.SECONDS);
        scheduler.scheduleWithFixedDelay(this::review, 0, 5, TimeUnit.SECONDS);
        scheduler.scheduleWithFixedDelay(this::deliver, 0, 5, TimeUnit.SECONDS);
    }

    void autoEnable() {
        try {
            watch.autoEnableNewPublishedVideos();
        } catch (RuntimeException e) {
            log.warn("comment_watch_auto_enable_failed", e);
        }
    }

    void review() {
        try {
            for (long video : watch.dueVideos()) {
                CommentWatch.ReviewBatch claimedBatch = null;
                try {
                    if (!model.enabled()) {
                        watch.process(video);
                    } else {
                        claimedBatch = watch.claimReviewBatch(video);
                        if (claimedBatch == null) {
                            continue;
                        }
                        if (claimedBatch.items().isEmpty()) {
                            watch.process(video, claimedBatch, java.util.Map.of());
                        } else {
                            var result = model.suggestWithUsage(claimedBatch.video(), claimedBatch.items());
                            if (Thread.currentThread().isInterrupted()) return;
                            watch.recordUsageLogs(video, claimedBatch.ownerId(), result.usageLogs());
                            if (result.retryableFailure() && watch.shouldBackoffRetryableReview(video)) {
                                if (!result.suggestions().isEmpty()) {
                                    watch.processPartialAndBackoff(video, claimedBatch, result.suggestions());
                                } else {
                                    watch.backoffReview(video, claimedBatch.nextRunAt());
                                }
                                continue;
                            }
                            watch.process(video, claimedBatch, result.suggestions());
                        }
                    }
                } catch (RuntimeException | StackOverflowError e) {
                    log.warn("comment_watch_batch_failed videoId={}", video, e);
                    try {
                        if (claimedBatch != null) {
                            watch.backoffReview(video, claimedBatch.nextRunAt());
                        } else {
                            watch.backoffReview(video);
                        }
                    } catch (RuntimeException backoffErr) {
                        log.warn("comment_watch_backoff_failed videoId={}", video, backoffErr);
                    }
                }
            }
        } catch (RuntimeException e) {
            log.warn("comment_watch_review_poll_failed", e);
        }
    }

    void deliver() {
        try {
            for (var job : watch.dueDeliveries()) {
                try {
                    watch.deliver(job);
                } catch (RuntimeException e) {
                    log.warn("comment_watch_delivery_failed commentId={} attempt={}", job.commentId(), job.attempts() + 1, e);
                    try {
                        watch.retryLater(job);
                    } catch (RuntimeException retryErr) {
                        log.warn("comment_watch_retry_later_failed commentId={}", job.commentId(), retryErr);
                    }
                }
            }
        } catch (RuntimeException e) {
            log.warn("comment_watch_delivery_poll_failed", e);
        }
    }

    @PreDestroy
    public void stop() {
        scheduler.shutdownNow();
        try {
            scheduler.awaitTermination(5, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
