"""Read-only work updates for the currently authenticated portal recipient."""

import sqlite3
from typing import Literal

from . import models as m
from .db import Problem
from .results import Output, Page


class ReadNotice(m.Input):
    id: m.Id


class Notice(Output):
    id: int
    work_id: int
    title: str
    kind: Literal["updated", "completed", "file", "comment", "task", "cancelled"]
    created: int
    read: bool
    reply: str | None = None


class Notices(Page[Notice]):
    unread: int


def _recipient(grant: sqlite3.Row) -> int:
    if not grant["allow_details"]:
        raise Problem("Недостаточно прав", 403)
    return int(grant["id"])


def list_notices(db: sqlite3.Connection, grant: sqlite3.Row, data: m.Page) -> Notices:
    params = data.model_dump() | {"link": _recipient(grant)}
    source = " FROM visible_notices n WHERE n.link_id=:link"
    if data.search:
        source += " AND instr(fold(n.title),fold(:search))>0"
    total, unread = db.execute(
        "SELECT count(*),count(*) FILTER(WHERE n.read=0)" + source, params
    ).fetchone()
    rows = db.execute(
        """SELECT n.id,n.work_id,n.title,n.kind,n.created,n.read,
        CASE WHEN n.kind='cancelled' THEN (SELECT d.resolution_reason FROM work_disputes d
           WHERE d.work_id=n.work_id AND d.link_id=n.link_id AND d.resolution='void') END AS reply"""
        + source
        + " ORDER BY n.id DESC LIMIT :limit OFFSET :offset",
        params,
    )
    return Notices(
        total=total,
        unread=unread,
        limit=data.limit,
        offset=data.offset,
        items=[Notice.model_validate(dict(row)) for row in rows],
    )


def read_notice(
    db: sqlite3.Connection, grant: sqlite3.Row, data: ReadNotice
) -> dict[str, bool]:
    updated = db.execute(
        """UPDATE portal_notices SET read=1 WHERE id=? AND link_id=?
           AND EXISTS (SELECT 1 FROM visible_notices r WHERE r.id=portal_notices.id)""",
        (data.id, _recipient(grant)),
    )
    if not updated.rowcount:
        raise Problem("Запись не найдена", 404)
    return {"ok": True}
