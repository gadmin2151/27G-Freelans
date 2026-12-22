"""Session-only TOTP and recovery, using an isolated SQLite database."""

import secrets
from pathlib import Path
from time import time

import httpx
import pyotp
import pytest
from test_transport import BROWSER
from test_transport import setup as setup_owner

from app import twofactor
from app.db import connection

pytest_plugins = ("test_transport",)
pytestmark = pytest.mark.anyio
START = "/session/2fa/start"
ENABLE = "/session/2fa/enable"
DISABLE = "/session/2fa/disable"
LOGIN = "/session/login"
ACTIVATE = "/session/activate"
ISSUE = "/session/tokens/issue"


@pytest.fixture
async def password(client: httpx.AsyncClient, owner: dict[str, str]) -> str:
    password = await setup_owner(client, owner)
    client.headers.update(BROWSER)
    return password


async def enroll(
    client: httpx.AsyncClient, password: str
) -> tuple[pyotp.TOTP, list[str]]:
    proof = {"current_password": password}
    setup = await client.post(START, json=proof)
    assert setup.status_code == 200 and setup.headers["cache-control"] == "no-store"
    info = setup.json()
    assert info["size"] > 30 and info["path"].startswith("M")
    totp = pyotp.TOTP(info["secret"])
    result = await client.post(
        ENABLE,
        json=proof | {"challenge": info["challenge"], "otp": totp.at(twofactor.time())},
    )
    assert result.status_code == 200
    codes = result.json()["codes"]
    assert len(set(codes)) == 10
    return totp, codes


async def test_enrollment_secrets_rotation_and_otp_replay(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    client: httpx.AsyncClient,
    password: str,
    owner: dict[str, str],
) -> None:
    now = int(time())
    monkeypatch.setattr(twofactor, "time", lambda: now)
    old = httpx.Cookies(client.cookies)
    totp, codes = await enroll(client, password)
    assert old != client.cookies
    assert (tmp_path / twofactor.KEY_FILE).stat().st_mode & 0o777 == 0o600
    listed = await client.post("/api/v1/list_users", headers=owner, json={})
    assert listed.json()["items"][0]["has_2fa"]
    for secret in (totp.secret, *codes, codes[0].replace("-", "")):
        assert secret not in listed.text
        assert all(
            secret.encode() not in f.read_bytes() for f in tmp_path.glob("ledger.db*")
        )
    client.cookies = old
    assert (await client.post("/session/start")).json()["user"] is None
    login = {"login": "gadmin", "password": password}
    assert (await client.post(LOGIN, json=login)).status_code == 428
    assert (
        await client.post(LOGIN, json=login | {"otp": totp.at(now)})
    ).status_code == 401
    assert (await client.post("/session/start")).json()["user"] is None
    now += 60
    proof = login | {"otp": totp.at(now)}
    assert (await client.post(LOGIN, json=proof)).status_code == 200
    assert (await client.post(LOGIN, json=proof)).status_code == 401
    change = {"current_password": password, "password": secrets.token_urlsafe(24)}
    assert (await client.post("/session/change", json=change)).status_code == 428


async def test_challenge_requires_password_session_and_code(
    client: httpx.AsyncClient, password: str, owner: dict[str, str]
) -> None:
    proof = {"current_password": password}
    wrong = {"current_password": secrets.token_hex(18)}
    assert (await client.post(START, json=proof, headers=owner)).status_code == 403
    assert (await client.post(START, json=wrong)).status_code == 401
    info = (await client.post(START, json=proof)).json()
    challenge = {
        "challenge": info["challenge"],
        "otp": pyotp.TOTP(info["secret"]).now(),
    }
    assert (await client.post(ENABLE, json=wrong | challenge)).status_code == 401
    invalid = proof | challenge | {"otp": "invalid"}
    assert (await client.post(ENABLE, json=invalid)).status_code == 401
    invalid = proof | challenge | {"challenge": secrets.token_urlsafe(48)}
    assert (await client.post(ENABLE, json=invalid)).status_code == 409
    login = {"login": "gadmin", "password": password}
    assert (await client.post(LOGIN, json=login)).status_code == 200
    assert (await client.post(ENABLE, json=proof | challenge)).status_code == 409
    assert not (await client.post("/session/start")).json()["user"]["has_2fa"]


async def test_recovery_without_key_and_disable(
    tmp_path: Path, client: httpx.AsyncClient, password: str
) -> None:
    totp, codes = await enroll(client, password)
    (tmp_path / twofactor.KEY_FILE).rename(tmp_path / "safe-copy")
    client.cookies.clear()
    login = {"login": "gadmin", "password": password}
    assert (
        await client.post(LOGIN, json=login | {"otp": totp.now()})
    ).status_code == 503
    assert not (tmp_path / twofactor.KEY_FILE).exists()
    proof = login | {"otp": codes[0].lower()}
    assert (await client.post(LOGIN, json=proof)).status_code == 200
    assert (await client.post(LOGIN, json=proof)).status_code == 401
    before = httpx.Cookies(client.cookies)
    disable = {"current_password": password, "otp": codes[1]}
    assert (await client.post(DISABLE, json=disable)).status_code == 200
    assert not (await client.post("/session/start")).json()["user"]["has_2fa"]
    client.cookies = before
    assert (await client.post("/session/start")).json()["user"] is None
    assert (await client.post(LOGIN, json=login)).status_code == 200
    with connection(tmp_path / "ledger.db") as db:
        assert not db.execute("SELECT 1 FROM recovery_codes").fetchone()


async def test_activation_after_password_reset_requires_second_factor(
    client: httpx.AsyncClient, owner: dict[str, str], password: str
) -> None:
    save = "/api/v1/save_user"
    staff = {"login": "worker", "name": "Staff", "permissions": []}
    created = (await client.post(save, headers=owner, json=staff)).json()
    activation = {"code": created["activation_code"], "password": password}
    assert (await client.post(ACTIVATE, json=activation)).status_code == 200
    client.headers["X-WorkTask-User"] = str(created["user"]["id"])
    _, codes = await enroll(client, password)
    user = (await client.post("/session/start")).json()["user"]
    reset = staff | {
        "id": user["id"],
        "version": user["version"],
        "reset_password": True,
    }
    result = await client.post(save, headers=owner, json=reset)
    replacement = {
        "code": result.json()["activation_code"],
        "password": secrets.token_urlsafe(24),
    }
    assert (await client.post(ACTIVATE, json=replacement)).status_code == 428
    assert (await client.post("/session/start")).json()["user"] is None
    ok = await client.post(ACTIVATE, json=replacement | {"otp": codes[0]})
    assert ok.status_code == 200 and ok.json()["user"]["has_2fa"]


async def test_issue_token_requires_new_code(
    client: httpx.AsyncClient, password: str
) -> None:
    _, codes = await enroll(client, password)
    payload = {
        "user_id": 1,
        "name": "Test",
        "permissions": ["companies.read"],
        "current_password": password,
        "days": 7,
    }
    assert (await client.post(ISSUE, json=payload)).status_code == 428
    with_code = payload | {"otp": codes[0]}
    assert (await client.post(ISSUE, json=with_code)).status_code == 200
    assert (await client.post(ISSUE, json=with_code)).status_code == 401
