import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.auth import Principal, account
from app.db import SCHEMA, SCHEMA_VERSION, Problem, connection, initialize, tick
from app.service import Result, execute, operations

TODAY = date(2026, 12, 22)


def run(path: Path, method: str, **kwargs: object) -> Result:
    day = kwargs.pop("day", TODAY)
    assert isinstance(day, date)
    with connection(path) as db:
        actor = Principal(account(db, 1))
    return execute(
        path, method, operations[method][0].model_validate(kwargs), actor, day
    )


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    file = tmp_path / "test.sqlite3"
    initialize(file)
    for name in ("Client A SRL", "Demo Partner SRL", "Client B SRL"):
        run(file, "save_company", name=name)
    return file


def test_direct_and_payer_months_with_late_cash(ledger: Path) -> None:
    first = run(
        ledger,
        "save_work",
        client_id=1,
        payer_id=2,
        title="VPN",
        kind="hourly",
        minutes=90,
        price_minor=10555,
        work_date="2026-10-01",
        due_date="2026-10-14",
    )
    assert first["total_minor"] == 15833
    assert first["overdue"]
    second = run(
        ledger,
        "save_work",
        client_id=3,
        title="Backup",
        kind="fixed",
        minutes=120,
        price_minor=90000,
        work_date="2026-10-09",
    )
    assert second["client"] == second["payer"] == "Client B SRL"
    run(
        ledger,
        "record_payment",
        work_id=first["id"],
        version=1,
        amount_minor=8000,
        paid_date="2026-11-01",
    )
    october = run(ledger, "report", from_month="2026-10", to_month="2026-10")
    assert october["totals"] == {
        "count": 2,
        "minutes": 210,
        "total_minor": 105833,
        "paid_minor": 8000,
        "outstanding_minor": 97833,
        "overdue_minor": 7833,
        "open_count": 2,
        "overdue_count": 1,
        "cash_minor": 0,
    }
    assert {row["name"]: row["outstanding_minor"] for row in october["payers"]} == {
        "Client B SRL": 90000,
        "Demo Partner SRL": 7833,
    }
    assert run(ledger, "report", from_month="2026-11")["totals"]["cash_minor"] == 8000
    assert run(ledger, "report", payer_id=1)["totals"]["count"] == 0
    assert run(ledger, "report", company_id=3)["totals"]["count"] == 1
    assert (
        run(ledger, "list_works", status="overdue", payer_id=2, client_id=1)["total"]
        == 1
    )
    assert run(ledger, "list_works", status="partial")["total"] == 1
    assert run(ledger, "list_payments", payer_id=2, from_month="2026-11")["total"] == 1
    assert run(ledger, "list_payments", payer_id=1)["total"] == 0
    assert (
        run(ledger, "list_companies", search="Demo")["items"][0]["outstanding_minor"]
        == 7833
    )


def test_monthly_billing_across_year_and_inclusive_end(ledger: Path) -> None:
    config = {
        "client_id": 1,
        "payer_id": 2,
        "title": "License",
        "price_minor": 7000,
        "start_date": "2023-12-31",
        "end_date": "2024-04-01",
    }
    sub = run(ledger, "save_subscription", day=date(2024, 1, 15), **config)
    assert sub["due_days"] == 0
    assert sub["next_date"] == "2024-02-01"
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(lambda _: tick(ledger, TODAY), range(6)))
    rows = run(ledger, "list_works", subscription_id=sub["id"])["items"]
    assert [r["work_date"] for r in rows] == [
        "2024-04-01",
        "2024-03-01",
        "2024-02-01",
        "2024-01-01",
        "2023-12-31",
    ]
    assert all(r["due_date"] is None and not r["overdue"] for r in rows)
    assert run(ledger, "report", kind="monthly")["totals"]["total_minor"] == 35000
    assert run(ledger, "list_subscriptions", client_id=1, search="DEMO")["total"] == 1
    edit = {
        "id": rows[0]["id"],
        "version": rows[0]["version"],
        "client_id": 1,
        "payer_id": 2,
        "title": "License",
        "price_minor": 7000,
        "work_date": rows[0]["work_date"],
        "kind": "monthly",
    }
    with pytest.raises(Problem) as exc:
        run(ledger, "save_work", due_date="2024-04-30", **edit)
    assert exc.value.code == 409
    cancelled = run(ledger, "save_work", state="void", **edit)
    assert cancelled["due_date"] == rows[0]["due_date"]
    tick(ledger, TODAY)
    assert run(ledger, "list_works")["total"] == 4
    assert run(ledger, "list_works", include_void=True)["total"] == 5


