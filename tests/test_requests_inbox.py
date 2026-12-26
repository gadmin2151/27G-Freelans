"""End-to-end portal requests and independent staff receipts on an isolated ASGI app."""

import asyncio
import secrets

import httpx
import pytest
from test_transport import API, READER, admin_op, bearer, mcp

from app.service import Result

pytest_plugins = ("test_transport",)
pytestmark = pytest.mark.anyio
SESSION = {"Authorization": "Portal session"}
CREATE = "/portal/create_task"
LIST = "list_task_notifications"
READ = "read_task_notification"
REQUEST = {
    "request_id": "test_request_01",
    "title": "Configure terminal",
    "note": "Work instructions",
    "client_id": 2,
}


async def login(
    client: httpx.AsyncClient, owner: dict[str, str], payer: int, **fields: object
) -> int:
    credentials = {"login": f"agency-{payer}", "password": secrets.token_urlsafe(24)}
    record = await admin_op(
        client,
        owner,
        "save_portal_account",
        credentials | {"company_id": payer} | fields,
    )
    assert (await client.post("/portal/login", json=credentials)).status_code == 200
    return int(record["id"])


@pytest.fixture
async def agency(client: httpx.AsyncClient, owner: dict[str, str]) -> int:
    for name in ("Agency", "Partner", "Unrelated"):
        await admin_op(client, owner, "save_company", {"name": name, "note": "Private"})
    return await login(client, owner, 1, client_ids=[2])


async def link(
    client: httpx.AsyncClient,
    owner: dict[str, str],
    company: int,
    role: str,
    details: bool = True,
) -> dict[str, str]:
    result = await admin_op(
        client,
        owner,
        "issue_portal_link",
        {
            "role": role,
            "company_id": company,
            "allow_details": details,
        },
    )
    return {"Authorization": "Portal " + result["token"]}


async def create(client: httpx.AsyncClient, **values: object) -> int:
    response = await client.post(CREATE, headers=SESSION, json=REQUEST | values)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    result = response.json()
    assert result.keys() == {"work_id"}
    return int(result["work_id"])


def assert_unpriced(data: object) -> None:
    if isinstance(data, dict):
        for field, value in data.items():
            assert not field.endswith("_minor")
            assert field not in {
                "balance",
                "currency",
                "due_date",
                "overdue",
                "price",
                "amount",
                "payment",
            }
            assert_unpriced(value)
    elif isinstance(data, list):
        for value in data:
            assert_unpriced(value)


async def active(client: httpx.AsyncClient, auth: dict[str, str]) -> list[Result]:
    response = await client.post(
        "/portal/view", headers=auth, json={"section": "active"}
    )
    assert response.status_code == 200
    assert "Private" not in response.text
    data = response.json()
    assert_unpriced(data)
    return list(data["items"])


async def test_request_authority_and_retries(
    client: httpx.AsyncClient, owner: dict[str, str], agency: int
) -> None:
    # A bearer link must not inherit the extra privileges of a cookie on the same device.
    for auth in (
        await link(client, owner, 2, "client"),
        await link(client, owner, 1, "payer"),
    ):
        assert (
            await client.post(CREATE, headers=auth, json=REQUEST)
        ).status_code == 403
    for auth in ({}, owner, SESSION | {"X-Portal-Account": str(agency + 1)}):
        assert (
            await client.post(CREATE, headers=auth, json=REQUEST)
        ).status_code == 401
    assert (await client.post(CREATE, headers=SESSION, content="{}")).status_code == 415
    assert (
        await client.post(
            CREATE,
            headers=SESSION | {"Origin": "https://unrelated.example"},
            json=REQUEST,
        )
    ).status_code == 403
    for invalid in (
        {"payer_id": 3},
        {"price_minor": 100},
        {"state": "done"},
        {"request_id": "short"},
        {"client_id": True},
        {"note": "x" * 2001},
        {"title": " "},
    ):
        assert (
            await client.post(CREATE, headers=SESSION, json=REQUEST | invalid)
        ).status_code == 422
    for forbidden in (3, 999):
        assert (
            await client.post(
                CREATE, headers=SESSION, json=REQUEST | {"client_id": forbidden}
            )
        ).status_code == 404
    assert (await admin_op(client, owner, LIST, {}))["total"] == 0

    first, retry = await asyncio.gather(create(client), create(client))
    assert first == retry
    for changed in ({"client_id": 1}, {"title": "Different task"}, {"note": "Updated"}):
        assert (
            await client.post(CREATE, headers=SESSION, json=REQUEST | changed)
        ).status_code == 409
    page = await admin_op(client, owner, LIST, {})
    assert page["total"] == page["unread"] == 1
    assert [row["id"] for row in await active(client, SESSION)] == [first]

    # A second account can use the same idempotency key without receiving the first work.
    await login(client, owner, 3, allow_details=False)
    other = await create(client, client_id=3)
    assert other != first
    assert [row["id"] for row in await active(client, SESSION)] == [other]
    assert (
        await client.post("/portal/work", headers=SESSION, json={"work_id": other})
    ).status_code == 403
    assert (await client.post(CREATE, headers=SESSION, json=REQUEST)).status_code == 404


