-- Rebuild the owner constraint without retargeting sessions or 2FA references.
-- A conflicting gadmin login must abort the migration, never merge two accounts.
PRAGMA foreign_keys=OFF;
BEGIN IMMEDIATE;
CREATE TABLE new_users (
    id INTEGER PRIMARY KEY,
    login TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name TEXT NOT NULL,
    admin INTEGER NOT NULL DEFAULT 0 CHECK(admin IN (0,1)),
    active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
    permissions TEXT NOT NULL DEFAULT '[]',
    password_hash TEXT,
    activation_hash TEXT UNIQUE,
    activation_expires INTEGER,
    token_hash TEXT UNIQUE,
    version INTEGER NOT NULL DEFAULT 1,
    CHECK(id<>1 OR (admin=1 AND active=1 AND login='gadmin'))
);
INSERT INTO new_users
SELECT id, CASE WHEN id=1 THEN 'gadmin' ELSE login END, name,admin,active,permissions,
       password_hash,activation_hash,activation_expires,token_hash,version+(id=1)
FROM users;
DROP TABLE users;
ALTER TABLE new_users RENAME TO users;

CREATE TABLE access_tokens (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    issued_by INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
    digest TEXT NOT NULL UNIQUE,
    suffix TEXT NOT NULL,
    channel TEXT NOT NULL CHECK(channel IN ('mcp','api','both')),
    permissions TEXT NOT NULL,
    created INTEGER NOT NULL,
    expires INTEGER NOT NULL CHECK(expires>created),
    last_used INTEGER,
    revoked INTEGER
);
CREATE INDEX tokens_by_user ON access_tokens(user_id,id DESC);
PRAGMA user_version=7;
COMMIT;
PRAGMA foreign_keys=ON;
