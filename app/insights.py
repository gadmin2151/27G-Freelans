"""Read-only questions for API clients and MCP assistants."""

import sqlite3
from datetime import date
from typing import Literal

from . import models as m
from .db import Problem, currency
from .results import Output


class Compare(m.Period):
    """Compare the value of work performed and the effective rate for timed jobs."""


class Channel(Output):
    channel: Literal["direct", "intermediary"]
    count: int
    total_minor: int
    outstanding_minor: int
    timed_minor: int
    timed_count: int
    minutes: int
    effective_hour_minor: int | None


class Comparison(Output):
    items: list[Channel]
    currency: m.Currency


class Transfer(m.Input):
    payer_id: m.Id
    amount_minor: m.Money


class Allocation(Output):
    work_id: int
    version: int
    client: str
    title: str
    work_date: date
    amount_minor: int
    remaining_minor: int


class Proposal(Output):
    currency: str
    payer_id: int
    payer: str
    amount_minor: int
    unallocated_minor: int
    allocations: list[Allocation]


def preview_allocation(db: sqlite3.Connection, data: Transfer, today: date) -> Proposal:
    """Suggest an oldest-first allocation for one payer, including partial payments. Read only. Never book a proposal automatically. Unallocated money is not a recorded advance."""
    payer = db.execute(
        "SELECT name FROM companies WHERE id=?", (data.payer_id,)
    ).fetchone()
    if not payer:
        raise Problem("Плательщик не найден", 404)
    rows = db.execute(
        """SELECT id,version,client,title,work_date,total_minor-paid_minor AS balance
           FROM ledger WHERE payer_id=? AND state='done' AND total_minor>paid_minor
           ORDER BY work_date,id LIMIT 201""",
        (data.payer_id,),
    )
    remaining = data.amount_minor
    allocations: list[Allocation] = []
    for row in rows:
        if not remaining:
            break
        if len(allocations) == 200:
            raise Problem(
                "Для одного расчёта выберите сумму не более чем на 200 чеков", 422
            )
        amount = min(remaining, row["balance"])
        allocations.append(
            Allocation(
                work_id=row["id"],
                version=row["version"],
                client=row["client"],
                title=row["title"],
                work_date=row["work_date"],
                amount_minor=amount,
                remaining_minor=row["balance"] - amount,
            )
        )
        remaining -= amount
    return Proposal(
        currency=currency(db),
        payer_id=data.payer_id,
        payer=payer[0],
        amount_minor=data.amount_minor,
        unallocated_minor=remaining,
        allocations=allocations,
    )
