from datetime import date
from pathlib import Path

import pytest
from pydantic import ValidationError
from test_ledger import run

from app.db import SCHEMA, Problem, connection, initialize

TERMS = {
    "client_id": 1,
    "payer_id": 2,
    "title": "POS",
    "start_date": "2026-12-03",
    "price_minor": 15000,
}


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    path = tmp_path / "licenses.db"
    initialize(path)
    run(path, "save_company", name="Client")
    run(path, "save_company", name="Broker")
    return path


def test_migration_baseline_has_no_invented_history(tmp_path: Path) -> None:
    path = tmp_path / "old.db"
    with connection(path) as db:
        db.executescript(SCHEMA.read_text())
        for number in (2, 3):
            db.executescript(SCHEMA.with_name(f"migration_{number}.sql").read_text())
        db.executescript("""
            INSERT INTO companies(name,name_key) VALUES('Client','client');
            INSERT INTO subscriptions(title,client_id,payer_id,price_minor,
                                      start_date,next_date,due_days,active,note,version)
            VALUES ('POS',1,1,100,'2026-12-01','2027-01-01',0,1,'',7);
        """)
    initialize(path)
    initialize(path)
    history = run(path, "license_history", subscription_id=1)
    assert history["total"] == 1
    initial = history["items"][0]
    assert initial == {
        "version": 7,
        "changed_date": None,
        "location": "",
        "quantity": 1,
        "price_minor": 100,
        "active": True,
        "end_date": None,
        "due_date": None,
    }
    run(
        path,
        "save_subscription",
        client_id=1,
        id=1,
        version=7,
        title="POS",
        start_date="2026-12-01",
        price_minor=200,
    )
    assert run(path, "license_history", subscription_id=1)["total"] == 2


def test_unit_price_changes_preserve_old_checks_and_legacy_edits(ledger: Path) -> None:
    sub = run(ledger, "save_subscription", **TERMS, location="Магазин 1", quantity=3)
    assert sub["quantity"] == 3
    # Legacy clients omit both new fields. Editing the price must preserve them.
    changed = run(
        ledger,
        "save_subscription",
        **(TERMS | {"price_minor": 20000}),
        id=sub["id"],
        version=1,
    )
    assert changed["quantity"] == 3 and changed["location"] == "Магазин 1"
    day = date(2027, 1, 1)
    entries = run(ledger, "list_works", day=day, payer_id=2)["items"]
    assert [row["total_minor"] for row in entries] == [60000, 45000]
    assert [row["title"] for row in entries] == ["Магазин 1 · POS × 3"] * 2
    assert run(ledger, "report", day=day, payer_id=1)["totals"]["total_minor"] == 0
    history = run(
        ledger, "license_history", day=day, subscription_id=1, limit=1, offset=1
    )
    assert history["total"] == 2 and history["items"][0]["price_minor"] == 15000
    with pytest.raises(Problem) as exc:
        run(ledger, "license_history", subscription_id=999, day=day)
    assert exc.value.code == 404


def test_last_paid_period_renewal_and_filters(ledger: Path) -> None:
    run(
        ledger,
        "save_subscription",
        **TERMS,
        location="Центр",
        quantity=2,
        end_date="2026-12-29",
    )
    result = run(
        ledger,
        "list_subscriptions",
        status="active",
        expires_in_days=7,
        location="центр",
        search="ЦЕН",
    )
    assert result["total"] == 1
    sub = result["items"][0]
    assert (
        sub["status"] == "active"
        and sub["next_billing_date"] is None
        and sub["days_left"] == 7
    )
    assert sub["monthly_minor"] == 30000
    assert run(ledger, "list_subscriptions", expires_in_days=6)["total"] == 0
    day = date(2026, 12, 29)
    assert run(ledger, "list_subscriptions", day=day, expires_in_days=0)["total"] == 1
    day = date(2026, 12, 30)
    assert run(ledger, "list_subscriptions", day=day, status="ended")["total"] == 1
    run(
        ledger,
        "save_subscription",
        day=day,
        **TERMS,
        id=1,
        version=1,
        end_date="2027-02-28",
    )
    renewed = run(ledger, "list_subscriptions", day=day)["items"][0]
    assert renewed["next_billing_date"] == "2027-01-01"
    assert run(ledger, "list_works", day=day)["total"] == 1
    assert (
        run(ledger, "license_history", day=day, subscription_id=1)["items"][0][
            "end_date"
        ]
        == "2027-02-28"
    )


