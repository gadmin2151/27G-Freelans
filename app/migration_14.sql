BEGIN IMMEDIATE;

-- One stable registry ID survives reassignment to another physical device.
-- No payment or subscription records are changed by the technical inventory.
CREATE TABLE devices (
    id INTEGER PRIMARY KEY,
    subscription_id INTEGER NOT NULL REFERENCES subscriptions,
    device_id TEXT COLLATE NOCASE NOT NULL UNIQUE CHECK(length(device_id) BETWEEN 1 AND 96),
    product TEXT NOT NULL CHECK(length(product) BETWEEN 1 AND 160),
    software_version TEXT NOT NULL CHECK(length(software_version)<=64),
    active INTEGER NOT NULL CHECK(active IN (0,1)),
    last_seen INTEGER,
    version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX devices_contract ON devices(subscription_id,active,id);
CREATE INDEX devices_seen ON devices(active,last_seen);

CREATE TABLE device_history (
    registry_id INTEGER NOT NULL REFERENCES devices,
    version INTEGER NOT NULL,
    changed_at INTEGER NOT NULL,
    actor_id INTEGER NOT NULL REFERENCES users,
    event TEXT NOT NULL CHECK(event IN ('registered','activated','disabled','updated','transferred','software')),
    subscription_id INTEGER NOT NULL REFERENCES subscriptions,
    device_id TEXT NOT NULL,
    product TEXT NOT NULL,
    software_version TEXT NOT NULL,
    active INTEGER NOT NULL CHECK(active IN (0,1)),
    PRIMARY KEY(registry_id,version)
) WITHOUT ROWID;

PRAGMA user_version=14;
COMMIT;
