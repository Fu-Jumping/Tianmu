ALTER TABLE agent_companion_evidence ADD COLUMN batch_id CHAR(36);

CREATE TABLE agent_companion_finding (
    tenant_id VARCHAR(64) NOT NULL,
    owner_user_id VARCHAR(64) NOT NULL,
    goal_id CHAR(36) NOT NULL,
    finding_id CHAR(36) NOT NULL,
    title VARCHAR(80) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (tenant_id, owner_user_id, goal_id, finding_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE agent_companion_batch (
    tenant_id VARCHAR(64) NOT NULL,
    owner_user_id VARCHAR(64) NOT NULL,
    goal_id CHAR(36) NOT NULL,
    batch_id CHAR(36) NOT NULL,
    model_name VARCHAR(128) NOT NULL,
    prompt_version VARCHAR(64) NOT NULL,
    revisions JSON NOT NULL,
    charged_tokens BIGINT NOT NULL,
    estimated BOOLEAN NOT NULL,
    committed BOOLEAN NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (tenant_id, owner_user_id, goal_id, batch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
