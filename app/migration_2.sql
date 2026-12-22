BEGIN IMMEDIATE;
CREATE TABLE users (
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
    CHECK(id<>1 OR (admin=1 AND active=1 AND login='admin'))
);
INSERT INTO users(id,login,name,admin) VALUES (1,'admin','Администратор',1);
CREATE TABLE sessions (
    digest TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users,
    expires INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expiry ON sessions(expires);
DROP INDEX IF EXISTS payments_work;
CREATE INDEX payments_work ON payments(work_id,reversed,amount_minor);
CREATE INDEX works_payer_balance ON works(payer_id,state,client_id,total_minor);
PRAGMA user_version=2;
COMMIT;
