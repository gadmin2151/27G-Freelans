"""Personal stopwatches and subscription support allowances. All writes are transactional."""

import sqlite3
from datetime import date
from time import time
from typing import Annotated, Any, Literal

from pydantic import BeforeValidator, Field, StrictBool

from . import auth
from . import models as m
from .db import Problem, next_month
from .results import Output, Page, WorkRecord

Minutes = Annotated[int, Field(strict=True, ge=1, le=44640)]
CHANGED = "Данные изменились. Обновите страницу и повторите действие"
UNAVAILABLE = "На эту дату нет действующего пакета с начислением"
LIMIT = "Сумма вне допустимого диапазона"


class PackTerms(m.Mutation):
    subscription_id: m.Id
    month: m.Month
    version: m.Id | None = None
    included_minutes: Minutes
    rate_minor: m.Money
    rollover: StrictBool = False
    enabled: StrictBool = True


class Packs(m.Page):
    month: m.Month
    subscription_id: m.Id | None = None


class Pack(Output):
    subscription_id: int
    title: str
    client_id: int
    payer_id: int
    client: str
    payer: str
    month: str
    charge_id: int | None
    charge_date: str | None
    enabled: bool
    available: bool
    version: int
    included_minutes: int
    carry_minutes: int
    used_minutes: int
    excess_minutes: int
    pending_minutes: int
    remaining_minutes: int
    warning: bool
    rate_minor: int
    rollover: bool


class RecordTime(m.Mutation):
    subscription_id: m.Id
    version: m.Id
    title: m.Title
    minutes: Minutes
    work_date: m.Day


class PackEntries(m.Page):
    subscription_id: m.Id
    month: m.Month


class Entry(Output):
    id: int
    subscription_id: int
    work_date: str
    title: str
    minutes: int
    excess_minutes: int
    rate_minor: int
    extra_minor: int
    extra_work_id: int | None
    extra_void: bool
    timer_id: int | None


def _confirmed(value: object) -> Literal[True]:
    if value is not True:
        raise ValueError("Подтвердите начисление")
    return True


Confirmed = Annotated[Literal[True], BeforeValidator(_confirmed)]


class BillTime(m.Mutation):
    id: m.Id = Field(description="Unbilled pack entry ID, not a subscription ID.")
    expected_minor: m.Money
    confirm: Confirmed


class Timers(m.Page):
    closed: StrictBool = False


class StartTimer(m.Mutation):
    title: m.Title
    client_id: m.Id
    payer_id: m.Id | None = None
    rate_minor: m.Money
    subscription_id: m.Id | None = None


class TimerAction(m.Mutation):
    id: m.Id
    version: m.Id
    action: Literal["pause", "resume", "discard"]


class FinishTimer(m.Mutation):
    id: m.Id
    version: m.Id
    work_date: m.Day
    minutes: Minutes = Field(
        description="Reviewed minutes, including any manual adjustment."
    )
    confirm: Confirmed


class Sessions(m.Page):
    timer_id: m.Id


class Interval(Output):
    id: int
    started_at: int
    ended_at: int | None


class Timer(Output):
    id: int
    version: int
    client_id: int
    payer_id: int
    client: str
    payer: str
    title: str
    subscription_id: int | None
    state: Literal["running", "paused", "finished", "discarded"]
    started_at: int | None
    elapsed_seconds: int
    server_time: int
    rate_minor: int
    work_id: int | None
    minutes: int | None
    work_date: str | None


def authorize_timer(
    data: m.Input, actor: auth.Principal, db: sqlite3.Connection
) -> None:
    """Check implicit subscription access before replaying saved timer responses."""
    if actor.can("list_subscriptions"):
        return
    needs_read = isinstance(data, StartTimer) and data.subscription_id is not None
    if isinstance(data, FinishTimer | TimerAction | Sessions):
        needs_read = bool(
            db.execute(
                "SELECT 1 FROM work_timers WHERE id=? AND owner_id=? AND subscription_id IS NOT NULL",
                (
                    data.timer_id if isinstance(data, Sessions) else data.id,
                    actor.user.id,
                ),
            ).fetchone()
        )
    if needs_read:
        raise Problem("Недостаточно прав", 403)