def test_no_billing_before_start_and_overdue_only_next_day(ledger: Path) -> None:
    before = date(2024, 2, 28)
    sub = run(
        ledger,
        "save_subscription",
        client_id=1,
        title="License",
        price_minor=999,
        start_date="2024-02-29",
        due_date="2024-02-29",
        day=before,
    )
    assert sub["next_date"] == "2024-02-29"
    assert run(ledger, "list_works", day=before)["total"] == 0
    start = run(ledger, "report", day=date(2024, 2, 29))["totals"]
    assert start["outstanding_minor"] == 999
    assert start["overdue_minor"] == 0
    march = run(ledger, "report", day=date(2024, 3, 1))["totals"]
    assert march["outstanding_minor"] == 1998
    assert march["overdue_minor"] == 999
    assert march["paid_minor"] == 0


def test_pause_no_backfill_and_price_change(ledger: Path) -> None:
    config = {
        "client_id": 1,
        "title": "Лицензия",
        "price_minor": 500,
        "start_date": "2026-01-31",
    }
    sub = run(ledger, "save_subscription", day=date(2026, 1, 31), **config)
    with pytest.raises(Problem):
        run(
            ledger,
            "save_company",
            day=date(2026, 1, 31),
            id=1,
            version=1,
            name="Client A SRL",
            archived=True,
        )
    paused = run(
        ledger,
        "save_subscription",
        day=date(2026, 2, 3),
        id=sub["id"],
        version=1,
        active=False,
        **config,
    )
    config["price_minor"] = 800
    resumed = run(
        ledger,
        "save_subscription",
        day=date(2026, 4, 16),
        id=sub["id"],
        version=paused["version"],
        active=True,
        **config,
    )
    assert resumed["next_date"] == "2026-05-01"
    rows = run(ledger, "list_works", day=date(2026, 5, 1))["items"]
    assert [(r["work_date"], r["price_minor"]) for r in rows] == [
        ("2026-05-01", 800),
        ("2026-04-16", 800),
        ("2026-02-01", 500),
        ("2026-01-31", 500),
    ]
    assert all(r["due_date"] is None and not r["overdue"] for r in rows)


