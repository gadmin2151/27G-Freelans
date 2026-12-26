BEGIN IMMEDIATE;

-- The payer grant owns visibility and feedback. Its random digest is discarded
-- at creation. Only a valid portal session can authorize this kind of grant.
CREATE TABLE portal_accounts (
    id INTEGER PRIMARY KEY REFERENCES portal_links,
    login TEXT NOT NULL COLLATE NOCASE UNIQUE
        CHECK(length(login) BETWEEN 3 AND 80 AND login NOT GLOB '*[^a-zA-Z0-9._@-]*'),
    password_hash TEXT NOT NULL,
    active INTEGER NOT NULL CHECK(active IN (0,1)),
    version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE portal_clients (
    account_id INTEGER NOT NULL REFERENCES portal_accounts,
    client_id INTEGER NOT NULL REFERENCES companies,
    PRIMARY KEY(account_id,client_id)
) WITHOUT ROWID;
CREATE INDEX portal_clients_by_company ON portal_clients(client_id);

CREATE TABLE portal_sessions (
    digest TEXT PRIMARY KEY NOT NULL,
    account_id INTEGER NOT NULL REFERENCES portal_accounts,
    expires INTEGER NOT NULL
);
CREATE INDEX portal_sessions_by_account ON portal_sessions(account_id);
CREATE INDEX portal_sessions_by_expiry ON portal_sessions(expires);

-- Rotating a password, changing access or disabling an account signs out
-- all devices. The existing company and issuer triggers revoke the grant.
CREATE TRIGGER portal_account_changed AFTER UPDATE ON portal_accounts BEGIN
    DELETE FROM portal_sessions WHERE account_id=NEW.id;
END;
CREATE TRIGGER portal_account_revoked AFTER UPDATE OF revoked ON portal_links
WHEN NEW.revoked IS NOT NULL AND OLD.revoked IS NULL BEGIN
    UPDATE portal_accounts SET active=0,version=version+1 WHERE id=NEW.id;
END;

PRAGMA user_version=19;
COMMIT;
