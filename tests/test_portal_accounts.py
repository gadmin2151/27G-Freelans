"""Isolated payer accounts, password rotation and revocation across devices."""

import secrets
from pathlib import Path
from unittest.mock import patch

import httpx
import pytest
from pydantic import SecretStr
from test_transport import API, PUBLIC_HOST, PUBLIC_ORIGIN, URL, admin_op, mcp

from app import auth
from app.db import connection
from app.portal_accounts import allowed_clients

pytest_plugins = ("test_transport",)
pytestmark = pytest.mark.anyio
SESSION = {"Authorization": "Portal session"}
SAVE = "save_portal_account"
LIST = "list_portal_accounts"
EDIT = {"id": 1, "version": 1, "company_id": 1, "login": "agency@example.org"}


@pytest.fixture
async def credentials(
    client: httpx.AsyncClient, owner: dict[str, str]
) -> dict[str, str]:
    for name in ("Agency", "Partner", "Other"):
        await admin_op(client, owner, "save_company", {"name": name})
    login = {"login": "Agency@example.org", "password": secrets.token_urlsafe(24)}
    result = await admin_op(
        client, owner, SAVE, login | {"company_id": 1, "client_ids": [2, 1, 2]}
    )
    assert result == EDIT | {
        "company": "Agency",
        "login": login["login"],
        "client_ids": [2],
        "active": True,
        "allow_details": True,
        "allow_statements": False,
    }
    return login


async def test_accounts_api_and_mcp(
    client: httpx.AsyncClient,
    transport: httpx.ASGITransport,
    owner: dict[str, str],
    credentials: dict[str, str],
    tmp_path: Path,
) -> None:
    response = await admin_op(client, owner, LIST, {"company_id": 1})
    assert response["total"] == 1 and len(response["items"]) == 1
    assert (await admin_op(client, owner, LIST, {"company_id": 3}))["total"] == 0
    assert (await admin_op(client, owner, LIST, {"offset": 1}))["items"] == []
    async with mcp(transport, owner) as session:
        assert (
            await session.call_tool(LIST, {"company_id": 1})
        ).structuredContent == response
        updated = await session.call_tool(SAVE, EDIT | {"allow_details": False})
        assert updated.structuredContent and updated.structuredContent["version"] == 2
        assert "password" not in str(updated.structuredContent)
    for values, status in [
        (EDIT, 409),
        (EDIT | {"version": 2, "company_id": 2}, 422),
        (EDIT | {"version": 2, "client_ids": [99]}, 404),
        ({"company_id": 2, "login": "another"}, 422),
        (credentials | {"company_id": 2, "login": "AGENCY@example.org"}, 409),
        (
            credentials
            | {"company_id": 2, "login": "another", "request_id": "secret-cache"},
            422,
        ),
        (credentials | {"company_id": 2, "login": "abc!"}, 422),
        (
            credentials | {"company_id": 2, "login": "another", "password": "x" * 11},
            422,
        ),
        (
            credentials | {"company_id": 2, "login": "another", "password": "x" * 257},
            422,
        ),
    ]:
        error = await client.post(API + SAVE, headers=owner, json=values)
        assert error.status_code == status and credentials["password"] not in error.text
    with connection(tmp_path / "ledger.db") as db:
        assert db.execute("SELECT count(*) FROM portal_links").fetchone()[0] == 1
        assert db.execute("PRAGMA foreign_key_check").fetchone() is None
        assert (
            db.execute("SELECT password_hash FROM portal_accounts")
            .fetchone()[0]
            .startswith("$argon2id$")
        )
        scoped = auth.Principal(
            auth.account(db, 1), key_id=1, scopes=frozenset(auth.ALL)
        )
        assert not scoped.can(SAVE) and not scoped.can(LIST)
    assert all(
        credentials["password"].encode() not in f.read_bytes()
        for f in tmp_path.glob("ledger.db*")
    )
    assert (await admin_op(client, owner, "list_portal_links", {}))["total"] == 0
    assert (
        await client.post(API + "revoke_portal_link", headers=owner, json={"id": 1})
    ).status_code == 404


