"""Record successful actions inside the transaction, without request or response bodies."""

import sqlite3
from datetime import date
from typing import Any, Literal

from pydantic import Field

from . import models as m
from .results import Output, Page

Source = Literal["web", "api", "mcp", "system", "portal"]


def log_event(
    db: sqlite3.Connection,
    action: str,
    user_id: int | None,
    *,
    source: str = "web",
    entity_id: int | None = None,
    work_id: int | None = None,
    change_type: str | None = None,
) -> None:
    db.execute(
        """INSERT INTO audit_events(action,user_id,source,entity_id,work_id,change_type)
        VALUES (?,?,?,?,?,?)""",
        (action, user_id, source, entity_id, work_id, change_type),
    )


def record_change(
    db: sqlite3.Connection,
    name: str,
    data: m.Mutation,
    result: dict[str, Any],
    user_id: int,
    source: str,
) -> None:
    if isinstance(data, m.Settlement):
        for item, payment_id in zip(data.items, result["payment_ids"], strict=True):
            log_event(
                db, name, user_id, source=source, entity_id=payment_id, work_id=item.id
            )
        return
    ident = result.get("id", getattr(data, "id", None))
    work_id = result.get("work_id", getattr(data, "work_id", None))
    change = ("update" if data.id else "create") if isinstance(data, m.Save) else None
    if name == "bill_pack_time":
        ident, work_id = getattr(data, "id", None), result["id"]
    elif name == "save_time_pack":
        ident = result["subscription_id"]
    elif name == "change_timer":
        name = {
            "paused": "pause_timer",
            "running": "resume_timer",
            "discarded": "discard_timer",
        }[result["state"]]
    elif isinstance(data, (m.Work, m.CancelWork)):
        work_id = ident
        if result["state"] == "void":
            name, change = "cancel_work", None
    elif isinstance(data, m.Payment):
        ident = result["payment_id"]
    elif isinstance(data, m.Reversal):
        ident, work_id = data.payment_id, result["id"]
    elif isinstance(data, (m.UserSave, m.UserToken)):
        ident = result["user"]["id"]
    log_event(
        db,
        name,
        user_id,
        source=source,
        entity_id=ident,
        work_id=work_id,
        change_type=change,
    )


class AuditQuery(m.Page):
    user_id: m.Id | None = None
    work_id: m.Id | None = None
    source: Source | None = None
    action: str | None = Field(default=None, max_length=64, pattern="^[a-z_0-9]+$")


class Event(Output):
    id: int
    occurred: int
    user_id: int | None
    login: str | None
    source: Source
    action: str
    entity_id: int | None
    work_id: int | None
    change_type: str | None


def list_audit(db: sqlite3.Connection, data: AuditQuery, today: date) -> Page[Event]:
    """Successful actions, newest first. Filter by operator, check, channel or operation. Timestamps are Unix seconds."""
    params = data.model_dump()
    clauses = [
        f"a.{field}=:{field}"
        for field in ("source", "action", "user_id", "work_id")
        if params[field] is not None
    ]
    if data.search:
        clauses.append("""(instr(fold(coalesce(u.login,'')),fold(:search)) OR
            instr(a.action,fold(:search)) OR cast(a.entity_id as text)=:search OR cast(a.work_id as text)=:search)""")
    source = " FROM audit_events a LEFT JOIN users u ON u.id=a.user_id"
    if clauses:
        source += " WHERE " + " AND ".join(clauses)
    total = db.execute("SELECT count(*)" + source, params).fetchone()[0]
    rows = db.execute(
        """SELECT a.id,a.occurred,a.user_id,u.login,a.source,a.action,a.entity_id,a.work_id,a.change_type"""
        + source
        + " ORDER BY a.id DESC LIMIT :limit OFFSET :offset",
        params,
    )
    return Page[Event](
        items=[Event.model_validate(dict(r)) for r in rows],
        total=total,
        offset=data.offset,
        limit=data.limit,
    )
