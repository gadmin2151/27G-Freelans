BEGIN IMMEDIATE;

-- The historic work date is our only timestamp for charges predating this
-- release. From here on the clock starts at the first actual completion.
CREATE TABLE work_completions (
    work_id INTEGER PRIMARY KEY REFERENCES works,
    completed_on TEXT NOT NULL
);
INSERT INTO work_completions(work_id,completed_on)
    SELECT id,work_date FROM works WHERE state='done';

CREATE TRIGGER work_completed_on_insert AFTER INSERT ON works
WHEN NEW.state='done' BEGIN
    INSERT INTO work_completions(work_id,completed_on) VALUES(NEW.id,crm_today());
END;
CREATE TRIGGER work_completed_on_update AFTER UPDATE OF state ON works
WHEN NEW.state='done' AND OLD.state<>'done' BEGIN
    INSERT INTO work_completions(work_id,completed_on) VALUES(NEW.id,crm_today())
        ON CONFLICT(work_id) DO NOTHING;
END;

-- A dispute is independent of the financial state. Keep the original version
-- for duplicate submissions and keep a single permanent decision per charge.
CREATE TABLE work_disputes (
    work_id INTEGER PRIMARY KEY REFERENCES work_completions,
    link_id INTEGER NOT NULL REFERENCES portal_links,
    version INTEGER NOT NULL CHECK(version>0),
    reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000),
    created INTEGER NOT NULL DEFAULT (unixepoch()),
    resolution TEXT CHECK(resolution IN ('done','void')),
    resolved INTEGER,
    resolved_by INTEGER REFERENCES users,
    resolution_reason TEXT CHECK(length(trim(resolution_reason)) BETWEEN 1 AND 500),
    CHECK((resolution IS NULL AND resolved IS NULL AND resolved_by IS NULL AND resolution_reason IS NULL)
        OR (resolution IS NOT NULL AND resolved IS NOT NULL AND resolved_by IS NOT NULL AND resolution_reason IS NOT NULL))
);
CREATE INDEX disputes_open ON work_disputes(created DESC) WHERE resolution IS NULL;
CREATE INDEX disputes_by_link ON work_disputes(link_id);

PRAGMA user_version=22;
COMMIT;
