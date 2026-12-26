"""Completed work billed to one payer. Guest links and staff share the same calculation."""

import sqlite3
from datetime import date
from typing import Literal

from pydantic import Field

from . import models as m
from .db import preferences
from .results import Output, Page

LATE = "(state='done' AND due_date IS NOT NULL AND due_date<:today AND paid_minor<total_minor)"
STATUSES = {
    "unpaid": "paid_minor=0",
    "partial": "paid_minor BETWEEN 1 AND total_minor-1",
    "paid": "paid_minor=total_minor",
    "outstanding": "paid_minor<total_minor",
    "overdue": LATE,
}

Status = Literal["all", "outstanding", "partial", "overdue", "paid"]
Scope = Literal["direct", "partner"]


class Filters(m.Page):
    limit: int = Field(strict=True, ge=1, le=50, default=20)
    scope: Literal["all", "direct", "partner"] = "all"
    status: Status = "all"
    month: m.Month | None = None


class PayerRequest(Filters):
    payer_id: m.Id
    status: Status = "outstanding"


class Summary(Output):
    count: int
    billed_minor: int
    paid_minor: int
    outstanding_minor: int
    overdue_minor: int
    direct_minor: int
    partner_minor: int


class PayerWork(Output):
    id: int
    version: int
    title: str
    work_date: date
    kind: m.Kind
    minutes: int
    client: str
    scope: Scope
    due_date: date | None
    total_minor: int
    paid_minor: int
    outstanding_minor: int
    overdue: bool
    response: Literal["approved", "comment"] | None
    message: str | None


class PayerPage(Page[PayerWork]):
    summary: Summary
    currency: m.Currency


def _filters(data: Filters, params: dict[str, object]) -> str:
    conditions = ["w.payer_id=:company", "w.state='done'"]
    if data.scope == "direct":
        conditions.append("w.client_id=:company")
    elif data.scope == "partner":
        conditions.append("w.client_id<>:company")
    if data.status != "all":
        conditions.append(STATUSES[data.status])
    if data.month:
        conditions.append("w.work_date BETWEEN :first AND :last")
        params.update(first=data.month + "-01", last=data.month + "-31")
    if data.search:
        number = data.search[1:].strip()
        if data.search.startswith(("#", "№")) and number.isdecimal():
            conditions.append("w.id=:ident")
            params["ident"] = int(number) if len(number) <= 16 else -1
        else:
            conditions.append("instr(fold(w.title||' '||w.client),:search)>0")
            params["search"] = data.search.casefold()
    return " AND ".join(conditions)


def _summary(db: sqlite3.Connection, where: str, params: dict[str, object]) -> Summary:
    # Evaluate the payment subquery once per matching work, before aggregating.
    row = db.execute(
        f"""WITH charges AS MATERIALIZED (
        SELECT total_minor,paid_minor,due_date,client_id FROM ledger w WHERE {where}
    )
    SELECT count(*) AS count,coalesce(sum(total_minor),0) AS billed_minor,
        coalesce(sum(paid_minor),0) AS paid_minor,
        coalesce(sum(total_minor-paid_minor),0) AS outstanding_minor,
        coalesce(sum(total_minor-paid_minor) FILTER(WHERE due_date<:today),0) AS overdue_minor,
        coalesce(sum(total_minor-paid_minor) FILTER(WHERE client_id=:company),0) AS direct_minor,
        coalesce(sum(total_minor-paid_minor) FILTER(WHERE client_id<>:company),0) AS partner_minor
    FROM charges""",
        params,
    ).fetchone()
    return Summary.model_validate(dict(row))


def balance(db: sqlite3.Connection, company: int, today: date) -> Summary:
    return _summary(
        db,
        "w.payer_id=:company AND w.state='done'",
        {"company": company, "today": today.isoformat()},
    )


def work_page(
    db: sqlite3.Connection,
    company: int,
    data: Filters,
    today: date,
    *,
    link_id: int | None = None,
    totals: Summary | None = None,
) -> PayerPage:
    params: dict[str, object] = {
        "company": company,
        "link": link_id,
        "today": today.isoformat(),
        "limit": data.limit,
        "offset": data.offset,
    }
    where = _filters(data, params)
    if (
        totals is None
        or data.scope != "all"
        or data.status != "all"
        or data.month
        or data.search
    ):
        totals = _summary(db, where, params)
    # Limit the join to feedback on this exact link and current work version.
    # Staff requests pass no link and cannot retrieve external comments here.
    rows = db.execute(
        f"""SELECT w.id,w.version,w.title,w.work_date,w.kind,
        w.minutes+w.pack_minutes AS minutes,w.client,w.due_date,w.total_minor,w.paid_minor,
        w.total_minor-w.paid_minor AS outstanding_minor,{LATE} AS overdue,
        CASE WHEN w.client_id=:company THEN 'direct' ELSE 'partner' END AS scope,
        f.response,f.message
        FROM timed_ledger w LEFT JOIN portal_feedback f
          ON f.link_id=:link AND f.work_id=w.id AND f.version=w.version
        WHERE {where} ORDER BY w.work_date DESC,w.id DESC LIMIT :limit OFFSET :offset""",
        params,
    )
    return PayerPage(
        total=totals.count,
        limit=data.limit,
        offset=data.offset,
        summary=totals,
        items=[PayerWork.model_validate(dict(row)) for row in rows],
        currency=preferences(db)["currency"],
    )


def payer_works(db: sqlite3.Connection, data: PayerRequest, today: date) -> PayerPage:
    """List completed work owed by one payer. Default outstanding includes partial balances, even without a due date. Direct means the payer is the beneficiary, partner means another company is. Search by title, beneficiary or #id. The summary covers every matching page. Direct and partner amounts are remaining balances in currency hundredths. No portal link or guest comments are returned."""
    return work_page(db, data.payer_id, data, today)
