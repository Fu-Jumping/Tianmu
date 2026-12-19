package com.orangecode.tianmu.controller;

import com.orangecode.tianmu.application.CommentWatch;
import com.orangecode.tianmu.application.CurrentUser;
import com.orangecode.tianmu.common.BaseResponse;
import com.orangecode.tianmu.common.ResultUtils;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/admin/comment-watch")
public class CommentWatchAdminController {
    private final CommentWatch watch;
    private final CurrentUser user;

    public CommentWatchAdminController(CommentWatch watch, CurrentUser user) {
        this.watch = watch;
        this.user = user;
    }

    @GetMapping("/monitor")
    public ResponseEntity<BaseResponse<CommentWatch.AdminMonitorReport>> monitor(
            @RequestParam(required = false) String range,
            @RequestParam(required = false) String groupBy) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(ResultUtils.success(watch.adminMonitor(user.requireUserId(), range, groupBy)));
    }
}