def check_work_edit(db: sqlite3.Connection, prev: sqlite3.Row, data: m.Work) -> None:
    if data.state == "void":
        return
    changed_parties = (prev["client_id"], prev["payer_id"]) != (
        data.client_id,
        data.payer_id or data.client_id,
    )
    if (
        changed_parties
        and prev["subscription_id"]
        and db.execute(
            "SELECT 1 FROM pack_entries WHERE charge_id=? LIMIT 1", (prev["id"],)
        ).fetchone()
    ):
        raise Problem("Нельзя изменить стороны чека с учтёнными часами")
    if (
        changed_parties
        or (prev["kind"], prev["work_date"], prev["minutes"], prev["price_minor"])
        != (data.kind, data.work_date.isoformat(), data.minutes, data.price_minor)
    ) and db.execute(
        "SELECT 1 FROM pack_entries WHERE extra_work_id=?", (prev["id"],)
    ).fetchone():
        raise Problem("Нельзя менять расчёт за превышение пакета")


def _month(day: date) -> str:
    return day.isoformat()[:7]


def _balances(
    db: sqlite3.Connection, ids: list[int], month: str
) -> dict[int, tuple[int, int, int, int]]:
    # Only actual monthly checks accrue allowance. A skipped, cancelled or
    # disabled month breaks continuity. The first use locks the incoming balance.
    balances: dict[int, tuple[int, int, int, int]] = {}
    previous: dict[int, tuple[str, int, int, int]] = {}
    rows = db.execute(
        f"""
        SELECT w.subscription_id AS sid, substr(w.work_date,1,7) AS period,
            w.client_id,w.payer_id,w.state,t.included_minutes,t.rollover,t.enabled,
            COALESCE(SUM(e.minutes),0) AS used,
            COALESCE(SUM(e.excess_minutes),0) AS excess,
            COALESCE(SUM(e.excess_minutes) FILTER (WHERE e.extra_work_id IS NULL),0) AS pending,
            MAX(e.carry_minutes) AS locked
        FROM works w JOIN time_terms t ON t.subscription_id=w.subscription_id AND t.month=(
            SELECT max(h.month) FROM time_terms h WHERE h.subscription_id=w.subscription_id AND h.month<=substr(w.work_date,1,7))
        LEFT JOIN pack_entries e ON e.charge_id=w.id
        WHERE w.subscription_id IN ({",".join("?" for _ in ids)}) AND substr(w.work_date,1,7)<=?
        GROUP BY w.id ORDER BY sid,period""",
        (*ids, month),
    )
    for row in rows:
        sid = row["sid"]
        cursor = (row["period"], row["client_id"], row["payer_id"])
        prev = previous.get(sid)
        carry = (
            row["locked"]
            if row["locked"] is not None
            else (prev[3] if prev and prev[:3] == cursor and row["rollover"] else 0)
        )
        if row["period"] == month:
            balances[sid] = (carry, row["used"], row["excess"], row["pending"])
        if row["enabled"] and row["state"] == "done" and row["rollover"]:
            following = _month(next_month(date.fromisoformat(row["period"] + "-01")))
            previous[sid] = (
                following,
                row["client_id"],
                row["payer_id"],
                max(0, row["included_minutes"] + carry - row["used"]),
            )
    return balances


