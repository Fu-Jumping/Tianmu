ALTER TABLE agent_companion_evidence ADD COLUMN fingerprint CHAR(64);
CREATE TABLE agent_companion_scan (
    tenant_id VARCHAR(64) NOT NULL, owner_user_id VARCHAR(64) NOT NULL, goal_id CHAR(36) NOT NULL,
    comment_after BIGINT NOT NULL DEFAULT 0, danmaku_after BIGINT NOT NULL DEFAULT 0,
    running CHAR(36), deadline DATETIME(6),
    PRIMARY KEY (tenant_id,owner_user_id,goal_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE agent_companion_check (
    tenant_id VARCHAR(64) NOT NULL, owner_user_id VARCHAR(64) NOT NULL, goal_id CHAR(36) NOT NULL,
    request_id CHAR(36) NOT NULL, goal_version BIGINT NOT NULL,
    started_at DATETIME(6) NOT NULL, outcome VARCHAR(20) NOT NULL,
    scanned INT NOT NULL DEFAULT 0, pending INT NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id,owner_user_id,goal_id,request_id),
    INDEX recent_checks (tenant_id,owner_user_id,goal_id,started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