def test_upgrade_v2_billing_preserves_payment_history_and_voids(tmp_path: Path) -> None:
    path = tmp_path / "legacy.db"
    with connection(path) as db:
        db.executescript(SCHEMA.read_text())
        db.executescript(SCHEMA.with_name("migration_2.sql").read_text())
        assert db.execute("PRAGMA user_version").fetchone()[0] == 2
        db.executescript("""
            INSERT INTO companies(id,name,name_key) VALUES(1,'Client','client');
            INSERT INTO subscriptions(id,title,client_id,payer_id,price_minor,
                                      start_date,next_date,due_days,active,note)
            VALUES (1,'License',1,1,500,'2026-01-20','2026-06-20',14,1,''),
                   (2,'New',1,1,500,'2026-06-20','2026-06-20',14,1,'');
            INSERT INTO works(id,title,client_id,payer_id,price_minor,total_minor,
                              minutes,note,kind,subscription_id,state,work_date,due_date)
            VALUES (1,'Start',1,1,500,500,0,'','monthly',1,'done','2026-01-20','2026-02-03'),
                   (2,'Open',1,1,500,500,0,'','monthly',1,'done','2026-02-20','2026-03-06'),
                   (3,'Partial',1,1,500,500,0,'','monthly',1,'done','2026-03-20','2026-04-03'),
                   (4,'Reversed',1,1,500,500,0,'','monthly',1,'done','2026-04-20','2026-05-04'),
                   (5,'Void',1,1,500,500,0,'','monthly',1,'void','2026-05-20','2026-06-03'),
                   (6,'Other',1,1,500,500,0,'','fixed',NULL,'done','2026-05-20','2026-06-03');
            INSERT INTO payments(work_id,paid_date,amount_minor,reversed,note)
            VALUES (3,'2026-03-21',200,0,''),(4,'2026-04-21',500,1,'');
        """)

    initialize(path)
    initialize(path)
    with connection(path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
        schedules = db.execute(
            "SELECT next_date,due_days FROM subscriptions ORDER BY id"
        )
        assert [tuple(row) for row in schedules] == [
            ("2026-06-01", 0),
            ("2026-06-20", 0),
        ]
        rows = db.execute(
            "SELECT work_date,due_date,paid_minor,state FROM ledger ORDER BY id"
        )
        assert [tuple(row) for row in rows] == [
            ("2026-01-20", None, 0, "done"),
            ("2026-02-01", None, 0, "done"),
            ("2026-03-20", "2026-04-03", 200, "done"),
            ("2026-04-20", "2026-05-04", 0, "done"),
            ("2026-05-20", "2026-06-03", 0, "void"),
            ("2026-05-20", "2026-06-03", 0, "done"),
        ]
        assert (
            db.execute("SELECT count(*) FROM payments WHERE reversed=1").fetchone()[0]
            == 1
        )
    june = run(path, "list_works", day=date(2026, 6, 1), from_month="2026-06")
    assert june["total"] == 1
    assert june["items"][0]["subscription_id"] == 1
    assert june["items"][0]["due_date"] is None


def test_state_version_and_duplicate_handling(ledger: Path) -> None:
    details = {
        "client_id": 1,
        "title": "Сервер",
        "price_minor": 2345,
        "work_date": "2026-12-01",
    }
    draft = run(ledger, "save_work", state="planned", request_id="draft-123", **details)
    assert (
        run(ledger, "save_work", state="planned", request_id="draft-123", **details)
        == draft
    )
    assert run(ledger, "report")["totals"]["count"] == 0
    pay = {"work_id": 1, "paid_date": "2026-12-10", "amount_minor": 2345}
    with pytest.raises(Problem):
        run(ledger, "record_payment", version=1, **pay)
    with pytest.raises(Problem):
        run(ledger, "save_work", state="done", request_id="draft-123", **details)
    run(ledger, "save_work", id=1, version=1, state="done", **details)
    with pytest.raises(Problem):
        run(ledger, "save_work", id=1, version=1, **details)

    def pay_once(_: int) -> bool:
        try:
            run(ledger, "record_payment", version=2, **pay)
            return True
        except Problem:
            return False

    with ThreadPoolExecutor(5) as pool:
        assert sum(pool.map(pay_once, range(5))) == 1
    assert run(ledger, "get_work", id=1)["paid_minor"] == 2345
    with pytest.raises(Problem):
        run(ledger, "record_payment", version=3, **pay)
    with pytest.raises(Problem):
        run(ledger, "save_work", id=1, version=3, payer_id=2, **details)
    run(ledger, "reverse_payment", payment_id=1)
    with pytest.raises(Problem):
        run(ledger, "reverse_payment", payment_id=1)
    assert run(ledger, "list_payments")["total"] == 0
    assert run(ledger, "list_payments", include_reversed=True)["total"] == 1
    assert run(ledger, "get_work", id=1)["paid_minor"] == 0
    assert run(ledger, "report")["totals"]["cash_minor"] == 0


def test_settle_works_pays_only_balances_once_in_selection_order(ledger: Path) -> None:
    for amount in (550, 900, 300):
        run(
            ledger,
            "save_work",
            client_id=1,
            title="VPN",
            price_minor=amount,
            work_date="2026-11-01",
        )
    run(ledger, "record_payment", work_id=1, version=1, amount_minor=125, note="Part")
    items = [{"id": 2, "version": 1}, {"id": 1, "version": 2}]
    payload = {"items": items, "request_id": "settle-123", "paid_date": None}
    result = run(ledger, "settle_works", **payload)
    assert result == {
        "count": 2,
        "amount_minor": 1325,
        "paid_date": TODAY.isoformat(),
        "payment_ids": [2, 3],
    }
    assert run(ledger, "settle_works", day=date(2026, 12, 23), **payload) == result
    receipts = run(ledger, "list_payments")["items"]
    assert [(p["work_id"], p["amount_minor"], p["note"]) for p in receipts] == [
        (1, 425, ""),
        (2, 900, ""),
        (1, 125, "Part"),
    ]
    assert all(p["paid_date"] == TODAY.isoformat() for p in receipts)
    assert run(ledger, "report")["totals"]["outstanding_minor"] == 300
    assert run(ledger, "get_work", id=1)["version"] == 3
    with pytest.raises(Problem) as exc:
        run(ledger, "settle_works", items=[{"id": 2, "version": 2}])
    assert exc.value.code == 409
    run(ledger, "reverse_payment", payment_id=result["payment_ids"][1])
    assert run(ledger, "get_work", id=1)["paid_minor"] == 125


@pytest.mark.parametrize(
    ("state", "ident", "version", "paid_date", "code"),
    [
        ("done", 2, 2, None, 409),
        ("done", 3, 1, None, 404),
        ("void", 2, 1, None, 409),
        ("planned", 2, 1, None, 409),
        ("done", 2, 1, "2026-12-01", 422),
        ("done", 2, 1, "2026-12-23", 422),
    ],
)
def test_settle_works_rejects_entire_selection(
    ledger: Path, state: str, ident: int, version: int, paid_date: str | None, code: int
) -> None:
    details = {"client_id": 1, "title": "VPN", "price_minor": 500}
    run(ledger, "save_work", work_date="2026-12-01", **details)
    run(ledger, "save_work", work_date="2026-12-02", state=state, **details)
    items = [{"id": 1, "version": 1}, {"id": ident, "version": version}]
    with pytest.raises(Problem) as exc:
        run(ledger, "settle_works", items=items, paid_date=paid_date)
    assert exc.value.code == code
    assert run(ledger, "list_payments", include_reversed=True)["total"] == 0
    assert run(ledger, "get_work", id=1)["version"] == 1


def test_settle_works_maximum_size(ledger: Path) -> None:
    with connection(ledger) as db:
        db.executemany(
            """INSERT INTO works(id,client_id,payer_id,title,kind,minutes,price_minor,
                                 total_minor,work_date,state,note)
               VALUES(?,1,1,'VPN','fixed',0,500,500,'2026-12-01','done','')""",
            [(i,) for i in range(1, 201)],
        )
    items = [{"id": i, "version": 1} for i in range(1, 201)]
    with pytest.raises(ValidationError):
        run(ledger, "settle_works", items=[*items, {"id": 201, "version": 1}])
    result = run(ledger, "settle_works", items=items)
    assert result["count"] == len(set(result["payment_ids"])) == 200
    assert result["amount_minor"] == 100000
    assert run(ledger, "report")["totals"]["open_count"] == 0


@pytest.mark.parametrize(
    "bad",
    [
        {"client_id": -1},
        {"minutes": 1.5},
        {"price_minor": True},
        {"price_minor": -1},
        {"kind": "hourly", "minutes": 0},
        {"work_date": "2026-02-30"},
        {"work_date": 1},
        {"title": "  "},
        {"title": "\x00name"},
        {"kind": "monthly"},
        {"due_date": "2025-10-01"},
        {"work_date": "2027-01-01"},
        {"unexpected": True},
    ],
)
def test_bad_work(ledger: Path, bad: dict[str, object]) -> None:
    data = {
        "client_id": 1,
        "title": "VPN",
        "price_minor": 1000,
        "work_date": "2026-12-01",
    }
    with pytest.raises((ValidationError, Problem)):
        run(ledger, "save_work", **(data | bad))
    assert run(ledger, "list_works")["total"] == 0


def test_search_csv_and_archiving(ledger: Path) -> None:
    run(
        ledger,
        "save_work",
        client_id=3,
        title="=1+1",
        note="+Сеть",
        work_date="2026-12-01",
        price_minor=1050,
    )
    assert run(ledger, "list_works", search="СЕТЬ")["total"] == 1
    csv = run(ledger, "export_csv", company_id=3)
    assert "'=1+1" in csv["csv"] and "'+Сеть" in csv["csv"] and "10,50" in csv["csv"]
    assert csv["next_offset"] is None
    with pytest.raises(Problem):
        run(ledger, "save_company", name="client a  srl")
    run(ledger, "save_company", id=3, version=1, name="Client B SRL", archived=True)
    assert run(ledger, "list_companies")["total"] == 2
    with pytest.raises(Problem):
        run(
            ledger,
            "save_work",
            client_id=3,
            title="New",
            price_minor=5000,
            work_date="2026-12-10",
        )
    initialize(ledger)
    assert run(ledger, "report")["totals"]["count"] == 1
    with connection(ledger) as db:
        assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []


def test_aging_net_of_partial_payments(ledger: Path) -> None:
    for due in (
        None,
        "2026-12-22",
        "2026-12-15",
        "2026-12-14",
        "2026-11-21",
        "2026-10-22",
    ):
        run(
            ledger,
            "save_work",
            client_id=1,
            payer_id=2,
            title="Service",
            work_date="2026-10-01",
            price_minor=1000,
            due_date=due,
        )
    run(
        ledger,
        "record_payment",
        work_id=4,
        version=1,
        paid_date="2026-11-01",
        amount_minor=300,
    )
    assert run(ledger, "report", payer_id=2)["aging"] == [
        {
            "payer_id": 2,
            "payer": "Demo Partner SRL",
            "current_minor": 2000,
            "days_1_7_minor": 1000,
            "days_8_30_minor": 700,
            "days_31_60_minor": 1000,
            "days_61_plus_minor": 1000,
            "outstanding_minor": 5700,
        }
    ]


def test_cancel_totals_over_pages_and_analytics(ledger: Path) -> None:
    common = {
        "title": "Configuration",
        "work_date": "2026-11-15",
        "client_id": 1,
        "payer_id": 2,
        "minutes": 90,
        "price_minor": 15000,
    }
    for _ in range(3):
        run(ledger, "save_work", **common)
    run(
        ledger,
        "save_work",
        title="Direct",
        work_date="2026-11-02",
        client_id=3,
        price_minor=9900,
    )
    run(ledger, "record_payment", work_id=1, version=1, amount_minor=5000)
    with pytest.raises(Problem, match="отмените оплаты"):
        run(ledger, "cancel_work", id=1, version=2, reason="Refund")
    receipt = {"payer_id": 2, "amount_minor": 20000}
    proposal = run(ledger, "preview_allocation", **receipt)
    assert [a["amount_minor"] for a in proposal["allocations"]] == [10000, 10000]
    assert proposal["unallocated_minor"] == 0
    proposal = run(ledger, "preview_allocation", payer_id=2, amount_minor=80000)
    assert proposal["unallocated_minor"] == 40000
    assert run(ledger, "list_payments")["total"] == 1
    cancel = {
        "id": 3,
        "version": 1,
        "reason": "Duplicate",
        "request_id": "cancel-duplicate",
    }
    void = run(ledger, "cancel_work", **cancel)
    assert void["void_by"] == 1 and void["void_date"] == TODAY.isoformat()
    assert run(ledger, "cancel_work", **cancel) == void
    with pytest.raises(Problem):
        run(ledger, "save_work", id=3, version=2, **common)
    for offset in (0, 1):
        page = run(
            ledger,
            "list_works",
            search="Config",
            payer_id=2,
            limit=1,
            offset=offset,
            status="outstanding",
            with_totals=True,
        )
        assert page["total"] == 2
        assert page["totals"] == {
            "total_minor": 30000,
            "minutes": 180,
            "paid_minor": 5000,
            "outstanding_minor": 25000,
            "quantity": 0,
        }
    assert (
        run(ledger, "list_companies", with_totals=True)["totals"]["total_minor"]
        == 34900
    )
    assert (
        run(ledger, "list_payments", with_totals=True)["totals"]["total_minor"] == 5000
    )
    direct, broker = run(ledger, "compare_work")["items"]
    assert direct["effective_hour_minor"] is None
    assert broker["effective_hour_minor"] == 10000
    assert broker["timed_count"] == 2 and broker["minutes"] == 180


def test_final_month_and_reopened_license(ledger: Path) -> None:
    config = {
        "title": "POS",
        "start_date": "2026-12-01",
        "end_date": "2026-12-31",
        "client_id": 1,
        "quantity": 2,
        "price_minor": 1500,
    }
    run(ledger, "save_subscription", **config, due_date="2026-12-01")
    with pytest.raises(Problem):
        run(ledger, "save_company", id=1, version=1, name="Client A SRL", archived=True)
    summary = run(ledger, "list_subscriptions", with_totals=True)["totals"]
    assert summary["total_minor"] == 3000 and summary["quantity"] == 2
    run(ledger, "record_payment", work_id=1, version=1, amount_minor=3000)
    run(ledger, "save_subscription", **config, id=1, version=1, due_date=None)
    opened = run(ledger, "reverse_payment", payment_id=1)
    assert opened["due_date"] is None and not opened["overdue"]
    assert (
        run(ledger, "list_payments", with_totals=True, include_reversed=True)["totals"][
            "total_minor"
        ]
        == 0
    )
    assert run(ledger, "report")["totals"]["outstanding_minor"] == 3000


def test_settings_relabel_only(ledger: Path) -> None:
    run(
        ledger,
        "save_work",
        client_id=1,
        price_minor=12700,
        work_date="2026-10-03",
        title="Task",
    )
    before = run(ledger, "report")
    settings = run(ledger, "get_settings")
    assert settings["currency"] == "MDL"
    change = {"currency": "EUR", "version": settings["version"]}
    with pytest.raises(Problem):
        run(ledger, "save_settings", confirm_relabel=False, **change)
    run(ledger, "save_settings", confirm_relabel=True, **change)
    with pytest.raises(Problem):
        run(ledger, "save_settings", confirm_relabel=True, **change)
    after = run(ledger, "report")
    assert after["currency"] == "EUR" and before["totals"] == after["totals"]
    assert "Начислено EUR" in run(ledger, "export_csv")["csv"]
    for method in ("compare_work", "license_overview", "get_settings"):
        assert run(ledger, method)["currency"] == "EUR"


def test_language_upgrade_keeps_existing_currency_and_version(tmp_path: Path) -> None:
    file = tmp_path / "legacy.sqlite3"
    with connection(file) as db:
        db.executescript(SCHEMA.read_text())
        for number in range(2, 11):
            db.executescript(SCHEMA.with_name(f"migration_{number}.sql").read_text())
        db.execute("UPDATE settings SET currency='EUR',version=6 WHERE id=1")
        payload = '{"request_id":"legacy-id","version":5,"currency":"EUR","confirm_relabel":true}'
        fingerprint = hashlib.sha256(("save_settings" + payload).encode()).hexdigest()
        db.execute(
            "INSERT INTO requests VALUES (?,?,?)",
            (
                "legacy-id",
                fingerprint,
                json.dumps(
                    {"version": 6, "currency": "EUR", "currencies": ["MDL", "EUR"]}
                ),
            ),
        )
    initialize(file)
    initialize(file)
    replay = run(file, "save_settings", **json.loads(payload))
    assert replay["language"] == "auto" and replay["version"] == 6
    settings = run(file, "get_settings")
    assert settings["language"] == "auto"
    assert settings["languages"] == ["auto", "ru", "ro", "en"]
    assert (settings["currency"], settings["version"]) == ("EUR", 6)


def test_global_language_independent_of_currency(ledger: Path) -> None:
    for fields in ({}, {"language": "fr"}, {"language": "ro-MD"}, {"language": None}):
        with pytest.raises(ValidationError):
            run(ledger, "save_settings", version=1, **fields)
    command = {"version": 1, "language": "ro", "request_id": "language-1"}
    initial = run(ledger, "save_settings", **command)
    assert initial["currency"] == "MDL" and initial["language"] == "ro"
    assert run(ledger, "save_settings", **command) == initial
    with pytest.raises(Problem, match="Настройки изменены"):
        run(ledger, "save_settings", language="en", version=1)
    with pytest.raises(Problem, match="Подтвердите"):
        run(ledger, "save_settings", currency="EUR", language="en", version=2)
    assert run(ledger, "get_settings") == initial
    currency = run(
        ledger, "save_settings", currency="EUR", version=2, confirm_relabel=True
    )
    assert currency["language"] == "ro"
    change = run(ledger, "save_settings", language="auto", version=3)
    assert (change["language"], change["currency"]) == ("auto", "EUR")
    both = run(
        ledger,
        "save_settings",
        language="en",
        currency="USD",
        confirm_relabel=True,
        version=4,
    )
    assert (both["language"], both["currency"]) == ("en", "USD")
