BEGIN IMMEDIATE;

ALTER TABLE subscriptions ADD COLUMN due_date TEXT;
ALTER TABLE subscription_history ADD COLUMN due_date TEXT;

-- Older billing assigned the charge date automatically. Keep separately
-- negotiated dates, settled checks, cancellations and one-off work unchanged.
UPDATE works SET due_date=NULL, version=version+1
WHERE subscription_id IS NOT NULL AND state='done' AND due_date=work_date
  AND total_minor > coalesce((
      SELECT sum(amount_minor) FROM payments
      WHERE work_id=works.id AND reversed=0
  ),0);

PRAGMA user_version=9;
COMMIT;
