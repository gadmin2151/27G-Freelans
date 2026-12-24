BEGIN IMMEDIATE;
CREATE TABLE attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    work_id INTEGER NOT NULL REFERENCES works(id),
    uploader INTEGER NOT NULL REFERENCES users(id),
    created INTEGER NOT NULL DEFAULT (unixepoch()),
    category TEXT NOT NULL CHECK (category IN ('contract','photo','receipt','other')),
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
    mime TEXT NOT NULL,
    size INTEGER NOT NULL CHECK (size BETWEEN 1 AND 5242880),
    sha256 TEXT NOT NULL,
    content BLOB NOT NULL CHECK (length(content)=size),
    UNIQUE(work_id,sha256)
);
CREATE INDEX attachment_list ON attachments(work_id,id);
PRAGMA user_version=15;
COMMIT;
