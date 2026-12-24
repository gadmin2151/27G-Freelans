"""Access rules and credential lifecycle for the shared 27G ledger."""

import hashlib
import json
import os
import secrets
import sqlite3
from dataclasses import dataclass, field
from pathlib import Path
from threading import BoundedSemaphore
from time import time
from typing import Any, get_args

from cryptography.exceptions import InvalidKey
from cryptography.hazmat.primitives.kdf.argon2 import Argon2id
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from . import models as m
from .audit import log_event
from .db import Problem, connection
from .results import User

SESSION_TTL = 12 * 3600
ACTIVATION_TTL = 24 * 3600
ALL = tuple(get_args(m.Permission))
RULES = {
    "get_settings": "authenticated",
    "save_settings": "admin",
    "list_companies": "companies.read",
    "save_company": "companies.write",
    "list_works": "works.read",
    "get_work": "works.read",
    "save_work": "works.write",
    "cancel_work": "works.write",
    "list_subscriptions": "subscriptions.read",
    "save_subscription": "subscriptions.write",
    "list_payments": "payments.read",
    "record_payment": "payments.write",
    "settle_works": "payments.write",
    "reverse_payment": "payments.reverse",
    "report": "reports.read",
    "export_csv": "reports.export",
    "list_users": "admin",
    "save_user": "admin",
    "set_user_token": "admin",
}
# Package tools need a second grant, including when advertised by MCP.
ADDITIONAL_RULES = {
    "list_time_packs": "subscriptions.read",
    "save_time_pack": "subscriptions.write",
    "list_pack_entries": "subscriptions.read",
    "record_pack_time": "subscriptions.read",
    "bill_pack_time": "subscriptions.read",
}
REQUIRES = {
    "companies.write": "companies.read",
    "works.read": "companies.read",
    "works.write": "works.read",
    "attachments.read": "works.read",
    "attachments.write": "attachments.read",
    "subscriptions.read": "companies.read",
    "subscriptions.write": "subscriptions.read",
    "payments.read": "works.read",
    "payments.write": "payments.read",
    "payments.reverse": "payments.read",
    "reports.read": "works.read",
    "reports.export": "reports.read",
}
PUBLIC = """id,login,name,admin,active,permissions,version,password_hash IS NOT NULL AS has_password,
        EXISTS(SELECT 1 FROM totp WHERE user_id=users.id) AS has_2fa,
        token_hash IS NOT NULL AS has_token"""
HASH_SLOTS = BoundedSemaphore(2)