def _packs(db: sqlite3.Connection, data: Packs, today: date) -> Page[Pack]:
    source = """ FROM time_terms t JOIN subscriptions s ON s.id=t.subscription_id
        LEFT JOIN works w ON w.subscription_id=s.id AND substr(w.work_date,1,7)=:month
        JOIN companies c ON c.id=coalesce(w.client_id,s.client_id)
        JOIN companies p ON p.id=coalesce(w.payer_id,s.payer_id)
        WHERE t.month=(SELECT max(x.month) FROM time_terms x WHERE x.subscription_id=s.id AND x.month<=:month)
        AND (:subscription_id IS NULL OR s.id=:subscription_id)
        AND (:search='' OR instr(fold(s.title||' '||s.location||' '||c.name||' '||p.name),fold(:search)))"""
    args = data.model_dump()
    total = db.execute("SELECT count(*)" + source, args).fetchone()[0]
    rows = db.execute(
        """SELECT t.subscription_id,t.included_minutes,t.rate_minor,t.rollover,t.version,t.enabled,
        c.id AS client_id,p.id AS payer_id,c.name AS client,p.name AS payer,
        coalesce(w.title, trim(s.location||' '||s.title)) AS title,w.id AS charge_id,w.work_date AS charge_date,
        coalesce(w.state='done' AND t.enabled AND s.active AND (s.end_date IS NULL OR s.end_date>=:today),0) AS available"""
        + source
        + " ORDER BY s.id DESC LIMIT :limit OFFSET :offset",
        args | {"today": today.isoformat()},
    ).fetchall()
    balances = (
        _balances(db, [r["subscription_id"] for r in rows], data.month) if rows else {}
    )
    items = []
    for row in rows:
        carry, used, excess, pending = balances.get(
            row["subscription_id"], (0, 0, 0, 0)
        )
        limit = carry + row["included_minutes"]
        items.append(
            Pack(
                **dict(row),
                month=data.month,
                carry_minutes=carry,
                used_minutes=used,
                excess_minutes=excess,
                pending_minutes=pending,
                remaining_minutes=max(0, limit - used),
                warning=used * 5 >= limit * 4,
            )
        )
    return Page[Pack](items=items, total=total, offset=data.offset, limit=data.limit)


def list_time_packs(
    db: sqlite3.Connection, data: Packs, today: date, *, actor: auth.Principal
) -> Page[Pack]:
    """List support allowances by month, usage, incoming balance and unbilled excess. Requires subscription read access."""
    return _packs(db, data, today)


def _pack(db: sqlite3.Connection, sid: int, month: str, today: date) -> Pack:
    page = _packs(db, Packs(subscription_id=sid, month=month), today)
    if not page.items:
        raise Problem(UNAVAILABLE)
    return page.items[0]


def save_time_pack(
    db: sqlite3.Connection, data: PackTerms, today: date, *, actor: auth.Principal
) -> Pack:
    """Set support allowance per subscription from this month or a future one. Send version from list_time_packs for that month on updates. Does not bill extra."""
    if data.month < _month(today):
        raise Problem("Нельзя изменить пакет за прошлый месяц", 422)
    if not db.execute(
        "SELECT 1 FROM subscriptions WHERE id=?", (data.subscription_id,)
    ).fetchone():
        raise Problem("Подписка не найдена", 404)
    if db.execute(
        "SELECT 1 FROM pack_entries WHERE subscription_id=? AND work_date>=? LIMIT 1",
        (data.subscription_id, data.month + "-01"),
    ).fetchone():
        raise Problem("Уже есть записи времени. Выберите следующий месяц")
    last = db.execute(
        "SELECT version FROM time_terms WHERE subscription_id=? AND month<=? ORDER BY month DESC LIMIT 1",
        (data.subscription_id, data.month),
    ).fetchone()
    if (last[0] if last else None) != data.version:
        raise Problem(CHANGED)
    db.execute(
        """INSERT INTO time_terms(subscription_id,month,included_minutes,rate_minor,rollover,enabled,version)
        VALUES(:subscription_id,:month,:included_minutes,:rate_minor,:rollover,:enabled,
          (SELECT coalesce(max(version),0)+1 FROM time_terms WHERE subscription_id=:subscription_id))
        ON CONFLICT(subscription_id,month) DO UPDATE SET
        included_minutes=excluded.included_minutes,rate_minor=excluded.rate_minor,
        rollover=excluded.rollover,enabled=excluded.enabled,version=excluded.version""",
        data.model_dump(),
    )
    return _pack(db, data.subscription_id, data.month, today)