@pytest.mark.parametrize("months", [3, 6, 12])
def test_forecast_follows_schedule_without_creating_debt(
    ledger: Path, months: int
) -> None:
    run(
        ledger,
        "save_subscription",
        **TERMS,
        quantity=3,
        location="Z",
        end_date="2027-01-01",
    )
    run(
        ledger,
        "save_subscription",
        **(TERMS | {"start_date": "2027-02-28"}),
        location="A",
        end_date="2027-03-01",
    )
    run(ledger, "save_subscription", **TERMS, location="W", active=False)
    run(
        ledger,
        "save_subscription",
        **TERMS,
        location="B",
        quantity=5,
        end_date="2026-12-21",
    )
    sorted_subs = run(ledger, "list_subscriptions", group_by_location=True)
    assert [s["location"] for s in sorted_subs["items"]] == list("ABWZ")
    summary = run(
        ledger, "license_overview", months=months, search="BROKER", company_id=2
    )
    assert [
        summary[k] for k in ("active", "paused", "planned", "ended", "expiring_30_days")
    ] == [3, 1, 1, 5, 3]
    assert summary["monthly_minor"] == 45000
    assert summary["forecast"][:3] == [
        {"month": "2027-01", "quantity": 3, "amount_minor": 45000},
        {"month": "2027-02", "quantity": 1, "amount_minor": 15000},
        {"month": "2027-03", "quantity": 1, "amount_minor": 15000},
    ]
    assert len(summary["forecast"]) == months and summary["forecast_minor"] == 75000
    assert run(ledger, "license_overview", payer_id=1)["forecast_minor"] == 0
    assert run(ledger, "list_works")["total"] == 2
    # Actual checks for exactly that horizon match the read-only projection.
    actual = run(ledger, "report", day=date(2027, months, 28), from_month="2027-01")
    assert actual["totals"]["total_minor"] == summary["forecast_minor"]


def test_input_validation_and_rate_limit(ledger: Path) -> None:
    for quantity in (0, -1, True, 1.3, 100001):
        with pytest.raises(ValidationError):
            run(ledger, "save_subscription", **TERMS, quantity=quantity)
    with pytest.raises(ValidationError):
        run(ledger, "license_overview", months=4)
    with pytest.raises(Problem):
        run(
            ledger,
            "save_subscription",
            **(TERMS | {"price_minor": 99_999_999_999}),
            quantity=2,
        )
    with pytest.raises(Problem):
        run(ledger, "save_subscription", **(TERMS | {"title": "X" * 160}), location="Y")
    assert run(ledger, "list_subscriptions")["total"] == 0


def test_monthly_deadlines_clamp_to_billing_day_and_month_end(ledger: Path) -> None:
    schedule = TERMS | {
        "start_date": "2024-01-27",
        "end_date": "2024-04-30",
        "due_date": "2024-01-31",
    }
    run(ledger, "save_subscription", **schedule)
    rows = run(ledger, "list_works")["items"]
    assert [row["due_date"] for row in rows] == [
        "2024-04-30",
        "2024-03-31",
        "2024-02-29",
        "2024-01-31",
    ]
    run(
        ledger,
        "save_subscription",
        id=1,
        version=1,
        **(schedule | {"due_date": "2024-01-09"}),
    )
    rows = run(ledger, "list_works")["items"]
    assert [row["due_date"] for row in rows] == [
        "2024-04-09",
        "2024-03-09",
        "2024-02-09",
        "2024-01-27",
    ]


