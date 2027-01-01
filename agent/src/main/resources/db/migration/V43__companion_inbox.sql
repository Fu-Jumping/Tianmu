CREATE TABLE agent_companion_todo (
    tenant_id VARCHAR(64) NOT NULL, owner_user_id VARCHAR(64) NOT NULL, goal_id CHAR(36) NOT NULL,
    goal_version BIGINT NOT NULL, finding_id CHAR(36) NOT NULL,
    response ENUM('OPEN','DONE','INACCURATE','MUTED') NOT NULL DEFAULT 'OPEN',
    PRIMARY KEY (tenant_id,owner_user_id,goal_id,goal_version,finding_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE agent_companion_delivery (
    tenant_id VARCHAR(64) NOT NULL, owner_user_id VARCHAR(64) NOT NULL, goal_id CHAR(36) NOT NULL,
    goal_version BIGINT NOT NULL, finding_id CHAR(36) NOT NULL,
    sequence_no BIGINT NOT NULL, comments INT NOT NULL, danmaku INT NOT NULL,
    state ENUM('DEFERRED','UNREAD','READ','CANCELLED') NOT NULL,
    sent_at DATETIME(6),
    PRIMARY KEY (tenant_id,owner_user_id,goal_id,goal_version,finding_id,sequence_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