@pytest.mark.usefixtures("agency")
async def test_active_work_visibility_and_billing(
    client: httpx.AsyncClient, owner: dict[str, str]
) -> None:
    partner = await link(client, owner, 2, "client")
    payer = await link(client, owner, 1, "payer")
    unrelated = await link(client, owner, 3, "payer")
    hidden = await link(client, owner, 1, "payer", details=False)
    work = await create(client)
    direct = await create(
        client, client_id=1, request_id="direct_01", title="Direct task"
    )
    for auth in (SESSION, payer):
        items = await active(client, auth)
        assert [(row["id"], row["client"]) for row in items] == [
            (direct, "Agency"),
            (work, "Partner"),
        ]
    assert not await active(client, unrelated)
    assert (
        await client.post("/portal/view", headers=hidden, json={"section": "active"})
    ).status_code == 403
    rows = await active(client, partner)
    assert [row["id"] for row in rows] == [work]
    assert "Agency" not in str(rows)
    for auth, ident in ((unrelated, work), (partner, direct)):
        assert (
            await client.post("/portal/work", headers=auth, json={"work_id": ident})
        ).status_code == 404
    for auth in (SESSION, payer, partner):
        detail = await client.post("/portal/work", headers=auth, json={"work_id": work})
        assert detail.status_code == 200 and detail.json()["note"] == REQUEST["note"]
        assert_unpriced(detail.json())
        assert "Agency" not in detail.text

    current = await admin_op(client, owner, "get_work", {"id": work})
    assert (
        current["state"] == "active"
        and current["client_id"] == 2
        and current["payer_id"] == 1
    )
    assert current["price_minor"] == current["total_minor"] == 0
    assert (await admin_op(client, owner, "payer_works", {"payer_id": 1}))["total"] == 0
    fields = {
        key: current[key]
        for key in (
            "id",
            "title",
            "version",
            "client_id",
            "payer_id",
            "work_date",
            "note",
        )
    }
    assert (
        await client.post(
            API + "save_work", headers=owner, json=fields | {"state": "done"}
        )
    ).status_code == 422
    quoted = await admin_op(
        client, owner, "save_work", fields | {"state": "active", "price_minor": 12345}
    )
    assert quoted["state"] == "active"
    assert len(await active(client, payer)) == 2
    assert_unpriced(
        (
            await client.post("/portal/work", headers=partner, json={"work_id": work})
        ).json()
    )
    assert (await client.post("/portal/view", headers=SESSION, json={})).json()[
        "billed_minor"
    ] == 0

    done = await admin_op(
        client,
        owner,
        "save_work",
        fields | {"state": "done", "price_minor": 12345, "version": quoted["version"]},
    )
    assert done["state"] == "done"
    assert [row["id"] for row in await active(client, payer)] == [direct]
    assert not await active(client, partner)
    beneficiary = await client.post("/portal/view", headers=partner, json={})
    assert [row["id"] for row in beneficiary.json()["items"]] == [work]
    assert_unpriced(beneficiary.json())
    assert "Agency" not in beneficiary.text
    billed = (await client.post("/portal/view", headers=SESSION, json={})).json()
    assert billed["total"] == 1 and billed["items"][0]["id"] == work
    assert billed["billed_minor"] == billed["summary"]["partner_minor"] == 12345
    assert billed["summary"]["direct_minor"] == 0
    assert await create(client) == work
    assert (await admin_op(client, owner, "get_work", {"id": work}))["state"] == "done"


async def staff(
    client: httpx.AsyncClient, owner: dict[str, str], write: bool
) -> dict[str, str]:
    permissions = ["companies.read", "works.read"]
    if write:
        permissions.append("works.write")
    created = await admin_op(
        client,
        owner,
        "save_user",
        READER | {"login": "writer" if write else "viewer", "permissions": permissions},
    )
    issued = await admin_op(
        client,
        owner,
        "set_user_token",
        {key: created["user"][key] for key in ("id", "version")},
    )
    return bearer(issued["token"])


