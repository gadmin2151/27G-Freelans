"""Browser-only TOTP enrollment, verification and single-use recovery."""

import os
import re
import secrets
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from time import time

import pyotp
import qrcode
from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, ConfigDict, Field, SecretStr
from pyotp.exceptions import OTPVerificationError

from . import auth
from .db import Problem, connection

router = APIRouter(prefix="/session/2fa", include_in_schema=False)
ENROLLMENT_TTL = 600
KEY_FILE = "worktask.totp.key"
BAD_CODE = "Код неверен или уже использован. Введите новый код."


class Reauth(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    current_password: SecretStr = Field(min_length=1, max_length=256)


class Proof(Reauth):
    otp: SecretStr = Field(min_length=1, max_length=64)


class Enable(Proof):
    challenge: SecretStr = Field(min_length=1, max_length=1024)


def set_session_cookie(request: Request, response: Response, sid: str) -> None:
    response.set_cookie(
        request.state.cookie,
        sid,
        max_age=auth.SESSION_TTL,
        httponly=True,
        samesite="strict",
        secure=request.state.secure,
    )


def cipher(path: Path, *, create: bool = False) -> Fernet:
    """A missing key is never replaced while any enrolled accounts exist."""
    key = path.with_name(KEY_FILE)
    try:
        if create and not key.exists():
            fd = os.open(key, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "wb") as dest:
                dest.write(Fernet.generate_key())
                dest.flush()
                os.fsync(fd)
        return Fernet(key.read_bytes())
    except (OSError, ValueError) as exc:
        raise Problem(
            "Ключ 2FA недоступен. Восстановите ключ или используйте резервный код.",
            503,
        ) from exc


def counter(secret: str, code: str) -> int:
    if re.fullmatch("[0-9]{6}", code):
        try:
            return pyotp.TOTP(secret).verify_and_get_timecode(
                code, for_time=time(), valid_window=1
            )
        except OTPVerificationError as exc:
            raise Problem(BAD_CODE, 401) from exc
    raise Problem(BAD_CODE, 401)


def verify_code(
    db: sqlite3.Connection, path: Path, ident: int, otp: SecretStr | None
) -> None:
    """Consume the matching factor in the transaction authorizing the action."""
    row = db.execute("SELECT secret FROM totp WHERE user_id=?", (ident,)).fetchone()
    if not row:
        return
    code = otp.get_secret_value().strip().replace(" ", "") if otp else ""
    if not code:
        raise Problem("Введите код из приложения или резервный код", 428)
    recovery = code.replace("-", "").upper()
    if re.fullmatch("[A-F0-9]{20}", recovery):
        if db.execute(
            "DELETE FROM recovery_codes WHERE user_id=? AND digest=?",
            (ident, auth.digest(recovery)),
        ).rowcount:
            return
        raise Problem(BAD_CODE, 401)
    try:
        saved = cipher(path).decrypt(row["secret"]).decode()
    except InvalidToken as exc:
        raise Problem("Проверьте ключ 2FA или используйте резервный код.", 503) from exc
    owner, _, seed = saved.partition(":")
    if owner != str(ident):
        raise Problem("Ошибка данных 2FA. Используйте резервный код.", 503)
    matched = counter(seed, code)
    if not db.execute(
        "UPDATE totp SET last_counter=? WHERE user_id=? AND last_counter<?",
        (matched, ident, matched),
    ).rowcount:
        raise Problem(BAD_CODE, 401)


@contextmanager
def authorized(
    request: Request, data: Reauth, *, expected_2fa: bool | None = None
) -> Iterator[tuple[sqlite3.Connection, auth.Principal]]:
    actor: auth.Principal = request.state.actor
    if not actor.session:
        raise Problem("Требуется вход через браузер", 403)
    with connection(request.state.database) as db:
        row = db.execute(
            "SELECT password_hash FROM users WHERE id=? AND version=? AND active=1",
            (actor.user.id, actor.user.version),
        ).fetchone()
        if not row or not row[0] or not auth.verify(data.current_password, row[0]):
            raise Problem("Проверьте текущий пароль", 401)
        db.execute("BEGIN IMMEDIATE")
        if not db.execute(
            """SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id
               WHERE s.digest=? AND s.expires>? AND u.id=? AND u.active=1 AND u.version=?""",
            (actor.session, int(time()), actor.user.id, actor.user.version),
        ).fetchone():
            raise Problem("Сеанс завершён. Войдите снова", 401)
        if expected_2fa is not None and actor.user.has_2fa != expected_2fa:
            raise Problem("Состояние 2FA изменилось. Обновите страницу")
        yield db, actor


def rotate(
    db: sqlite3.Connection, ident: int, request: Request, response: Response
) -> None:
    db.execute("UPDATE users SET version=version+1 WHERE id=?", (ident,))
    db.execute("DELETE FROM sessions WHERE user_id=?", (ident,))
    set_session_cookie(request, response, auth.create_session(db, ident))


def binding(actor: auth.Principal) -> str:
    return f"enroll:{actor.user.id}:{actor.user.version}:{actor.session}:"


@router.post("/start")
def start(request: Request, data: Reauth) -> dict[str, str | int]:
    with authorized(request, data, expected_2fa=False) as (db, actor):
        key = cipher(
            request.state.database,
            create=not db.execute("SELECT 1 FROM totp LIMIT 1").fetchone(),
        )
        seed = pyotp.random_base32()
        challenge = key.encrypt((binding(actor) + seed).encode()).decode()
    # Render the modules locally. No external image URL or injected SVG markup.
    uri = pyotp.TOTP(seed).provisioning_uri(
        name=actor.user.login, issuer_name="27G Freelance"
    )
    qr = qrcode.QRCode()
    qr.add_data(uri)
    matrix = qr.get_matrix()
    rectangles = "".join(
        f"M{x} {y}h1v1h-1z"
        for y, line in enumerate(matrix)
        for x, dark in enumerate(line)
        if dark
    )
    return {
        "secret": seed,
        "challenge": challenge,
        "size": len(matrix),
        "path": rectangles,
    }


@router.post("/enable")
def enable(request: Request, response: Response, data: Enable) -> dict[str, list[str]]:
    with authorized(request, data, expected_2fa=False) as (db, actor):
        key = cipher(request.state.database)
        try:
            raw = key.decrypt(
                data.challenge.get_secret_value().encode(), ttl=ENROLLMENT_TTL
            ).decode()
        except InvalidToken as exc:
            raise Problem("Срок настройки истёк. Начните заново", 409) from exc
        prefix = binding(actor)
        if not raw.startswith(prefix):
            raise Problem("Настройка начата в другом сеансе. Начните заново", 409)
        seed = raw.removeprefix(prefix)
        matched = counter(seed, data.otp.get_secret_value().strip().replace(" ", ""))
        ident = actor.user.id
        db.execute(
            "INSERT INTO totp(user_id,secret,last_counter) VALUES (?,?,?)",
            (ident, key.encrypt(f"{ident}:{seed}".encode()), matched),
        )
        codes = [secrets.token_hex(10).upper() for _ in range(10)]
        db.executemany(
            "INSERT INTO recovery_codes(user_id,digest) VALUES (?,?)",
            ((ident, auth.digest(c)) for c in codes),
        )
        auth.log_event(db, "enable_2fa", ident)
        rotate(db, ident, request, response)
    return {"codes": ["-".join(re.findall(".{5}", c)) for c in codes]}


@router.post("/disable")
def disable(request: Request, response: Response, data: Proof) -> dict[str, bool]:
    with authorized(request, data, expected_2fa=True) as (db, actor):
        ident = actor.user.id
        verify_code(db, request.state.database, ident, data.otp)
        db.execute("DELETE FROM totp WHERE user_id=?", (ident,))
        auth.log_event(db, "disable_2fa", ident)
        rotate(db, ident, request, response)
    return {"has_2fa": False}