ENTRY_FIELDS = """SELECT e.id,e.subscription_id,e.work_date,e.title,e.minutes,e.excess_minutes,
    e.rate_minor,(e.rate_minor*e.excess_minutes+30)/60 AS extra_minor,
    e.extra_work_id,coalesce(extra.state='void',0) AS extra_void,e.timer_id
    FROM pack_entries e LEFT JOIN works extra ON extra.id=e.extra_work_id"""


def list_pack_entries(
    db: sqlite3.Connection, data: PackEntries, today: date, *, actor: auth.Principal
) -> Page[Entry]:
    """List service time, chargeable excess and linked checks in a package for a given month."""
    params = data.model_dump() | {"start": data.month + "-01"}
    clause = """ WHERE e.subscription_id=:subscription_id AND e.work_date>=:start
        AND e.work_date<date(:start,'+1 month') AND (:search='' OR instr(fold(e.title),fold(:search)))"""
    total = db.execute(
        "SELECT count(*) FROM pack_entries e" + clause, params
    ).fetchone()[0]
    rows = db.execute(
        ENTRY_FIELDS
        + clause
        + " ORDER BY e.work_date DESC,e.id DESC LIMIT :limit OFFSET :offset",
        params,
    )
    return Page[Entry](
        items=[Entry(**dict(row)) for row in rows],
        total=total,
        offset=data.offset,
        limit=data.limit,
    )


def _use(
    db: sqlite3.Connection,
    data: RecordTime,
    pack: Pack,
    today: date,
    actor: auth.Principal,
    timer_id: int | None = None,
) -> Entry:
    if data.version != pack.version:
        raise Problem(CHANGED)
    if (
        not pack.available
        or not pack.charge_date
        or not pack.charge_date <= data.work_date.isoformat() <= today.isoformat()
    ):
        raise Problem(UNAVAILABLE)
    if db.execute(
        "SELECT 1 FROM pack_entries WHERE subscription_id=? AND work_date>=? LIMIT 1",
        (data.subscription_id, next_month(data.work_date).isoformat()),
    ).fetchone():
        raise Problem("Остаток уже перенесён в следующий период")
    excess = max(0, data.minutes - pack.remaining_minutes)
    if excess and not 1 <= (excess * pack.rate_minor + 30) // 60 <= 99_999_999_999:
        raise Problem(LIMIT, 422)
    row = db.execute(
        """INSERT INTO pack_entries(subscription_id,charge_id,timer_id,owner_id,work_date,
        title,minutes,carry_minutes,excess_minutes,rate_minor) VALUES(?,?,?,?,?,?,?,?,?,?)""",
        (
            data.subscription_id,
            pack.charge_id,
            timer_id,
            actor.user.id,
            data.work_date.isoformat(),
            data.title,
            data.minutes,
            pack.carry_minutes,
            excess,
            pack.rate_minor,
        ),
    )
    return Entry(
        **dict(db.execute(ENTRY_FIELDS + " WHERE e.id=?", (row.lastrowid,)).fetchone())
    )


def record_pack_time(
    db: sqlite3.Connection, data: RecordTime, today: date, *, actor: auth.Principal
) -> Entry:
    """Log minutes against an existing monthly check. Never creates a second charge. Use bill_pack_time only for confirmed excess."""
    return _use(
        db,
        data,
        _pack(db, data.subscription_id, _month(data.work_date), today),
        today,
        actor,
    )


def _charge(
    db: sqlite3.Connection,
    today: date,
    actor: auth.Principal,
    row: sqlite3.Row,
    day: date,
    minutes: int,
) -> dict[str, Any]:
    from .service import save_work

    data = m.Work(
        title=row["title"],
        client_id=row["client_id"],
        payer_id=row["payer_id"],
        price_minor=row["rate_minor"],
        kind="hourly",
        minutes=minutes,
        work_date=day,
    )
    return save_work(db, data, today, actor=actor)


