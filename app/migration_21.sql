BEGIN IMMEDIATE;

-- One inbox per temporary link or named account, independent of its sessions.
-- Never copy titles, prices, notes, file names or comments into the inbox.
CREATE TABLE portal_notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    link_id INTEGER NOT NULL REFERENCES portal_links,
    work_id INTEGER NOT NULL REFERENCES works,
    kind TEXT NOT NULL CHECK(kind IN ('updated','completed','file','comment','task','cancelled')),
    created INTEGER NOT NULL DEFAULT (unixepoch()),
    read INTEGER NOT NULL DEFAULT 0 CHECK(read IN (0,1))
);
CREATE INDEX notices_by_link ON portal_notices(link_id,id DESC);
CREATE INDEX notices_by_work ON portal_notices(work_id);

-- Use the same visibility rules at delivery, listing and acknowledgement.
-- portal_clients controls new requests only. The payer owns all its charges.
CREATE VIEW portal_notice_scope AS
    SELECT l.id AS link_id,w.id AS work_id,w.title,w.state
    FROM works w
    JOIN portal_links l ON l.company_id IN (w.client_id,w.payer_id)
        AND l.company_id=CASE l.role WHEN 'client' THEN w.client_id ELSE w.payer_id END
    JOIN companies c ON c.id=l.company_id
    JOIN users u ON u.id=l.issued_by
    LEFT JOIN portal_accounts a ON a.id=l.id
    WHERE l.allow_details=1
        AND l.revoked IS NULL AND l.expires>unixepoch()
        AND c.archived=0 AND u.active=1 AND u.admin=1
        AND (a.id IS NULL OR (a.active=1 AND l.role='payer'));

CREATE VIEW notice_recipients AS
    SELECT link_id,work_id,title FROM portal_notice_scope WHERE state IN ('active','done');
CREATE VIEW visible_notices AS
    SELECT n.id,n.kind,n.link_id,n.work_id,n.created,n.read,r.title
    FROM portal_notices n JOIN portal_notice_scope r
        ON r.work_id=n.work_id AND r.link_id=n.link_id
    WHERE (n.kind='cancelled' AND r.state='void')
        OR (n.kind<>'cancelled' AND r.state IN ('active','done'));

-- No replay on changes of access. A restored role starts a new inbox.
CREATE TRIGGER notices_link_closed AFTER UPDATE OF allow_details,revoked ON portal_links
WHEN NEW.allow_details=0 OR NEW.revoked IS NOT NULL BEGIN
    DELETE FROM portal_notices WHERE link_id=NEW.id;
END;
CREATE TRIGGER notices_account_closed AFTER UPDATE OF active ON portal_accounts
WHEN NEW.active=0 BEGIN
    DELETE FROM portal_notices WHERE link_id=NEW.id;
END;
CREATE TRIGGER notices_work_scope AFTER UPDATE OF state,client_id,payer_id ON works
WHEN NEW.state IS NOT OLD.state OR NEW.client_id IS NOT OLD.client_id
    OR NEW.payer_id IS NOT OLD.payer_id BEGIN
    DELETE FROM portal_notices WHERE work_id=NEW.id AND link_id NOT IN
        (SELECT link_id FROM notice_recipients WHERE work_id=NEW.id);
    -- Never retain access to the cancelled work, only a cancellation receipt.
    INSERT INTO portal_notices(link_id,work_id,kind)
        SELECT link_id,work_id,'cancelled' FROM portal_notice_scope
        WHERE work_id=NEW.id AND OLD.state IN ('active','done') AND NEW.state='void'
        AND NEW.client_id=OLD.client_id AND NEW.payer_id=OLD.payer_id;
END;

-- No INSERT trigger on works: filing a request does not notify its author.
-- Payment, price and version-only updates are deliberately excluded.
CREATE TRIGGER notice_work AFTER UPDATE OF state,title,note,work_date,minutes ON works
WHEN NEW.state IS NOT OLD.state OR NEW.title IS NOT OLD.title
    OR NEW.note IS NOT OLD.note OR NEW.work_date IS NOT OLD.work_date
    OR NEW.minutes IS NOT OLD.minutes BEGIN
    INSERT INTO portal_notices(link_id,work_id,kind)
        SELECT link_id,work_id,CASE WHEN NEW.state='done' AND OLD.state<>'done'
            THEN 'completed' ELSE 'updated' END
        FROM notice_recipients WHERE work_id=NEW.id;
END;
CREATE TRIGGER notice_task AFTER INSERT ON work_tasks BEGIN
    INSERT INTO portal_notices(link_id,work_id,kind)
        SELECT link_id,work_id,'task' FROM notice_recipients WHERE work_id=NEW.work_id;
END;
CREATE TRIGGER notice_task_renamed AFTER UPDATE OF title ON work_tasks
WHEN NEW.title IS NOT OLD.title BEGIN
    INSERT INTO portal_notices(link_id,work_id,kind)
        SELECT link_id,work_id,'task' FROM notice_recipients WHERE work_id=NEW.work_id;
END;
CREATE TRIGGER notice_file AFTER INSERT ON attachments BEGIN
    INSERT INTO portal_notices(link_id,work_id,kind)
        SELECT link_id,work_id,'file' FROM notice_recipients WHERE work_id=NEW.work_id;
END;
CREATE TRIGGER notice_comment AFTER INSERT ON work_comments BEGIN
    INSERT INTO portal_notices(link_id,work_id,kind)
        SELECT link_id,work_id,'comment' FROM notice_recipients WHERE work_id=NEW.work_id;
END;

PRAGMA user_version=21;
COMMIT;
