BEGIN IMMEDIATE;
ALTER TABLE settings ADD COLUMN language TEXT NOT NULL DEFAULT 'auto'
    CHECK(language IN ('auto', 'ru', 'ro', 'en'));
PRAGMA user_version=11;
COMMIT;
