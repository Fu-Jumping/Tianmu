CREATE TABLE agent_companion_timer (
    goal_id CHAR(36) NOT NULL PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL,
    owner_user_id VARCHAR(64) NOT NULL,
    video_id BIGINT NOT NULL,
    goal_version BIGINT NOT NULL,
    next_due DATETIME(6),
    failures INT NOT NULL DEFAULT 0,
    INDEX due_timer (next_due)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE agent_companion_event (
    goal_id CHAR(36) NOT NULL PRIMARY KEY,
    goal_version BIGINT NOT NULL,
    available_at DATETIME(6) NOT NULL,
    lease_id CHAR(36),
    INDEX ready_event (available_at),
    FOREIGN KEY (goal_id) REFERENCES agent_companion_timer(goal_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
