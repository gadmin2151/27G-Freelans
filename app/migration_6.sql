BEGIN IMMEDIATE;
CREATE TABLE totp (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    secret BLOB NOT NULL,
    last_counter INTEGER NOT NULL
);
CREATE TABLE recovery_codes (
    user_id INTEGER NOT NULL REFERENCES totp(user_id) ON DELETE CASCADE,
    digest TEXT NOT NULL,
    PRIMARY KEY(user_id,digest)
) WITHOUT ROWID;
PRAGMA user_version=6;
COMMIT;
