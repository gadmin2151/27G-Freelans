"""Payer statements based on dated accruals, receipts and reversals."""

import hashlib
import sqlite3
from base64 import b64encode
from datetime import date
from typing import Literal, Self

from pydantic import Field, model_validator

from . import models as m
from .db import Problem, currency, document_language
from .results import Output, Page

MAX_ENTRIES = 2000
Status = Literal["prepared", "sent", "confirmed", "disputed"]


class StatementPeriod(m.Input):
    payer_id: m.Id
    from_date: m.Day
    to_date: m.Day

    @model_validator(mode="after")
    def valid_period(self) -> Self:
        if self.from_date > self.to_date:
            raise ValueError("Дата окончания раньше начала периода")
        return self


class Issue(StatementPeriod, m.Mutation):
    fingerprint: str = Field(
        pattern="^[a-f0-9]{64}$", description="Copy from preview_statement."
    )


class Statements(m.Input):
    payer_id: m.Id | None = None
    limit: int = Field(default=20, strict=True, ge=1, le=100)
    offset: int = Field(default=0, strict=True, ge=0, le=10_000_000)


class StatusChange(m.Mutation):
    id: m.Id
    version: m.Id
    status: Literal["sent", "confirmed", "disputed"]


class Document(m.Input):
    id: m.Id
    language: m.Language | None = None


class Entry(Output):
    event_date: date
    work_id: int
    payment_id: int | None
    kind: m.Kind
    client_id: int
    client: str
    title: str
    billed_minor: int
    received_minor: int


class Snapshot(Output):
    payer: str
    currency: str = "MDL"
    opening_minor: int
    billed_minor: int
    received_minor: int
    closing_minor: int
    incomplete_history: bool
    entries: list[Entry]


class Preview(Snapshot):
    fingerprint: str


class StatementRecord(Output):
    id: int
    payer_id: int
    payer: str
    currency: str = "MDL"
    from_date: date
    to_date: date
    issued_date: date
    revision: int
    closing_minor: int
    status: Status
    sent_date: date | None
    status_date: date
    version: int


class Pdf(Output):
    filename: str
    pdf_base64: str


# Closed periods include a later-reversed receipt until its reversal date.
# If the check was reassigned or rewritten after reversal, do not expose the
# original payer's receipt to the new payer or apply it to the replacement.
MATCH = """r.payer_id=w.payer_id AND r.client_id=w.client_id
    AND r.work_date=w.work_date AND r.total_minor=w.total_minor
    AND (w.state='done' OR (w.state='void' AND w.void_date IS NOT NULL))"""

EVENTS = f"""WITH checks AS (
    SELECT id, client_id, payer_id, work_date, total_minor, state, void_date FROM works
    WHERE payer_id=:payer_id AND work_date<=:to_date
    AND (state='done' OR (state='void' AND void_date IS NOT NULL))
), receipts AS (
    SELECT p.id, p.work_id, p.paid_date, p.amount_minor, r.reversal_date
    FROM checks w JOIN payments p ON p.work_id=w.id
    LEFT JOIN payment_reversals r ON r.payment_id=p.id
    WHERE p.paid_date<=:to_date AND (p.reversed=0 OR ({MATCH}))
), events(event_date,work_id,payment_id,billed_minor,received_minor) AS (
    SELECT work_date,id,NULL,total_minor,0 FROM checks
    UNION ALL
    SELECT void_date,id,NULL,-total_minor,0 FROM checks WHERE state='void' AND void_date<=:to_date
    UNION ALL
    SELECT paid_date,work_id,id,0,amount_minor FROM receipts
    UNION ALL
    SELECT reversal_date,work_id,id,0,-amount_minor FROM receipts WHERE reversal_date<=:to_date
)"""

