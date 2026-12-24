"""Cross-ledger search. Select only from sources allowed by the effective user and key."""

import sqlite3
from datetime import date
from typing import Literal

from pydantic import Field

from . import models as m
from .auth import Principal
from .results import Output


class Search(m.Input):
    query: str = Field(min_length=1, max_length=120)
    per_kind: int = Field(default=5, ge=1, le=20, strict=True)


class Hit(Output):
    kind: Literal["company", "work", "subscription", "device", "payment", "attachment"]
    id: int
    title: str
    context: str
    work_id: int | None
    company_id: int | None


class Matches(Output):
    items: list[Hit]


# Static SQL only. Never include BLOBs, private links, authentication data or account notes.
GROUPS = (
    (
        "list_companies",
        "company",
        """SELECT id,name title,contact context,NULL work_id,id company_id
        FROM companies WHERE id=:id OR instr(fold(name||' '||contact),:q)""",
    ),
    (
        "list_works",
        "work",
        """SELECT w.id,w.title,w.work_date||' · '||c.name||' / '||p.name context,
        w.id work_id,NULL company_id FROM works w JOIN companies c ON w.client_id=c.id
        JOIN companies p ON w.payer_id=p.id WHERE w.id=:id OR
        instr(fold(w.title||' '||w.note||' '||w.work_date||' '||c.name||' '||p.name),:q)""",
    ),
    (
        "list_subscriptions",
        "subscription",
        """SELECT s.id,s.title,c.name||' · '||s.location context,
        NULL work_id,s.client_id company_id FROM subscriptions s JOIN companies c ON s.client_id=c.id
        JOIN companies p ON s.payer_id=p.id WHERE s.id=:id OR
        instr(fold(s.title||' '||s.location||' '||c.name||' '||p.name),:q)""",
    ),
    (
        "list_devices",
        "device",
        """SELECT d.id,d.device_id title,d.product||' · '||c.name context,
        NULL work_id,NULL company_id FROM devices d JOIN subscriptions s ON d.subscription_id=s.id
        JOIN companies c ON c.id=s.client_id WHERE d.id=:id OR
        instr(fold(d.device_id||' '||d.product||' '||d.software_version||' '||c.name||' '||s.location),:q)""",
    ),
    (
        "list_payments",
        "payment",
        """SELECT t.id,w.title,t.paid_date||' · '||p.name context,
        t.work_id,NULL company_id FROM payments t JOIN works w ON t.work_id=w.id
        JOIN companies p ON w.payer_id=p.id WHERE t.id=:id OR
        instr(fold(t.note||' '||t.paid_date||' '||w.title||' '||p.name),:q)""",
    ),
    (
        "list_attachments",
        "attachment",
        """SELECT a.id,a.name title,w.title context,a.work_id,NULL company_id
        FROM attachments a JOIN works w ON w.id=a.work_id WHERE a.id=:id OR instr(fold(a.name),:q)""",
    ),
)


def global_search(
    db: sqlite3.Connection, data: Search, today: date, *, actor: Principal
) -> Matches:
    """Search across companies, work, subscriptions, devices, payments and filenames. Exact IDs may start with # or №. Results respect token scopes."""
    query = data.query.casefold()
    digits = query.lstrip("#№").strip()
    ident = int(digits) if digits.isdecimal() and len(digits) <= 16 else -1
    items: list[Hit] = []
    for operation, kind, select in GROUPS:
        if actor.can(operation):
            rows = db.execute(
                "SELECT * FROM ("
                + select
                + ") ORDER BY (id=:id) DESC,id DESC LIMIT :limit",
                {"id": ident, "q": query, "limit": data.per_kind},
            )
            items.extend(Hit.model_validate(dict(row) | {"kind": kind}) for row in rows)
    return Matches(items=items)
