-- SQLite requires a table rebuild to relax the positive price constraint.
-- Only work in progress and cancelled drafts can have no charge.
PRAGMA foreign_keys=OFF;
PRAGMA legacy_alter_table=ON;
BEGIN IMMEDIATE;
CREATE TABLE new_works (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    client_id INTEGER NOT NULL REFERENCES companies,
    payer_id INTEGER NOT NULL REFERENCES companies,
    work_date TEXT NOT NULL,
    due_date TEXT CHECK(due_date >= work_date),
    kind TEXT NOT NULL CHECK(kind IN ('fixed','hourly','monthly')),
    minutes INTEGER NOT NULL CHECK(minutes BETWEEN 0 AND 44640),
    price_minor INTEGER NOT NULL CHECK(price_minor >= 0),
    total_minor INTEGER NOT NULL CHECK(total_minor >= 0),
    state TEXT NOT NULL CHECK(state IN ('planned','active','done','void')),
    note TEXT NOT NULL,
    subscription_id INTEGER REFERENCES subscriptions,
    version INTEGER NOT NULL DEFAULT 1,
    void_date TEXT,
    void_reason TEXT CHECK(length(void_reason) BETWEEN 1 AND 500),
    void_by INTEGER REFERENCES users(id),
    CHECK((price_minor > 0 AND total_minor > 0) OR
          (state IN ('active','void') AND kind <> 'monthly' AND total_minor = 0
           AND (price_minor = 0 OR (kind='hourly' AND minutes=0)))),
    CHECK((kind='monthly') = (subscription_id IS NOT NULL)),
    CHECK(kind <> 'hourly' OR minutes > 0 OR state IN ('active','void'))
);
INSERT INTO new_works
    SELECT id,title,client_id,payer_id,work_date,due_date,kind,minutes,price_minor,
           total_minor,state,note,subscription_id,version,void_date,void_reason,void_by
    FROM works;
DROP TABLE works;
ALTER TABLE new_works RENAME TO works;
CREATE INDEX works_payer_balance ON works(payer_id,state,client_id,total_minor);
CREATE INDEX works_date ON works(work_date, id);
CREATE INDEX works_client ON works(client_id, work_date);
CREATE INDEX works_payer ON works(payer_id, work_date);
CREATE UNIQUE INDEX one_charge ON works(subscription_id, substr(work_date,1,7))
    WHERE subscription_id IS NOT NULL;
CREATE TRIGGER audit_billing AFTER INSERT ON works WHEN NEW.subscription_id IS NOT NULL
BEGIN
    INSERT INTO audit_events(action,source,entity_id,work_id)
    VALUES('monthly_charge','system',NEW.subscription_id,NEW.id);
END;
CREATE TRIGGER time_on_cancel AFTER UPDATE OF state ON works
WHEN OLD.kind='hourly' AND OLD.state='done' AND NEW.state='void' BEGIN
    UPDATE works SET version=version+1 WHERE id=(
        SELECT charge_id FROM pack_entries WHERE extra_work_id=NEW.id
    );
END;
CREATE TEMP TABLE migration_check(ok INTEGER CHECK(ok=0));
INSERT INTO migration_check SELECT count(*) FROM pragma_foreign_key_check;
DROP TABLE migration_check;
PRAGMA user_version=18;
COMMIT;
PRAGMA legacy_alter_table=OFF;
PRAGMA foreign_keys=ON;