def bill_pack_time(
    db: sqlite3.Connection, data: BillTime, today: date, *, actor: auth.Principal
) -> dict[str, Any]:
    """Create one hourly check for the exact excess on one entry after confirmation. Pass extra_minor as expected_minor."""
    row = db.execute(
        """SELECT e.title,e.rate_minor,e.excess_minutes,e.extra_work_id,e.work_date,w.client_id,w.payer_id,w.state
        FROM pack_entries e JOIN works w ON w.id=e.charge_id WHERE e.id=?""",
        (data.id,),
    ).fetchone()
    if not row:
        raise Problem("Запись не найдена", 404)
    if (
        row["extra_work_id"]
        or row["state"] != "done"
        or not row["excess_minutes"]
        or (row["excess_minutes"] * row["rate_minor"] + 30) // 60 != data.expected_minor
    ):
        raise Problem(CHANGED)
    check = _charge(
        db,
        today,
        actor,
        row,
        date.fromisoformat(row["work_date"]),
        row["excess_minutes"],
    )
    db.execute(
        "UPDATE pack_entries SET extra_work_id=? WHERE id=?", (check["id"], data.id)
    )
    return check


TIMER_FIELDS = """ SELECT t.id,t.version,t.client_id,t.payer_id,c.name AS client,p.name AS payer,
    t.title,t.subscription_id,t.state,t.started_at,
    t.elapsed_seconds+max(0,:now-coalesce(t.started_at,:now)) AS elapsed_seconds,
    :now AS server_time,t.rate_minor,t.work_id,t.work_date,t.minutes
    FROM work_timers t JOIN companies c ON c.id=t.client_id JOIN companies p ON p.id=t.payer_id"""


def list_timers(
    db: sqlite3.Connection, data: Timers, today: date, *, actor: auth.Principal
) -> Page[Timer]:
    """List your running and paused timers, or closed history. elapsed_seconds already includes the open interval as of server_time (Unix seconds)."""
    params = data.model_dump() | {
        "owner": actor.user.id,
        "now": int(time()),
        "packs": actor.can("list_subscriptions"),
    }
    where = """ WHERE t.owner_id=:owner AND (:packs OR t.subscription_id IS NULL) AND (t.state IN ('finished','discarded'))=:closed
         AND (:search='' OR instr(fold(t.title),fold(:search)))"""
    total = db.execute("SELECT count(*) FROM work_timers t" + where, params).fetchone()[
        0
    ]
    rows = db.execute(
        TIMER_FIELDS
        + where
        + " ORDER BY (t.state='running') DESC,t.id DESC LIMIT :limit OFFSET :offset",
        params,
    )
    return Page[Timer](
        items=[Timer(**dict(row)) for row in rows],
        total=total,
        offset=data.offset,
        limit=data.limit,
    )


def _owned(
    db: sqlite3.Connection,
    ident: int,
    actor: auth.Principal,
    version: int | None = None,
) -> sqlite3.Row:
    row = db.execute(
        """SELECT id,version,state,started_at,client_id,payer_id,rate_minor,title,subscription_id
        FROM work_timers WHERE id=? AND owner_id=?""",
        (ident, actor.user.id),
    ).fetchone()
    if not row:
        raise Problem("Запись не найдена", 404)
    if version is not None and (
        version != row["version"] or row["state"] not in {"running", "paused"}
    ):
        raise Problem(CHANGED)
    return row


