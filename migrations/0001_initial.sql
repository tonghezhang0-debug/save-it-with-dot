-- The tables that were already live before migrations were tracked.
CREATE TABLE IF NOT EXISTS accounts(owner TEXT PRIMARY KEY, peer TEXT UNIQUE, pairing TEXT UNIQUE, expires INTEGER);
CREATE TABLE IF NOT EXISTS devices(token TEXT PRIMARY KEY, owner TEXT REFERENCES accounts(owner) ON DELETE CASCADE, code TEXT UNIQUE, expires INTEGER);
CREATE TABLE IF NOT EXISTS events(owner TEXT REFERENCES accounts(owner) ON DELETE CASCADE, mid TEXT, at INTEGER, created INTEGER, kind TEXT, payload TEXT, PRIMARY KEY(owner,mid));
CREATE INDEX IF NOT EXISTS timeline ON events(owner,at);
CREATE TABLE IF NOT EXISTS reader_checks(device TEXT PRIMARY KEY REFERENCES devices(token) ON DELETE CASCADE, checked INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS reader_receipts(device TEXT REFERENCES devices(token) ON DELETE CASCADE, revision TEXT, PRIMARY KEY(device,revision));
CREATE TABLE IF NOT EXISTS rpc_counts(method TEXT PRIMARY KEY,n INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS oauth_store(k TEXT PRIMARY KEY, v TEXT NOT NULL, meta TEXT, expires INTEGER);
CREATE TABLE IF NOT EXISTS reel_subs(id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts(owner) ON DELETE CASCADE, grant_key TEXT NOT NULL REFERENCES oauth_store(k) ON DELETE CASCADE, destination TEXT NOT NULL, verified INTEGER NOT NULL, expires INTEGER NOT NULL, start_at INTEGER NOT NULL, last_status INTEGER, last_attempt INTEGER);
CREATE INDEX IF NOT EXISTS subs_by_owner ON reel_subs(owner, expires);
CREATE TABLE IF NOT EXISTS push_jobs(sub TEXT REFERENCES reel_subs(id) ON DELETE CASCADE, event TEXT, status INTEGER DEFAULT 0, due INTEGER, attempts INTEGER DEFAULT 0, PRIMARY KEY(sub,event));
