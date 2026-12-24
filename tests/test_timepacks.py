from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

import pytest
from pydantic import ValidationError
from test_ledger import TODAY, run

from app import timepacks
from app.auth import Principal, account
from app.db import Problem, connection, initialize
from app.service import execute, operations

BASIC = {"title": "Support", "client_id": 1, "payer_id": 2, "rate_minor": 50000}
TERMS = {
    "subscription_id": 1,
    "included_minutes": 600,
    "rate_minor": 50000,
    "month": "2026-12",
}
USE = {"subscription_id": 1, "version": 1, "title": "Config", "work_date": "2026-12-18"}
FINISH = {"id": 1, "minutes": 30, "work_date": "2026-12-22", "confirm": True}
JAN = date(2027, 1, 10)


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    db = tmp_path / "time.db"
    initialize(db)
    run(db, "save_company", name="Client")
    run(db, "save_company", name="Partner")
    run(
        db,
        "save_subscription",
        title="Plan",
        client_id=1,
        payer_id=2,
        price_minor=300000,
        start_date="2026-12-05",
    )
    return db


def test_pause_resume_persistence_and_adjustment(
    ledger: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    now = 1000
    monkeypatch.setattr(timepacks, "time", lambda: now)
    timer = run(ledger, "start_timer", **BASIC, request_id="timer-id-1")
    assert run(ledger, "start_timer", **BASIC, request_id="timer-id-1") == timer
    with pytest.raises(Problem):
        run(ledger, "start_timer", **BASIC)
    now += 100
    initialize(ledger)
    assert run(ledger, "list_timers")["items"][0]["elapsed_seconds"] == 100
    paused = run(ledger, "change_timer", id=1, version=1, action="pause")
    assert paused["elapsed_seconds"] == 100
    with pytest.raises(Problem):
        run(ledger, "change_timer", id=1, version=1, action="resume")
    now += 150
    run(ledger, "start_timer", **BASIC)
    with pytest.raises(Problem):
        run(ledger, "change_timer", id=1, version=2, action="resume")
    run(ledger, "change_timer", id=2, version=1, action="discard")
    run(ledger, "change_timer", id=1, version=2, action="resume")
    now += 81
    with pytest.raises(Problem):
        run(ledger, "finish_timer", **(FINISH | {"work_date": "2026-12-24"}), version=3)
    assert run(ledger, "timer_sessions", timer_id=1)["items"][0]["ended_at"] is None
    closed = run(ledger, "finish_timer", **FINISH, version=3, request_id="finish-1")
    assert closed == run(
        ledger, "finish_timer", **FINISH, version=3, request_id="finish-1"
    )
    assert (
        closed["elapsed_seconds"] == 181
        and closed["minutes"] == 30
        and closed["work_id"]
    )
    with pytest.raises(Problem):
        run(ledger, "finish_timer", **FINISH, version=3)
    assert run(ledger, "list_timers")["total"] == 0
    assert run(ledger, "list_timers", closed=True)["total"] == 2
    sessions = run(ledger, "timer_sessions", timer_id=1, limit=1)
    assert sessions["total"] == 2 and sessions["items"][0]["ended_at"] == 1331
    job = run(ledger, "get_work", id=closed["work_id"])
    assert (
        job["total_minor"] == 25000 and job["client_id"] == 1 and job["payer_id"] == 2
    )


def test_allowance_and_racing_overage(ledger: Path) -> None:
    run(ledger, "save_time_pack", **TERMS)
    run(ledger, "record_pack_time", **USE, minutes=480)
    pack = run(ledger, "list_time_packs", month="2026-12")["items"][0]
    assert pack["warning"] and pack["remaining_minutes"] == 120
    run(ledger, "start_timer", **BASIC, subscription_id=1)
    result = run(ledger, "finish_timer", **(FINISH | {"minutes": 150}), version=1)
    assert result["work_id"] is None
    entry = run(ledger, "list_pack_entries", month="2026-12", subscription_id=1)[
        "items"
    ][0]
    assert (
        entry["timer_id"] == 1
        and entry["excess_minutes"] == 30
        and entry["extra_minor"] == 25000
    )
    assert run(ledger, "list_works")["total"] == 1
    assert run(ledger, "get_work", id=1)["pack_minutes"] == 630
    assert run(ledger, "report")["totals"]["minutes"] == 630
    with pytest.raises(Problem):
        run(ledger, "bill_pack_time", id=entry["id"], confirm=True, expected_minor=1234)

    def bill(_: int) -> int:
        try:
            return int(
                run(
                    ledger,
                    "bill_pack_time",
                    id=entry["id"],
                    expected_minor=25000,
                    confirm=True,
                )["id"]
            )
        except Problem:
            return 0

    with ThreadPoolExecutor(2) as threads:
        assert sorted(threads.map(bill, range(2))) == [0, 2]
    assert run(ledger, "list_works")["total"] == 2
    assert run(ledger, "get_work", id=1)["pack_minutes"] == 600
    assert run(ledger, "list_works", with_totals=True)["totals"]["minutes"] == 630
    assert run(ledger, "report")["totals"]["minutes"] == 630
    assert run(ledger, "report")["totals"]["total_minor"] == 325000
    assert (
        run(ledger, "list_time_packs", month="2026-12")["items"][0]["pending_minutes"]
        == 0
    )
    with pytest.raises(Problem):
        run(
            ledger,
            "save_work",
            id=2,
            version=1,
            title="Test",
            client_id=1,
            payer_id=2,
            price_minor=10,
            minutes=30,
            work_date=TODAY,
        )
    run(ledger, "cancel_work", id=2, version=1, reason="Cancelled")
    assert bill(0) == 0
    assert run(ledger, "get_work", id=1)["pack_minutes"] == 630
    assert run(ledger, "report")["totals"]["minutes"] == 630
    assert run(ledger, "list_pack_entries", month="2026-12", subscription_id=1)[
        "items"
    ][0]["extra_void"]


def test_package_rollover_and_frozen_history(ledger: Path) -> None:
    run(ledger, "save_time_pack", **TERMS, rollover=True)
    with pytest.raises(Problem):
        run(
            ledger,
            "record_pack_time",
            **(USE | {"work_date": "2026-12-01"}),
            minutes=60,
        )
    run(ledger, "record_pack_time", **USE, minutes=320)
    with pytest.raises(Problem):
        run(ledger, "save_time_pack", **TERMS, version=1)
    run(
        ledger,
        "save_time_pack",
        **(TERMS | {"month": "2027-01", "included_minutes": 480}),
        version=1,
        rollover=True,
    )
    jan = run(ledger, "list_time_packs", month="2027-01", day=JAN)["items"][0]
    assert (
        jan["carry_minutes"] == 280
        and jan["remaining_minutes"] == 760
        and jan["version"] == 2
    )
    run(
        ledger,
        "record_pack_time",
        **(USE | {"work_date": "2027-01-06", "version": 2}),
        minutes=300,
        day=JAN,
    )
    with pytest.raises(Problem):
        run(ledger, "record_pack_time", **USE, minutes=20, day=JAN)
    dec = run(ledger, "list_time_packs", month="2026-12", day=JAN)["items"][0]
    assert dec["included_minutes"] == 600 and dec["used_minutes"] == 320
    run(
        ledger,
        "cancel_work",
        id=1,
        version=run(ledger, "get_work", id=1, day=JAN)["version"],
        reason="Cancelled",
        day=JAN,
    )
    assert (
        run(ledger, "list_time_packs", month="2027-01", day=JAN)["items"][0][
            "carry_minutes"
        ]
        == 280
    )


def test_no_charge_or_revoked_access(ledger: Path) -> None:
    run(ledger, "save_time_pack", **TERMS)
    run(ledger, "start_timer", **BASIC, subscription_id=1)
    run(
        ledger,
        "save_user",
        login="worker",
        name="Test",
        permissions=["companies.read", "works.read", "works.write"],
    )
    with connection(ledger) as db:
        worker = Principal(account(db, 2))
        owner = Principal(account(db, 1))
    assert worker.can("list_timers") and not worker.can("list_time_packs")
    for method, body in [
        ("list_time_packs", {"month": "2026-12"}),
        ("timer_sessions", {"timer_id": 1}),
        ("finish_timer", FINISH | {"version": 1}),
        ("record_pack_time", USE | {"minutes": 10}),
    ]:
        with pytest.raises(Problem):
            execute(
                ledger,
                method,
                operations[method][0].model_validate(body),
                worker,
                TODAY,
            )
    with connection(ledger) as db:
        db.execute(
            "UPDATE users SET permissions=json_insert(permissions,'$[#]','subscriptions.read') WHERE id=2"
        )
        worker = Principal(account(db, 2))
    execute(
        ledger,
        "start_timer",
        timepacks.StartTimer.model_validate(BASIC | {"subscription_id": 1}),
        worker,
        TODAY,
    )
    with pytest.raises(Problem):
        execute(
            ledger,
            "change_timer",
            timepacks.TimerAction(id=2, version=1, action="pause"),
            owner,
            TODAY,
        )
    with connection(ledger) as db:
        db.execute(
            "UPDATE users SET permissions=json_remove(permissions,'$[3]') WHERE id=2"
        )
        worker = Principal(account(db, 2))
        assert (
            db.execute("SELECT state FROM work_timers WHERE id=2").fetchone()[0]
            == "paused"
        )
    with pytest.raises(Problem):
        execute(
            ledger,
            "change_timer",
            timepacks.TimerAction(id=2, version=2, action="resume"),
            worker,
            TODAY,
        )
    assert not execute(ledger, "list_timers", timepacks.Timers(), worker, TODAY)[
        "items"
    ]
    run(ledger, "cancel_work", id=1, version=1, reason="No coverage")
    with pytest.raises(Problem):
        run(ledger, "finish_timer", **FINISH, version=1)


def test_explicit_confirmation_and_idempotent_pack_use(ledger: Path) -> None:
    for flag in ("true", 1, None, False):
        with pytest.raises(ValidationError):
            timepacks.BillTime.model_validate(
                {"id": 1, "expected_minor": 1000, "confirm": flag}
            )
        with pytest.raises(ValidationError):
            timepacks.FinishTimer.model_validate(
                FINISH | {"version": 1, "confirm": flag}
            )
    run(ledger, "save_time_pack", **TERMS)
    with pytest.raises(Problem):
        run(ledger, "save_time_pack", **TERMS)
    with pytest.raises(Problem):
        run(ledger, "start_timer", **(BASIC | {"payer_id": 1}), subscription_id=1)
    data = USE | {"minutes": 600, "request_id": "use-time-1"}
    assert run(ledger, "record_pack_time", **data) == run(
        ledger, "record_pack_time", **data
    )
    with pytest.raises(Problem):
        run(ledger, "record_pack_time", **(data | {"minutes": 601}))
    assert (
        run(ledger, "list_pack_entries", subscription_id=1, month="2026-12")["total"]
        == 1
    )
    for month in ["2027-01", "2027-02"]:
        pack = run(ledger, "list_time_packs", month=month, day=date(2027, 2, 1))[
            "items"
        ][0]
        assert pack["remaining_minutes"] == 600 and pack["carry_minutes"] == 0


def test_rollover_stops_when_a_month_is_cancelled(ledger: Path) -> None:
    run(ledger, "save_time_pack", **TERMS, rollover=True)
    run(ledger, "record_pack_time", **USE, minutes=120)
    jan = run(ledger, "list_time_packs", month="2027-01", day=JAN)["items"][0]
    assert jan["remaining_minutes"] == 1080
    run(
        ledger,
        "cancel_work",
        id=jan["charge_id"],
        version=1,
        reason="Skipped month",
        day=JAN,
    )
    feb = run(ledger, "list_time_packs", month="2027-02", day=date(2027, 2, 1))[
        "items"
    ][0]
    assert feb["carry_minutes"] == 0 and feb["remaining_minutes"] == 600
    with connection(ledger) as db:
        assert db.execute("PRAGMA foreign_key_check").fetchone() is None
