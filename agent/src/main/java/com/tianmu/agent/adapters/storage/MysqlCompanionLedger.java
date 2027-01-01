package com.tianmu.agent.adapters.storage;

import com.tianmu.agent.core.AgentTypes.AccessScope;
import com.tianmu.agent.core.FeedbackAnalysis.Source;
import org.springframework.jdbc.core.JdbcTemplate;

import javax.sql.DataSource;
import java.util.*;

/** One authorized goal. The caller supplies a current creator scope and monotonically increasing source revisions. */
public final class MysqlCompanionLedger {
    public record Key(Source source, long video, long feedback, long revision) {
        public Key {
            Objects.requireNonNull(source);
            if (video <= 0 || feedback <= 0 || revision < 0) throw new IllegalArgumentException("Invalid feedback key");
        }
    }

    public record Evidence(Key key, String viewerHash, Long playbackMs) {}

    private final JdbcTemplate db;
    private final AccessScope owner;
    private final UUID goal;

    public MysqlCompanionLedger(DataSource source, AccessScope owner, UUID goal) {
        db = new JdbcTemplate(source);
        this.owner = Objects.requireNonNull(owner);
        this.goal = Objects.requireNonNull(goal);
    }

    public void observe(Key key, String viewerHash, Long playbackMs) {
        if (viewerHash == null || !viewerHash.matches("[0-9a-f]{64}") ||
                playbackMs != null && (playbackMs < 0 || key.source() != Source.DANMAKU))
            throw new IllegalArgumentException("Invalid feedback metadata");
        write(key, viewerHash, playbackMs);
    }

    public void delete(Key key) {
        write(key, null, null);
    }

    private void requireVideo(long video) {
        if (!owner.videoIds().contains(video)) throw new SecurityException("Outside creator scope");
    }

    private void write(Key key, String viewerHash, Long playbackMs) {
        requireVideo(key.video());
        // Assign revision last. Equal revisions preserve classification and older replays cannot revive tombstones.
        db.update("""
                INSERT INTO agent_companion_evidence
                (tenant_id,owner_user_id,goal_id,source,video_id,feedback_id,revision,viewer_hash,playback_ms)
                VALUES (?,?,?,?,?,?,?,?,?) AS incoming
                ON DUPLICATE KEY UPDATE
                finding_id=IF(incoming.revision>agent_companion_evidence.revision,NULL,agent_companion_evidence.finding_id),
                viewer_hash=IF(incoming.revision>agent_companion_evidence.revision,incoming.viewer_hash,agent_companion_evidence.viewer_hash),
                playback_ms=IF(incoming.revision>agent_companion_evidence.revision,incoming.playback_ms,agent_companion_evidence.playback_ms),
                revision=GREATEST(incoming.revision,agent_companion_evidence.revision)
                """, owner.tenantId(), owner.userId(), goal.toString(), key.source().name(), key.video(),
                key.feedback(), key.revision(), viewerHash, playbackMs);
    }

    public boolean assign(Key key, UUID finding) {
        requireVideo(key.video());
        return db.update("""
                UPDATE agent_companion_evidence SET finding_id=?
                WHERE tenant_id=? AND owner_user_id=? AND goal_id=? AND source=? AND video_id=?
                AND feedback_id=? AND revision=? AND viewer_hash IS NOT NULL AND finding_id IS NULL
                """, finding.toString(), owner.tenantId(), owner.userId(), goal.toString(), key.source().name(),
                key.video(), key.feedback(), key.revision()) == 1;
    }

    public List<Evidence> evidence(UUID finding) {
        return db.query("""
                SELECT source,video_id,feedback_id,revision,viewer_hash,playback_ms FROM agent_companion_evidence
                WHERE tenant_id=? AND owner_user_id=? AND goal_id=? AND finding_id=?
                ORDER BY source,video_id,feedback_id
                """, (rs, i) -> {
            long video = rs.getLong("video_id");
            requireVideo(video);
            return new Evidence(new Key(Source.valueOf(rs.getString("source")), video,
                    rs.getLong("feedback_id"), rs.getLong("revision")), rs.getString("viewer_hash"),
                    rs.getObject("playback_ms", Long.class));
        }, owner.tenantId(), owner.userId(), goal.toString(), finding.toString());
    }

    public Map<Source,Integer> viewers(UUID finding) {
        Map<Source,Set<String>> distinct = new EnumMap<>(Source.class);
        for (Evidence e : evidence(finding))
            distinct.computeIfAbsent(e.key().source(), ignored -> new HashSet<>()).add(e.viewerHash());
        Map<Source,Integer> counts = new EnumMap<>(Source.class);
        distinct.forEach((source, viewers) -> counts.put(source, viewers.size()));
        return counts;
    }
}
