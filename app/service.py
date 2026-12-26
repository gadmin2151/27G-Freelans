import hashlib
import json
import sqlite3
from collections.abc import Callable
from datetime import date
from pathlib import Path
from typing import Any, get_args, get_type_hints

from . import (
    attachments,
    audit,
    auth,
    devices,
    disputes,
    insights,
    licenses,
    portal,
    portal_accounts,
    receivables,
    requests_inbox,
    search,
    statements,
    timepacks,
    work_tasks,
)
from . import models as m
from .db import (
    Problem,
    connection,
    currency,
    document_language,
    generate,
    license_title,
    preferences,
    tick,
    today_local,
)
from .receivables import LATE, STATUSES
from .results import AgingRow, Metrics, Output, responses

Result = dict[str, Any]
Handler = Callable[..., Result | Output]
operations: dict[str, tuple[type[m.Input], Handler]] = {}


def operation[F: Handler](fn: F) -> F:
    operations[fn.__name__] = (get_type_hints(fn)["data"], fn)
    return fn


ACTOR_OPERATIONS = (
    *attachments.OPERATIONS,
    *devices.OPERATIONS,
    *portal.OPERATIONS,
    *disputes.OPERATIONS,
    *requests_inbox.OPERATIONS,
    *portal_accounts.OPERATIONS,
    *timepacks.OPERATIONS,
    *work_tasks.OPERATIONS,
    search.global_search,
)
ACTOR_NAMES = {fn.__name__ for fn in ACTOR_OPERATIONS}
for handler in (
    auth.list_users,
    auth.save_user,
    auth.set_user_token,
    insights.preview_allocation,
    *ACTOR_OPERATIONS,
    audit.list_audit,
    receivables.payer_works,
    *licenses.OPERATIONS,
    *statements.OPERATIONS,
):
    operation(handler)
auth.RULES.update(licenses.RULES)
auth.RULES.update(statements.RULES)
auth.RULES.update(attachments.RULES)
auth.RULES.update(devices.RULES)
auth.RULES.update(portal.RULES)
auth.RULES.update(disputes.RULES)
responses.update(disputes.RESPONSES)
auth.RULES.update(requests_inbox.RULES)
responses.update(requests_inbox.RESPONSES)
auth.RULES.update(portal_accounts.RULES)
responses.update(portal_accounts.RESPONSES)
auth.RULES.update(work_tasks.RULES)
responses.update(work_tasks.RESPONSES)
auth.RULES.update(timepacks.RULES)
responses.update(timepacks.RESPONSES)
auth.RULES.update(
    payer_works="works.read", global_search="companies.read", list_audit="audit.read"
)
responses.update(attachments.RESPONSES)
responses.update(devices.RESPONSES)
responses.update(portal.RESPONSES)
responses[receivables.PayerRequest] = receivables.PayerPage
responses[search.Search] = search.Matches
responses[audit.AuditQuery] = audit.Page[audit.Event]
responses.update(licenses.RESPONSES)
responses.update(statements.RESPONSES)
responses[insights.Transfer] = insights.Proposal
responses[insights.Compare] = insights.Comparison
auth.RULES.update(preview_allocation="payments.read", compare_work="reports.read")


