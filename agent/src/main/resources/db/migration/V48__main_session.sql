ALTER TABLE agent_session
    ADD COLUMN main_slot TINYINT NULL,
    ADD UNIQUE KEY uq_session_main (tenant_id, owner_user_id, main_slot);