@pytest.mark.parametrize("transport", [PUBLIC_HOST], indirect=True)
async def test_public_cookie_scope_and_logout(
    transport: httpx.ASGITransport,
    credentials: dict[str, str],
    tmp_path: Path,
) -> None:
    async with httpx.AsyncClient(
        transport=transport, base_url=PUBLIC_ORIGIN, headers={"Origin": PUBLIC_ORIGIN}
    ) as client:
        assert (
            await client.post(
                "/portal/login",
                json=credentials,
                headers={"Origin": "https://other.example.org"},
            )
        ).status_code == 403
        with patch("app.auth.verify", wraps=auth.verify) as verify:
            for bad in ({"login": "missing"}, {"password": secrets.token_urlsafe(20)}):
                rejection = await client.post("/portal/login", json=credentials | bad)
                assert (
                    rejection.status_code == 401
                    and "set-cookie" not in rejection.headers
                )
            assert verify.call_count == 2
        logged = await client.post(
            "/portal/login", json=credentials | {"login": "agency@example.org"}
        )
        assert logged.json() == {"ok": True}
        cookie = logged.headers["set-cookie"].lower()
        assert (
            "httponly" in cookie
            and "samesite=strict" in cookie
            and "max-age=43200" in cookie
        )
        (session,) = client.cookies.jar
        assert session.secure and session.name.startswith("__Secure-")
        assert (
            session.path == "/portal" and not session.domain_specified and session.value
        )
        with connection(tmp_path / "ledger.db") as db:
            row = db.execute(
                "SELECT account_id,digest,expires-unixepoch() ttl FROM portal_sessions"
            ).fetchone()
            assert row["account_id"] == 1 and row["digest"] == auth.digest(
                session.value
            )
            assert 43180 <= row["ttl"] <= 43200
            grant = db.execute("SELECT 1 account_id,1 company_id").fetchone()
            assert allowed_clients(db, grant) == [
                {"id": 1, "name": "Agency"},
                {"id": 2, "name": "Partner"},
            ]
            db.execute("UPDATE companies SET archived=1 WHERE id=2")
            assert allowed_clients(db, grant) == [{"id": 1, "name": "Agency"}]
        for url in ("/portal/view", "/portal/logout"):
            assert (await client.post(url, json={})).status_code == 401
            assert (
                await client.post(
                    url, headers=SESSION | {"X-Portal-Account": "2"}, json={}
                )
            ).status_code == 401
        assert (
            await client.post(API + LIST, headers=SESSION, json={})
        ).status_code == 401
        assert (
            await client.post("/portal/view", headers=SESSION, json={})
        ).status_code == 200
        assert (
            await client.post("/portal/logout", headers=SESSION, json={})
        ).json() == {"ok": True}
        assert not list(client.cookies.jar)
        replay = SESSION | {"Cookie": f"{session.name}={session.value}"}
        assert (
            await client.post("/portal/view", headers=replay, json={})
        ).status_code == 401


