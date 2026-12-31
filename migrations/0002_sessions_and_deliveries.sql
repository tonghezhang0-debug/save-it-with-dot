-- A library can be open in several browsers. Before this, one browser cookie was the account.
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, owner TEXT REFERENCES accounts(owner) ON DELETE CASCADE, pairing TEXT UNIQUE, label TEXT NOT NULL DEFAULT 'Browser', created INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_by_owner ON sessions(owner, expires);
-- Keep every browser that is already signed in. The old account id was the hash of its cookie.
INSERT OR IGNORE INTO sessions(token,owner,created,expires) SELECT owner,owner,coalesce(expires,unixepoch()*1000)-600000,unixepoch()*1000+7776000000 FROM accounts WHERE peer IS NOT NULL;
-- One row per reel and ChatGPT subscription, written together with the reel, so a failed send can be retried.
CREATE TABLE IF NOT EXISTS deliveries(sub TEXT NOT NULL REFERENCES reel_subs(id) ON DELETE CASCADE, item TEXT NOT NULL, at INTEGER NOT NULL, due INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending', PRIMARY KEY(sub,item));
CREATE INDEX IF NOT EXISTS deliveries_due ON deliveries(status, due);
