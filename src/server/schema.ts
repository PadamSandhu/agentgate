export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS root_keys (
  key_id TEXT PRIMARY KEY,
  secret_hex TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tokens (
  token_id TEXT PRIMARY KEY,
  key_id TEXT NOT NULL,
  root_actor TEXT NOT NULL,
  location TEXT NOT NULL,
  token_digest TEXT NOT NULL,
  caveat_count INTEGER NOT NULL,
  provenance_json TEXT NOT NULL,
  serialized_token TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS revocations (
  token_id TEXT PRIMARY KEY,
  token_digest TEXT,
  reason TEXT NOT NULL,
  revoked_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS spend_counters (
  token_id TEXT PRIMARY KEY,
  invocation_count INTEGER NOT NULL DEFAULT 0,
  cumulative_spend_cents INTEGER NOT NULL DEFAULT 0,
  last_updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_window (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  ts_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_window_token_ts ON rate_window(token_id, ts_ms);

CREATE TABLE IF NOT EXISTS consents (
  id TEXT PRIMARY KEY,
  token_id TEXT NOT NULL,
  token_digest TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  provenance_json TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  arguments_json TEXT NOT NULL,
  canonical_args_hash TEXT NOT NULL,
  caveats_json TEXT NOT NULL,
  blast_radius_json TEXT NOT NULL,
  status TEXT NOT NULL,
  decision_action TEXT,
  approver_actor TEXT,
  decision_reason TEXT,
  attenuated_caveats_json TEXT NOT NULL DEFAULT '[]',
  approval_nonce TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  decided_at INTEGER,
  consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_consents_status ON consents(status, created_at DESC);

CREATE TABLE IF NOT EXISTS receipts (
  id TEXT PRIMARY KEY,
  sequence INTEGER NOT NULL UNIQUE,
  timestamp INTEGER NOT NULL,
  token_digest TEXT NOT NULL,
  token_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  provenance_json TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  canonical_args_hash TEXT NOT NULL,
  decision TEXT NOT NULL,
  reason TEXT NOT NULL,
  approver_actor TEXT NOT NULL,
  consent_id TEXT,
  spend_delta_cents INTEGER NOT NULL,
  prev_receipt_hash TEXT NOT NULL,
  receipt_hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_receipts_seq ON receipts(sequence ASC);
`;
