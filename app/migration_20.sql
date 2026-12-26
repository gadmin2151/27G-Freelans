BEGIN IMMEDIATE;
-- An accepted request is itself the staff inbox entry. A retry never notifies twice.
CREATE TABLE portal_requests (
    work_id INTEGER PRIMARY KEY REFERENCES works,
    account_id INTEGER NOT NULL REFERENCES portal_accounts,
    request_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    created INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE(account_id,request_id)
);
CREATE TABLE task_notice_reads (
    user_id INTEGER NOT NULL REFERENCES users,
    work_id INTEGER NOT NULL REFERENCES works,
    kind TEXT NOT NULL CHECK(kind IN ('request','dispute')),
    PRIMARY KEY(user_id,work_id,kind)
) WITHOUT ROWID;
PRAGMA user_version=20;
COMMIT;
