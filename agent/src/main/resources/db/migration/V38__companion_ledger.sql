CREATE TABLE agent_companion_evidence (
    tenant_id VARCHAR(64) NOT NULL,
    owner_user_id VARCHAR(64) NOT NULL,
    goal_id CHAR(36) NOT NULL,
    source ENUM('COMMENT','DANMAKU') NOT NULL,
    video_id BIGINT NOT NULL,
    feedback_id BIGINT NOT NULL,
    revision BIGINT NOT NULL,
    viewer_hash CHAR(64),
    playback_ms BIGINT,
    finding_id CHAR(36),
    PRIMARY KEY (tenant_id, owner_user_id, goal_id, source, video_id, feedback_id),
    INDEX finding_evidence (tenant_id, owner_user_id, goal_id, finding_id),
    CHECK (viewer_hash IS NOT NULL OR (finding_id IS NULL AND playback_ms IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