class Credentials(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    password: SecretStr = Field(min_length=12, max_length=256)
    otp: SecretStr | None = Field(default=None, max_length=64)


class Login(Credentials):
    login: str = Field(min_length=1, max_length=40)
    password: SecretStr = Field(min_length=1, max_length=256)


class Change(Credentials):
    current_password: SecretStr = Field(min_length=1, max_length=256)


class Activation(Credentials):
    code: SecretStr = Field(min_length=20, max_length=128)


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def hash_password(password: SecretStr) -> str:
    value = password.get_secret_value()
    if len(value.strip()) < 12:
        raise Problem("Введите минимум 12 символов без крайних пробелов", 422)
    with HASH_SLOTS:
        return Argon2id(
            salt=secrets.token_bytes(16),
            length=32,
            iterations=3,
            lanes=1,
            memory_cost=32768,
        ).derive_phc_encoded(value.encode())


def verify(password: SecretStr, encoded: str) -> bool:
    try:
        with HASH_SLOTS:
            Argon2id.verify_phc_encoded(password.get_secret_value().encode(), encoded)
        return True
    except InvalidKey:
        return False


def public(row: sqlite3.Row) -> User:
    return User.model_validate(
        dict(row)
        | {
            "permissions": ALL if row["admin"] else json.loads(row["permissions"]),
            "has_token": bool(os.getenv("WORKTASK_TOKEN_SHA256"))
            if row["id"] == 1
            else row["has_token"],
        }
    )


def account(db: sqlite3.Connection, ident: int) -> User:
    row = db.execute(f"SELECT {PUBLIC} FROM users WHERE id=?", (ident,)).fetchone()
    if not row:
        raise Problem("Пользователь не найден", 404)
    return public(row)


@dataclass(frozen=True)
class Principal:
    user: User
    session: str | None = field(default=None, repr=False)
    token: str | None = field(default=None, repr=False)
    key_id: int | None = None
    scopes: frozenset[str] = frozenset()
    channel: str = "api"

    def can(self, name: str) -> bool:
        if RULES.get(name) == "authenticated":
            return True
        if name not in RULES:
            return False
        required = {RULES[name]}
        if name in ADDITIONAL_RULES:
            required.add(ADDITIONAL_RULES[name])
        if self.key_id is not None and not required.issubset(self.scopes):
            return False
        return self.user.admin or required.issubset(self.user.permissions)

    def check(self, db: sqlite3.Connection, name: str) -> None:
        # Recheck inside the transaction, including writes queued during revocation.
        if not self.can(name):
            raise Problem("Недостаточно прав", 403)
        row = db.execute(
            """SELECT 1 FROM users WHERE id=? AND version=? AND active=1
           AND (? IS NULL OR token_hash=?)
           AND (? IS NULL OR EXISTS(SELECT 1 FROM access_tokens
                WHERE id=? AND user_id=users.id AND expires>? AND revoked IS NULL))
           AND (? IS NULL OR EXISTS(SELECT 1 FROM sessions WHERE digest=? AND user_id=users.id AND expires>?))""",
            (
                self.user.id,
                self.user.version,
                self.token,
                self.token,
                self.key_id,
                self.key_id,
                int(time()),
                self.session,
                self.session,
                int(time()),
            ),
        ).fetchone()
        if not row:
            raise Problem("Доступ изменён. Войдите снова", 401)


def authenticate(
    path: Path, master: str | None, auth: str, sid: str, *, channel: str = "api"
) -> Principal | None:
    if not (auth or sid):
        return None
    with connection(path) as db:
        if auth:
            scheme, _, secret = auth.partition(" ")
            if scheme.lower() != "bearer" or not secret:
                return None
            hashed = digest(secret)
            if master and secrets.compare_digest(hashed, master):
                return Principal(account(db, 1), channel=channel)
            if secret.startswith("wt4."):
                now = int(time())
                key = db.execute(
                    """SELECT id,user_id,permissions,last_used FROM access_tokens
                       WHERE digest=? AND channel IN (?, 'both') AND expires>? AND revoked IS NULL""",
                    (hashed, channel, now),
                ).fetchone()
                if key is None:
                    return None
                user = account(db, key["user_id"])
                if not user.active:
                    return None
                if not key["last_used"] or key["last_used"] < now - 60:
                    db.execute(
                        "UPDATE access_tokens SET last_used=? WHERE id=? AND revoked IS NULL",
                        (now, key["id"]),
                    )
                return Principal(
                    user,
                    key_id=key["id"],
                    channel=channel,
                    scopes=frozenset(json.loads(key["permissions"])),
                )
            row = db.execute(
                f"SELECT {PUBLIC} FROM users WHERE token_hash=? AND active=1", (hashed,)
            ).fetchone()
            return (
                Principal(public(row), token=hashed, channel=channel) if row else None
            )
        hashed = digest(sid)
        row = db.execute(
            f"SELECT {PUBLIC} FROM users WHERE active=1 AND id=(SELECT user_id FROM sessions WHERE digest=? AND expires>?)",
            (hashed, int(time())),
        ).fetchone()
        return Principal(public(row), session=hashed) if row else None


def needs_setup(path: Path) -> bool:
    with connection(path) as db:
        return not account(db, 1).has_password


def end_session(path: Path, sid: str) -> None:
    with connection(path) as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute(
            "DELETE FROM sessions WHERE digest=? RETURNING user_id", (digest(sid),)
        ).fetchone()
        if row:
            log_event(db, "logout", row["user_id"])


def sign_in(
    path: Path,
    credentials: Credentials,
    sid: str,
    dummy: str,
    actor: Principal | None = None,
) -> tuple[User, str]:
    from .twofactor import verify_code

    password_hash = None
    with connection(path) as db:
        if isinstance(credentials, Login | Change):
            changing = isinstance(credentials, Change)
            if isinstance(credentials, Change):
                if actor is None or not actor.session:
                    raise Problem("Войдите снова", 401)
                login = actor.user.login
                password = credentials.current_password
            else:
                login = credentials.login.strip()
                password = credentials.password
            row = db.execute(
                "SELECT id,version,password_hash FROM users WHERE active=1 AND login=?",
                (login,),
            ).fetchone()
            valid = verify(
                password,
                row["password_hash"] if row and row["password_hash"] else dummy,
            )
            if not valid or not row or not row["password_hash"]:
                raise Problem("Неверный логин или пароль", 401)
            ident = row["id"]
            if changing:
                password_hash = hash_password(credentials.password)
            db.execute("BEGIN IMMEDIATE")
            if account(db, ident).version != row["version"]:
                raise Problem("Данные изменились. Попробуйте снова")
            if (
                changing
                and not db.execute(
                    "SELECT 1 FROM sessions WHERE digest=? AND user_id=? AND expires>?",
                    (digest(sid), ident, int(time())),
                ).fetchone()
            ):
                raise Problem("Сессия завершена", 401)
        elif isinstance(credentials, Activation):
            code = digest(credentials.code.get_secret_value().strip())
            password_hash = hash_password(credentials.password)
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT id FROM users WHERE active=1 AND activation_hash=? AND activation_expires>?",
                (code, int(time())),
            ).fetchone()
            if not row:
                raise Problem("Код неверен или истёк", 401)
            ident = row["id"]
        else:
            if (
                not actor
                or actor.user.id != 1
                or actor.session
                or actor.key_id is not None
            ):
                raise Problem("Для настройки нужен ключ владельца", 401)
            password_hash = hash_password(credentials.password)
            db.execute("BEGIN IMMEDIATE")
            ident = 1
            if account(db, 1).has_password:
                raise Problem("Пароль администратора уже установлен")
        # Also challenge reactivation following an administrator password reset.
        verify_code(db, path, ident, credentials.otp)
        if password_hash:
            db.execute("DELETE FROM sessions WHERE user_id=?", (ident,))
            db.execute(
                """UPDATE users SET password_hash=?,activation_hash=NULL,activation_expires=NULL,
                       version=version+1 WHERE id=?""",
                (password_hash, ident),
            )
        event = (
            "change_password"
            if isinstance(credentials, Change)
            else "login"
            if isinstance(credentials, Login)
            else "activate_account"
        )
        log_event(db, event, ident)
        return account(db, ident), create_session(db, ident, sid)


