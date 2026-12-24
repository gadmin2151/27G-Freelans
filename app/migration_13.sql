BEGIN IMMEDIATE;

-- Package terms start on a calendar month and never rewrite a billed period.
CREATE TABLE time_terms (
    subscription_id INTEGER NOT NULL REFERENCES subscriptions,
    month TEXT NOT NULL,
    included_minutes INTEGER NOT NULL CHECK(included_minutes BETWEEN 1 AND 44640),
    rate_minor INTEGER NOT NULL CHECK(rate_minor > 0),
    rollover INTEGER NOT NULL CHECK(rollover IN (0,1)),
    enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
    version INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY(subscription_id,month)
) WITHOUT ROWID;

CREATE TABLE work_timers (
    id INTEGER PRIMARY KEY,
    owner_id INTEGER NOT NULL REFERENCES users,
    client_id INTEGER NOT NULL REFERENCES companies,
    payer_id INTEGER NOT NULL REFERENCES companies,
    subscription_id INTEGER REFERENCES subscriptions,
    title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 160),
    rate_minor INTEGER NOT NULL CHECK(rate_minor>0),
    state TEXT NOT NULL CHECK(state IN ('running','paused','finished','discarded')),
    started_at INTEGER,
    elapsed_seconds INTEGER NOT NULL DEFAULT 0 CHECK(elapsed_seconds>=0),
    version INTEGER NOT NULL DEFAULT 1,
    work_id INTEGER UNIQUE REFERENCES works,
    work_date TEXT,
    minutes INTEGER CHECK(minutes BETWEEN 1 AND 44640),
    CHECK((state='running')=(started_at IS NOT NULL)),
    CHECK((state='finished')=(work_date IS NOT NULL AND minutes IS NOT NULL)),
    CHECK((state='finished' AND subscription_id IS NULL)=(work_id IS NOT NULL))
);
CREATE UNIQUE INDEX one_running_timer ON work_timers(owner_id) WHERE state='running';
CREATE INDEX timers_by_owner ON work_timers(owner_id,state,id);

CREATE TABLE timer_intervals (
    id INTEGER PRIMARY KEY,
    timer_id INTEGER NOT NULL REFERENCES work_timers,
    started_at INTEGER NOT NULL,
    ended_at INTEGER CHECK(ended_at>=started_at)
);
CREATE INDEX intervals_by_timer ON timer_intervals(timer_id,id);
CREATE UNIQUE INDEX one_open_interval ON timer_intervals(timer_id) WHERE ended_at IS NULL;

-- Prevent an inaccessible running timer after revoking account permissions.
CREATE TRIGGER pause_inaccessible_timers AFTER UPDATE OF active,permissions,admin ON users
WHEN NEW.active=0 OR NEW.admin=0
BEGIN
    UPDATE timer_intervals SET ended_at=max(started_at,unixepoch())
    WHERE ended_at IS NULL AND timer_id IN (
        SELECT id FROM work_timers WHERE owner_id=NEW.id AND state='running'
        AND (NEW.active=0 OR 'works.write' NOT IN (SELECT value FROM json_each(NEW.permissions))
          OR (subscription_id IS NOT NULL AND 'subscriptions.read' NOT IN (SELECT value FROM json_each(NEW.permissions))))
    );
    UPDATE work_timers SET state='paused',version=version+1,
        elapsed_seconds=elapsed_seconds+max(0,unixepoch()-started_at),started_at=NULL
    WHERE owner_id=NEW.id AND state='running' AND NOT EXISTS (
        SELECT 1 FROM timer_intervals WHERE timer_id=work_timers.id AND ended_at IS NULL
    );
END;

CREATE TABLE pack_entries (
    id INTEGER PRIMARY KEY,
    subscription_id INTEGER NOT NULL REFERENCES subscriptions,
    charge_id INTEGER NOT NULL REFERENCES works,
    timer_id INTEGER UNIQUE REFERENCES work_timers,
    owner_id INTEGER NOT NULL REFERENCES users,
    work_date TEXT NOT NULL,
    title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 160),
    minutes INTEGER NOT NULL CHECK(minutes BETWEEN 1 AND 44640),
    carry_minutes INTEGER NOT NULL CHECK(carry_minutes>=0),
    excess_minutes INTEGER NOT NULL CHECK(excess_minutes BETWEEN 0 AND minutes),
    rate_minor INTEGER NOT NULL CHECK(rate_minor>0),
    extra_work_id INTEGER UNIQUE REFERENCES works,
    CHECK(excess_minutes>0 OR extra_work_id IS NULL)
);
CREATE INDEX pack_month ON pack_entries(subscription_id,work_date);
CREATE INDEX pack_charges ON pack_entries(charge_id);
PRAGMA user_version=13;
COMMIT;
