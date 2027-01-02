package com.tianmu.agent.adapters.storage;

import com.tianmu.agent.adapters.storage.MysqlCompanionSchedule.Goal;
import com.tianmu.agent.core.AgentException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.dao.DuplicateKeyException;

import javax.sql.DataSource;
import java.util.UUID;

public final class MysqlCompanionActions {
    private final JdbcTemplate db;

    public MysqlCompanionActions(DataSource data) { db = new JdbcTemplate(data); }

    private static AgentException conflict() {
        return new AgentException("IDEMPOTENCY_CONFLICT","请求编号已用于其他操作");
    }

    public void reserve(Goal g,UUID finding,String action,UUID request,Long sequence,UUID session) {
        try {
            db.update("""
                    INSERT INTO agent_companion_action(tenant_id,owner_user_id,request_id,goal_id,finding_id,
                        goal_version,action,reply_sequence,session_id) VALUES(?,?,?,?,?,?,?,?,?)
                    """,g.tenant(),g.user(),request.toString(),g.id().toString(),finding.toString(),
                    g.version(),action,sequence,session.toString());
        } catch (DuplicateKeyException duplicate) {
            if (db.queryForObject("""
                    SELECT COUNT(*) FROM agent_companion_action WHERE tenant_id=? AND owner_user_id=? AND request_id=?
                    AND goal_id=? AND finding_id=? AND goal_version=? AND action=? AND reply_sequence <=> ? AND session_id=?
                    """,Integer.class,g.tenant(),g.user(),request.toString(),g.id().toString(),finding.toString(),
                    g.version(),action,sequence,session.toString())!=1) throw conflict();
        }
    }

    public void link(Goal g,UUID request,UUID run) {
        if (db.update("""
                UPDATE agent_companion_action SET run_id=? WHERE tenant_id=? AND owner_user_id=? AND request_id=?
                AND (run_id IS NULL OR run_id=?)
                """,run.toString(),g.tenant(),g.user(),request.toString(),run.toString())!=1) throw conflict();
    }
}
