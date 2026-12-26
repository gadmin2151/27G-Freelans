"""A single customer dispute is tracked separately from the charge and payment state."""

import sqlite3
from datetime import date
from typing import Any, Literal

from pydantic import Field

from . import auth
from . import models as m
from .audit import log_event
from .db import Problem, today_local
from .results import Output, WorkRecord

DISPUTE_DAYS = 14


class Dispute(m.Input):
    work_id: m.Id
    version: m.Id
    reason: str = Field(min_length=1, max_length=1000)


class ResolveDispute(m.Mutation):
    work_id: m.Id
    version: m.Id
    resolution: Literal["done", "void"]
    reason: str = Field(min_length=1, max_length=500)


def check_edit(db: sqlite3.Connection, work_id: int) -> None:
    if db.execute(
        "SELECT 1 FROM work_disputes WHERE work_id=? AND resolution IS NULL",
        (work_id,),
    ).fetchone():
        raise Problem("Сначала решите спор по задаче")


def open_dispute(
    db: sqlite3.Connection, grant: sqlite3.Row, data: Dispute
) -> dict[str, int]:
    """Open a dispute in an authenticated portal write transaction."""
    if not grant["allow_details"]:
        raise Problem("Недостаточно прав", 403)
    # notice_recipients checks company, role, issuer and account visibility.
    row = db.execute(
        """SELECT w.version,c.completed_on,d.link_id,d.version AS submitted_version,
                  d.reason,d.resolution
           FROM notice_recipients r JOIN works w ON w.id=r.work_id
           JOIN work_completions c ON c.work_id=w.id
           LEFT JOIN work_disputes d ON d.work_id=w.id
           WHERE r.link_id=? AND w.id=? AND w.state='done'""",
        (grant["id"], data.work_id),
    ).fetchone()
    if not row:
        raise Problem("Запись не найдена", 404)
    if row["link_id"] is not None:
        if (
            row["resolution"] is None
            and row["link_id"] == grant["id"]
            and row["submitted_version"] == data.version
            and row["reason"] == data.reason
        ):
            return {"work_id": data.work_id}
        raise Problem("По этой задаче уже есть спор")
    if row["version"] != data.version:
        raise Problem("Данные изменились. Обновите страницу и повторите действие")
    age = (today_local() - date.fromisoformat(row["completed_on"])).days
    if not 0 <= age <= DISPUTE_DAYS:
        raise Problem("Срок оспаривания истёк")
    db.execute(
        "INSERT INTO work_disputes(work_id,link_id,version,reason) VALUES(?,?,?,?)",
        (data.work_id, grant["id"], data.version, data.reason),
    )
    db.execute("UPDATE works SET version=version+1 WHERE id=?", (data.work_id,))
    log_event(
        db,
        "portal_dispute",
        None,
        source="portal",
        entity_id=grant["id"],
        work_id=data.work_id,
    )
    return {"work_id": data.work_id}


def resolve_dispute(
    db: sqlite3.Connection,
    data: ResolveDispute,
    today: date,
    *,
    actor: auth.Principal,
) -> WorkRecord:
    """Resolve one open dispute using the current work version. Confirm the charge (done) or cancel it (void). Never cancel without explicit approval. Payments must be reversed separately before cancellation."""
    from .service import cancel_work, record, work_detail

    if data.resolution == "void":
        actor.check(db, "cancel_work")
    record(db, "works", data.work_id, data.version)
    # Mark the decision first to release the normal editing guard. Any failed
    # cancellation (including a paid charge) rolls back this entire transaction.
    updated = db.execute(
        """UPDATE work_disputes SET resolution=?,resolved=unixepoch(),resolved_by=?,
               resolution_reason=? WHERE work_id=? AND resolution IS NULL""",
        (data.resolution, actor.user.id, data.reason, data.work_id),
    )
    if not updated.rowcount:
        raise Problem("Открытый спор не найден", 404)
    if data.resolution == "void":
        result = cancel_work(
            db,
            m.CancelWork(id=data.work_id, version=data.version, reason=data.reason),
            today,
            actor=actor,
        )
    else:
        db.execute("UPDATE works SET version=version+1 WHERE id=?", (data.work_id,))
        db.execute(
            """INSERT INTO portal_notices(link_id,work_id,kind)
               SELECT link_id,work_id,'completed' FROM notice_recipients
               WHERE work_id=?""",
            (data.work_id,),
        )
        result = work_detail(db, data.work_id, today)
    return WorkRecord.model_validate(result)


OPERATIONS = (resolve_dispute,)
RULES = {"resolve_dispute": "works.write"}
RESPONSES: dict[type[m.Input], type[Output]] = {ResolveDispute: WorkRecord}
CATALOG: dict[str, tuple[str, str, dict[str, Any]]] = {
    "resolve_dispute": (
        "Кабинеты",
        "Решить спор по выполненной задаче",
        {
            "work_id": 1,
            "version": 2,
            "resolution": "done",
            "reason": "Работа проверена",
        },
    )
}
