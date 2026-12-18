ALTER TABLE comment_watch_item ADD COLUMN primary_reason VARCHAR(24) NULL;
ALTER TABLE comment_watch_item ADD COLUMN secondary_reason VARCHAR(24) NULL;
CREATE INDEX idx_comment_watch_reason ON comment_watch_item (video_id, state, category, primary_reason);

ALTER TABLE comment_watch_plan ADD COLUMN video_stance VARCHAR(24) NULL;
ALTER TABLE comment_watch_plan ADD COLUMN video_context_note VARCHAR(160) NULL;
ALTER TABLE comment_watch_plan ADD COLUMN video_ban_words VARCHAR(300) NULL;

CREATE TABLE IF NOT EXISTS comment_watch_creator_config (
  user_id BIGINT PRIMARY KEY,
  domain_template VARCHAR(24) NULL,
  tone_style VARCHAR(24) NOT NULL DEFAULT 'NEUTRAL',
  self_call VARCHAR(20) NULL,
  audience_call VARCHAR(20) NULL,
  style_flags VARCHAR(120) NULL,
  extra_habit VARCHAR(80) NULL,
  risk_pack_flags VARCHAR(120) NULL,
  custom_ban_words VARCHAR(600) NULL,
  fast_praise_mode VARCHAR(24) NOT NULL DEFAULT 'PHRASE_POOL',
  fast_praise_whitelist_disabled VARCHAR(600) NULL,
  fast_praise_custom_words VARCHAR(300) NULL,
  fast_praise_reply_pool VARCHAR(600) NULL,
  auto_filter_at_chat TINYINT NOT NULL DEFAULT 0,
  auto_enable_new_video TINYINT NOT NULL DEFAULT 0,
  auto_enable_since DATETIME(3) NULL,
  preview_count_today INT NOT NULL DEFAULT 0,
  preview_date DATE NULL,
  last_preview_at DATETIME(3) NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS comment_watch_usage_log (
  id BIGINT PRIMARY KEY,
  video_id BIGINT NOT NULL,
  owner_id BIGINT NOT NULL,
  batch_size INT NOT NULL,
  prompt_tokens INT NOT NULL DEFAULT 0,
  completion_tokens INT NOT NULL DEFAULT 0,
  duration_ms INT NOT NULL DEFAULT 0,
  fallback_used TINYINT NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL,
  INDEX idx_watch_usage_created (created_at, owner_id),
  INDEX idx_watch_usage_video (video_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
