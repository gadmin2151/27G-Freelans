BEGIN IMMEDIATE;

ALTER TABLE subscriptions ADD COLUMN location TEXT NOT NULL DEFAULT ''
    CHECK(length(location)<=120);
ALTER TABLE subscriptions ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1
    CHECK(quantity BETWEEN 1 AND 100000 AND price_minor*quantity<=99999999999);
CREATE INDEX subscriptions_expiry ON subscriptions(active,end_date);

-- The effective date of the old rate is unknown. Keep a baseline, not an
-- invented change on the contract start date. Existing checks are untouched.
CREATE TABLE subscription_history (
    subscription_id INTEGER NOT NULL REFERENCES subscriptions,
    version INTEGER NOT NULL,
    changed_date TEXT,
    location TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    price_minor INTEGER NOT NULL,
    active INTEGER NOT NULL,
    end_date TEXT,
    PRIMARY KEY (subscription_id,version)
) WITHOUT ROWID;
INSERT INTO subscription_history
    (subscription_id,version,location,quantity,price_minor,active,end_date)
SELECT id,version,location,quantity,price_minor,active,end_date FROM subscriptions;

PRAGMA user_version=4;
COMMIT;