def execute(
    path: Path,
    name: str,
    data: m.Input,
    actor: auth.Principal,
    today: date | None = None,
    *,
    expected_currency: str | None = None,
) -> Result:
    today = today or today_local()
    expected, handler = operations[name]
    if not isinstance(data, expected):
        raise TypeError("Mismatched operation input")
    if not actor.can(name):
        raise Problem("Недостаточно прав", 403)
    writing = isinstance(data, m.Mutation)
    try:
        if not writing:
            tick(path, today)
        with connection(path) as db:
            db.execute(
                "BEGIN IMMEDIATE"
                if writing or isinstance(data, attachments.Download)
                else "BEGIN"
            )
            actor.check(db, name)
            if name in timepacks.RULES:
                timepacks.authorize_timer(data, actor, db)
            if expected_currency is not None and expected_currency != currency(db):
                raise Problem("Сменилась валюта. Обновите страницу")
            if writing:
                generate(db, today)
            key = data.request_id if isinstance(data, m.Mutation) else None
            if key and actor.user.id != 1:
                key = f"{actor.user.id}:{key}"
            if key:
                # Omitted subscription fields preserve existing values. Explicit
                # null clears a due date. Keep the pre-upgrade request shape.
                omit = (
                    {"quantity", "location", "due_date"} - data.model_fields_set
                    if isinstance(data, m.Subscription)
                    else set()
                )
                if isinstance(data, m.SaveSettings) and data.language is None:
                    omit.add("language")
                if isinstance(data, attachments.Upload) and data.task_id is None:
                    omit.add("task_id")
                fingerprint = hashlib.sha256(
                    (name + data.model_dump_json(exclude=omit)).encode()
                ).hexdigest()
                previous = db.execute(
                    "SELECT fingerprint,result FROM requests WHERE request_id=?", (key,)
                ).fetchone()
                if previous:
                    if previous["fingerprint"] != fingerprint:
                        raise Problem(
                            "Ключ повтора уже использован для другой операции"
                        )
                    cached = dict(json.loads(previous["result"]))
                    if isinstance(data, m.SaveSettings) and "language" not in cached:
                        # Currency-only requests before migration 11 used the old response.
                        cached.update(
                            language="auto",
                            languages=list(get_args(m.LanguagePreference)),
                        )
                    return cached
            if name in ACTOR_NAMES or name in {"save_work", "cancel_work"}:
                value = handler(db, data, today, actor=actor)
            elif auth.RULES[name] == "admin":
                value = handler(db, data, actor)
            else:
                value = handler(db, data, today)
            result = responses[expected].model_validate(value).model_dump(mode="json")
            if isinstance(data, m.Mutation):
                audit.record_change(
                    db,
                    name,
                    data,
                    result,
                    actor.user.id,
                    "web" if actor.session else actor.channel,
                )
            elif isinstance(data, attachments.Download):
                audit.log_event(
                    db,
                    name,
                    actor.user.id,
                    source="web" if actor.session else actor.channel,
                    entity_id=data.id,
                    work_id=data.work_id,
                )
            if key:
                db.execute(
                    "INSERT INTO requests VALUES(?,?,?)",
                    (key, fingerprint, json.dumps(result)),
                )
            return result
    except sqlite3.OperationalError as exc:
        if exc.sqlite_errorcode in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
            raise Problem("База занята. Повторите запрос", 503) from exc
        raise


def record(
    db: sqlite3.Connection, table: str, ident: int, version: int | None = None
) -> sqlite3.Row:
    row = db.execute(f"SELECT * FROM {table} WHERE id=?", (ident,)).fetchone()
    if not row:
        raise Problem("Запись не найдена", 404)
    if version is not None and row["version"] != version:
        raise Problem("Данные изменились. Обновите страницу и повторите действие")
    return row


def persist(db: sqlite3.Connection, table: str, data: m.Save, **extra: object) -> int:
    # Column names only come from the closed Pydantic models and internal derived fields.
    fields = (
        data.model_dump(mode="json", exclude={"id", "version", "request_id"}) | extra
    )
    if data.id:
        assignments = ",".join(f"{key}=?" for key in fields)
        cursor = db.execute(
            f"UPDATE {table} SET {assignments},version=version+1 WHERE id=? AND version=?",
            (*fields.values(), data.id, data.version),
        )
        if cursor.rowcount != 1:
            raise Problem("Запись изменена или отсутствует. Обновите данные")
        return data.id
    columns = ",".join(fields)
    placeholders = ",".join("?" for _ in fields)
    inserted = db.execute(
        f"INSERT INTO {table} ({columns}) VALUES ({placeholders})",
        tuple(fields.values()),
    )
    assert inserted.lastrowid is not None
    return inserted.lastrowid


@operation
def save_company(db: sqlite3.Connection, data: m.Company, today: date) -> Result:
    """Create or replace a company (client and/or payer). Include id and version for edits. Archive to hide."""
    if (
        data.archived
        and data.id
        and db.execute(
            """SELECT 1 FROM subscriptions WHERE (client_id=? OR payer_id=?)
                      AND active=1 AND (end_date IS NULL OR end_date>=?) LIMIT 1""",
            (data.id, data.id, today.isoformat()),
        ).fetchone()
    ):
        raise Problem("Сначала приостановите подписки компании")
    key = " ".join(data.name.casefold().split())
    if db.execute(
        "SELECT 1 FROM companies WHERE name_key=? AND id<>?", (key, data.id or 0)
    ).fetchone():
        raise Problem("Компания с таким именем уже есть")
    ident = persist(db, "companies", data, name_key=key)
    result = dict(record(db, "companies", ident))
    del result["name_key"]
    return result


def parties(
    db: sqlite3.Connection, data: m.Charge, previous: sqlite3.Row | None
) -> int:
    payer = data.payer_id or data.client_id
    for key, ident in (("client_id", data.client_id), ("payer_id", payer)):
        company = record(db, "companies", ident)
        if company["archived"] and (not previous or previous[key] != ident):
            raise Problem("Компания в архиве. Сначала восстановите её")
    return payer


