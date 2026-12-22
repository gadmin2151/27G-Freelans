BEGIN IMMEDIATE;
-- NULL distinguishes an old void or abandoned plan from a dated reversal of work.
ALTER TABLE works ADD COLUMN void_date TEXT;
ALTER TABLE works ADD COLUMN void_reason TEXT CHECK(length(void_reason) BETWEEN 1 AND 500);
ALTER TABLE works ADD COLUMN void_by INTEGER REFERENCES users(id);
PRAGMA user_version=8;
COMMIT;
