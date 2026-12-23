"""First administrator activation on an isolated, token-free installation."""

import secrets
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from time import time

import httpx
import pytest
from test_transport import BROWSER, REPORT, URL, bearer

from app import activation
from app.auth import digest
from app.db import Problem, connection, initialize
from app.main import create_app

pytest_plugins = ("test_transport",)


@pytest.fixture
def ledger(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    path = tmp_path / "ledger.db"
    monkeypatch.setenv("WORKTASK_DB", str(path))
    monkeypatch.delenv("WORKTASK_PUBLIC_HOST", raising=False)
    monkeypatch.delenv("WORKTASK_TOKEN_SHA256", raising=False)
    monkeypatch.setattr(activation, "CACHE", tmp_path / "activation")
    return path


@pytest.mark.parametrize("invalid", ["", "x" * 64, "0" * 63])
def test_invalid_configured_digest_is_rejected(
    ledger: Path, monkeypatch: pytest.MonkeyPatch, invalid: str
) -> None:
    monkeypatch.setenv("WORKTASK_TOKEN_SHA256", invalid)
    with pytest.raises(RuntimeError, match="WORKTASK_TOKEN_SHA256"):
        create_app()


def test_missing_database_is_not_created(ledger: Path) -> None:
    cache = activation.CACHE
    with pytest.raises(Problem):
        activation.first_code(ledger, cache)
    assert not ledger.exists() and not cache.exists()


def test_parallel_reads_share_one_code_for_owner_only(ledger: Path) -> None:
    initialize(ledger)
    cache = activation.CACHE
    with connection(ledger) as db:
        db.execute("INSERT INTO users(login,name) VALUES ('reader','Reader')")
    with ThreadPoolExecutor(max_workers=4) as pool:
        hashes = set(
            pool.map(lambda _: digest(activation.first_code(ledger, cache)), range(8))
        )
    current = activation.first_code(ledger, cache)
    assert hashes == {digest(current)}
    assert cache.stat().st_mode & 0o077 == 0
    with connection(ledger) as db:
        rows = db.execute(
            "SELECT id, activation_hash, activation_expires FROM users ORDER BY id"
        ).fetchall()
        assert rows[0]["id"] == 1 and rows[0]["activation_hash"] == digest(current)
        assert rows[0]["activation_expires"] > time()
        assert tuple(rows[1]) == (2, None, None)
    assert all(
        current.encode() not in file.read_bytes()
        for file in ledger.parent.glob("ledger.db*")
    )


@pytest.mark.anyio
async def test_first_code_is_single_use_and_never_a_bearer(ledger: Path) -> None:
    app = create_app()
    cache = activation.CACHE
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url=URL
        ) as client,
    ):
        lost = activation.first_code(ledger, cache)
        cache.unlink()
        expired = activation.first_code(ledger, cache)
        assert digest(expired) != digest(lost)
        password = secrets.token_urlsafe(24)

        async def activate(code: str) -> httpx.Response:
            return await client.post(
                "/session/activate", json={"code": code, "password": password}
            )

        assert (await activate(lost)).status_code == 401
        with connection(ledger) as db:
            db.execute("UPDATE users SET activation_expires=1 WHERE id=1")
        assert (await activate(expired)).status_code == 401
        code = activation.first_code(ledger, cache)
        assert digest(code) != digest(expired)
        initial = await client.post("/session/start")
        assert initial.json()["setup"] and code not in initial.text
        assert initial.json()["setup_owner_key"] is False
        for route in (REPORT, "/mcp", "/session/setup"):
            payload = {"password": password} if route == "/session/setup" else {}
            denied = await client.post(route, headers=bearer(code), json=payload)
            assert denied.status_code == 401

        result = await activate(code)
        assert result.status_code == 200
        assert not cache.exists()
        user = result.json()["user"]
        assert user["id"] == 1 and user["login"] == "gadmin" and user["admin"]
        assert user["has_password"] and not user["has_token"]
        assert not (await client.post("/session/start")).json()["setup"]
        assert (await client.post(REPORT, headers=BROWSER, json={})).status_code == 200
        assert (await activate(code)).status_code == 401
        with pytest.raises(Problem):
            activation.first_code(ledger, cache)
        with connection(ledger) as db:
            state = db.execute(
                "SELECT activation_hash,activation_expires FROM users WHERE id=1"
            ).fetchone()
            assert tuple(state) == (None, None)