def timer_sessions(
    db: sqlite3.Connection, data: Sessions, today: date, *, actor: auth.Principal
) -> Page[Interval]:
    """List start/pause intervals for your timer in Unix seconds. The running interval has no end."""
    _owned(db, data.timer_id, actor)
    total = db.execute(
        "SELECT count(*) FROM timer_intervals WHERE timer_id=?", (data.timer_id,)
    ).fetchone()[0]
    rows = db.execute(
        "SELECT id,started_at,ended_at FROM timer_intervals WHERE timer_id=? ORDER BY id DESC LIMIT ? OFFSET ?",
        (data.timer_id, data.limit, data.offset),
    )
    return Page[Interval](
        items=[Interval(**dict(row)) for row in rows],
        total=total,
        offset=data.offset,
        limit=data.limit,
    )


def _timer(db: sqlite3.Connection, ident: int, actor: auth.Principal) -> Timer:
    row = db.execute(
        TIMER_FIELDS + " WHERE t.id=:ident AND t.owner_id=:owner",
        {"ident": ident, "owner": actor.user.id, "now": int(time())},
    ).fetchone()
    return Timer(**dict(row))


def _idle(db: sqlite3.Connection, actor: auth.Principal) -> None:
    if db.execute(
        "SELECT 1 FROM work_timers WHERE owner_id=? AND state='running'",
        (actor.user.id,),
    ).fetchone():
        raise Problem("Приостановите запущенный таймер")


def _interval(db: sqlite3.Connection, ident: int, now: int) -> None:
    db.execute(
        "INSERT INTO timer_intervals(timer_id,started_at) VALUES(?,?)", (ident, now)
    )


def start_timer(
    db: sqlite3.Connection, data: StartTimer, today: date, *, actor: auth.Principal
) -> Timer:
    """Start a personal timer. Only one may run. For a package supply its subscription_id, client, payer and overage rate."""
    from .service import parties

    _idle(db, actor)
    payer = parties(
        db,
        m.Charge(
            title=data.title,
            client_id=data.client_id,
            payer_id=data.payer_id,
            price_minor=data.rate_minor,
        ),
        None,
    )
    if data.subscription_id:
        pack = _pack(db, data.subscription_id, _month(today), today)
        if not pack.available or (pack.client_id, pack.payer_id, pack.rate_minor) != (
            data.client_id,
            payer,
            data.rate_minor,
        ):
            raise Problem(UNAVAILABLE)
    now = int(time())
    row = db.execute(
        """INSERT INTO work_timers(owner_id,client_id,payer_id,title,rate_minor,subscription_id,state,started_at)
        VALUES(?,?,?,?,?,?,'running',?)""",
        (
            actor.user.id,
            data.client_id,
            payer,
            data.title,
            data.rate_minor,
            data.subscription_id,
            now,
        ),
    )
    ident = row.lastrowid
    assert ident is not None
    _interval(db, ident, now)
    return _timer(db, ident, actor)


def _close_interval(db: sqlite3.Connection, row: sqlite3.Row, now: int) -> int:
    if row["started_at"] is None:
        return 0
    end = max(row["started_at"], now)
    db.execute(
        "UPDATE timer_intervals SET ended_at=? WHERE timer_id=? AND ended_at IS NULL",
        (end, row["id"]),
    )
    return int(end - row["started_at"])


def change_timer(
    db: sqlite3.Connection, data: TimerAction, today: date, *, actor: auth.Principal
) -> Timer:
    """Pause, resume, or permanently stop a personal timer without charging it (discard)."""
    row = _owned(db, data.id, actor, data.version)
    now = int(time())
    if data.action == "resume":
        if row["state"] != "paused":
            raise Problem(CHANGED)
        _idle(db, actor)
        _interval(db, data.id, now)
        db.execute(
            "UPDATE work_timers SET state='running',started_at=?,version=version+1 WHERE id=?",
            (now, data.id),
        )
    else:
        if data.action == "pause" and row["state"] != "running":
            raise Problem(CHANGED)
        delta = _close_interval(db, row, now)
        db.execute(
            """UPDATE work_timers SET state=?,started_at=NULL,elapsed_seconds=elapsed_seconds+?,
            version=version+1 WHERE id=?""",
            ("paused" if data.action == "pause" else "discarded", delta, data.id),
        )
    return _timer(db, data.id, actor)