INCOMPLETE = f"""SELECT EXISTS(
    SELECT 1 FROM works w JOIN payments p ON p.work_id=w.id
    LEFT JOIN payment_reversals r ON r.payment_id=p.id
    WHERE w.payer_id=:payer_id AND p.reversed=1 AND p.paid_date<=:to_date
    AND r.payment_id IS NULL
    UNION ALL
    SELECT 1 FROM payment_reversals r JOIN payments p ON p.id=r.payment_id
    JOIN works w ON w.id=p.work_id
    WHERE r.payer_id=:payer_id AND p.paid_date<=:to_date AND NOT ({MATCH})
)"""

FIELDS = """id, payer_id, from_date, to_date, revision, issued_date, status, sent_date,
    status_date, version, json_extract(snapshot,'$.payer') AS payer,
    coalesce(json_extract(snapshot,'$.currency'),'MDL') AS currency,
    json_extract(snapshot,'$.closing_minor') AS closing_minor"""


def calculate(db: sqlite3.Connection, data: StatementPeriod, today: date) -> Preview:
    if data.to_date > today:
        raise Problem("Выберите дату окончания не позднее сегодняшнего дня", 422)
    params = data.model_dump(mode="json")
    company = db.execute(
        "SELECT name FROM companies WHERE id=:payer_id", params
    ).fetchone()
    if not company:
        raise Problem("Плательщик не найден", 404)
    opening = db.execute(
        EVENTS
        + " SELECT COALESCE(sum(billed_minor-received_minor),0) FROM events WHERE event_date<:from_date",
        params,
    ).fetchone()[0]
    rows = db.execute(
        EVENTS
        + """
        SELECT e.*, w.kind, w.title, w.client_id, c.name AS client
        FROM events e JOIN works w ON w.id=e.work_id JOIN companies c ON c.id=w.client_id
        WHERE e.event_date>=:from_date
        ORDER BY event_date, work_id, billed_minor DESC, payment_id, received_minor DESC LIMIT :max_rows""",
        params | {"max_rows": MAX_ENTRIES + 1},
    )
    entries = [Entry.model_validate(dict(row)) for row in rows]
    if len(entries) > MAX_ENTRIES:
        raise Problem(
            f"В акте больше {MAX_ENTRIES} операций. Выберите меньший период", 422
        )
    billed = sum(item.billed_minor for item in entries)
    received = sum(item.received_minor for item in entries)
    snapshot = Snapshot(
        payer=company["name"],
        currency=currency(db),
        opening_minor=opening,
        billed_minor=billed,
        received_minor=received,
        closing_minor=opening + billed - received,
        incomplete_history=bool(db.execute(INCOMPLETE, params).fetchone()[0]),
        entries=entries,
    )
    period = f"{data.payer_id}/{data.from_date}/{data.to_date}/"
    # Keep the original fingerprint for MDL statements issued before settings.
    payload = snapshot.model_dump_json(exclude_defaults=True)
    key = hashlib.sha256((period + payload).encode()).hexdigest()
    return Preview(**snapshot.model_dump(), fingerprint=key)


def preview_statement(
    db: sqlite3.Connection, data: StatementPeriod, today: date
) -> Preview:
    """Preview one payer's statement for inclusive dates through today. Opening + billed − received = closing in minor units of currency. Reversals are negative receipts. Review incomplete_history and pass fingerprint to issue_statement. Maximum 2000 entries."""
    return calculate(db, data, today)


def record(db: sqlite3.Connection, ident: int) -> StatementRecord:
    row = db.execute(f"SELECT {FIELDS} FROM statements WHERE id=?", (ident,)).fetchone()
    if not row:
        raise Problem("Акт сверки не найден", 404)
    return StatementRecord.model_validate(dict(row))


