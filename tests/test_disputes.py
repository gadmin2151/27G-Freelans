"""Disputes attach to one completed charge, independently of payments and work dates."""

from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch

import httpx
import pytest
from test_portal import grant, run
from test_portal_materials import details

from app import auth, disputes
from app.db import SCHEMA, Problem, connection, initialize
from app.service import execute

pytest_plugins = ("test_portal",)
URL = "/portal/dispute"
REQUEST = {"work_id": 2, "version": 1, "reason": "Please verify the handover"}
DECISION = {
    "work_id": 2,
    "version": 2,
    "resolution": "done",
    "reason": "Handover verified",
}


def test_completion_migration_and_first_transition(tmp_path: Path) -> None:
    path = tmp_path / "before-disputes.db"
    with connection(path) as db:
        db.executescript(SCHEMA.read_text())
        for version in range(2, 22):
            db.executescript(SCHEMA.with_name(f"migration_{version}.sql").read_text())
        db.execute("INSERT INTO companies(name,name_key) VALUES('Demo','demo')")
        db.executemany(
            """INSERT INTO works(title,client_id,payer_id,work_date,kind,minutes,
               price_minor,total_minor,state,note) VALUES('Check',1,1,'2025-01-02','fixed',0,100,100,?,'')""",
            [("done",), ("active",), ("planned",)],
        )
    initialize(path)
    with (
        patch("app.db.today_local", return_value=date(2026, 4, 1)),
        connection(path) as db,
    ):
        assert dict(
            db.execute("SELECT work_id,completed_on FROM work_completions")
        ) == {1: "2025-01-02"}
        db.execute("UPDATE works SET state='done' WHERE id=2")
        db.execute("UPDATE works SET state='active' WHERE id=3")
    with (
        patch("app.db.today_local", return_value=date(2026, 4, 9)),
        connection(path) as db,
    ):
        db.execute(
            "UPDATE works SET state='done',work_date='2026-04-08' WHERE id IN (1,2)"
        )
        assert dict(
            db.execute("SELECT work_id,completed_on FROM work_completions")
        ) == {1: "2025-01-02", 2: "2026-04-01"}
        assert db.execute("PRAGMA foreign_key_check").fetchone() is None


@pytest.mark.anyio
async def test_dispute_visibility_and_window(
    guest: httpx.AsyncClient, path: Path
) -> None:
    payer = details(path, 2, "payer")
    client = details(path, 3, "client")
    for headers, payload, expected in [
        (grant(path, 2, "payer"), REQUEST, 403),
        (details(path, 3, "payer"), REQUEST, 404),
        (details(path, 1, "client"), REQUEST, 404),
        (payer, REQUEST | {"work_id": 4}, 404),
        (payer, REQUEST | {"version": 2}, 409),
        (payer, REQUEST | {"reason": " "}, 422),
        (payer, REQUEST | {"reason": "x" * 1001}, 422),
    ]:
        assert (
            await guest.post(URL, headers=headers, json=payload)
        ).status_code == expected
    with connection(path) as db:
        completed = date.fromisoformat(
            db.execute(
                "SELECT completed_on FROM work_completions WHERE work_id=2"
            ).fetchone()[0]
        )
    for days, status in [(-1, 409), (15, 409), (14, 200)]:
        with patch(
            "app.disputes.today_local", return_value=completed + timedelta(days=days)
        ):
            assert (
                await guest.post(URL, headers=client, json=REQUEST)
            ).status_code == status
    assert (await guest.post(URL, headers=client, json=REQUEST)).json() == {
        "work_id": 2
    }
    assert (await guest.post(URL, headers=payer, json=REQUEST)).status_code == 409
    assert (
        await guest.post(URL, headers=client, json=REQUEST | {"reason": "New"})
    ).status_code == 409
    assert run(path, "get_work", id=2)["version"] == 2
    assert (
        await guest.post(
            "/portal/respond",
            headers=payer,
            json={"work_id": 2, "version": 2, "response": "approved"},
        )
    ).status_code == 409
    audit = run(path, "list_audit", work_id=2, action="portal_dispute")
    assert audit["total"] == 1 and str(REQUEST["reason"]) not in str(audit)
    run(path, "resolve_dispute", **DECISION)
    for headers in (client, payer):
        result = await guest.post("/portal/work", headers=headers, json={"work_id": 2})
        body = result.json()
        assert not body["can_dispute"] and body["dispute_resolution"] == "done"
        if headers == client:
            assert body["dispute_reason"] == REQUEST["reason"]
            assert body["dispute_reply"] == DECISION["reason"]
        else:
            assert "dispute_reason" not in body and "dispute_reply" not in body


