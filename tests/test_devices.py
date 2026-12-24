from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx
import pytest
from pydantic import ValidationError
from test_ledger import TODAY, run
from test_transport import API, BROWSER, admin_op, bearer, mcp, setup

from app import devices
from app.auth import Principal, account
from app.db import Problem, connection, initialize
from app.service import execute

pytest_plugins = ("test_transport",)

TERMS = {
    "client_id": 1,
    "payer_id": 2,
    "title": "POS",
    "location": "Центр",
    "price_minor": 10000,
    "start_date": "2026-12-01",
}
DEVICE = {"product": "POS Standard", "subscription_id": 1, "device_id": "POS-1"}


@pytest.fixture
def registry(tmp_path: Path) -> Path:
    path = tmp_path / "registry.sqlite"
    initialize(path)
    run(path, "save_company", name="Demo")
    run(path, "save_company", name="Agency")
    run(path, "save_subscription", **TERMS, quantity=2)
    run(path, "save_device", **DEVICE)
    return path


def test_contract_balance_once_across_pages_and_transfers(registry: Path) -> None:
    run(registry, "save_device", **(DEVICE | {"device_id": "POS-2"}))
    result = run(registry, "list_devices", limit=1, offset=1, search="ЦЕНТР")
    assert result["total"] == 2 and result["contract_count"] == 1
    assert result["outstanding_minor"] == 20000
    contract = result["contracts"][0]
    assert contract["registered"] == 2 and contract["outstanding_minor"] == 20000
    assert (contract["client"], contract["payer"]) == ("Demo", "Agency")
    assert len(result["items"]) == 1 and result["items"][0]["status"] == "never"
    assert run(registry, "list_devices", payer_id=1)["total"] == 0
    assert run(registry, "list_devices", company_id=1)["total"] == 2
    assert run(registry, "list_devices", search="ageNCy")["total"] == 2
    payment = run(registry, "record_payment", work_id=1, version=1, amount_minor=5000)
    assert run(registry, "list_devices", id=1)["outstanding_minor"] == 15000
    run(registry, "reverse_payment", payment_id=payment["payment_id"])
    assert run(registry, "list_devices")["outstanding_minor"] == 20000
    work = run(registry, "get_work", id=1)
    run(registry, "cancel_work", id=1, version=work["version"], reason="Demo")
    assert run(registry, "list_devices")["outstanding_minor"] == 0
    sub = run(
        registry,
        "save_subscription",
        **(TERMS | {"title": "Second", "location": "West"}),
    )
    run(
        registry,
        "save_device",
        id=1,
        version=1,
        **(DEVICE | {"subscription_id": sub["id"]}),
    )
    assert run(registry, "list_devices", search="west")["total"] == 1
    assert run(registry, "list_devices")["contract_count"] == 2
    assert (
        run(registry, "list_devices", limit=1, offset=1)["outstanding_minor"] == 10000
    )
    assert run(registry, "list_devices", subscription_id=1)["outstanding_minor"] == 0


def test_checks_and_assignment_history(
    registry: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(devices, "time", lambda: 1000)
    msg = {"id": 1, "device_id": "pos-1", "software_version": "1.0"}
    hb = run(registry, "device_heartbeat", **msg)
    assert hb["version"] == 2 and hb["last_seen"] == 1000
    assert run(registry, "list_devices", status="online")["total"] == 1
    monkeypatch.setattr(devices, "time", lambda: 1900)
    assert run(registry, "list_devices", status="online")["total"] == 1
    monkeypatch.setattr(devices, "time", lambda: 1901)
    assert run(registry, "list_devices", status="offline")["total"] == 1
    assert run(registry, "device_heartbeat", **msg)["version"] == 2
    assert run(registry, "device_history", id=1)["total"] == 2
    with pytest.raises(Problem) as exc:
        run(registry, "save_device", id=1, version=1, **DEVICE)
    assert exc.value.code == 409
    updated = DEVICE | {"device_id": "POS:002"}
    change = run(
        registry, "save_device", id=1, version=2, request_id="transfer-1", **updated
    )
    assert change["last_seen"] is None and change["version"] == 3
    assert (
        run(
            registry, "save_device", id=1, version=2, request_id="transfer-1", **updated
        )
        == change
    )
    with pytest.raises(Problem) as exc:
        run(registry, "device_heartbeat", **msg)
    assert exc.value.code == 404
    run(registry, "save_device", **updated, id=1, version=3, active=False)
    assert run(registry, "list_devices", status="disabled")["total"] == 1
    with pytest.raises(Problem):
        run(registry, "device_heartbeat", id=1, device_id="POS:002")
    run(registry, "save_device", **updated, id=1, version=4)
    history = run(registry, "device_history", id=1)
    assert [h["event"] for h in history["items"]] == [
        "activated",
        "disabled",
        "transferred",
        "software",
        "registered",
    ]
    assert history["items"][3]["software_version"] == "1.0"
    assert run(registry, "list_works")["total"] == 1
    assert run(registry, "list_devices")["outstanding_minor"] == 20000
    assert (
        run(registry, "global_search", query="pos:002")["items"][0]["kind"] == "device"
    )


def test_capacity_serializes_activation_and_quantity_updates(registry: Path) -> None:
    def register(ident: str) -> int:
        try:
            run(registry, "save_device", **(DEVICE | {"device_id": ident}))
            return 200
        except Problem as err:
            return err.code

    assert register("pos-1") == 409
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(register, ["POS-2", "POS-3"])) == [200, 409]
    with pytest.raises(Problem):
        run(registry, "save_subscription", **TERMS, id=1, version=1, quantity=1)
    run(registry, "save_device", **DEVICE, id=1, version=1, active=False)
    run(
        registry,
        "save_subscription",
        **TERMS,
        id=1,
        version=1,
        quantity=1,
        active=False,
    )
    with pytest.raises(Problem):
        run(registry, "save_device", **DEVICE, id=1, version=2)
    assert run(registry, "list_devices", contract_status="paused")["total"] == 2
    assert run(registry, "list_devices", contract_status="active")["total"] == 0
    assert run(registry, "list_devices")["outstanding_minor"] == 20000