@operation
def save_subscription(
    db: sqlite3.Connection, data: m.Subscription, today: date
) -> Result:
    """Configure one or multiple licenses at a site. Bill price_minor × quantity on start_date, then every first day through end_date inclusive. Price changes affect future checks only. due_date sets the monthly deadline for every open check. Omit it to keep or send null for no overdue tracking. Use active=false to pause and extend end_date to renew. Record receipts separately."""
    previous = record(db, "subscriptions", data.id, data.version) if data.id else None
    payer = parties(db, data, previous if not data.active else None)
    quantity = data.quantity or (previous["quantity"] if previous else 1)
    if previous and quantity < previous["quantity"]:
        devices.check_capacity(db, previous["id"], quantity)
    location = data.location
    if location is None:
        location = previous["location"] if previous else ""
    if quantity * data.price_minor > 99_999_999_999:
        raise Problem("Сумма за месяц превышает допустимый предел", 422)
    if len(license_title(data.title, location, quantity)) > 160:
        raise Problem(
            "Сократите название или точку. Заголовок чека длиннее 160 символов", 422
        )
    scheduled = data.start_date
    due_date = data.due_date.isoformat() if data.due_date else None
    if previous:
        if "due_date" not in data.model_fields_set:
            due_date = previous["due_date"]
        if previous["start_date"] != data.start_date.isoformat():
            raise Problem("Начало подписки неизменно. Для другой даты создайте новую")
        scheduled = date.fromisoformat(previous["next_date"])
        if data.active and (
            not previous["active"]
            or (previous["end_date"] and previous["end_date"] < previous["next_date"])
        ):
            # Charge from reactivation, without back-billing paused months.
            scheduled = max(scheduled, today)
    ident = persist(
        db,
        "subscriptions",
        data,
        payer_id=payer,
        next_date=scheduled.isoformat(),
        location=location,
        quantity=quantity,
        due_date=due_date,
    )
    if previous and "due_date" in data.model_fields_set:
        db.execute(
            """UPDATE works SET due_date=subscription_due(work_date,:due), version=version+1
               WHERE id IN (
                   SELECT id FROM ledger WHERE subscription_id=:id AND state='done'
                   AND paid_minor<total_minor AND due_date IS NOT subscription_due(work_date,:due)
               )""",
            {"due": due_date, "id": ident},
        )
    generate(db, today)
    current = record(db, "subscriptions", ident)
    licenses.save_terms(db, current, previous, today)
    return dict(current)


def work_detail(db: sqlite3.Connection, ident: int, today: date) -> Result:
    item = dict(record(db, "timed_ledger", ident))
    dispute = db.execute(
        """SELECT resolution IS NULL AS disputed,reason AS dispute_reason,
            resolution AS dispute_resolution,resolution_reason AS dispute_reply FROM work_disputes WHERE work_id=?""",
        (ident,),
    ).fetchone()
    if dispute:
        item.update(dispute)
    item["overdue"] = bool(
        item["state"] == "done"
        and item["paid_minor"] < item["total_minor"]
        and item["due_date"]
        and item["due_date"] < today.isoformat()
    )
    return item


@operation
def get_work(db: sqlite3.Connection, data: m.Detail, today: date) -> Result:
    """Fetch a single task/check by id, including current paid amount, debtor and version."""
    return work_detail(db, data.id, today)


@operation
def cancel_work(
    db: sqlite3.Connection, data: m.CancelWork, today: date, *, actor: auth.Principal
) -> Result:
    """Cancel a completed unpaid check after explicit confirmation. Retains the original, reason and author. Reverse any payments first. Future license billing is unchanged."""
    row = record(db, "ledger", data.id, data.version)
    disputes.check_edit(db, data.id)
    if row["state"] != "done":
        raise Problem("Можно отменить только выполненный чек")
    if row["paid_minor"]:
        raise Problem("Сначала отмените оплаты по этому чеку")
    db.execute(
        """UPDATE works SET state='void', void_date=?, void_by=?, void_reason=?, version=version+1
           WHERE id=? AND version=?""",
        (today.isoformat(), actor.user.id, data.reason, data.id, data.version),
    )
    return work_detail(db, data.id, today)


