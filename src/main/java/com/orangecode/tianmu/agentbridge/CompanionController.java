package com.orangecode.tianmu.agentbridge;

import com.orangecode.tianmu.application.CurrentUser;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;

@RestController
@ConditionalOnProperty(name={"agent.bridge.enabled","companion.enabled"}, havingValue="true")
public class CompanionController {
    public record Goal(UUID id, String video, String title, String state, long version, String expiresUtc) {}
    public record Create(long video, boolean consent) {}
    public record Change(long version, String state) {}
    public record Page(UUID id, long version, String source, long after) {}
    public record Row(String id, String text, String parent, Long playbackMs, String viewer) {}
    private record Grant(long video, long owner, String state, Double duration) {}
    private final JdbcTemplate db;
    private final CurrentUser user;
    private final BridgeProperties config;
    private final byte[] secret;

    public CompanionController(JdbcTemplate db, CurrentUser user, BridgeProperties config,
                               @Value("${companion.read-token:}") String token) {
        if (token.isBlank() || token.length() < 32) throw new IllegalArgumentException("Missing companion read token");
        this.db = db;
        this.user = user;
        this.config = config;
        secret = token.getBytes(StandardCharsets.UTF_8);
    }

    @GetMapping("/creator/companion")
    public List<Goal> list() {
        return db.query("""
                SELECT g.goal_id,g.video_id,v.title,g.version,g.expires_at,
                    CASE WHEN g.state='REVOKED' THEN g.state WHEN g.expires_at<=UTC_TIMESTAMP(6) THEN 'EXPIRED'
                    WHEN v.video_id IS NULL THEN 'UNAVAILABLE' ELSE g.state END effective
                FROM companion_goal g LEFT JOIN video v ON v.video_id=g.video_id AND v.user_id=g.owner_id AND v.is_delete=0
                WHERE g.tenant_id=? AND g.owner_id=? ORDER BY g.created_at DESC
                """, (r,i) -> new Goal(UUID.fromString(r.getString(1)),r.getString(2),r.getString(3),r.getString(6),
                r.getLong(4),r.getString(5)), config.tenantId(), user.requireUserId());
    }

    @PostMapping("/creator/companion")
    public UUID create(@RequestBody Create request) {
        long owner = user.requireUserId();
        if (!request.consent() || request.video() <= 0) throw new BridgeException("CONSENT_REQUIRED",400);
        UUID id = UUID.randomUUID();
        if (db.update("""
                INSERT INTO companion_goal(goal_id,tenant_id,owner_id,video_id,expires_at)
                SELECT ?,?,user_id,video_id,UTC_TIMESTAMP(6)+INTERVAL 30 DAY
                FROM video WHERE user_id=? AND video_id=? AND is_delete=0
                """, id.toString(), config.tenantId(), owner, request.video()) != 1) throw missing();
        return id;
    }

    @PostMapping("/creator/companion/{id}")
    public void change(@PathVariable UUID id, @RequestBody Change change) {
        if (!Set.of("ACTIVE","PAUSED","REVOKED").contains(Objects.toString(change.state(),"")))
            throw new BridgeException("INVALID_STATE",400);
        if (db.update("""
                UPDATE companion_goal SET state=?,version=version+1
                WHERE tenant_id=? AND owner_id=? AND goal_id=? AND version=? AND state<>'REVOKED'
                AND state<>? AND (?='REVOKED' OR expires_at>UTC_TIMESTAMP(6))
                """,change.state(),config.tenantId(),user.requireUserId(),id.toString(),change.version(),
                change.state(),change.state()) != 1) throw missing();
    }

    @PostMapping("/internal/agent/companion/page")
    @Transactional
    public ResponseEntity<List<Row>> page(@RequestHeader(value="X-Companion-Token",required=false) String token,
                                          @RequestBody Page page) throws GeneralSecurityException {
        if (token == null || !MessageDigest.isEqual(secret,token.getBytes(StandardCharsets.UTF_8)))
            throw new BridgeException("UNAUTHORIZED",401);
        boolean comment = "COMMENT".equals(page.source());
        if ((!comment && !"DANMAKU".equals(page.source())) || page.after()<0 || page.id()==null)
            throw new BridgeException("INVALID_PAGE",400);
        var videos = db.query("""
                SELECT g.video_id,g.owner_id,u.state,v.duration FROM companion_goal g
                JOIN video v ON v.video_id=g.video_id AND v.user_id=g.owner_id AND v.is_delete=0
                JOIN user u ON u.user_id=g.owner_id AND u.is_delete=0
                WHERE g.tenant_id=? AND g.goal_id=? AND g.version=? AND g.state='ACTIVE'
                AND g.expires_at>UTC_TIMESTAMP(6) FOR SHARE
                """, (r,i) -> new Grant(r.getLong(1),r.getLong(2),r.getString(3),r.getObject(4,Double.class)),
                config.tenantId(),page.id().toString(),page.version());
        if (videos.size()!=1 || !config.activeUserStates().contains(videos.get(0).state())) throw missing();
        var grant = videos.get(0);
        var mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret,"HmacSHA256"));
        String sql = comment ? """
                SELECT c.comment_id,c.content,p.content,NULL,c.user_id FROM comment c
                LEFT JOIN comment p ON p.video_id=c.video_id AND p.comment_id=c.parent_comment_id
                WHERE c.video_id=? AND c.comment_id>? AND c.user_id>0 AND c.user_id<>?
                ORDER BY c.comment_id LIMIT 100
                """ : """
                SELECT bullet_id,content,NULL,ROUND(playback_time*1000),user_id FROM bullet
                WHERE video_id=? AND bullet_id>? AND user_id>0 AND user_id<>?
                ORDER BY bullet_id LIMIT 100
                """;
        var rows = db.query(sql, (r,i) -> {
            String identity = page.id()+"/"+page.source()+"/"+r.getString(5);
            String hash = HexFormat.of().formatHex(mac.doFinal(identity.getBytes(StandardCharsets.UTF_8)));
            Long ms = r.getObject(4,Long.class);
            if (ms!=null && (ms<0 || grant.duration()==null || ms>=grant.duration()*1000)) ms=null;
            return new Row(r.getString(1), clean(r.getString(2)), clean(r.getString(3)), ms, hash);
        },grant.video(),page.after(),grant.owner());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(rows);
    }

    private static String clean(String text) {
        if (text==null) return null;
        String value = BusinessDanmakuAnalysis.redact(text);
        return value.substring(0,Math.min(300,value.length()));
    }
    private static BridgeException missing() { return new BridgeException("GOAL_UNAVAILABLE",404); }
    @ExceptionHandler(BridgeException.class)
    ResponseEntity<Map<String,String>> failure(BridgeException e) {
        return ResponseEntity.status(e.status()).body(Map.of("code",e.code()));
    }
}
