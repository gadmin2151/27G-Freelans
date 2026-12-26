import os
import sqlite3
from calendar import monthrange
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

SCHEMA_VERSION = 22
ZONE = ZoneInfo("Europe/Chisinau")
SCHEMA = Path(__file__).with_name("schema.sql")


def database_path() -> Path:
    return Path(os.environ.get("WORKTASK_DB", "/data/worktask.sqlite3"))


def today_local() -> date:
    return datetime.now(ZONE).date()


class Problem(Exception):
    def __init__(self, message: str, code: int = 409):
        super().__init__(message)
        self.code = code


@contextmanager
def connection(path: Path) -> Iterator[sqlite3.Connection]:
    db = sqlite3.connect(path, timeout=5, isolation_level=None)
    try:
        db.row_factory = sqlite3.Row
        db.create_function("crm_today", 0, lambda: today_local().isoformat())
        db.create_function("fold", 1, str.casefold, deterministic=True)
        db.create_function("subscription_due", 2, subscription_due, deterministic=True)
        db.execute("PRAGMA foreign_keys=ON")
        with db:
            yield db
    finally:
        db.close()


def initialize(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with connection(path) as db:
        db.execute("PRAGMA journal_mode=WAL")
        version = db.execute("PRAGMA user_version").fetchone()[0]
        if version > SCHEMA_VERSION:
            raise RuntimeError("Unsupported database schema")
        if version == 0:
            db.executescript(SCHEMA.read_text())
        for number in range(max(2, version + 1), SCHEMA_VERSION + 1):
            db.executescript(SCHEMA.with_name(f"migration_{number}.sql").read_text())
            if db.execute("PRAGMA user_version").fetchone()[0] != number:
                raise RuntimeError(f"Migration {number} did not complete")
        if (
            version < SCHEMA_VERSION
            and db.execute("PRAGMA foreign_key_check").fetchone()
        ):
            raise RuntimeError("Foreign key check failed after migration")


def currency(db: sqlite3.Connection) -> str:
    return str(db.execute("SELECT currency FROM settings WHERE id=1").fetchone()[0])


def preferences(db: sqlite3.Connection) -> sqlite3.Row:
    return db.execute(
        "SELECT version,currency,language FROM settings WHERE id=1"
    ).fetchone()


def document_language(db: sqlite3.Connection, requested: str | None) -> str:
    if requested is not None:
        return requested
    language = str(preferences(db)["language"])
    # Existing API clients have no device locale and expect Russian exports.
    return "ru" if language == "auto" else language


def next_month(ref: date) -> date:
    return date(ref.year + ref.month // 12, ref.month % 12 + 1, 1)


DUE = "SELECT * FROM subscriptions WHERE active=1 AND next_date<=? AND (end_date IS NULL OR next_date<=end_date)"


def license_title(title: str, location: str, quantity: int) -> str:
    site = f"{location} · " if location else ""
    units = f" × {quantity}" if quantity > 1 else ""
    return f"{site}{title}{units}"


def subscription_due(work_date: str, due_date: str | None) -> str | None:
    if due_date is None:
        return None
    billed = date.fromisoformat(work_date)
    day = min(
        date.fromisoformat(due_date).day, monthrange(billed.year, billed.month)[1]
    )
    return billed.replace(day=max(day, billed.day)).isoformat()


def generate(db: sqlite3.Connection, today: date) -> None:
    # Billing starts on activation and repeats on the first, independently of due dates.
    for sub in db.execute(DUE, (today.isoformat(),)).fetchall():
        scheduled = date.fromisoformat(sub["next_date"])
        title = license_title(sub["title"], sub["location"], sub["quantity"])
        # Generated checks keep their historical location and full monthly fee.
        amount = sub["price_minor"] * sub["quantity"]
        while scheduled <= today and (
            not sub["end_date"] or scheduled.isoformat() <= sub["end_date"]
        ):
            db.execute(
                """INSERT INTO works
                (title,client_id,payer_id,work_date,due_date,kind,minutes,price_minor,total_minor,state,note,subscription_id)
                VALUES(?,?,?,?,?,'monthly',0,?,?,'done',?,?)
                ON CONFLICT(subscription_id, substr(work_date,1,7)) WHERE subscription_id IS NOT NULL DO NOTHING""",
                (
                    title,
                    sub["client_id"],
                    sub["payer_id"],
                    scheduled.isoformat(),
                    subscription_due(scheduled.isoformat(), sub["due_date"]),
                    amount,
                    amount,
                    sub["note"],
                    sub["id"],
                ),
            )
            scheduled = next_month(scheduled)
        db.execute(
            "UPDATE subscriptions SET next_date=? WHERE id=?",
            (scheduled.isoformat(), sub["id"]),
        )


def tick(path: Path, today: date) -> None:
    with connection(path) as db:
        if db.execute(DUE + " LIMIT 1", (today.isoformat(),)).fetchone():
            db.execute("BEGIN IMMEDIATE")
            generate(db, today)