def finish_timer(
    db: sqlite3.Connection, data: FinishTimer, today: date, *, actor: auth.Principal
) -> Timer:
    """Finish after explicit confirmation of billed minutes and date. Creates either an hourly check or a package entry, never both."""
    row = _owned(db, data.id, actor, data.version)
    work_id = None
    if row["subscription_id"]:
        pack = _pack(db, row["subscription_id"], _month(data.work_date), today)
        if (pack.client_id, pack.payer_id, pack.rate_minor) != (
            row["client_id"],
            row["payer_id"],
            row["rate_minor"],
        ):
            raise Problem(UNAVAILABLE)
        usage = RecordTime(
            subscription_id=pack.subscription_id,
            version=pack.version,
            title=row["title"],
            minutes=data.minutes,
            work_date=data.work_date,
        )
        _use(db, usage, pack, today, actor, data.id)
    else:
        work_id = _charge(db, today, actor, row, data.work_date, data.minutes)["id"]
    delta = _close_interval(db, row, int(time()))
    db.execute(
        """UPDATE work_timers SET state='finished',started_at=NULL,elapsed_seconds=elapsed_seconds+?,
          version=version+1,work_id=?,work_date=?,minutes=? WHERE id=?""",
        (delta, work_id, data.work_date.isoformat(), data.minutes, data.id),
    )
    return _timer(db, data.id, actor)


OPERATIONS = (
    list_timers,
    start_timer,
    change_timer,
    finish_timer,
    timer_sessions,
    list_time_packs,
    save_time_pack,
    record_pack_time,
    list_pack_entries,
    bill_pack_time,
)
RULES = {op.__name__: "works.write" for op in OPERATIONS}
RESPONSES: dict[type[m.Input], type[Output]] = {
    Timers: Page[Timer],
    StartTimer: Timer,
    TimerAction: Timer,
    FinishTimer: Timer,
    Sessions: Page[Interval],
    Packs: Page[Pack],
    PackTerms: Pack,
    RecordTime: Entry,
    PackEntries: Page[Entry],
    BillTime: WorkRecord,
}
CATEGORY = "Время и пакеты часов"
CATALOG: dict[str, tuple[str, str, dict[str, Any]]] = {
    "list_timers": (CATEGORY, "Мои таймеры", {"closed": False}),
    "start_timer": (
        CATEGORY,
        "Запустить таймер",
        {"client_id": 1, "title": "Настройка", "rate_minor": 50000},
    ),
    "change_timer": (
        CATEGORY,
        "Пауза, продолжение или отмена",
        {"id": 1, "version": 1, "action": "pause"},
    ),
    "finish_timer": (
        CATEGORY,
        "Завершить и учесть время",
        {
            "id": 1,
            "version": 2,
            "work_date": "2026-02-10",
            "minutes": 60,
            "confirm": True,
        },
    ),
    "timer_sessions": (CATEGORY, "Сессии таймера", {"timer_id": 1}),
    "list_time_packs": (
        CATEGORY,
        "Пакеты и использование за месяц",
        {"month": "2026-02"},
    ),
    "save_time_pack": (
        CATEGORY,
        "Настроить пакет подписки",
        {
            "subscription_id": 1,
            "month": "2026-02",
            "included_minutes": 600,
            "rate_minor": 50000,
        },
    ),
    "record_pack_time": (
        CATEGORY,
        "Учесть время по пакету",
        {
            "subscription_id": 1,
            "version": 1,
            "title": "Помощь",
            "minutes": 30,
            "work_date": "2026-02-10",
        },
    ),
    "list_pack_entries": (
        CATEGORY,
        "История использования пакета",
        {"subscription_id": 1, "month": "2026-02"},
    ),
    "bill_pack_time": (
        CATEGORY,
        "Подтвердить начисление сверх пакета",
        {"id": 1, "expected_minor": 25000, "confirm": True},
    ),
}
