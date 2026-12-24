BEGIN IMMEDIATE;
CREATE TABLE audit_events (
    id INTEGER PRIMARY KEY,
    occurred INTEGER NOT NULL DEFAULT (unixepoch()),
    user_id INTEGER REFERENCES users(id),
    action TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('web','api','mcp','system','portal')),
    entity_id INTEGER,
    work_id INTEGER REFERENCES works(id),
    change_type TEXT CHECK(change_type IN ('create','update'))
);
CREATE INDEX audit_actor ON audit_events(user_id,id);
CREATE INDEX audit_work ON audit_events(work_id,id);
CREATE INDEX audit_action ON audit_events(action,id);
CREATE TRIGGER audit_billing AFTER INSERT ON works WHEN NEW.subscription_id IS NOT NULL
BEGIN
    INSERT INTO audit_events(action,source,entity_id,work_id)
    VALUES('monthly_charge','system',NEW.subscription_id,NEW.id);
END;
-- Count each minute once, even after billing or cancelling a separate overage.
CREATE VIEW timed_ledger AS
    SELECT l.*, CASE WHEN l.subscription_id IS NULL THEN 0 ELSE coalesce((
        SELECT sum(e.minutes - CASE WHEN x.state='done' THEN e.excess_minutes ELSE 0 END)
        FROM pack_entries e LEFT JOIN works x ON x.id=e.extra_work_id
        WHERE e.charge_id=l.id
    ),0) END AS pack_minutes
    FROM ledger l;

-- Approvals in the portal are bound to the displayed version of the work.
CREATE TRIGGER time_on_charge AFTER INSERT ON pack_entries BEGIN
    UPDATE works SET version=version+1 WHERE id=NEW.charge_id;
END;
CREATE TRIGGER time_on_bill AFTER UPDATE OF extra_work_id ON pack_entries
WHEN OLD.extra_work_id IS NOT NEW.extra_work_id BEGIN
    UPDATE works SET version=version+1 WHERE id=NEW.charge_id;
END;
CREATE TRIGGER time_on_cancel AFTER UPDATE OF state ON works
WHEN OLD.kind='hourly' AND OLD.state='done' AND NEW.state='void' BEGIN
    UPDATE works SET version=version+1 WHERE id=(
        SELECT charge_id FROM pack_entries WHERE extra_work_id=NEW.id
    );
END;
PRAGMA user_version=16;
COMMIT;
