"""Task and comment ownership, package accounting and upgrades from the original portal."""

import sqlite3
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from pydantic import ValidationError
from test_ledger import TODAY, run

from app.auth import Principal, account
from app.db import SCHEMA, SCHEMA_VERSION, Problem, connection, initialize
from app.service import execute, operations

pytest_plugins = ("test_ledger",)


@pytest.fixture
def checks(ledger: Path) -> Path:
    for company in (1, 2):
        run(
            ledger,
            "save_work",
            client_id=company,
            title="Setup",
            work_date=TODAY,
            price_minor=9000,
            minutes=90,
        )
    return ledger


def test_tasks_and_comments_do_not_change_billing(checks: Path) -> None:
    before = run(checks, "report")
    task = run(
        checks, "save_work_task", work_id=1, title="Install", request_id="manual-01"
    )
    assert task == run(
        checks, "save_work_task", work_id=1, title="Install", request_id="manual-01"
    )
    assert task["minutes"] is None and task["work_date"] == TODAY.isoformat()
    second = run(checks, "save_work_task", work_id=1, title="Configure")
    assert run(checks, "list_work_tasks", work_id=1, limit=1)["items"] == [second]
    assert run(checks, "list_work_tasks", work_id=1, limit=1, offset=1)["items"] == [
        task
    ]

    message = {
        "work_id": 1,
        "task_id": task["id"],
        "message": "Checked",
        "request_id": "comment-1",
    }
    comment = run(checks, "add_work_comment", **message)
    assert run(checks, "add_work_comment", **message) == comment
    assert "author_id" not in comment
    with pytest.raises(Problem):
        run(checks, "add_work_comment", **(message | {"task_id": second["id"]}))
    root = run(checks, "add_work_comment", work_id=1, message="Whole check")
    later = run(
        checks, "add_work_comment", work_id=1, task_id=task["id"], message="Done"
    )
    assert run(checks, "list_work_comments", work_id=1)["items"] == [root]
    assert (
        run(checks, "list_work_comments", work_id=1, task_id=second["id"])["total"] == 0
    )
    page = run(checks, "list_work_comments", work_id=1, task_id=task["id"], limit=1)
    assert page["total"] == 2 and page["items"] == [later]
    assert run(checks, "list_work_comments", work_id=1, task_id=task["id"], offset=1)[
        "items"
    ] == [comment]
    assert run(checks, "get_work", id=1)["version"] == 6
    assert run(checks, "report") == before
    events = run(checks, "list_audit", work_id=1, action="add_work_comment")
    assert events["total"] == 3 and "Checked" not in str(events)


def test_task_ownership_conflicts_and_acl(checks: Path) -> None:
    task = run(checks, "save_work_task", work_id=1, title="Setup")
    change = {"id": task["id"], "version": 1, "title": "Rename"}
    for op, params in [
        ("list_work_comments", {"task_id": task["id"]}),
        ("add_work_comment", {"task_id": task["id"], "message": "Wrong check"}),
        ("save_work_task", change),
    ]:
        with pytest.raises(Problem) as error:
            run(checks, op, work_id=2, **params)
        assert error.value.code == 404

    def rename(title: str) -> int:
        try:
            return int(
                run(checks, "save_work_task", work_id=1, **(change | {"title": title}))[
                    "version"
                ]
            )
        except Problem as conflict:
            return conflict.code

    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(rename, ("Alpha", "Beta"))) == [2, 409]
    assert run(checks, "get_work", id=1)["version"] == 3
    for field, value in [
        ("message", " "),
        ("message", "a" * 2001),
        ("task_id", 0),
        ("task_id", False),
    ]:
        with pytest.raises(ValidationError):
            run(
                checks,
                "add_work_comment",
                **({"work_id": 1, "message": "Ok"} | {field: value}),
            )

    reader = run(
        checks,
        "save_user",
        login="reader",
        name="Reader",
        permissions=["companies.read", "works.read"],
    )["user"]
    with connection(checks) as db:
        actor = Principal(account(db, reader["id"]))
    for op, body in [
        ("save_work_task", {"title": "X"}),
        ("add_work_comment", {"message": "X"}),
    ]:
        with pytest.raises(Problem) as denied:
            execute(
                checks,
                op,
                operations[op][0].model_validate({"work_id": 1} | body),
                actor,
                TODAY,
            )
        assert denied.value.code == 403
    run(checks, "cancel_work", id=1, version=3, reason="Void")
    assert run(checks, "list_work_tasks", work_id=1)["total"] == 1
    for op, body in [
        ("save_work_task", {"title": "New"}),
        ("add_work_comment", {"message": "New"}),
    ]:
        with pytest.raises(Problem):
            run(checks, op, work_id=1, **body)


