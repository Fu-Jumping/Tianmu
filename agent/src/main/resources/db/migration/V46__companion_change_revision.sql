-- A revised note starts a separate plan. Keep past attempts for the daily budget.
ALTER TABLE agent_companion_todo ADD COLUMN change_no BIGINT NOT NULL DEFAULT 0;
ALTER TABLE agent_companion_followup
    ADD COLUMN change_no BIGINT NOT NULL DEFAULT 0,
    DROP PRIMARY KEY,
    ADD PRIMARY KEY (tenant_id,owner_user_id,goal_id,goal_version,finding_id,change_no);