@operation
def save_work(
    db: sqlite3.Connection, data: m.Work, today: date, *, actor: auth.Principal
) -> Result:
    """Create or fully replace a task/check. An active task may omit price_minor. Only done counts towards revenue and requires a price. Hourly = minutes × rate / 60. Use cancel_work to cancel an unpaid check with a reason."""
    prev = record(db, "ledger", data.id, data.version) if data.id else None
    if prev:
        disputes.check_edit(db, prev["id"])
    if prev and prev["state"] == "done" and data.state in ("active", "planned"):
        raise Problem("Для снятия начисления отмените чек")
    if prev and prev["state"] == "void":
        raise Problem("Отменённый чек доступен только для просмотра")
    if prev and prev["state"] == "done" and data.state == "void":
        # Legacy clients used a full replacement. Preserve the original charge.
        return cancel_work(
            db,
            m.CancelWork(
                id=prev["id"],
                version=prev["version"],
                reason="Отменено через изменение статуса",
            ),
            today,
            actor=actor,
        )
    payer = parties(db, data, prev)
    total = (
        (data.price_minor * data.minutes + 30) // 60
        if data.kind == "hourly"
        else data.price_minor
    )
    pending_price = not data.price_minor or (data.kind == "hourly" and not data.minutes)
    if not pending_price and not 1 <= total <= 99_999_999_999:
        raise Problem("Сумма вне допустимого диапазона", 422)
    if data.state == "done" and data.work_date > today:
        raise Problem("Для будущей даты выберите запланированную задачу", 422)
    if prev:
        timepacks.check_work_edit(db, prev, data)
        if bool(prev["subscription_id"]) != (data.kind == "monthly"):
            raise Problem("Нельзя изменить связь чека с подпиской")
        if prev["subscription_id"] and (
            data.work_date.isoformat() != prev["work_date"]
            or data.state not in ("done", "void")
        ):
            raise Problem("Дата подписки фиксирована. Чек можно отменить")
        if prev["subscription_id"]:
            if data.due_date and data.due_date.isoformat() != prev["due_date"]:
                raise Problem("Срок оплаты чека по подписке фиксирован")
            data = data.model_copy(
                update={
                    "due_date": date.fromisoformat(prev["due_date"])
                    if prev["due_date"]
                    else None
                }
            )
        if prev["paid_minor"]:
            proposed = data.model_dump(mode="json") | {"payer_id": payer}
            if any(
                prev[field] != proposed[field]
                for field in (
                    "client_id",
                    "payer_id",
                    "work_date",
                    "kind",
                    "price_minor",
                    "minutes",
                    "state",
                )
            ):
                raise Problem("Сначала отмените оплаты по этому чеку")
    ident = persist(db, "works", data, payer_id=payer, total_minor=total)
    return work_detail(db, ident, today)


def apply_payments(
    db: sqlite3.Connection, data: m.Payment | m.Settlement, today: date
) -> Result:
    paid_date = data.paid_date or today
    if isinstance(data, m.Payment):
        versions = {data.work_id: data.version}
        note = data.note
    else:
        versions = {item.id: item.version for item in data.items}
        note = ""

    # execute() holds a write transaction from this snapshot through both writes.
    ids = tuple(versions)
    slots = ",".join("?" for _ in ids)
    if db.execute(
        f"SELECT 1 FROM work_disputes WHERE work_id IN ({slots}) AND resolution IS NULL LIMIT 1",
        ids,
    ).fetchone():
        raise Problem("Сначала решите спор по задаче")
    rows = db.execute(
        f"""SELECT id,version,state,work_date,total_minor-paid_minor AS balance
            FROM ledger WHERE id IN ({slots})""",
        ids,
    )
    works = {row["id"]: row for row in rows}
    params: list[int | str] = []
    total = 0
    for ident, version in versions.items():
        work = works.get(ident)
        if work is None:
            raise Problem(f"Чек №{ident} не найден", 404)
        if work["version"] != version:
            raise Problem(f"Чек №{ident} изменился. Обновите список чеков")
        if work["state"] != "done":
            raise Problem(f"Чек №{ident} не завершён")
        if work["balance"] <= 0:
            raise Problem(f"Чек №{ident} уже оплачен")
        amount = data.amount_minor if isinstance(data, m.Payment) else work["balance"]
        if amount > work["balance"]:
            raise Problem(f"Сумма оплаты больше остатка по чеку №{ident}")
        if paid_date > today or paid_date.isoformat() < work["work_date"]:
            raise Problem(
                f"Дата оплаты чека №{ident} должна быть между датой работы и сегодняшним днём",
                422,
            )
        params.extend((ident, paid_date.isoformat(), amount, note))
        total += amount

    values = ",".join("(?,?,?,?)" for _ in ids)
    receipts = db.execute(
        f"""INSERT INTO payments(work_id,paid_date,amount_minor,note)
            VALUES {values} RETURNING work_id,id""",
        params,
    )
    # SQLite does not guarantee the order of RETURNING rows.
    payment_ids = {row["work_id"]: row["id"] for row in receipts}
    db.execute(f"UPDATE works SET version=version+1 WHERE id IN ({slots})", ids)
    return {
        "count": len(ids),
        "amount_minor": total,
        "paid_date": paid_date,
        "payment_ids": [payment_ids[ident] for ident in ids],
    }


