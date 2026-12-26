BEGIN IMMEDIATE;

-- Existing links must not gain access to notes or files during the upgrade.
ALTER TABLE portal_links ADD COLUMN allow_details INTEGER NOT NULL DEFAULT 0
    CHECK(allow_details IN (0,1));

-- A package task references the original time entry. Only a manual task has
-- its own title. Neither kind is a new billable line.
CREATE UNIQUE INDEX pack_entry_charge ON pack_entries(id,charge_id);
CREATE TABLE work_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    work_id INTEGER NOT NULL REFERENCES works,
    entry_id INTEGER UNIQUE,
    title TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    CHECK((entry_id IS NOT NULL AND title IS NULL) OR
          (entry_id IS NULL AND title IS NOT NULL AND length(trim(title)) BETWEEN 1 AND 160)),
    FOREIGN KEY(entry_id,work_id) REFERENCES pack_entries(id,charge_id),
    UNIQUE(work_id,id)
);
INSERT INTO work_tasks(work_id,entry_id)
    SELECT charge_id,id FROM pack_entries ORDER BY id;

CREATE TRIGGER task_from_pack AFTER INSERT ON pack_entries BEGIN
    INSERT INTO work_tasks(work_id,entry_id) VALUES(NEW.charge_id,NEW.id);
END;
CREATE TRIGGER task_fixed_parent BEFORE UPDATE OF work_id,entry_id ON work_tasks
WHEN NEW.work_id IS NOT OLD.work_id OR NEW.entry_id IS NOT OLD.entry_id BEGIN
    SELECT RAISE(ABORT,'Invalid task parent');
END;

-- A separately billed overage belongs to its own check until cancelled.
-- Use one calculation for the dashboard, detailed tasks and monthly checks.
CREATE VIEW pack_charge_time AS
    SELECT e.id,e.charge_id,e.title,e.work_date,
        e.minutes-CASE WHEN e.extra_work_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM works x WHERE x.id=e.extra_work_id AND x.state='done'
        ) THEN e.excess_minutes ELSE 0 END AS minutes
    FROM pack_entries e;
DROP VIEW timed_ledger;
CREATE VIEW timed_ledger AS
    SELECT l.*, CASE WHEN l.subscription_id IS NULL THEN 0 ELSE coalesce((
        SELECT sum(e.minutes) FROM pack_charge_time e WHERE e.charge_id=l.id
    ),0) END AS pack_minutes
    FROM ledger l;
CREATE VIEW work_task_rows AS
    SELECT t.id,t.work_id,t.entry_id,t.version,coalesce(t.title,e.title) AS title,
           coalesce(e.work_date,w.work_date) AS work_date,e.minutes
    FROM work_tasks t JOIN works w ON w.id=t.work_id
    LEFT JOIN pack_charge_time e ON e.id=t.entry_id AND e.charge_id=t.work_id;

CREATE TABLE work_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    work_id INTEGER NOT NULL REFERENCES works,
    task_id INTEGER,
    author_id INTEGER NOT NULL REFERENCES users,
    message TEXT NOT NULL CHECK(length(trim(message)) BETWEEN 1 AND 2000),
    created INTEGER NOT NULL DEFAULT (unixepoch()),
    FOREIGN KEY(work_id,task_id) REFERENCES work_tasks(work_id,id)
);
CREATE INDEX comments_by_task ON work_comments(work_id,task_id,id);

-- Package changes already advance the work version in migration 16.
CREATE TRIGGER manual_task_created AFTER INSERT ON work_tasks
WHEN NEW.entry_id IS NULL BEGIN
    UPDATE works SET version=version+1 WHERE id=NEW.work_id;
END;
CREATE TRIGGER manual_task_renamed AFTER UPDATE OF title ON work_tasks
WHEN NEW.title IS NOT OLD.title BEGIN
    UPDATE works SET version=version+1 WHERE id=NEW.work_id;
END;
CREATE TRIGGER work_commented AFTER INSERT ON work_comments BEGIN
    UPDATE works SET version=version+1 WHERE id=NEW.work_id;
END;

-- Keep existing blobs in place. SQLite cannot add a composite constraint
-- by ALTER TABLE, so also enforce the owner check on inserts and moves.
ALTER TABLE attachments ADD COLUMN task_id INTEGER REFERENCES work_tasks;
CREATE INDEX attachments_by_task ON attachments(task_id) WHERE task_id IS NOT NULL;
CREATE TRIGGER file_task_insert BEFORE INSERT ON attachments
WHEN NEW.task_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM work_tasks WHERE id=NEW.task_id AND work_id=NEW.work_id
) BEGIN
    SELECT RAISE(ABORT,'Invalid attachment task');
END;
CREATE TRIGGER file_task_change BEFORE UPDATE OF work_id,task_id ON attachments
WHEN NEW.task_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM work_tasks WHERE id=NEW.task_id AND work_id=NEW.work_id
) BEGIN
    SELECT RAISE(ABORT,'Invalid attachment task');
END;

PRAGMA user_version=17;
COMMIT;
