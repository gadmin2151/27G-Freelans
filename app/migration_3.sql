BEGIN IMMEDIATE;

-- Keep the first service date. Later calendar months are payable on day one.
-- Even a reversed payment is history, so leave its original check untouched.
WITH scheduled AS (
    SELECT w.id, max(s.start_date, date(w.work_date, 'start of month')) AS bill_date
    FROM works w JOIN subscriptions s ON s.id=w.subscription_id
    WHERE w.state='done'
      AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.work_id=w.id)
)
UPDATE works
SET work_date=scheduled.bill_date, due_date=scheduled.bill_date, version=works.version+1
FROM scheduled
WHERE works.id=scheduled.id
  AND (works.work_date<>scheduled.bill_date OR works.due_date IS NOT scheduled.bill_date);

UPDATE subscriptions
SET due_days=0, next_date=max(start_date, date(next_date, 'start of month')), version=version+1
WHERE due_days<>0 OR next_date<>max(start_date, date(next_date, 'start of month'));

PRAGMA user_version=3;
COMMIT;
