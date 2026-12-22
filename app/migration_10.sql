BEGIN IMMEDIATE;
CREATE TABLE settings (
    id INTEGER PRIMARY KEY CHECK(id=1),
    currency TEXT NOT NULL CHECK(currency GLOB '[A-Z][A-Z][A-Z]'),
    version INTEGER NOT NULL DEFAULT 1
);
INSERT INTO settings(id,currency) VALUES(1,'MDL');
PRAGMA user_version=10;
COMMIT;