def test_upgrade_package_tasks_and_files(tmp_path: Path) -> None:
    path = tmp_path / "pre-tasks.sqlite3"
    with connection(path) as db:
        db.executescript(SCHEMA.read_text())
        for version in range(2, 17):
            db.executescript(SCHEMA.with_name(f"migration_{version}.sql").read_text())
    run(path, "save_company", name="Client")
    run(
        path,
        "save_subscription",
        client_id=1,
        title="Plan",
        price_minor=9000,
        start_date="2026-12-01",
    )
    run(
        path,
        "save_time_pack",
        subscription_id=1,
        month="2026-12",
        included_minutes=60,
        rate_minor=6000,
    )
    usage = {
        "subscription_id": 1,
        "title": "Maintenance",
        "work_date": "2026-12-18",
        "version": 1,
    }
    run(path, "record_pack_time", **usage, minutes=20)
    with connection(path) as db:
        db.execute("""INSERT INTO portal_links(company_id,role,allow_statements,digest,issued_by,issued,expires)
            VALUES(1,'client',0,'test',1,1,2)""")
        db.execute("""INSERT INTO attachments(work_id,uploader,category,name,mime,size,sha256,content)
            VALUES(1,1,'other','demo.pdf','application/pdf',1,'demo',x'00')""")
        before = dict(db.execute("SELECT * FROM timed_ledger WHERE id=1").fetchone())
    # Simulate interruption before COMMIT. The whole upgrade must roll back.
    script = SCHEMA.with_name("migration_17.sql").read_text()
    with pytest.raises(sqlite3.OperationalError), connection(path) as db:
        db.executescript(script.replace("COMMIT;", "SELECT * FROM missing_table;"))
    with connection(path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 16
    initialize(path)
    initialize(path)
    after = run(path, "get_work", id=1)
    assert all(after[field] == value for field, value in before.items())
    old = run(path, "list_work_tasks", work_id=1)["items"]
    assert len(old) == 1 and old[0]["minutes"] == 20 and old[0]["entry_id"] == 1
    assert old[0]["work_date"] == "2026-12-18" and old[0]["title"] == usage["title"]
    with pytest.raises(Problem):
        run(
            path, "save_work_task", work_id=1, id=old[0]["id"], version=1, title="Wrong"
        )
    entry = run(path, "record_pack_time", **usage, minutes=70)
    assert run(path, "get_work", id=1)["version"] == before["version"] + 1
    assert run(path, "list_work_tasks", work_id=1)["total"] == 2
    extra = run(
        path, "bill_pack_time", id=entry["id"], confirm=True, expected_minor=3000
    )
    assert run(path, "list_work_tasks", work_id=extra["id"])["total"] == 0
    for expected in (60, 90):
        rows = run(path, "list_work_tasks", work_id=1)["items"]
        assert (
            sum(r["minutes"] for r in rows)
            == expected
            == run(path, "get_work", id=1)["pack_minutes"]
        )
        if expected == 60:
            run(
                path,
                "cancel_work",
                id=extra["id"],
                version=extra["version"],
                reason="Reversed",
            )
    with connection(path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
        assert db.execute("SELECT allow_details FROM portal_links").fetchone()[0] == 0
        assert tuple(
            db.execute("SELECT task_id,content FROM attachments").fetchone()
        ) == (None, bytes(1))
        db.execute("UPDATE attachments SET task_id=?", (old[0]["id"],))
        with pytest.raises(sqlite3.IntegrityError):
            db.execute("UPDATE attachments SET work_id=?", (extra["id"],))
        with pytest.raises(sqlite3.IntegrityError):
            db.execute(
                """INSERT INTO work_comments(work_id,task_id,author_id,message)
                VALUES(?,?,1,'Mismatch')""",
                (extra["id"], old[0]["id"]),
            )
        assert db.execute("PRAGMA foreign_key_check").fetchone() is None
        assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
