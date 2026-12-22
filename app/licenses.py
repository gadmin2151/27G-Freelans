"""License terms, renewal windows and a read-only forecast of future checks."""

import sqlite3
from datetime import date
from typing import Any, Literal

from pydantic import Field

from . import models as m
from .db import Problem, currency, next_month
from .results import LicenseHistoryItem, LicenseOverview, Output, Page

# End dates are inclusive. next_date may already point to next month while the
# license is still valid through the end of this month.
STATUS = """CASE WHEN end_date < :today THEN 'ended'
                 WHEN active=0 THEN 'paused'
                 WHEN start_date > :today THEN 'planned'
                 ELSE 'active' END"""
SITE_SEARCH = "s.title||' '||s.location||' '||c.name||' '||p.name"
SOURCES = """subscriptions s JOIN companies c ON s.client_id=c.id
              JOIN companies p ON s.payer_id=p.id"""


class Overview(m.Parties):
    months: Literal[3, 6, 12] = 3
    search: str = Field(default="", max_length=120)


class History(m.Input):
    subscription_id: m.Id
    limit: int = Field(default=50, strict=True, ge=1, le=200)
    offset: int = Field(default=0, strict=True, ge=0, le=10_000_000)


def save_terms(
    db: sqlite3.Connection,
    current: sqlite3.Row,
    previous: sqlite3.Row | None,
    today: date,
) -> None:
    keys = ("location", "quantity", "price_minor", "active", "end_date", "due_date")
    if previous and all(current[k] == previous[k] for k in keys):
        return
    db.execute(
        """INSERT INTO subscription_history
           (subscription_id,version,changed_date,location,quantity,price_minor,active,end_date,due_date)
           VALUES(?,?,?,?,?,?,?,?,?)""",
        (
            current["id"],
            current["version"],
            today.isoformat(),
            *(current[k] for k in keys),
        ),
    )


def license_history(
    db: sqlite3.Connection, data: History, today: date
) -> dict[str, Any]:
    """List rate, quantity, site, pause and renewal history, newest first. A null change date marks the pre-upgrade baseline."""
    params = data.model_dump()
    source = " FROM subscription_history WHERE subscription_id=:subscription_id"
    total = db.execute("SELECT count(*)" + source, params).fetchone()[0]
    if not total:
        raise Problem("Подписка не найдена", 404)
    items = db.execute(
        "SELECT version,changed_date,location,quantity,price_minor,active,end_date,due_date"
        + source
        + " ORDER BY version DESC LIMIT :limit OFFSET :offset",
        params,
    )
    return {
        "items": [dict(row) for row in items],
        "total": total,
        "offset": data.offset,
        "limit": data.limit,
    }


def license_overview(
    db: sqlite3.Connection, data: Overview, today: date
) -> dict[str, Any]:
    """Count license units by current state and forecast charges over the next 3, 6 or 12 calendar months. Amounts are in minor units, exclude paused periods and are not debt or receipts. Search client, payer, site or title."""
    params = data.model_dump() | {
        "today": today.isoformat(),
        "first": next_month(today).isoformat(),
    }
    source = f"""FROM {SOURCES}
        WHERE (:client_id IS NULL OR s.client_id=:client_id)
        AND (:payer_id IS NULL OR s.payer_id=:payer_id)
        AND (:company_id IS NULL OR s.client_id=:company_id OR s.payer_id=:company_id)
        AND (:search='' OR instr(fold({SITE_SEARCH}),fold(:search))>0)"""
    counts = db.execute(
        f"""WITH terms AS (
           SELECT quantity,price_minor,end_date,{STATUS} AS status {source})
           SELECT coalesce(sum(quantity) FILTER(WHERE status='active'),0) AS active,
                  coalesce(sum(quantity) FILTER(WHERE status='paused'),0) AS paused,
                  coalesce(sum(quantity) FILTER(WHERE status='planned'),0) AS planned,
                  coalesce(sum(quantity) FILTER(WHERE status='ended'),0) AS ended,
                  coalesce(sum(quantity) FILTER(WHERE status='active'
                      AND end_date<=date(:today,'+30 days')),0) AS expiring_30_days,
                  coalesce(sum(quantity*price_minor) FILTER(WHERE status='active'),0) AS monthly_minor
           FROM terms""",
        params,
    ).fetchone()
    # Compare the first scheduled check to the month end, not its first day.
    # In particular a license starting on the 28th costs a full month.
    rows = db.execute(
        f"""WITH RECURSIVE months(start,n) AS (
               SELECT :first,1 UNION ALL
               SELECT date(start,'+1 month'),n+1 FROM months WHERE n<:months
           ), terms AS (
               SELECT quantity,price_minor,next_date,end_date {source}
               AND active=1 AND (end_date IS NULL OR next_date<=end_date)
           )
           SELECT substr(m.start,1,7) AS month,
                  coalesce(sum(t.quantity),0) AS quantity,
                  coalesce(sum(t.quantity*t.price_minor),0) AS amount_minor
           FROM months m LEFT JOIN terms t ON t.next_date<date(m.start,'+1 month')
               AND (t.end_date IS NULL OR t.end_date>=m.start)
           GROUP BY m.start ORDER BY m.start""",
        params,
    )
    forecast = [dict(row) for row in rows]
    return {
        **dict(counts),
        "today": today.isoformat(),
        "currency": currency(db),
        "forecast": forecast,
        "forecast_minor": sum(row["amount_minor"] for row in forecast),
    }


OPERATIONS = (license_overview, license_history)
RULES = {op.__name__: "subscriptions.read" for op in OPERATIONS}
RESPONSES: dict[type[m.Input], type[Output]] = {
    Overview: LicenseOverview,
    History: Page[LicenseHistoryItem],
}
