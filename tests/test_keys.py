"""Named integration credentials on isolated ASGI and MCP transports."""

import secrets
from pathlib import Path

import httpx
import pytest
from test_transport import (
    API,
    BROWSER,
    READER,
    admin_op,
    bearer,
    mcp,
    setup,
)

from app import auth
from app.db import Problem, connection

pytest_plugins = ("test_transport",)
pytestmark = pytest.mark.anyio
ISSUE = "/session/tokens/issue"
LIST = "/session/tokens/list"
REVOKE = "/session/tokens/revoke"
READ = API + "list_companies"
WRITE = API + "save_company"
TOKEN = {
    "name": "Доступ к компаниям",
    "days": 7,
    "user_id": 1,
    "permissions": ["companies.read"],
}
EDIT = ["companies.read", "companies.write"]


@pytest.fixture
async def proof(client: httpx.AsyncClient, owner: dict[str, str]) -> dict[str, str]:
    return {"current_password": await setup(client, owner)}


async def issue(
    client: httpx.AsyncClient, proof: dict[str, str], **values: object
) -> str:
    response = await client.post(ISSUE, headers=BROWSER, json=TOKEN | proof | values)
    response.raise_for_status()
    assert response.headers["cache-control"] == "no-store"
    return str(response.json()["token"])


@pytest.mark.parametrize("channel", ["api", "mcp", "both"])
async def test_channels_acl_and_revocation(
    client: httpx.AsyncClient,
    transport: httpx.ASGITransport,
    proof: dict[str, str],
    tmp_path: Path,
    channel: str,
) -> None:
    secret = await issue(client, proof, channel=channel)
    headers = bearer(secret)
    listing = await client.post(LIST, headers=BROWSER, json={})
    item = listing.json()["items"][0]
    assert item["expires"] - item["created"] == 7 * 86400
    assert item["last_used"] is None and item["channel"] == channel
    assert secret.endswith(item["suffix"]) and secret not in listing.text
    assert auth.digest(secret) not in listing.text
    path = tmp_path / "ledger.db"
    with connection(path) as db:
        stored = db.execute("SELECT digest FROM access_tokens").fetchone()
        assert stored[0] == auth.digest(secret)
    assert all(
        secret.encode() not in f.read_bytes() for f in tmp_path.glob("ledger.db*")
    )

    if channel == "mcp":
        assert (await client.post(READ, headers=headers, json={})).status_code == 401
    else:
        assert (await client.post(READ, headers=headers, json={})).status_code == 200
        for endpoint in (WRITE, API + "list_users", API + "set_user_token"):
            assert (
                await client.post(endpoint, headers=headers, json={})
            ).status_code == 403
    if channel == "api":
        assert (await client.post("/mcp", headers=headers, json={})).status_code == 401
    else:
        async with mcp(transport, headers) as session:
            assert {t.name for t in (await session.list_tools()).tools} == {
                "list_companies",
                "global_search",
                "get_settings",
            }
            assert not (await session.call_tool("list_companies", {})).isError
            assert (await session.call_tool("save_company", {"name": "Test"})).isError
            assert (await session.call_tool("list_users", {})).isError

    used = (await client.post(LIST, headers=BROWSER, json={})).json()["items"][0]
    assert used["last_used"] >= item["created"]
    actor = auth.authenticate(
        path,
        "",
        headers["Authorization"],
        "",
        channel="api" if channel == "api" else "mcp",
    )
    assert actor
    revoke = await client.post(REVOKE, headers=BROWSER, json={"id": item["id"]})
    assert revoke.status_code == 200
    for endpoint in (READ, "/mcp"):
        assert (
            await client.post(endpoint, headers=headers, json={})
        ).status_code == 401
    # An in-flight operation that authenticated before revocation must fail too.
    with connection(path) as db, pytest.raises(Problem) as exc:
        actor.check(db, "list_companies")
    assert exc.value.code == 401


async def test_issue_is_session_only_and_checks_password_and_scopes(
    client: httpx.AsyncClient, proof: dict[str, str], owner: dict[str, str]
) -> None:
    request = TOKEN | proof
    for auth_header in (owner, bearer(await issue(client, proof, channel="both"))):
        for endpoint in (ISSUE, LIST, REVOKE):
            assert (
                await client.post(endpoint, headers=auth_header, json=request)
            ).status_code == 403
    assert (await client.post(ISSUE, json=request)).status_code == 409
    invalid_fields: list[dict[str, object]] = [
        {"permissions": []},
        {"permissions": ["admin"]},
        {"permissions": ["companies.write"]},
        {"name": " "},
        {"days": 0},
        {"days": 366},
    ]
    for invalid in invalid_fields:
        response = await client.post(ISSUE, headers=BROWSER, json=request | invalid)
        assert response.status_code == 422
        assert proof["current_password"] not in response.text
    wrong = request | {"current_password": secrets.token_urlsafe(20)}
    assert (await client.post(ISSUE, headers=BROWSER, json=wrong)).status_code == 401
    # A browser session cannot use the legacy API to skip password and 2FA.
    account = (await admin_op(client, owner, "save_user", READER))["user"]
    legacy = {"id": account["id"], "version": account["version"]}
    endpoint = API + "set_user_token"
    assert (
        await client.post(endpoint, headers=BROWSER, json=legacy)
    ).status_code == 403
    issued = await admin_op(client, owner, "set_user_token", legacy)
    revoke = legacy | {"revoke": True, "version": issued["user"]["version"]}
    assert (
        await client.post(endpoint, headers=BROWSER, json=revoke)
    ).status_code == 200