@operation
def record_payment(db: sqlite3.Connection, data: m.Payment, today: date) -> Result:
    """Record a full/partial receipt on a completed check. Supply the current version and amount in minor units. Omit paid_date for today."""
    result = apply_payments(db, data, today)
    return {
        "payment_id": result["payment_ids"][0],
        "work": work_detail(db, data.work_id, today),
    }


@operation
def settle_works(db: sqlite3.Connection, data: m.Settlement, today: date) -> Result:
    """Pay the remaining balances of 1–200 distinct completed checks atomically. Supply each current id and version. Omit paid_date for today. Payment IDs follow input order."""
    return apply_payments(db, data, today)


@operation
def reverse_payment(db: sqlite3.Connection, data: m.Reversal, today: date) -> Result:
    """Reverse an incorrect payment. Keeps its history, restoring the outstanding balance."""
    payment = record(db, "payments", data.payment_id)
    if payment["reversed"]:
        raise Problem("Оплата уже отменена")
    db.execute(
        """INSERT INTO payment_reversals
           (payment_id, reversal_date, payer_id, client_id, work_date, total_minor)
           SELECT ?, ?, payer_id, client_id, work_date, total_minor
           FROM works WHERE id=?""",
        (data.payment_id, today.isoformat(), payment["work_id"]),
    )
    db.execute("UPDATE payments SET reversed=1 WHERE id=?", (data.payment_id,))
    # A former paid license may have a historical deadline that has since changed.
    db.execute(
        """UPDATE works SET version=version+1,
           due_date=CASE WHEN subscription_id IS NULL THEN due_date
               ELSE subscription_due(work_date, (SELECT due_date FROM subscriptions WHERE id=works.subscription_id)) END
           WHERE id=?""",
        (payment["work_id"],),
    )
    return work_detail(db, payment["work_id"], today)


def where(
    data: m.Input, *, cash: bool = False, search: str = "", extra: str = ""
) -> str:
    terms = ["1"]
    if extra:
        terms.append(extra)
    if isinstance(data, m.Parties):
        if data.client_id:
            terms.append("client_id=:client_id")
        if data.payer_id:
            terms.append("payer_id=:payer_id")
        if data.company_id:
            terms.append("(client_id=:company_id OR payer_id=:company_id)")
    if isinstance(data, m.Period):
        column = "paid_date" if cash else "work_date"
        if data.from_month:
            terms.append(column + ">=:from_month||'-01'")
        if data.to_month:
            terms.append(column + "<=:to_month||'-31'")
        if data.kind:
            terms.append("kind=:kind")
    if isinstance(data, m.Page) and data.search:
        terms.append(f"instr(fold({search}),fold(:search))>0")
    return " WHERE " + " AND ".join(terms)


def page(
    db: sqlite3.Connection,
    data: m.LedgerPage,
    source: str,
    conditions: str,
    order: str,
    today: date,
    *,
    aggregates: str,
    count_from: str | None = None,
) -> Result:
    params = data.model_dump(mode="json") | {"today": today.isoformat()}
    query = source + conditions
    # Names in search terms require the joins. Simple counts can use just
    # the filtered source table, even when the page includes related data.
    if data.with_totals:
        count_sql = f"SELECT count(*) AS n, {aggregates} FROM ({query})"
    elif count_from and not data.search:
        count_sql = "SELECT count(*) AS n FROM " + count_from + conditions
    else:
        count_sql = "SELECT count(*) AS n FROM (" + query + ")"
    summary = dict(db.execute(count_sql, params).fetchone())
    total = summary.pop("n")
    rows = db.execute(
        query + " ORDER BY " + order + " LIMIT :limit OFFSET :offset", params
    )
    return {
        "items": [dict(row) for row in rows],
        "total": total,
        "totals": {k: v or 0 for k, v in summary.items()} if data.with_totals else None,
        "offset": data.offset,
        "limit": data.limit,
    }


@operation
def list_companies(db: sqlite3.Connection, data: m.Companies, today: date) -> Result:
    """Search companies by name/contact. Outstanding is all-time debt as payer, not as beneficiary."""
    query = """SELECT id,name,contact,note,rate_minor,archived,version,
        COALESCE((SELECT SUM(total_minor-paid_minor) FROM ledger
        WHERE payer_id=companies.id AND state='done'),0) AS outstanding_minor
        FROM companies"""
    return page(
        db,
        data,
        query,
        where(
            data,
            search="name||' '||contact",
            extra="" if data.include_archived else "archived=0",
        ),
        "name_key",
        today,
        aggregates="sum(outstanding_minor) AS total_minor, sum(outstanding_minor) AS outstanding_minor",
    )


