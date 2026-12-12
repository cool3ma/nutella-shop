CREATE TABLE IF NOT EXISTS lists (
  id TEXT PRIMARY KEY,
  writer TEXT NOT NULL,
  payload TEXT NOT NULL,
  revision INTEGER NOT NULL,
  created INTEGER NOT NULL,
  reader TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS bot_users (
  chat TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  answered INTEGER
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS bot_checks (
  name TEXT PRIMARY KEY,
  checked INTEGER NOT NULL
) WITHOUT ROWID;

-- Only public shop prices and availability. No subscriptions or chat IDs.
CREATE TABLE IF NOT EXISTS shop_snapshot (
  slot INTEGER PRIMARY KEY CHECK(slot=1),
  checked INTEGER NOT NULL,
  offers TEXT NOT NULL
);