@pytest.mark.usefixtures("agency")
async def test_inbox_acl_and_per_user_read_receipts(
    client: httpx.AsyncClient, owner: dict[str, str], transport: httpx.ASGITransport
) -> None:
    writer = await staff(client, owner, True)
    reader = await staff(client, owner, False)
    work = await create(client)
    direct = await create(client, client_id=1, request_id="direct_01")
    receipt = {"work_id": work}
    for operation, body in ((LIST, {}), (READ, receipt)):
        for auth, status in ((SESSION, 401), (reader, 403)):
            assert (
                await client.post(API + operation, headers=auth, json=body)
            ).status_code == status
    assert (
        await client.post(API + READ, headers=writer, json={"work_id": 999})
    ).status_code == 404
    for bad in ({"limit": 0}, {"offset": -1}, {"user_id": 1}):
        assert (
            await client.post(API + LIST, headers=writer, json=bad)
        ).status_code == 422
    assert (
        await client.post(API + READ, headers=writer, json=receipt | {"user_id": 1})
    ).status_code == 422
    async with mcp(transport, reader) as blocked:
        assert not {LIST, READ}.intersection(
            tool.name for tool in (await blocked.list_tools()).tools
        )
        assert (await blocked.call_tool(LIST, {})).isError
        assert (await blocked.call_tool(READ, receipt)).isError

    page = await admin_op(client, writer, LIST, {"limit": 1})
    assert page["total"] == page["unread"] == 2
    assert [item["work_id"] for item in page["items"]] == [direct]
    assert_unpriced(page)
    second = await admin_op(client, writer, LIST, {"limit": 1, "offset": 1})
    (row,) = second["items"]
    assert row["work_id"] == work and row["title"] == REQUEST["title"]
    assert row["client"] == "Partner" and row["payer"] == "Agency"
    assert row["created"] > 0 and row["read"] is False
    assert "note" not in row and "request_id" not in row
    async with mcp(transport, writer) as session:
        assert (await session.call_tool(LIST, {"limit": 1})).structuredContent == page
        assert (await session.call_tool(READ, receipt)).structuredContent == {
            "ok": True
        }
    assert await admin_op(client, writer, READ, receipt) == {"ok": True}
    assert await admin_op(client, owner, READ, {"work_id": direct}) == {"ok": True}
    for auth, expected in ((writer, work), (owner, direct)):
        inbox = await admin_op(client, auth, LIST, {})
        assert inbox["unread"] == 1 and inbox["total"] == 2
        assert [item["work_id"] for item in inbox["items"] if item["read"]] == [
            expected
        ]


@pytest.mark.usefixtures("agency")
async def test_dispute_and_request_have_distinct_receipts(
    client: httpx.AsyncClient, owner: dict[str, str]
) -> None:
    work = await create(client)
    current = await admin_op(client, owner, "get_work", {"id": work})
    done = await admin_op(
        client,
        owner,
        "save_work",
        {
            key: current[key]
            for key in ("id", "version", "title", "work_date", "client_id", "payer_id")
        }
        | {"state": "done", "price_minor": 12500},
    )
    receipt = {"work_id": work, "kind": "dispute"}
    assert (
        await client.post(API + READ, headers=owner, json=receipt)
    ).status_code == 404
    dispute = {
        "work_id": work,
        "version": done["version"],
        "reason": "Check the installation",
    }
    for _ in range(2):
        response = await client.post("/portal/dispute", headers=SESSION, json=dispute)
        assert response.status_code == 200
    inbox = await admin_op(client, owner, LIST, {})
    assert inbox["total"] == inbox["unread"] == 2
    assert [(item["work_id"], item["kind"]) for item in inbox["items"]] == [
        (work, "dispute"),
        (work, "request"),
    ]
    assert dispute["reason"] not in str(inbox)
    for _ in range(2):
        assert await admin_op(client, owner, READ, receipt) == {"ok": True}
    inbox = await admin_op(client, owner, LIST, {})
    assert inbox["unread"] == 1
    assert {item["kind"]: item["read"] for item in inbox["items"]} == {
        "dispute": True,
        "request": False,
    }
    assert await admin_op(
        client, owner, READ, {"work_id": work, "kind": "request"}
    ) == {"ok": True}
    assert (await admin_op(client, owner, LIST, {}))["unread"] == 0
