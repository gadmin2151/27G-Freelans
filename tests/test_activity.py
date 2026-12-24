import base64
import io
import sqlite3
from pathlib import Path

import pytest
from PIL import Image
from test_ledger import run

from app.db import Problem, connection, initialize

pytest_plugins = ("test_ledger",)


def image_upload() -> dict[str, object]:
    content = io.BytesIO()
    Image.new("RGB", (24, 24), "orange").save(content, "PNG")
    return {
        "work_id": 1,
        "name": "Смета.png",
        "category": "photo",
        "content_base64": base64.b64encode(content.getvalue()).decode(),
    }


def test_attachment_storage_checks_and_audit(ledger: Path, tmp_path: Path) -> None:
    run(
        ledger,
        "save_work",
        client_id=1,
        payer_id=2,
        title="Setup",
        work_date="2026-12-01",
        price_minor=100,
    )
    file = image_upload()
    item = run(ledger, "add_attachment", **file, request_id="example-file")
    assert item == run(ledger, "add_attachment", **file, request_id="example-file")
    assert "content_base64" not in item
    assert run(ledger, "list_attachments", work_id=1)["items"] == [item]
    for name in (
        "../bad.png",
        "invalid.svg",
        "file.pdf",
        "file.exe",
        "bad\u202epng.png",
        "bad.jpg",
        "Смета.png",
    ):
        with pytest.raises(Problem):
            run(ledger, "add_attachment", **(file | {"name": name}))
    for raw in ("invalid!", "YXNkZg=="):
        with pytest.raises(Problem):
            run(ledger, "add_attachment", **(file | {"content_base64": raw}))
    with pytest.raises(Problem):
        run(ledger, "download_attachment", work_id=2, id=item["id"])
    assert run(ledger, "global_search", query="СМЕТА")["items"][0]["work_id"] == 1
    with connection(ledger) as db, sqlite3.connect(tmp_path / "copy.db") as snap:
        db.backup(snap)
        assert (
            str(file["content_base64"])
            not in db.execute("SELECT result FROM requests").fetchone()[0]
        )
    initialize(tmp_path / "copy.db")
    assert (
        run(tmp_path / "copy.db", "download_attachment", work_id=1, id=item["id"])[
            "content_base64"
        ]
        == file["content_base64"]
    )
    run(ledger, "remove_attachment", id=item["id"], work_id=1)
    assert not run(ledger, "global_search", query="Смета")["items"]
    second = run(ledger, "add_attachment", **file)
    assert second["id"] != item["id"]
    run(ledger, "cancel_work", id=1, version=1, reason="private note")
    with pytest.raises(Problem):
        run(ledger, "remove_attachment", id=second["id"], work_id=1)
    rows = run(ledger, "list_audit", work_id=1)["items"]
    assert [r["action"] for r in rows] == [
        "cancel_work",
        "add_attachment",
        "remove_attachment",
        "add_attachment",
        "save_work",
    ]
    assert "private note" not in str(rows) and "Смета" not in str(rows)


def test_search_scopes_and_system_audit(ledger: Path) -> None:
    run(
        ledger,
        "save_subscription",
        title="POS",
        client_id=1,
        payer_id=2,
        price_minor=20000,
        start_date="2026-11-10",
        location="Branch",
    )
    run(ledger, "save_device", subscription_id=1, device_id="POS-001", product="POS")
    run(
        ledger, "record_payment", work_id=1, version=1, amount_minor=100, note="private"
    )
    rows = run(ledger, "global_search", query="pos")["items"]
    assert {r["kind"] for r in rows} == {"subscription", "work", "payment", "device"}
    assert len(run(ledger, "global_search", query="#2")["items"]) >= 1
    assert not run(ledger, "global_search", query="%")["items"]
    assert (
        run(ledger, "list_audit", source="system", action="monthly_charge")["total"]
        == 2
    )
    assert run(ledger, "list_audit", work_id=1, action="record_payment")["total"] == 1
    assert (
        run(ledger, "list_audit", limit=1, offset=1)["items"][0]["action"]
        == "save_device"
    )
