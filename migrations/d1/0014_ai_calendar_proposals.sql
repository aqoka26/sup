-- VOLT FIT AI: the coach can propose calendar changes (planned_event).
-- SQLite cannot alter a CHECK constraint, so ai_proposed_actions is rebuilt with the same data.

CREATE TABLE ai_proposed_actions_new (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES ai_conversations (id) ON DELETE SET NULL,
  action_type     TEXT NOT NULL CHECK (action_type IN ('workout_plan', 'meal_plan', 'food_entry', 'goal_update', 'memory_entry', 'planned_event')),
  payload_json    TEXT NOT NULL CHECK (json_valid(payload_json)),
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'expired', 'failed')),
  result_ref      TEXT,
  created_at      TEXT NOT NULL,
  decided_at      TEXT,
  expires_at      TEXT NOT NULL
);
INSERT INTO ai_proposed_actions_new
  SELECT id, user_id, conversation_id, action_type, payload_json, status, result_ref, created_at, decided_at, expires_at
  FROM ai_proposed_actions;
DROP TABLE ai_proposed_actions;
ALTER TABLE ai_proposed_actions_new RENAME TO ai_proposed_actions;
CREATE INDEX ai_proposed_actions_user_idx ON ai_proposed_actions (user_id, status);
