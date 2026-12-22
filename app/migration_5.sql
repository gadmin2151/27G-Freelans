BEGIN IMMEDIATE;

-- Old cancelled receipts have no known cancellation date. Do not invent one.
-- Capture the financial identity here because a reversed check can be reassigned.
CREATE TABLE payment_reversals (
    payment_id INTEGER PRIMARY KEY REFERENCES payments,
    reversal_date TEXT NOT NULL,
    payer_id INTEGER NOT NULL REFERENCES companies,
    client_id INTEGER NOT NULL REFERENCES companies,
    work_date TEXT NOT NULL,
    total_minor INTEGER NOT NULL
);
CREATE INDEX reversals_payer ON payment_reversals(payer_id, reversal_date);

CREATE TABLE statements (
    id INTEGER PRIMARY KEY,
    payer_id INTEGER NOT NULL REFERENCES companies,
    from_date TEXT NOT NULL,
    to_date TEXT NOT NULL CHECK (to_date >= from_date),
    revision INTEGER NOT NULL CHECK (revision > 0),
    issued_date TEXT NOT NULL,
    snapshot TEXT NOT NULL CHECK (json_valid(snapshot)),
    status TEXT NOT NULL DEFAULT 'prepared'
        CHECK (status IN ('prepared', 'sent', 'confirmed', 'disputed')),
    sent_date TEXT,
    status_date TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    UNIQUE (payer_id, from_date, to_date, revision)
);
CREATE INDEX statements_by_payer ON statements(payer_id, id DESC);

PRAGMA user_version=5;
COMMIT;