def create_session(db: sqlite3.Connection, ident: int, sid: str = "") -> str:
    now = int(time())
    db.execute("DELETE FROM sessions WHERE expires<=? OR digest=?", (now, digest(sid)))
    fresh = secrets.token_urlsafe(32)
    db.execute(
        "INSERT INTO sessions VALUES (?,?,?)",
        (digest(fresh), ident, now + SESSION_TTL),
    )
    return fresh


def list_users(
    db: sqlite3.Connection, data: m.Users, actor: Principal
) -> dict[str, Any]:
    """Administrators only. List accounts, API access status and permissions, without credentials."""
    where = " FROM users WHERE instr(fold(login||' '||name),fold(?))"
    total = db.execute("SELECT count(*)" + where, (data.search,)).fetchone()[0]
    items = db.execute(
        f"SELECT {PUBLIC}" + where + " ORDER BY id LIMIT ? OFFSET ?",
        (data.search, data.limit, data.offset),
    )
    return {
        "items": [public(row) for row in items],
        "total": total,
        "offset": data.offset,
        "limit": data.limit,
    }


def target(
    db: sqlite3.Connection, actor: Principal, ident: int, version: int | None
) -> User:
    user = account(db, ident)
    if user.id in (1, actor.user.id):
        raise Problem(
            "Нельзя изменить права владельца или собственную учётную запись", 403
        )
    if user.version != version:
        raise Problem("Пользователь изменён. Обновите список")
    return user


def issue_activation(db: sqlite3.Connection, ident: int) -> str:
    """Issue a single-use code inside the caller's write transaction."""
    code = secrets.token_urlsafe(24)
    db.execute(
        "UPDATE users SET activation_hash=?,activation_expires=? WHERE id=?",
        (digest(code), int(time()) + ACTIVATION_TTL, ident),
    )
    return code


def save_user(
    db: sqlite3.Connection, data: m.UserSave, actor: Principal
) -> dict[str, Any]:
    """Administrators only. Create, edit or deactivate an account. Creation or reset returns a sensitive one-time activation code valid for 24h. Reset revokes personal tokens and sessions."""
    if data.id:
        target(db, actor, data.id, data.version)
    rights = sorted(set(data.permissions)) if not data.admin else []
    for right in rights:
        required = REQUIRES.get(right)
        if required and required not in rights:
            raise Problem(f"Для {right} нужно право {required}", 422)
    login = data.login.lower()
    if db.execute(
        "SELECT 1 FROM users WHERE login=? AND id<>?", (login, data.id or 0)
    ).fetchone():
        raise Problem("Логин уже занят")
    values = (login, data.name, data.admin, data.active, json.dumps(rights))
    if not data.id:
        ident = db.execute(
            "INSERT INTO users(login,name,admin,active,permissions) VALUES(?,?,?,?,?)",
            values,
        ).lastrowid
        assert ident is not None
    else:
        ident = data.id
        db.execute(
            "UPDATE users SET login=?,name=?,admin=?,active=?,permissions=?,version=version+1 WHERE id=?",
            (*values, ident),
        )
        db.execute("DELETE FROM sessions WHERE user_id=?", (ident,))
    code = None
    if data.reset_password or not data.active:
        db.execute(
            "UPDATE access_tokens SET revoked=? WHERE user_id=? AND revoked IS NULL",
            (int(time()), ident),
        )
        db.execute(
            "UPDATE users SET token_hash=NULL,activation_hash=NULL,activation_expires=NULL WHERE id=?",
            (ident,),
        )
    if data.active and (data.reset_password or not account(db, ident).has_password):
        if data.reset_password:
            db.execute("UPDATE users SET password_hash=NULL WHERE id=?", (ident,))
        code = issue_activation(db, ident)
    return {"user": account(db, ident), "activation_code": code}


def set_user_token(
    db: sqlite3.Connection, data: m.UserToken, actor: Principal
) -> dict[str, Any]:
    """Administrators only. Replace a user's API/MCP token or revoke it. A new secret is returned only once."""
    if actor.session and not data.revoke:
        raise Problem("Создайте именованный токен в разделе API и MCP", 403)
    user = target(db, actor, data.id, data.version)
    if not user.active:
        raise Problem("Пользователь отключён")
    token = None if data.revoke else secrets.token_urlsafe(32)
    db.execute(
        "UPDATE users SET token_hash=?,version=version+1 WHERE id=?",
        (digest(token) if token else None, user.id),
    )
    return {"user": account(db, user.id), "token": token}