def issue_statement(
    db: sqlite3.Connection, data: Issue, today: date
) -> StatementRecord:
    """Save the reviewed statement snapshot including its currency. Reuses the latest identical revision. No message is sent. Use the returned id in statement_pdf."""
    preview = calculate(db, data, today)
    if preview.fingerprint != data.fingerprint:
        raise Problem("Расчёты изменились. Обновите акт и проверьте суммы")
    last = db.execute(
        """SELECT id,revision,json_extract(snapshot,'$.fingerprint') AS fingerprint
           FROM statements WHERE payer_id=? AND from_date=? AND to_date=?
           ORDER BY revision DESC LIMIT 1""",
        (data.payer_id, data.from_date.isoformat(), data.to_date.isoformat()),
    ).fetchone()
    if last and last["fingerprint"] == preview.fingerprint:
        return record(db, last["id"])
    ident = db.execute(
        """INSERT INTO statements
           (payer_id,from_date,to_date,revision,issued_date,status_date,snapshot)
           VALUES (?,?,?,?,?,?,?)""",
        (
            data.payer_id,
            data.from_date.isoformat(),
            data.to_date.isoformat(),
            last["revision"] + 1 if last else 1,
            today.isoformat(),
            today.isoformat(),
            preview.model_dump_json(),
        ),
    ).lastrowid
    assert ident is not None
    return record(db, ident)


def list_statements(
    db: sqlite3.Connection, data: Statements, today: date
) -> Page[StatementRecord]:
    """List saved statement revisions, newest first, optionally for a single payer."""
    where = " WHERE payer_id=:payer_id" if data.payer_id else ""
    params = data.model_dump()
    total = db.execute("SELECT count(*) FROM statements" + where, params).fetchone()[0]
    rows = db.execute(
        f"SELECT {FIELDS} FROM statements{where} ORDER BY id DESC LIMIT :limit OFFSET :offset",
        params,
    )
    return Page[StatementRecord](
        total=total,
        limit=data.limit,
        offset=data.offset,
        items=[StatementRecord.model_validate(dict(row)) for row in rows],
    )


def set_statement_status(
    db: sqlite3.Connection, data: StatusChange, today: date
) -> StatementRecord:
    """Record manual delivery or confirmation. First mark sent, then confirmed or disputed. This never sends messages, changes balances or records payments."""
    current = record(db, data.id)
    if current.version != data.version:
        raise Problem("Статус акта изменился. Обновите список")
    if current.status == data.status:
        return current
    if current.status == "prepared" and data.status != "sent":
        raise Problem("Сначала отметьте отправку акта")
    db.execute(
        """UPDATE statements SET status=?, status_date=?, version=version+1,
           sent_date=CASE WHEN ?='sent' THEN ? ELSE sent_date END WHERE id=?""",
        (data.status, today.isoformat(), data.status, today.isoformat(), data.id),
    )
    return record(db, data.id)


def statement_pdf(db: sqlite3.Connection, data: Document, today: date) -> Pdf:
    """Download a saved statement as a base64 PDF in ru, ro or en. Defaults to the global language, or ru in auto mode. Never send without explicit approval."""
    from .statement_pdf import render

    statement = record(db, data.id)
    snapshot = db.execute(
        "SELECT snapshot FROM statements WHERE id=?", (data.id,)
    ).fetchone()[0]
    language = document_language(db, data.language)
    content = render(statement, Preview.model_validate_json(snapshot), language)
    return Pdf(
        filename=f"27G-{statement.id}-{statement.to_date}-{language}.pdf",
        pdf_base64=b64encode(content).decode("ascii"),
    )


RESPONSES: dict[type[m.Input], type[Output]] = {
    StatementPeriod: Preview,
    Issue: StatementRecord,
    Statements: Page[StatementRecord],
    StatusChange: StatementRecord,
    Document: Pdf,
}
RULES = {
    "preview_statement": "reports.read",
    "issue_statement": "reports.export",
    "list_statements": "reports.read",
    "set_statement_status": "reports.export",
    "statement_pdf": "reports.export",
}
OPERATIONS = (
    preview_statement,
    issue_statement,
    list_statements,
    set_statement_status,
    statement_pdf,
)
