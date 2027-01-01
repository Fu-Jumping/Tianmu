CREATE TABLE agent_companion_followup (
    tenant_id VARCHAR(64) NOT NULL, owner_user_id VARCHAR(64) NOT NULL,
    goal_id CHAR(36) NOT NULL, goal_version BIGINT NOT NULL, finding_id CHAR(36) NOT NULL,
    video_id BIGINT NOT NULL, next_goal CHAR(36) NOT NULL, next_version BIGINT NOT NULL, next_video BIGINT NOT NULL,
    source ENUM('COMMENT','DANMAKU') NOT NULL,
    original_ms BIGINT NOT NULL, next_ms BIGINT NOT NULL, effective_ms BIGINT NOT NULL,
    hours_count INT NOT NULL, due_ms BIGINT NOT NULL, deadline_ms BIGINT NOT NULL,
    state ENUM('WAITING','RUNNING','READY','LIMIT','EMPTY','FAILED','EXPIRED','CHANGED') NOT NULL,
    started_ms BIGINT, model_name VARCHAR(128), prompt_version VARCHAR(64),
    sample_hash CHAR(64), matches_mask VARCHAR(400),
    PRIMARY KEY(tenant_id,owner_user_id,goal_id,goal_version,finding_id),
    INDEX due_review(state,due_ms)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