def test_deadline_edit_applies_only_to_open_checks(ledger: Path) -> None:
    schedule = TERMS | {"start_date": "2026-10-15"}
    run(ledger, "save_subscription", **schedule)
    run(ledger, "record_payment", work_id=1, version=1, amount_minor=15000)
    run(ledger, "record_payment", work_id=2, version=1, amount_minor=5000)
    run(
        ledger,
        "save_work",
        client_id=1,
        title="VPN",
        price_minor=200,
        work_date="2026-12-01",
        due_date="2026-12-31",
    )
    assert run(ledger, "list_works", status="overdue")["total"] == 0
    run(ledger, "save_subscription", **schedule, id=1, version=1, due_date="2026-10-22")
    previous = run(ledger, "get_work", id=1)
    partial = run(ledger, "get_work", id=2)
    assert previous["due_date"] is None and previous["version"] == 2
    assert (
        partial["due_date"] == "2026-11-22"
        and partial["version"] == 3
        and partial["overdue"]
    )
    # The December deadline is today. Only the November remainder is overdue.
    report = run(ledger, "report", kind="monthly")["totals"]
    assert report["overdue_minor"] == 10000 and report["outstanding_minor"] == 25000
    saved = run(ledger, "save_subscription", **schedule, id=1, version=2)
    assert saved["due_date"] == "2026-10-22"
    run(ledger, "save_subscription", **schedule, id=1, version=3, due_date=None)
    assert run(ledger, "get_work", id=2)["due_date"] is None
    assert run(ledger, "get_work", id=4)["due_date"] == "2026-12-31"
    tomorrow = date(2026, 12, 23)
    assert run(ledger, "list_works", day=tomorrow, status="overdue")["total"] == 0
    assert (
        run(ledger, "report", day=tomorrow, kind="monthly")["totals"][
            "outstanding_minor"
        ]
        == 25000
    )
    changes = run(ledger, "license_history", day=tomorrow, subscription_id=1)["items"]
    assert [item["due_date"] for item in changes] == [None, "2026-10-22", None]


def test_v8_upgrade_removes_only_unpaid_automatic_deadlines(tmp_path: Path) -> None:
    path = tmp_path / "scheduled.db"
    with connection(path) as db:
        db.executescript(SCHEMA.read_text())
        for n in range(2, 9):
            db.executescript(SCHEMA.with_name(f"migration_{n}.sql").read_text())
        db.executescript("""
            INSERT INTO companies(name,name_key) VALUES('Client','client');
            INSERT INTO subscriptions(title,client_id,payer_id,price_minor,start_date,next_date,due_days,active,note)
            VALUES ('POS',1,1,100,'2026-01-01','2026-04-01',0,1,'');
            INSERT INTO works(title,client_id,payer_id,price_minor,total_minor,work_date,due_date,minutes,kind,state,note,subscription_id)
            VALUES ('Partial',1,1,100,100,'2026-01-01','2026-01-01',0,'monthly','done','',1),
                   ('Paid',1,1,100,100,'2026-02-01','2026-02-01',0,'monthly','done','',1),
                   ('Manual',1,1,100,100,'2026-03-01','2026-03-10',0,'monthly','done','',1);
            INSERT INTO payments(work_id,paid_date,amount_minor,note)
            VALUES(1,'2026-01-01',50,''),(2,'2026-02-01',100,'');
        """)
    initialize(path)
    with connection(path) as db:
        assert db.execute("SELECT due_date FROM subscriptions").fetchone()[0] is None
        rows = db.execute("SELECT due_date,version FROM works ORDER BY id")
        assert [tuple(r) for r in rows] == [
            (None, 2),
            ("2026-02-01", 1),
            ("2026-03-10", 1),
        ]
