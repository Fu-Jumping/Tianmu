CREATE TABLE agent_companion_origin (
    tenant_id VARCHAR(64) NOT NULL,
    owner_user_id VARCHAR(64) NOT NULL,
    request_id CHAR(36) NOT NULL,
    goal_id CHAR(36) NOT NULL,
    video_id BIGINT NOT NULL,
    session_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    PRIMARY KEY (tenant_id,owner_user_id,request_id),
    UNIQUE KEY uq_companion_origin_goal (goal_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
