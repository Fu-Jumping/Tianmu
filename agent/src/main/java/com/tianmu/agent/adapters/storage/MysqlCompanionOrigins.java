package com.tianmu.agent.adapters.storage;

import com.tianmu.agent.core.AgentException;
import com.tianmu.agent.core.AgentTypes.AccessScope;
import org.springframework.jdbc.core.JdbcTemplate;
import javax.sql.DataSource;
import java.util.*;

public final class MysqlCompanionOrigins {
    private final JdbcTemplate db;
    public MysqlCompanionOrigins(DataSource source) { db = new JdbcTemplate(source); }

    // Reserve before the remote grant so retries after a lost response reuse the same goal.
    public UUID reserve(AccessScope owner, UUID request, long video, UUID session) {
        String tenant = owner.tenantId(), user = owner.userId();
        String sid = Objects.toString(session,null);
        db.update("""
                INSERT INTO agent_companion_origin(tenant_id,owner_user_id,request_id,goal_id,video_id,session_id)
                SELECT ?,?,?,?,?,? FROM DUAL WHERE ? IS NULL OR EXISTS (
                    SELECT 1 FROM agent_session WHERE tenant_id=? AND owner_user_id=? AND session_id=?
                    AND status='OPEN' AND expires_at>UTC_TIMESTAMP(6))
                ON DUPLICATE KEY UPDATE goal_id=goal_id
                """,tenant,user,request.toString(),UUID.randomUUID().toString(),video,sid,sid,tenant,user,sid);
        var rows = db.queryForList("""
                SELECT goal_id,video_id,session_id FROM agent_companion_origin
                WHERE tenant_id=? AND owner_user_id=? AND request_id=?
                """,tenant,user,request.toString());
        if (rows.isEmpty()) throw new AgentException("SESSION_NOT_FOUND","Session unavailable");
        var row = rows.get(0);
        if (((Number)row.get("video_id")).longValue()!=video || !Objects.equals(row.get("session_id"),sid))
            throw new AgentException("IDEMPOTENCY_CONFLICT","Goal request changed");
        return UUID.fromString((String)row.get("goal_id"));
    }

    public Optional<UUID> source(MysqlCompanionSchedule.Goal goal) {
        return db.queryForList("""
                SELECT s.session_id FROM agent_companion_origin o JOIN agent_session s
                ON s.tenant_id=o.tenant_id AND s.owner_user_id=o.owner_user_id AND s.session_id=o.session_id
                WHERE o.tenant_id=? AND o.owner_user_id=? AND o.goal_id=? AND o.video_id=?
                AND s.status='OPEN' AND s.expires_at>UTC_TIMESTAMP(6)
                """,String.class,goal.tenant(),goal.user(),goal.id().toString(),goal.video())
                .stream().findFirst().map(UUID::fromString);
    }
}