def test_access_and_qr(registry: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    with connection(registry) as db:
        db.execute("""INSERT INTO users(login,name,permissions)
                        VALUES('demo','Demo','["companies.read","subscriptions.read"]')""")
        viewer = Principal(account(db, 2))
        db.execute("""INSERT INTO users(login,name,permissions)
                        VALUES('demo2','Demo2','["companies.read"]')""")
        other = Principal(account(db, 3))
    info = execute(registry, "list_devices", devices.Devices(), viewer, TODAY)
    assert (
        info["outstanding_minor"] is None
        and info["contracts"][0]["outstanding_minor"] is None
    )
    with pytest.raises(Problem) as exc:
        execute(
            registry,
            "device_heartbeat",
            devices.Heartbeat(id=1, device_id="POS-1"),
            viewer,
            TODAY,
        )
    assert exc.value.code == 403
    with pytest.raises(Problem) as exc:
        execute(registry, "device_qr", devices.DeviceQR(id=1), other, TODAY)
    assert exc.value.code == 403
    monkeypatch.setenv("WORKTASK_PUBLIC_HOST", "tasks.example.org")
    qr = run(registry, "device_qr", id=1)
    assert qr["url"] == "https://tasks.example.org/#devices/1"
    assert qr["size"] > 0 and qr["path"].startswith("M")
    monkeypatch.delenv("WORKTASK_PUBLIC_HOST")
    assert (
        run(registry, "device_qr", id=1, local_port=8764)["url"]
        == "http://127.0.0.1:8764/#devices/1"
    )
    for blob in ("", " a b", "a\x00b", "xx<script>", "Z" * 97):
        with pytest.raises(ValidationError):
            run(registry, "save_device", **(DEVICE | {"device_id": blob}))
    with pytest.raises(Problem):
        run(
            registry,
            "save_device",
            **(DEVICE | {"subscription_id": 33, "device_id": "POS-3"}),
        )
    with pytest.raises(Problem):
        run(registry, "device_qr", id=45)


@pytest.mark.anyio
async def test_heartbeat_transport_and_limited_key(
    client: httpx.AsyncClient, owner: dict[str, str], transport: httpx.ASGITransport
) -> None:
    secret = await setup(client, owner)
    await admin_op(client, owner, "save_company", {"name": "Test"})
    await admin_op(
        client,
        owner,
        "save_subscription",
        {
            "title": "Example",
            "client_id": 1,
            "price_minor": 100,
            "start_date": "2026-01-01",
            "end_date": "2026-01-31",
        },
    )
    device = await admin_op(client, owner, "save_device", DEVICE)
    payload = {
        "id": device["id"],
        "device_id": device["device_id"],
        "software_version": "1.1",
    }
    async with mcp(transport, owner) as session:
        status = await session.call_tool("device_heartbeat", payload)
        assert status.structuredContent and status.structuredContent["last_seen"] > 0
    listing = await admin_op(client, owner, "list_devices", {"status": "online"})
    assert listing["items"][0]["software_version"] == "1.1"
    token = await client.post(
        "/session/tokens/issue",
        headers=BROWSER,
        json={
            "current_password": secret,
            "name": "Devices",
            "days": 1,
            "user_id": 1,
            "channel": "both",
            "permissions": ["companies.read", "subscriptions.read"],
        },
    )
    token.raise_for_status()
    headers = bearer(token.json()["token"])
    assert (
        await client.post(API + "device_heartbeat", headers=headers, json=payload)
    ).status_code == 403
    async with mcp(transport, headers) as viewer:
        tools = {tool.name for tool in (await viewer.list_tools()).tools}
        assert {"list_devices", "device_history", "device_qr"} <= tools
        assert not tools.intersection({"save_device", "device_heartbeat"})
        data = (await viewer.call_tool("list_devices", {})).structuredContent
        assert (
            data
            and data["outstanding_minor"] is None
            and data["contracts"][0]["outstanding_minor"] is None
        )