@operation
def list_subscriptions(
    db: sqlite3.Connection, data: m.Subscriptions, today: date
) -> Result:
    """List licenses by client, payer, site, state or renewal window. active is the billing switch. status reflects validity today. next_billing_date is null when no further checks are scheduled."""
    conditions = []
    if data.active is not None:
        conditions.append("active=:active")
    if data.location is not None:
        conditions.append("fold(location)=fold(:location)")
    if data.status:
        conditions.append(f"({licenses.STATUS})=:status")
    if data.expires_in_days is not None:
        conditions.append(
            "active=1 AND start_date<=:today AND end_date BETWEEN :today AND date(:today,'+'||:expires_in_days||' days')"
        )
    query = f"""SELECT s.*, c.name AS client, p.name AS payer,
        {licenses.STATUS} AS status,
        quantity*price_minor AS monthly_minor,
        CASE WHEN active=1 AND (end_date IS NULL OR next_date<=end_date)
            THEN next_date END AS next_billing_date,
        CAST(julianday(end_date)-julianday(:today) AS INTEGER) AS days_left
        FROM {licenses.SOURCES}"""
    return page(
        db,
        data,
        query,
        where(data, search=licenses.SITE_SEARCH, extra=" AND ".join(conditions)),
        "c.name_key,fold(s.location),s.location,fold(s.title),s.id"
        if data.group_by_location
        else "active DESC,next_date,s.id DESC",
        today,
        aggregates="sum(monthly_minor) AS total_minor, sum(quantity) AS quantity",
        count_from="subscriptions",
    )


@operation
def list_works(db: sqlite3.Connection, data: m.Works, today: date) -> Result:
    """Search checks/tasks by work month range, state, balance status, payer, client or subscription. Use disputed=true for open disputes. No dates = all time."""
    extra = []
    disputed = "EXISTS(SELECT 1 FROM work_disputes d WHERE d.work_id=id AND d.resolution IS NULL)"
    if data.disputed is not None:
        extra.append(disputed + "=:disputed")
    if data.state:
        extra.append("state=:state")
    elif not data.include_void:
        extra.append("state<>'void'")
    if data.status:
        extra.extend(["state='done'", STATUSES[data.status]])
    if data.subscription_id:
        extra.append("subscription_id=:subscription_id")
    clause = where(
        data,
        search="title||' '||note||' '||client||' '||payer",
        extra=" AND ".join(extra),
    )
    return page(
        db,
        data,
        "SELECT *, "
        + LATE
        + " AS overdue, "
        + disputed
        + " AS disputed FROM timed_ledger",
        clause,
        "work_date DESC,id DESC",
        today,
        aggregates="""sum(total_minor) AS total_minor, sum(minutes+pack_minutes) AS minutes,
            sum(paid_minor) AS paid_minor,
            sum(total_minor) FILTER(WHERE state='done')-sum(paid_minor) AS outstanding_minor""",
        count_from=None if data.status else "works",
    )


def payment_source(data: m.Period) -> str:
    if data.client_id or data.payer_id or data.company_id or data.kind:
        return "payments p JOIN works w ON p.work_id=w.id"
    return "payments p"


@operation
def list_payments(db: sqlite3.Connection, data: m.Payments, today: date) -> Result:
    """List incoming cash by payment month (independent of work date). Include reversed to inspect corrections."""
    query = """SELECT p.*,w.title,w.work_date,w.client_id,w.payer_id,w.client,w.payer,w.kind
        FROM payments p JOIN ledger w ON p.work_id=w.id"""
    extra = ["1" if data.include_reversed else "reversed=0"]
    if data.work_id:
        extra.append("work_id=:work_id")
    return page(
        db,
        data,
        query,
        where(
            data,
            cash=True,
            search="title||' '||client||' '||payer||' '||p.note",
            extra=" AND ".join(extra),
        ),
        "paid_date DESC,p.id DESC",
        today,
        aggregates="sum(amount_minor) FILTER(WHERE reversed=0) AS total_minor",
        count_from=payment_source(data),
    )


# SQLite inlines the ledger view, re-evaluating its payment sum for each
# aggregate unless the filtered rows are materialized first.
METRICS = """count(*) AS count, COALESCE(sum(minutes),0) AS minutes,
    COALESCE(sum(total_minor),0) AS total_minor,
    COALESCE(sum(total_minor-balance),0) AS paid_minor,
    COALESCE(sum(balance),0) AS outstanding_minor,
    COALESCE(sum(balance) FILTER(WHERE balance>0 AND age>0),0) AS overdue_minor,
    count(*) FILTER(WHERE balance>0) AS open_count,
    count(*) FILTER(WHERE balance>0 AND age>0) AS overdue_count"""