async def test_password_change_invalidates_all_devices(
    client: httpx.AsyncClient,
    transport: httpx.ASGITransport,
    credentials: dict[str, str],
    owner: dict[str, str],
) -> None:
    async with httpx.AsyncClient(transport=transport, base_url=URL) as other:
        for browser in (client, other):
            assert (
                await browser.post("/portal/login", json=credentials)
            ).status_code == 200
        new = secrets.token_urlsafe(24)
        data = {"current_password": credentials["password"], "password": new}
        assert (await client.post("/portal/password", json=data)).status_code == 401
        invalid = await client.post(
            "/portal/password", headers=SESSION, json=data | {"current_password": new}
        )
        assert invalid.status_code == 403
        changed = await client.post("/portal/password", headers=SESSION, json=data)
        assert changed.json() == {"ok": True} and not list(client.cookies.jar)
        assert (
            await other.post("/portal/view", headers=SESSION, json={})
        ).status_code == 401
        assert (await client.post("/portal/login", json=credentials)).status_code == 401
        updated = credentials | {"password": new}
        assert (await client.post("/portal/login", json=updated)).status_code == 200
        assert (
            await client.post(API + SAVE, headers=owner, json=EDIT)
        ).status_code == 409
        await admin_op(client, owner, SAVE, EDIT | {"version": 2, "active": False})
        assert (
            await client.post("/portal/view", headers=SESSION, json={})
        ).status_code == 401
        assert (await client.post("/portal/login", json=updated)).status_code == 401
        await admin_op(
            client,
            owner,
            SAVE,
            EDIT | {"version": 3, "password": credentials["password"]},
        )
        assert (await client.post("/portal/login", json=updated)).status_code == 401
        assert (await client.post("/portal/login", json=credentials)).status_code == 200


@pytest.mark.parametrize("revoke", ["issuer", "company"])
async def test_revoked_grant_stays_closed(
    client: httpx.AsyncClient,
    credentials: dict[str, str],
    owner: dict[str, str],
    tmp_path: Path,
    revoke: str,
) -> None:
    path = tmp_path / "ledger.db"
    assert (await client.post("/portal/login", json=credentials)).status_code == 200
    with connection(path) as db:
        db.execute("UPDATE portal_sessions SET expires=unixepoch()")
    assert (
        await client.post("/portal/view", headers=SESSION, json={})
    ).status_code == 401
    assert (await client.post("/portal/login", json=credentials)).status_code == 200
    with connection(path) as db:
        if revoke == "company":
            db.execute("UPDATE companies SET archived=1 WHERE id=1")
            db.execute("UPDATE companies SET archived=0 WHERE id=1")
        else:
            db.execute(
                "INSERT INTO users(login,name,admin) VALUES('issuer','Issuer',1)"
            )
            db.execute("UPDATE portal_links SET issued_by=2 WHERE id=1")
            db.execute("UPDATE users SET admin=0 WHERE id=2")
            db.execute("UPDATE users SET admin=1 WHERE id=2")
        assert not db.execute("SELECT 1 FROM portal_sessions").fetchone()
    assert (await client.post("/portal/login", json=credentials)).status_code == 401
    assert (
        await client.post("/portal/view", headers=SESSION, json={})
    ).status_code == 401
    assert (await client.post(API + SAVE, headers=owner, json=EDIT)).status_code == 404
    assert (await admin_op(client, owner, LIST, {}))["total"] == 0


async def test_login_rechecks_after_password_verification(
    client: httpx.AsyncClient, credentials: dict[str, str], tmp_path: Path
) -> None:
    verify = auth.verify

    def verified_then_disabled(password: SecretStr, encoded: str) -> bool:
        assert verify(password, encoded)
        with connection(tmp_path / "ledger.db") as db:
            db.execute(
                "UPDATE portal_accounts SET active=0,version=version+1 WHERE id=1"
            )
        return True

    with patch("app.auth.verify", side_effect=verified_then_disabled):
        assert (await client.post("/portal/login", json=credentials)).status_code == 409
    assert not list(client.cookies.jar)
    with connection(tmp_path / "ledger.db") as db:
        assert not db.execute("SELECT 1 FROM portal_sessions").fetchone()


async def test_portal_auth_throttling_is_separate(
    client: httpx.AsyncClient,
    credentials: dict[str, str],
) -> None:
    assert (await client.post("/portal/login", data=credentials)).status_code == 415
    for _ in range(15):
        assert (await client.post("/portal/login", json={})).status_code == 422
    assert (await client.post("/portal/login", json=credentials)).status_code == 429
    assert (await client.post("/session/login", json={})).status_code == 422