async def test_expiration_and_independent_rotation(
    client: httpx.AsyncClient,
    proof: dict[str, str],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    one = await issue(client, proof, channel="both", days=1)
    other = await issue(client, proof, channel="both")
    assert one != other
    path = tmp_path / "ledger.db"
    queued = auth.authenticate(path, "", bearer(one)["Authorization"], "")
    assert queued
    tomorrow = auth.time() + 86400
    monkeypatch.setattr(auth, "time", lambda: tomorrow)
    for endpoint in (READ, "/mcp"):
        assert (
            await client.post(endpoint, headers=bearer(one), json={})
        ).status_code == 401
    with connection(path) as db, pytest.raises(Problem) as exc:
        queued.check(db, "list_companies")
    assert exc.value.code == 401
    assert (await client.post(READ, headers=bearer(other), json={})).status_code == 200


@pytest.mark.parametrize("is_admin", [False, True])
async def test_owner_keys_private_and_staff_boundaries(
    client: httpx.AsyncClient,
    proof: dict[str, str],
    owner: dict[str, str],
    is_admin: bool,
) -> None:
    await issue(client, proof)
    root_key = (await client.post(LIST, headers=BROWSER, json={})).json()["items"][0]
    account = await admin_op(client, owner, "save_user", READER | {"admin": is_admin})
    user_id = account["user"]["id"]
    await issue(client, proof, user_id=user_id)
    password = secrets.token_urlsafe(24)
    activate = {"code": account["activation_code"], "password": password}
    assert (await client.post("/session/activate", json=activate)).status_code == 200
    staff = {"X-WorkTask-User": str(user_id)}
    items = (await client.post(LIST, headers=staff, json={})).json()["items"]
    assert [k["login"] for k in items] == [READER["login"]]
    denied = await client.post(REVOKE, headers=staff, json={"id": root_key["id"]})
    assert denied.status_code == 404
    request = TOKEN | {"current_password": password}
    assert (await client.post(ISSUE, headers=staff, json=request)).status_code == 403
    personal = await client.post(
        ISSUE, headers=staff, json=request | {"user_id": user_id}
    )
    assert personal.status_code == (200 if is_admin else 403)
    assert (
        await client.post(REVOKE, headers=staff, json={"id": items[0]["id"]})
    ).status_code == 200


@pytest.mark.parametrize("action", [{"reset_password": True}, {"active": False}])
async def test_access_tracks_user_permissions_and_reset(
    client: httpx.AsyncClient,
    transport: httpx.ASGITransport,
    proof: dict[str, str],
    owner: dict[str, str],
    action: dict[str, bool],
) -> None:
    user = (await admin_op(client, owner, "save_user", READER))["user"]
    target = {"user_id": user["id"], "channel": "both"}
    grant = TOKEN | proof | target | {"permissions": EDIT}
    assert (await client.post(ISSUE, headers=BROWSER, json=grant)).status_code == 403
    reader = bearer(await issue(client, proof, **target))
    staff = READER | {"id": user["id"], "version": user["version"], "permissions": EDIT}
    expanded = (await admin_op(client, owner, "save_user", staff))["user"]
    # Granting an account more permissions never broadens an old token's scope.
    assert (
        await client.post(WRITE, headers=reader, json={"name": "Test"})
    ).status_code == 403
    editor = bearer(await issue(client, proof, permissions=EDIT, **target))
    assert (
        await client.post(WRITE, headers=editor, json={"name": "Test"})
    ).status_code == 200
    reduced = READER | {"id": user["id"], "version": expanded["version"]}
    current = (await admin_op(client, owner, "save_user", reduced))["user"]
    assert (
        await client.post(WRITE, headers=editor, json={"name": "New"})
    ).status_code == 403
    async with mcp(transport, editor) as session:
        assert {t.name for t in (await session.list_tools()).tools} == {
            "list_companies",
            "global_search",
            "get_settings",
        }
    await admin_op(
        client, owner, "save_user", reduced | action | {"version": current["version"]}
    )
    for key in (reader, editor):
        assert (await client.post(READ, headers=key, json={})).status_code == 401
    listed = (await client.post(LIST, headers=BROWSER, json={})).json()["items"]
    assert len(listed) == 2 and all(k["revoked"] for k in listed)
