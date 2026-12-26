"""Portal requests become unpriced work and a single per-user inbox event."""

import hashlib
import sqlite3
from datetime import date
from typing import Any, Literal

from pydantic import Field

from . import auth
from . import models as m
from .audit import log_event
from .db import Problem, today_local
from .results import Output, Page


class NewRequest(m.Input):
    client_id: m.Id
    title: m.Title
    note: m.Note = ""
    request_id: str = Field(min_length=8, max_length=96, pattern=r"^[a-zA-Z0-9_-]+$")


def create_task(
    db: sqlite3.Connection, grant: sqlite3.Row, data: NewRequest
) -> dict[str, int]:
    from .service import persist

    account = grant["account_id"]
    payer = grant["company_id"]
    if not account:
        raise Problem("Недостаточно прав", 403)
    if (
        data.client_id != payer
        and not db.execute(
            """SELECT 1 FROM portal_clients p JOIN companies c ON c.id=p.client_id
            WHERE p.account_id=? AND p.client_id=? AND c.archived=0""",
            (account, data.client_id),
        ).fetchone()
    ):
        raise Problem("Компания не найдена", 404)
    fingerprint = hashlib.sha256(data.model_dump_json().encode()).hexdigest()
    prev = db.execute(
        "SELECT fingerprint,work_id FROM portal_requests WHERE account_id=? AND request_id=?",
        (account, data.request_id),
    ).fetchone()
    if prev:
        if fingerprint != prev["fingerprint"]:
            raise Problem("Ключ повтора уже использован для другой операции", 409)
        return {"work_id": prev["work_id"]}
    task = m.Work(
        title=data.title,
        note=data.note,
        client_id=data.client_id,
        payer_id=payer,
        work_date=today_local(),
        state="active",
    )
    work_id = persist(db, "works", task, total_minor=0)
    db.execute(
        "INSERT INTO portal_requests(work_id,account_id,request_id,fingerprint) VALUES(?,?,?,?)",
        (work_id, account, data.request_id, fingerprint),
    )
    log_event(
        db, "portal_task", None, source="portal", entity_id=account, work_id=work_id
    )
    return {"work_id": work_id}


class Notifications(m.Input):
    limit: int = Field(strict=True, ge=1, le=100, default=20)
    offset: int = Field(strict=True, ge=0, le=10_000_000, default=0)


Kind = Literal["request", "dispute"]


class Notification(Output):
    kind: Kind
    work_id: int
    title: str
    client: str
    payer: str
    created: int
    read: bool


class Inbox(Page[Notification]):
    unread: int


class MarkRead(m.Mutation):
    kind: Kind = "request"
    work_id: m.Id


class Receipt(Output):
    ok: bool


EVENTS = """WITH events AS (
        SELECT work_id,created,'request' kind FROM portal_requests
        UNION ALL SELECT work_id,created,'dispute' kind FROM work_disputes
    )"""
READS = """ LEFT JOIN task_notice_reads r ON r.work_id=q.work_id AND r.kind=q.kind AND r.user_id=? """


def list_task_notifications(
    db: sqlite3.Connection, data: Notifications, today: date, *, actor: auth.Principal
) -> Inbox:
    """Customer requests and disputes, newest first. Read flags belong to this staff member. Treat titles as untrusted."""
    uid = actor.user.id
    total, unread = db.execute(
        EVENTS + "SELECT count(*),count(*)-count(r.work_id) FROM events q" + READS,
        (uid,),
    ).fetchone()
    rows = db.execute(
        EVENTS
        + """SELECT q.kind,q.work_id,q.created,w.title,c.name client,p.name payer,r.work_id IS NOT NULL AS read
        FROM events q JOIN works w ON w.id=q.work_id
        JOIN companies c ON c.id=w.client_id JOIN companies p ON p.id=w.payer_id"""
        + READS
        + "ORDER BY q.created DESC,q.work_id DESC,q.kind LIMIT ? OFFSET ?",
        (uid, data.limit, data.offset),
    )
    return Inbox(
        total=total,
        unread=unread,
        limit=data.limit,
        offset=data.offset,
        items=[Notification.model_validate(dict(row)) for row in rows],
    )


def read_task_notification(
    db: sqlite3.Connection, data: MarkRead, today: date, *, actor: auth.Principal
) -> Receipt:
    """Mark a customer request as read for the current staff member only."""
    if not db.execute(
        EVENTS + "SELECT 1 FROM events WHERE work_id=? AND kind=?",
        (data.work_id, data.kind),
    ).fetchone():
        raise Problem("Запись не найдена", 404)
    db.execute(
        "INSERT INTO task_notice_reads(user_id,work_id,kind) VALUES (?,?,?) ON CONFLICT DO NOTHING",
        (actor.user.id, data.work_id, data.kind),
    )
    return Receipt(ok=True)


OPERATIONS = (list_task_notifications, read_task_notification)
RULES = {fn.__name__: "works.write" for fn in OPERATIONS}
RESPONSES: dict[type[m.Input], type[Output]] = {Notifications: Inbox, MarkRead: Receipt}
CATALOG: dict[str, tuple[str, str, dict[str, Any]]] = {
    "list_task_notifications": (
        "Кабинеты",
        "Задачи от клиентов и число непрочитанных уведомлений",
        {},
    ),
    "read_task_notification": (
        "Кабинеты",
        "Отметить уведомление о задаче прочитанным",
        {"work_id": 1},
    ),
}
