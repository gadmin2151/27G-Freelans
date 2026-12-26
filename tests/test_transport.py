"""Isolated ASGI tests. No test opens a network socket or uses the installed CRM."""

import hashlib
import secrets
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
import pytest
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

from app.db import SCHEMA, SCHEMA_VERSION, connection, initialize
from app.main import create_app
from app.service import Result, operations

pytestmark = pytest.mark.anyio
URL = "http://127.0.0.1:8765"
PUBLIC_HOST = "tasks.example.org"
PUBLIC_ORIGIN = f"https://{PUBLIC_HOST}"
API = "/api/v1/"
REPORT = API + "report"
BROWSER = {"X-WorkTask-User": "1"}
READER = {
    "login": "reader",
    "name": "Оператор",
    "admin": False,
    "active": True,
    "permissions": ["companies.read"],
}


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": "Bearer " + token}


@pytest.fixture
def owner(monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    token = secrets.token_hex(32)
    monkeypatch.setenv(
        "WORKTASK_TOKEN_SHA256", hashlib.sha256(token.encode()).hexdigest()
    )
    return bearer(token)


@pytest.fixture
async def transport(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    owner: dict[str, str],
    request: pytest.FixtureRequest,
) -> AsyncIterator[httpx.ASGITransport]:
    monkeypatch.setenv("WORKTASK_DB", str(tmp_path / "ledger.db"))
    monkeypatch.delenv("WORKTASK_PUBLIC_HOST", raising=False)
    if host := getattr(request, "param", None):
        monkeypatch.setenv("WORKTASK_PUBLIC_HOST", host)
    app = create_app()
    async with app.router.lifespan_context(app):
        yield httpx.ASGITransport(app=app)


@pytest.fixture
async def client(transport: httpx.ASGITransport) -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient(transport=transport, base_url=URL) as browser:
        yield browser


@asynccontextmanager
async def mcp(
    transport: httpx.ASGITransport, headers: dict[str, str], base_url: str = URL
) -> AsyncIterator[ClientSession]:
    async with (
        httpx.AsyncClient(transport=transport, headers=headers) as http,
        streamable_http_client(base_url + "/mcp", http_client=http) as (read, write, _),
        ClientSession(read, write) as session,
    ):
        assert (await session.initialize()).serverInfo.name == "27G Freelance"
        yield session


async def admin_op(
    client: httpx.AsyncClient,
    owner: dict[str, str],
    operation: str,
    payload: Mapping[str, object],
) -> Result:
    response = await client.post(API + operation, headers=owner, json=payload)
    response.raise_for_status()
    return dict(response.json())


async def setup(client: httpx.AsyncClient, owner: dict[str, str]) -> str:
    password = secrets.token_urlsafe(24)
    response = await client.post(
        "/session/setup", headers=owner, json={"password": password}
    )
    assert response.status_code == 200
    assert response.json()["user"]["login"] == "gadmin"
    cookie = response.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie
    assert password not in response.text
    return password


async def test_upgrade_existing_v1_workspace(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, owner: dict[str, str]
) -> None:
    path = tmp_path / "legacy.db"
    monkeypatch.setenv("WORKTASK_DB", str(path))
    with connection(path) as db:
        db.executescript(SCHEMA.read_text())
        assert db.execute("PRAGMA user_version").fetchone()[0] == 1
        db.executescript("""
            INSERT INTO companies(id,name,name_key)
                VALUES (1,'Client SRL','client srl'),(2,'Payer SRL','payer srl');
            INSERT INTO works(id,title,client_id,payer_id,work_date,kind,minutes,
                              price_minor,total_minor,state,note)
                VALUES (9,'VPN',1,2,'2025-12-20','fixed',60,90000,90000,'done','');
            INSERT INTO payments(work_id,paid_date,amount_minor,note)
                VALUES (9,'2026-01-02',20000,'');
        """)

    app = create_app()
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url=URL
        ) as client,
    ):
        assert (await client.post(REPORT, json={})).status_code == 401
        before = await admin_op(client, owner, "report", {"payer_id": 2})
        assert before["totals"]["outstanding_minor"] == 70000
        await setup(client, owner)
        after = await client.post(REPORT, headers=BROWSER, json={"payer_id": 2})
        assert after.json() == before

    initialize(path)
    with connection(path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
        users = db.execute(
            "SELECT login,admin,active,password_hash IS NOT NULL FROM users"
        )
        assert [tuple(user) for user in users] == [("gadmin", 1, 1, 1)]


async def test_subscription_rejects_deferred_payment(
    client: httpx.AsyncClient, owner: dict[str, str]
) -> None:
    company = await admin_op(client, owner, "save_company", {"name": "Client"})
    payload = {
        "client_id": company["id"],
        "title": "License",
        "price_minor": 500,
        "start_date": "2025-01-21",
        "end_date": "2025-02-15",
    }
    deferred = await client.post(
        API + "save_subscription", headers=owner, json=payload | {"due_days": 14}
    )
    assert deferred.status_code == 422
    saved = await admin_op(
        client, owner, "save_subscription", payload | {"due_days": 0}
    )
    assert saved["due_days"] == 0
    checks = await admin_op(client, owner, "list_works", {})
    assert [row["due_date"] for row in checks["items"]] == [None, None]


async def test_session_lifecycle(
    client: httpx.AsyncClient, owner: dict[str, str]
) -> None:
    initial = (await client.post("/session/start")).json()
    assert initial["setup"] and initial["user"] is None
    assert (await client.post("/session/demo")).status_code in {404, 405}
    body = {"password": secrets.token_urlsafe(24)}
    assert (await client.post("/session/setup", json=body)).status_code == 401
    short = {"password": secrets.token_hex(4)}
    assert (
        await client.post("/session/setup", headers=owner, json=short)
    ).status_code == 422
    password = await setup(client, owner)
    assert (
        await client.post("/session/setup", headers=owner, json=body)
    ).status_code == 409
    assert not (await client.post("/session/start")).json()["setup"]
    assert (await client.post(REPORT, json={})).status_code in {403, 409}
    assert (
        await client.post(REPORT, headers={"X-WorkTask-User": "2"}, json={})
    ).status_code in {403, 409}
    assert (await client.post(REPORT, headers=BROWSER, json={})).json()["totals"][
        "count"
    ] == 0
    assert (await client.post("/mcp", headers=BROWSER, json={})).status_code == 401

    replacement = secrets.token_urlsafe(24)
    changed = await client.post(
        "/session/change",
        headers=BROWSER,
        json={"current_password": password, "password": replacement},
    )
    assert changed.status_code == 200
    prior_session = httpx.Cookies(client.cookies)
    assert (
        await client.post("/session/logout", headers=BROWSER, json={})
    ).status_code == 200
    # Reusing a pre-logout cookie must fail even if it has not expired locally.
    client.cookies.update(prior_session)
    assert (await client.post(REPORT, headers=BROWSER, json={})).status_code == 401
    old = {"login": "gadmin", "password": password}
    assert (await client.post("/session/login", json=old)).status_code == 401
    login = await client.post("/session/login", json=old | {"password": replacement})
    assert login.status_code == 200 and login.json()["user"]["id"] == 1
    assert (await client.post(REPORT, headers=BROWSER, json={})).status_code == 200


async def test_request_guards(client: httpx.AsyncClient, owner: dict[str, str]) -> None:
    assert (await client.post(PUBLIC_ORIGIN + "/session/start")).status_code == 400
    for path in [REPORT, "/mcp", API + "list_users", API + "save_user"]:
        assert (await client.post(path, json={})).status_code == 401
        assert (
            await client.post(path, headers=bearer(secrets.token_hex(32)), json={})
        ).status_code == 401
        assert (
            await client.post(
                path, headers=owner | {"Origin": "https://example.com"}, json={}
            )
        ).status_code == 403
    assert (
        await client.post(REPORT, headers=owner | {"Host": "elsewhere"}, json={})
    ).status_code == 400
    assert (
        await client.post(REPORT, headers=owner, content=b"a" * 66000)
    ).status_code == 413
    assert (
        await client.post(REPORT, headers=owner, json={"from_month": "2025-13"})
    ).status_code == 422


@pytest.mark.parametrize("host", ["*.example.org", PUBLIC_ORIGIN])
def test_invalid_public_host(
    host: str, monkeypatch: pytest.MonkeyPatch, owner: dict[str, str]
) -> None:
    monkeypatch.setenv("WORKTASK_PUBLIC_HOST", host)
    with pytest.raises(RuntimeError):
        create_app()


@pytest.mark.parametrize("transport", [PUBLIC_HOST], indirect=True)
async def test_public_origin(
    client: httpx.AsyncClient, owner: dict[str, str], transport: httpx.ASGITransport
) -> None:
    origin = {"Origin": PUBLIC_ORIGIN}
    async with httpx.AsyncClient(
        transport=transport, base_url=PUBLIC_ORIGIN, headers=origin
    ) as browser:
        initial = await browser.post("/session/start")
        assert initial.status_code == 200 and initial.json()["setup"]
        await setup(browser, owner)
        (cookie,) = browser.cookies.jar
        assert cookie.name == "__Host-worktask_sid" and cookie.secure
        assert cookie.path == "/" and not cookie.domain_specified
        report = await browser.post(REPORT, headers=BROWSER, json={})
        assert report.status_code == 200 and report.json()["totals"]["count"] == 0
        assert (await browser.post("/mcp", headers=BROWSER, json={})).status_code == 401

    assert (await client.get("/health")).json() == {"ok": True}
    assert await admin_op(client, owner, "report", {}) == report.json()
    for url, headers in ((PUBLIC_ORIGIN, owner | origin), (URL, owner)):
        async with mcp(transport, headers, url) as session:
            result = await session.call_tool("report", {})
            assert not result.isError and result.structuredContent == report.json()


@pytest.mark.parametrize("transport", [PUBLIC_HOST], indirect=True)
async def test_public_origin_behind_proxy(client: httpx.AsyncClient) -> None:
    headers = {"Host": PUBLIC_HOST, "Origin": PUBLIC_ORIGIN}
    for extra in ({}, {"X-Forwarded-Proto": "http"}):
        denied = await client.post("/session/start", headers=headers | extra)
        assert denied.status_code in {400, 403}
    forwarded = await client.post(
        "/session/start", headers=headers | {"X-Forwarded-Proto": "https"}
    )
    assert forwarded.status_code == 200 and forwarded.json()["setup"]


@pytest.mark.parametrize("transport", [PUBLIC_HOST], indirect=True)
async def test_public_origin_guards(
    client: httpx.AsyncClient, owner: dict[str, str]
) -> None:
    for path in ("/session/start", REPORT, "/mcp"):
        for origin in (f"http://{PUBLIC_HOST}", "https://other.example.org", URL):
            response = await client.post(
                PUBLIC_ORIGIN + path, headers=owner | {"Origin": origin}, json={}
            )
            assert response.status_code == 403
        unknown = await client.post(
            "https://other.example.org" + path, headers=owner, json={}
        )
        assert unknown.status_code == 400


async def test_http_and_mcp(
    client: httpx.AsyncClient, owner: dict[str, str], transport: httpx.ASGITransport
) -> None:
    await setup(client, owner)
    schema = (await client.get("/openapi.json")).json()
    endpoints = {
        name.removeprefix(API) for name in schema["paths"] if name.startswith(API)
    }
    assert set(operations) <= endpoints
    assert {"list_users", "save_user", "set_user_token"} <= endpoints
    async with mcp(transport, owner) as session:
        assert {t.name for t in (await session.list_tools()).tools} == endpoints
        company = await session.call_tool("save_company", {"name": "Test SRL"})
        assert company.structuredContent and company.structuredContent["id"] == 1
        bad = await session.call_tool("save_work", {"kind": "wrong"})
        assert bad.isError
        details = {
            "client_id": 1,
            "title": "Установка",
            "work_date": "2025-01-18",
            "price_minor": 67000,
        }
        work = await session.call_tool("save_work", details)
        assert work.structuredContent and work.structuredContent["payer"] == "Test SRL"
        assert (await client.post(API + "list_works", headers=BROWSER, json={})).json()[
            "total"
        ] == 1
        payment = await client.post(
            API + "record_payment",
            headers=BROWSER,
            json={
                "work_id": 1,
                "version": 1,
                "amount_minor": 10000,
                "paid_date": "2025-01-20",
            },
        )
        assert payment.status_code == 200
        analysis = await session.call_tool("report", {"payer_id": 1})
        assert (
            analysis.structuredContent
            and analysis.structuredContent["totals"]["outstanding_minor"] == 57000
        )
        due = await session.call_tool("payer_works", {"payer_id": 1})
        assert due.structuredContent and not due.isError
        summary = due.structuredContent["summary"]
        assert summary["direct_minor"] == 57000 and summary["partner_minor"] == 0
        assert due.structuredContent["items"][0]["outstanding_minor"] == 57000
        assert (
            await session.call_tool("payer_works", {"payer_id": 1, "link_id": 1})
        ).isError
        check = await session.call_tool("export_csv", {})
        assert check.structuredContent and "Установка" in check.structuredContent["csv"]


async def test_settle_works_permissions_and_replay_across_transports(
    client: httpx.AsyncClient, owner: dict[str, str], transport: httpx.ASGITransport
) -> None:
    await admin_op(client, owner, "save_company", {"name": "Client"})
    work = {
        "client_id": 1,
        "title": "VPN",
        "price_minor": 500,
        "work_date": "2025-01-18",
    }
    await admin_op(client, owner, "save_work", work)
    item = {"id": 1, "version": 1}
    payload = {"items": [item], "paid_date": "2025-01-18", "request_id": "bulk-test"}
    endpoint = API + "settle_works"
    for invalid in (
        [],
        [item, item | {"version": 2}],
        [item | {"id": True}],
        [item | {"version": "1"}],
    ):
        response = await client.post(endpoint, headers=owner, json={"items": invalid})
        assert response.status_code == 422

    permissions = ["companies.read", "works.read", "payments.read"]
    reader = READER | {"permissions": permissions}
    created = await admin_op(client, owner, "save_user", reader)
    user = created["user"]
    issued = await admin_op(
        client, owner, "set_user_token", {"id": user["id"], "version": user["version"]}
    )
    auth = bearer(issued["token"])
    assert (await client.post(endpoint, headers=auth, json=payload)).status_code == 403
    async with mcp(transport, auth) as session:
        assert "settle_works" not in {
            tool.name for tool in (await session.list_tools()).tools
        }
        assert (await session.call_tool("settle_works", payload)).isError

    await admin_op(
        client,
        owner,
        "save_user",
        reader
        | {
            "id": user["id"],
            "version": issued["user"]["version"],
            "permissions": [*permissions, "payments.write"],
        },
    )
    async with mcp(transport, auth) as writer:
        settled = await writer.call_tool("settle_works", payload)
        assert settled.structuredContent == {
            "count": 1,
            "amount_minor": 500,
            "paid_date": "2025-01-18",
            "payment_ids": [1],
        }
    replay = await client.post(endpoint, headers=auth, json=payload)
    assert replay.status_code == 200 and replay.json() == settled.structuredContent
    assert (await admin_op(client, owner, "list_payments", {}))["total"] == 1


async def test_user_activation_and_permissions(
    client: httpx.AsyncClient, owner: dict[str, str]
) -> None:
    await setup(client, owner)
    invalid = READER | {"permissions": ["companies.write"]}
    assert (
        await client.post(API + "save_user", headers=owner, json=invalid)
    ).status_code == 422
    created = await admin_op(client, owner, "save_user", READER)
    account = created["user"]
    duplicated = await client.post(API + "save_user", headers=owner, json=READER)
    assert duplicated.status_code == 409
    client.cookies.clear()
    activation = {
        "code": created["activation_code"],
        "password": secrets.token_urlsafe(24),
    }
    assert (await client.post("/session/activate", json=activation)).status_code == 200
    assert (await client.post("/session/activate", json=activation)).status_code == 401
    reader = {"X-WorkTask-User": str(account["id"])}
    assert (
        await client.post(API + "list_companies", headers=reader, json={})
    ).status_code == 200
    attempted = await client.post(
        API + "save_company", headers=reader, json={"name": "Restricted"}
    )
    assert attempted.status_code == 403
    assert (
        await client.post(API + "list_users", headers=reader, json={})
    ).status_code == 403
    assert (
        await client.post(
            API + "save_user",
            headers=reader,
            json=READER | {"login": "other", "admin": True},
        )
    ).status_code == 403
    assert (await client.post(REPORT, headers=reader, json={})).status_code == 403
    listed = await client.post(API + "list_users", headers=owner, json={})
    assert not any(secret in listed.text for secret in activation.values())
    assert "password_hash" not in listed.text
    users = {user["login"]: user for user in listed.json()["items"]}
    restricted_issue = {"id": account["id"], "version": users["reader"]["version"]}
    assert (
        await client.post(API + "set_user_token", headers=reader, json=restricted_issue)
    ).status_code == 403
    protected = READER | {
        "id": 1,
        "version": users["gadmin"]["version"],
        "login": "gadmin",
        "active": False,
    }
    assert (
        await client.post(API + "save_user", headers=owner, json=protected)
    ).status_code == 403
    update = READER | {
        "id": account["id"],
        "version": users["reader"]["version"],
        "active": False,
    }
    assert (
        await client.post(API + "save_user", headers=owner, json=update)
    ).status_code == 200
    assert (
        await client.post(API + "list_companies", headers=reader, json={})
    ).status_code == 401
    assert (
        await client.post(
            "/session/login",
            json={"login": "reader", "password": activation["password"]},
        )
    ).status_code == 401


async def test_admin_reset_revokes_session_password_and_api_token(
    client: httpx.AsyncClient, owner: dict[str, str]
) -> None:
    await setup(client, owner)
    created = await admin_op(client, owner, "save_user", READER)
    client.cookies.clear()
    password = secrets.token_urlsafe(24)
    activate = {"code": created["activation_code"], "password": password}
    assert (await client.post("/session/activate", json=activate)).status_code == 200
    users = (await client.post(API + "list_users", headers=owner, json={})).json()[
        "items"
    ]
    user = next(u for u in users if u["login"] == READER["login"])
    reader = {"X-WorkTask-User": str(user["id"])}
    issue = {"id": user["id"], "version": user["version"]}
    issued = await admin_op(client, owner, "set_user_token", issue)
    token = bearer(issued["token"])
    for headers in (reader, token):
        assert (
            await client.post(API + "list_companies", headers=headers, json={})
        ).status_code == 200

    update = READER | {
        "id": user["id"],
        "version": issued["user"]["version"],
        "reset_password": True,
    }
    reset = await admin_op(client, owner, "save_user", update)
    for headers in (reader, token):
        assert (
            await client.post(API + "list_companies", headers=headers, json={})
        ).status_code == 401
    old = {"login": READER["login"], "password": password}
    assert (await client.post("/session/login", json=old)).status_code == 401
    replacement = {
        "code": reset["activation_code"],
        "password": secrets.token_urlsafe(24),
    }
    assert (await client.post("/session/activate", json=replacement)).status_code == 200
    assert (
        await client.post(API + "list_companies", headers=reader, json={})
    ).status_code == 200
    assert (
        await client.post(API + "list_companies", headers=token, json={})
    ).status_code == 401


async def test_personal_token_acl_and_revocation(
    client: httpx.AsyncClient,
    owner: dict[str, str],
    transport: httpx.ASGITransport,
    tmp_path: Path,
) -> None:
    password = await setup(client, owner)
    # One-time responses must never be persisted by the mutation retry cache.
    retry = {"request_id": secrets.token_hex(12)}
    assert (
        await client.post(API + "save_user", headers=owner, json=READER | retry)
    ).status_code == 422
    created = await admin_op(client, owner, "save_user", READER)
    user = created["user"]
    issue = {"id": user["id"], "version": user["version"]}
    assert (
        await client.post(API + "set_user_token", headers=owner, json=issue | retry)
    ).status_code == 422
    issued = await admin_op(client, owner, "set_user_token", issue)
    auth = bearer(issued["token"])
    # Check the active SQLite files while the credentials are still valid.
    sensitive = (password, created["activation_code"], issued["token"])
    assert (tmp_path / "ledger.db").is_file()
    for file in tmp_path.glob("ledger.db*"):
        content = file.read_bytes()
        assert not any(secret.encode() in content for secret in sensitive)
    company = {"name": "Test SRL"}
    assert (
        await client.post(API + "save_company", headers=auth, json=company)
    ).status_code == 403
    assert (await client.post(API + "list_companies", headers=auth, json={})).json()[
        "total"
    ] == 0
    assert (
        issued["token"]
        not in (await client.post(API + "list_users", headers=owner, json={})).text
    )
    async with mcp(transport, owner) as admin, mcp(transport, auth) as restricted:
        assert {t.name for t in (await restricted.list_tools()).tools} == {
            "list_companies",
            "global_search",
            "get_settings",
        }
        assert "save_company" in {t.name for t in (await admin.list_tools()).tools}
        denied = await restricted.call_tool("save_company", company)
        assert denied.isError
        assert (await restricted.call_tool("list_users", {})).isError
        result = await restricted.call_tool("list_companies", {})
        assert result.structuredContent and result.structuredContent["total"] == 0
        update = READER | {
            "id": user["id"],
            "version": issued["user"]["version"],
            "permissions": ["companies.read", "companies.write"],
        }
        changed = await admin_op(client, owner, "save_user", update)
        assert (
            await client.post(API + "save_user", headers=owner, json=update)
        ).status_code == 409
        saved = await restricted.call_tool("save_company", company)
        assert (
            saved.structuredContent
            and saved.structuredContent["name"] == company["name"]
        )
    revoke = {"id": user["id"], "version": changed["user"]["version"], "revoke": True}
    response = await client.post(API + "set_user_token", headers=owner, json=revoke)
    assert response.status_code == 200 and response.json()["token"] is None
    for endpoint in [API + "list_companies", "/mcp"]:
        assert (await client.post(endpoint, headers=auth, json={})).status_code == 401


async def test_interactive_docs_prompts_and_stale_currency(
    client: httpx.AsyncClient, owner: dict[str, str], transport: httpx.ASGITransport
) -> None:
    await setup(client, owner)
    schema = (await client.get("/openapi.json")).json()
    assert schema["info"]["title"] == "27G Freelance"
    for name, (model, _) in operations.items():
        post = schema["paths"][API + name]["post"]
        assert post["tags"] and post["security"]
        model.model_validate(
            post["requestBody"]["content"]["application/json"]["example"]
        )
    for path in ("/docs", "/swagger"):
        page = await client.get(path)
        assert "swagger-ui-bundle.js" in page.text and "https://" not in page.text
    async with mcp(transport, owner) as session:
        prompts = (await session.list_prompts()).prompts
        assert len(prompts) == 6
        for template in prompts:
            assert (await session.get_prompt(template.name)).messages[0].role == "user"
        assert not (await session.call_tool("compare_work", {})).isError
    change = {"currency": "EUR", "version": 1, "confirm_relabel": True}
    assert (
        await client.post(API + "save_settings", headers=BROWSER, json=change)
    ).status_code == 200
    bad = await client.post(
        API + "save_company", headers=BROWSER, json={"name": "Stale session"}
    )
    assert bad.status_code == 409
    assert (await client.post("/session/start")).json()["currency"] == "EUR"
    ok = await client.post(
        API + "list_companies",
        headers=BROWSER | {"X-WorkTask-Currency": "EUR"},
        json={},
    )
    assert ok.json()["total"] == 0


async def test_global_language_shared_by_mcp_web_and_login(
    client: httpx.AsyncClient, owner: dict[str, str], transport: httpx.ASGITransport
) -> None:
    assert (await client.post("/session/start")).json()["language"] == "auto"
    await setup(client, owner)
    reader = await admin_op(client, owner, "save_user", READER)
    async with mcp(transport, owner) as session:
        result = await session.call_tool(
            "save_settings", {"version": 1, "language": "ro"}
        )
        assert result.structuredContent and result.structuredContent["language"] == "ro"
    assert (await client.post("/session/start")).json()["language"] == "ro"
    async with httpx.AsyncClient(transport=transport, base_url=URL) as guest:
        public = (await guest.post("/session/start")).json()
        assert public["user"] is None and public["language"] == "ro"
        response = await guest.post(
            "/session/activate",
            json={
                "code": reader["activation_code"],
                "password": secrets.token_urlsafe(24),
            },
        )
        assert response.json()["language"] == "ro"
        headers = {"X-WorkTask-User": str(reader["user"]["id"])}
        denied = await guest.post(
            API + "save_settings",
            headers=headers,
            json={"version": 2, "language": "en"},
        )
        assert denied.status_code == 403
        assert (
            await guest.post(API + "get_settings", headers=headers, json={})
        ).json()["language"] == "ro"
        await admin_op(
            client, owner, "save_settings", {"version": 2, "language": "auto"}
        )
        assert (await guest.post("/session/start")).json()["language"] == "auto"


async def test_scoped_search_attachment_and_audit(
    client: httpx.AsyncClient, owner: dict[str, str], transport: httpx.ASGITransport
) -> None:
    import base64

    await setup(client, owner)
    await admin_op(client, owner, "save_company", {"name": "Demo"})
    await admin_op(
        client,
        owner,
        "save_work",
        {
            "title": "Demo",
            "work_date": "2025-01-01",
            "client_id": 1,
            "price_minor": 50000,
        },
    )
    upload = {
        "work_id": 1,
        "category": "contract",
        "name": "Demo.pdf",
        "content_base64": base64.b64encode(
            b"%PDF-1.7\n" + b" " * 70000 + b"\n%%EOF"
        ).decode(),
    }
    async with mcp(transport, owner) as session:
        saved = await session.call_tool("add_attachment", upload)
        assert not saved.isError and saved.structuredContent
        key = saved.structuredContent["id"]
    event = (await admin_op(client, owner, "list_audit", {"source": "mcp"}))["items"][0]
    assert event["action"] == "add_attachment" and event["work_id"] == 1
    doc = {"work_id": 1, "id": key}
    assert (await admin_op(client, owner, "download_attachment", doc))[
        "content_base64"
    ] == upload["content_base64"]
    assert (await admin_op(client, owner, "list_audit", {"source": "web"}))["items"][0][
        "action"
    ] == "activate_account"
    reader = await admin_op(client, owner, "save_user", READER)
    token = await admin_op(
        client,
        owner,
        "set_user_token",
        {"id": reader["user"]["id"], "version": reader["user"]["version"]},
    )
    account = bearer(token["token"])
    results = await admin_op(client, account, "global_search", {"query": "demo"})
    assert [r["kind"] for r in results["items"]] == ["company"]
    for method, body in [
        ("list_attachments", {"work_id": 1}),
        ("download_attachment", doc),
        ("remove_attachment", doc),
        ("list_audit", {}),
    ]:
        assert (
            await client.post(API + method, headers=account, json=body)
        ).status_code == 403