REPORT = f"""WITH billed AS MATERIALIZED (
    SELECT client_id, client, payer_id, payer, kind, substr(work_date,1,7) AS month,
           minutes+pack_minutes AS minutes, total_minor, total_minor-paid_minor AS balance,
           julianday(:today)-julianday(due_date) AS age
    FROM timed_ledger {{filters}}
), summary AS (
    SELECT 'totals' AS section, NULL AS key, NULL AS name, {METRICS} FROM billed
    UNION ALL SELECT 'months', month, NULL, {METRICS} FROM billed GROUP BY month
    UNION ALL SELECT 'clients', client_id, client, {METRICS} FROM billed GROUP BY client_id
    UNION ALL SELECT 'payers', payer_id, payer, {METRICS} FROM billed GROUP BY payer_id
    UNION ALL SELECT 'kinds', kind, NULL, {METRICS} FROM billed GROUP BY kind
), aging AS (
    SELECT payer_id, payer,
        sum(CASE WHEN age IS NULL OR age<=0 THEN balance ELSE 0 END) AS current_minor,
        sum(CASE WHEN age BETWEEN 1 AND 7 THEN balance ELSE 0 END) AS days_1_7_minor,
        sum(CASE WHEN age BETWEEN 8 AND 30 THEN balance ELSE 0 END) AS days_8_30_minor,
        sum(CASE WHEN age BETWEEN 31 AND 60 THEN balance ELSE 0 END) AS days_31_60_minor,
        sum(CASE WHEN age>=61 THEN balance ELSE 0 END) AS days_61_plus_minor
    FROM billed WHERE balance>0 GROUP BY payer_id
)
SELECT summary.*, aging.*, (SELECT currency FROM settings WHERE id=1) AS currency FROM summary
LEFT JOIN aging ON section='payers' AND payer_id=key
ORDER BY total_minor DESC,key"""


@operation
def report(db: sqlite3.Connection, data: m.Period, today: date) -> Result:
    """Totals and breakdown by month, beneficiary, debtor, kind and days overdue by payer. paid_minor is applied to work in period. cash_minor is received in period. Only done work counts. Omit dates for all time."""
    params = data.model_dump(mode="json") | {"today": today.isoformat()}
    sql = REPORT.format(filters=where(data, extra="state='done'"))
    groups: dict[str, list[Result]] = {"clients": [], "payers": [], "kinds": []}
    months: dict[str, Result] = {}
    aging: list[Result] = []
    code = ""
    totals: Result = {}
    for row in db.execute(sql, params):
        metrics = {k: row[k] for k in Metrics.model_fields}
        if row["section"] == "totals":
            totals = metrics
            code = row["currency"]
        elif row["section"] == "months":
            months[row["key"]] = metrics
        else:
            item = {"key": row["key"], **metrics}
            if row["name"] is not None:
                item["name"] = row["name"]
            groups[row["section"]].append(item)
            if row["payer_id"] is not None:
                aging.append({key: row[key] for key in AgingRow.model_fields})

    # Cash is filtered independently because a payment can arrive in a later month.
    cash_sql = (
        "SELECT substr(paid_date,1,7) AS month, sum(amount_minor) AS value FROM "
        + payment_source(data)
        + where(data, cash=True, extra="reversed=0")
        + " GROUP BY 1"
    )
    cash = {row["month"]: row["value"] for row in db.execute(cash_sql, params)}
    empty = dict.fromkeys(totals, 0)
    periods = [
        {"key": key, **months.get(key, empty), "cash_minor": cash.get(key, 0)}
        for key in sorted(months.keys() | cash.keys())
    ]
    totals["cash_minor"] = sum(cash.values())
    return {
        "today": today.isoformat(),
        "currency": code,
        "totals": totals,
        "months": periods,
        **groups,
        "aging": sorted(
            aging, key=lambda row: (-row["outstanding_minor"], row["payer_id"])
        ),
    }