@pytest.mark.anyio
async def test_open_dispute_keeps_charge_and_blocks_edits(
    guest: httpx.AsyncClient, path: Path
) -> None:
    payer = details(path, 2, "payer")
    totals = run(path, "report")["totals"]
    assert (await guest.post(URL, headers=payer, json=REQUEST)).status_code == 200
    work = run(path, "get_work", id=2)
    assert work["disputed"] and work["state"] == "done" and work["paid_minor"] == 0
    assert [w["id"] for w in run(path, "list_works", disputed=True)["items"]] == [2]
    inbox = run(path, "list_task_notifications")
    assert inbox["unread"] == 1 and inbox["items"][0]["kind"] == "dispute"
    assert inbox["items"][0]["work_id"] == 2
    key = {"id": 2, "version": 2}
    blocked: list[tuple[str, dict[str, object]]] = [
        (
            "save_work",
            key
            | {
                "client_id": 3,
                "payer_id": 2,
                "work_date": "2026-01-01",
                "title": "Changed",
                "price_minor": 1,
            },
        ),
        ("cancel_work", key | {"reason": "Direct cancellation"}),
        ("record_payment", {"work_id": 2, "version": 2, "amount_minor": 1}),
        ("settle_works", {"items": [{"id": 1, "version": 2}, key]}),
    ]
    for operation, data in blocked:
        with pytest.raises(Problem, match="спор"):
            run(path, operation, **data)
    with connection(path) as db:
        reader = auth.account(db, 1).model_copy(
            update={"admin": False, "permissions": ["works.read"]}
        )
    with pytest.raises(Problem) as denied:
        execute(
            path,
            "resolve_dispute",
            disputes.ResolveDispute.model_validate(DECISION),
            auth.Principal(reader),
        )
    assert denied.value.code == 403
    with pytest.raises(Problem):
        run(path, "resolve_dispute", **(DECISION | {"version": 1}))
    confirmed = run(path, "resolve_dispute", **DECISION, request_id="confirmed-1")
    assert confirmed == run(
        path, "resolve_dispute", **DECISION, request_id="confirmed-1"
    )
    assert (
        confirmed["state"] == "done"
        and not confirmed["disputed"]
        and confirmed["version"] == 3
    )
    assert run(path, "report")["totals"] == totals
    assert run(path, "list_works", disputed=True)["total"] == 0
    assert (
        await guest.post(URL, headers=payer, json=REQUEST | {"version": 3})
    ).status_code == 409
    with pytest.raises(Problem):
        run(path, "resolve_dispute", **(DECISION | {"version": 3}))
    with connection(path) as db:
        assert [
            r[0] for r in db.execute("SELECT kind FROM portal_notices WHERE work_id=2")
        ] == ["completed"]
        row = db.execute("SELECT * FROM work_disputes WHERE work_id=2").fetchone()
        assert row["resolution"] == "done" and row["resolved_by"] == 1
        assert row["resolved"] and row["resolution_reason"] == DECISION["reason"]


@pytest.mark.anyio
async def test_dispute_cancellation_preserves_existing_payments(
    guest: httpx.AsyncClient, path: Path
) -> None:
    payer = details(path, 2, "payer")
    for work_id in (1, 2):
        original = run(path, "get_work", id=work_id)
        data = REQUEST | {"work_id": work_id, "version": original["version"]}
        assert (await guest.post(URL, headers=payer, json=data)).status_code == 200
        decision = DECISION | {
            "work_id": work_id,
            "version": original["version"] + 1,
            "resolution": "void",
        }
        if work_id == 1:
            with pytest.raises(Problem, match="Сначала отмените оплаты"):
                run(path, "resolve_dispute", **decision)
            work = run(path, "get_work", id=1)
            assert work["disputed"] and work["state"] == "done"
            assert work["version"] == decision["version"] and work["paid_minor"] == 3000
        else:
            result = run(path, "resolve_dispute", **decision)
            assert (
                result["state"] == "void"
                and result["void_reason"] == DECISION["reason"]
            )
            assert not result["disputed"] and result["void_by"] == 1
            assert (await guest.post(URL, headers=payer, json=data)).status_code == 404
            notices = (
                await guest.post("/portal/notifications", headers=payer, json={})
            ).json()
            assert notices["items"][0]["kind"] == "cancelled"
            assert notices["items"][0]["reply"] == DECISION["reason"]
            assert (
                await guest.post("/portal/work", headers=payer, json={"work_id": 2})
            ).status_code == 404
