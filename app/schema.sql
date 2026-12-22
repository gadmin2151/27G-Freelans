BEGIN IMMEDIATE;
CREATE TABLE companies (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
    name_key TEXT NOT NULL UNIQUE,
    contact TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    rate_minor INTEGER NOT NULL DEFAULT 0 CHECK(rate_minor >= 0),
    archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
    version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE subscriptions (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    client_id INTEGER NOT NULL REFERENCES companies,
    payer_id INTEGER NOT NULL REFERENCES companies,
    price_minor INTEGER NOT NULL CHECK(price_minor > 0),
    start_date TEXT NOT NULL,
    end_date TEXT CHECK(end_date >= start_date),
    next_date TEXT NOT NULL,
    due_days INTEGER NOT NULL CHECK(due_days BETWEEN 0 AND 365),
    active INTEGER NOT NULL CHECK(active IN (0,1)),
    note TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX subscriptions_next ON subscriptions(active, next_date);
CREATE INDEX subscriptions_client ON subscriptions(client_id);
CREATE INDEX subscriptions_payer ON subscriptions(payer_id);
CREATE TABLE works (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    client_id INTEGER NOT NULL REFERENCES companies,
    payer_id INTEGER NOT NULL REFERENCES companies,
    work_date TEXT NOT NULL,
    due_date TEXT CHECK(due_date >= work_date),
    kind TEXT NOT NULL CHECK(kind IN ('fixed','hourly','monthly')),
    minutes INTEGER NOT NULL CHECK(minutes BETWEEN 0 AND 44640),
    price_minor INTEGER NOT NULL CHECK(price_minor > 0),
    total_minor INTEGER NOT NULL CHECK(total_minor > 0),
    state TEXT NOT NULL CHECK(state IN ('planned','active','done','void')),
    note TEXT NOT NULL,
    subscription_id INTEGER REFERENCES subscriptions,
    version INTEGER NOT NULL DEFAULT 1,
    CHECK((kind='monthly') = (subscription_id IS NOT NULL)),
    CHECK(kind <> 'hourly' OR minutes > 0)
);
CREATE INDEX works_date ON works(work_date, id);
CREATE INDEX works_client ON works(client_id, work_date);
CREATE INDEX works_payer ON works(payer_id, work_date);
CREATE UNIQUE INDEX one_charge ON works(subscription_id, substr(work_date,1,7))
    WHERE subscription_id IS NOT NULL;
CREATE TABLE payments (
    id INTEGER PRIMARY KEY,
    work_id INTEGER NOT NULL REFERENCES works,
    paid_date TEXT NOT NULL,
    amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
    note TEXT NOT NULL,
    reversed INTEGER NOT NULL DEFAULT 0 CHECK(reversed IN (0,1))
);
CREATE INDEX payments_work ON payments(work_id, reversed);
CREATE INDEX payments_date ON payments(paid_date, id);
CREATE TABLE requests (
    request_id TEXT PRIMARY KEY,
    fingerprint TEXT NOT NULL,
    result TEXT NOT NULL
);
CREATE VIEW ledger AS
    SELECT w.*, c.name AS client, p.name AS payer,
        COALESCE((SELECT SUM(amount_minor) FROM payments
                  WHERE work_id=w.id AND reversed=0),0) AS paid_minor
    FROM works w JOIN companies c ON c.id=w.client_id JOIN companies p ON p.id=w.payer_id;
PRAGMA user_version=1;
COMMIT;
