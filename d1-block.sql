-- 拉黑名单 + 自动拉黑策略（Cloudflare D1）
-- 在控制台执行，或：npx wrangler d1 execute <DB名> --file=d1-block.sql

CREATE TABLE IF NOT EXISTS blocked_ips (
  ip          TEXT PRIMARY KEY,
  reason      TEXT NOT NULL DEFAULT '',
  source      TEXT NOT NULL DEFAULT 'manual',
  hit_count   INTEGER,
  city        TEXT NOT NULL DEFAULT '',
  country     TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_blocked_ips_enabled
  ON blocked_ips(enabled);

CREATE INDEX IF NOT EXISTS idx_blocked_ips_created
  ON blocked_ips(created_at DESC);

CREATE TABLE IF NOT EXISTS block_policy (
  id              INTEGER PRIMARY KEY CHECK (id = 1),
  window_seconds  INTEGER NOT NULL DEFAULT 30,
  max_requests    INTEGER NOT NULL DEFAULT 30,
  auto_enabled    INTEGER NOT NULL DEFAULT 1,
  updated_at      TEXT NOT NULL
);

INSERT OR IGNORE INTO block_policy (id, window_seconds, max_requests, auto_enabled, updated_at)
VALUES (1, 30, 30, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

INSERT OR IGNORE INTO blocked_ips (ip, reason, source, created_at, updated_at, enabled)
VALUES
  ('103.218.240.222', '历史扫站', 'manual', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 1),
  ('152.32.135.105',  '历史扫站', 'manual', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 1);