@operation
def export_csv(db: sqlite3.Connection, data: m.Export, today: date) -> Result:
    """Export completed invoices in ru, ro or en. Defaults to the global language, or ru in auto mode. Semicolon-delimited CSV, 200 rows at a time. Append chunks while next_offset is not null."""
    import csv
    import io

    language = document_language(db, data.language)
    filters = data.model_dump(exclude={"language"})
    batch = list_works(db, m.Works(**filters, state="done", limit=200), today)
    buffer = io.StringIO()
    writer = csv.writer(buffer, delimiter=";")

    def label(ru: str, ro: str, en: str) -> str:
        if language == "en":
            return en
        return ro if language == "ro" else ru

    if data.offset == 0:
        code = currency(db)
        writer.writerow(
            [
                label("№", "Nr.", "No."),
                label("Дата", "Dată", "Date"),
                label("Работа", "Lucrare", "Work"),
                label("Клиент", "Client", "Client"),
                label("Плательщик", "Plătitor", "Payer"),
                label("Тип", "Tip", "Type"),
                label("Минуты", "Minute", "Minutes"),
                label("Тариф", "Tarif", "Rate") + f" {code}",
                label("Начислено", "Facturat", "Billed") + f" {code}",
                label("Оплачено", "Achitat", "Paid") + f" {code}",
                label("Остаток", "Sold", "Balance") + f" {code}",
                label("Срок оплаты", "Data scadentă", "Due date"),
                label("Комментарий", "Comentariu", "Comment"),
            ]
        )

    kinds = {
        "fixed": label("Фиксированная", "Preț fix", "Fixed price"),
        "hourly": label("Почасовая", "Pe oră", "Hourly"),
        "monthly": label("Подписка", "Abonament", "Subscription"),
    }
    decimal = "." if language == "en" else ","

    def safe(cell: str) -> str:
        return "'" + cell if cell.lstrip().startswith(("=", "+", "-", "@")) else cell

    def money(n: int) -> str:
        return f"{n // 100}{decimal}{n % 100:02d}"

    for row in batch["items"]:
        writer.writerow(
            [
                row["id"],
                row["work_date"],
                safe(row["title"]),
                safe(row["client"]),
                safe(row["payer"]),
                kinds[row["kind"]],
                row["minutes"] + row["pack_minutes"],
                money(row["price_minor"]),
                money(row["total_minor"]),
                money(row["paid_minor"]),
                money(row["total_minor"] - row["paid_minor"]),
                row["due_date"],
                safe(row["note"]),
            ]
        )
    offset = data.offset + len(batch["items"])
    return {
        "csv": buffer.getvalue(),
        "next_offset": offset if offset < batch["total"] else None,
    }


@operation
def compare_work(
    db: sqlite3.Connection, data: insights.Compare, today: date
) -> insights.Comparison:
    """Compare direct and intermediary work by client, payer and month range. Totals include all completed checks. Effective hourly revenue uses only non-license jobs with recorded time. It is not profit or cash collected."""
    filters = where(data, extra="state='done'")
    rows = db.execute(
        f"""SELECT CASE WHEN client_id=payer_id THEN 'direct' ELSE 'intermediary' END AS channel,
                 count(*) AS count, sum(total_minor) AS total_minor,
                 sum(total_minor-paid_minor) AS outstanding_minor,
                 count(*) FILTER(WHERE minutes>0 AND kind<>'monthly') AS timed_count,
                 coalesce(sum(total_minor) FILTER(WHERE minutes>0 AND kind<>'monthly'),0) AS timed_minor,
                 coalesce(sum(minutes) FILTER(WHERE kind<>'monthly'),0) AS minutes
           FROM ledger {filters} GROUP BY channel ORDER BY channel""",
        data.model_dump(mode="json"),
    )
    items = []
    for row in rows:
        minutes = row["minutes"]
        rate = (row["timed_minor"] * 60 + minutes // 2) // minutes if minutes else None
        items.append(insights.Channel(**dict(row), effective_hour_minor=rate))
    return insights.Comparison.model_validate(
        {"items": items, "currency": currency(db)}
    )


def settings(db: sqlite3.Connection) -> Result:
    return dict(preferences(db)) | {
        "currencies": list(get_args(m.Currency)),
        "languages": list(get_args(m.LanguagePreference)),
    }


@operation
def get_settings(db: sqlite3.Connection, data: m.GetSettings, today: date) -> Result:
    """Global language, ledger currency, supported options and version. Amounts are integer hundredths of the currency."""
    return settings(db)


@operation
def save_settings(
    db: sqlite3.Connection, data: m.SaveSettings, actor: auth.Principal
) -> Result:
    """Administrators only. Save the global language (auto follows each device) or currency independently. Currency requires confirm_relabel=true and never converts values. Archived statements keep their original currency."""
    if data.currency is not None and not data.confirm_relabel:
        raise Problem("Подтвердите смену валюты без пересчёта сумм", 422)
    if not db.execute(
        """UPDATE settings SET currency=coalesce(?,currency),language=coalesce(?,language),
        version=version+1 WHERE id=1 AND version=?""",
        (data.currency, data.language, data.version),
    ).rowcount:
        raise Problem("Настройки изменены. Обновите страницу")
    return settings(db)
