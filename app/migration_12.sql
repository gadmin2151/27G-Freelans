BEGIN IMMEDIATE;
CREATE TABLE portal_links (
    id INTEGER PRIMARY KEY,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    role TEXT NOT NULL CHECK(role IN ('client','payer')),
    allow_statements INTEGER NOT NULL CHECK(allow_statements=0 OR (allow_statements=1 AND role='payer')),
    digest TEXT NOT NULL UNIQUE,
    issued_by INTEGER NOT NULL REFERENCES users(id),
    issued INTEGER NOT NULL,
    expires INTEGER NOT NULL CHECK(expires>issued),
    revoked INTEGER
);
CREATE INDEX portal_company ON portal_links(company_id,id DESC);
CREATE INDEX portal_issuer ON portal_links(issued_by) WHERE revoked IS NULL;

-- Never restore old external access by reactivating an account or a company.
CREATE TRIGGER portal_close_company AFTER UPDATE OF archived ON companies
WHEN NEW.archived=1 BEGIN
    UPDATE portal_links SET revoked=unixepoch() WHERE company_id=NEW.id AND revoked IS NULL;
END;
CREATE TRIGGER portal_close_issuer AFTER UPDATE OF active,admin ON users
WHEN NEW.active=0 OR NEW.admin=0 BEGIN
    UPDATE portal_links SET revoked=unixepoch() WHERE issued_by=NEW.id AND revoked IS NULL;
END;

CREATE TABLE portal_feedback (
    id INTEGER PRIMARY KEY,
    link_id INTEGER NOT NULL REFERENCES portal_links(id),
    work_id INTEGER NOT NULL REFERENCES works(id),
    version INTEGER NOT NULL,
    title TEXT NOT NULL,
    submitted INTEGER NOT NULL,
    response TEXT NOT NULL CHECK(response IN ('approved','comment')),
    message TEXT NOT NULL CHECK(length(message)<=1000 AND ((response='comment')=(length(message)>0))),
    UNIQUE(link_id,work_id,version)
);
CREATE INDEX portal_feedback_work ON portal_feedback(work_id,id DESC);
PRAGMA user_version=12;
COMMIT;
