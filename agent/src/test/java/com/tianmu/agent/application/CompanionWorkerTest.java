package com.tianmu.agent.application;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class CompanionWorkerTest {
    @Test void stalledCheckCannotStarveFollowups() throws Exception {
        var service = mock(CompanionCheckService.class);
        var checking = new CountDownLatch(1);
        var reviewed = new CountDownLatch(1);
        doAnswer(call -> {
            checking.countDown();
            reviewed.await();
            throw new IllegalStateException();
        }).when(service).poll(any());
        doAnswer(call -> {
            checking.await();
            reviewed.countDown();
            return null;
        }).when(service).pollFollowups(any());
        var worker = new CompanionWorker(service);
        try {
            worker.start();
            assertTrue(reviewed.await(5,TimeUnit.SECONDS));
        } finally {
            worker.close();
        }
    }
}
