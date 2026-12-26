"""Payer accounts and browser sessions independent of CRM staff credentials."""

import json
import re
import secrets
import sqlite3
from datetime import date
from pathlib import Path
from typing import Annotated, Any, Self

from fastapi import FastAPI, Request, Response
from pydantic import ConfigDict, Field, SecretStr, StrictBool, model_validator

from . import auth
from . import models as m
from .audit import log_event
from .db import Problem, connection
from .results import Output, Page

LoginName = Annotated[str, Field(pattern=r"^[a-zA-Z0-9._@-]{3,80}$")]
PERMANENT = 253402300799  # The account grant lives until revoked, sessions do not.


class Accounts(m.Input):
    company_id: m.Id | None = None
    limit: int = Field(strict=True, ge=1, le=100, default=20)
    offset: int = Field(strict=True, ge=0, le=10_000_000, default=0)


class SaveAccount(m.Save):
    model_config = ConfigDict(str_strip_whitespace=False, hide_input_in_errors=True)
    request_id: None = None
    company_id: m.Id
    login: LoginName
    password: SecretStr | None = Field(
        default=None,
        min_length=12,
        max_length=256,
        repr=False,
        description="Required for new accounts. Omit to retain the current password.",
    )
    active: StrictBool = True
    allow_details: StrictBool = True
    allow_statements: StrictBool = False
    client_ids: list[m.Id] = Field(default_factory=list, max_length=1000)

    @model_validator(mode="after")
    def require_password(self) -> Self:
        if self.id is None and self.password is None:
            raise ValueError("Укажите пароль для новой учётной записи")
        return self


class Account(Output):
    id: int
    company_id: int
    company: str
    login: str
    active: bool
    allow_details: bool
    allow_statements: bool
    client_ids: list[int]
    version: int


class Login(m.Input):
    model_config = ConfigDict(str_strip_whitespace=False, hide_input_in_errors=True)
    login: LoginName
    password: SecretStr = Field(min_length=1, max_length=256, repr=False)


class Change(m.Input):
    model_config = ConfigDict(str_strip_whitespace=False, hide_input_in_errors=True)
    current_password: SecretStr = Field(min_length=1, max_length=256, repr=False)
    password: SecretStr = Field(min_length=12, max_length=256, repr=False)


# Only the admin list includes temporarily disabled accounts. The original
# grant remains subject to the same issuer and archive policy as bearer links.
SOURCE = """
    FROM portal_accounts a JOIN portal_links l ON l.id=a.id
    JOIN companies c ON c.id=l.company_id JOIN users u ON u.id=l.issued_by
"""
AVAILABLE = """
    WHERE l.role='payer' AND l.revoked IS NULL AND l.expires>unixepoch()
    AND c.archived=0 AND u.active=1 AND u.admin=1
"""
ACCOUNT = """
    SELECT a.id,a.login,a.active,a.version,l.company_id,c.name company,
        l.allow_details,l.allow_statements,
        (SELECT json_group_array(p.client_id) FROM portal_clients p
         JOIN companies b ON b.id=p.client_id
         WHERE p.account_id=a.id AND b.archived=0) client_ids
"""


def _account(row: sqlite3.Row) -> Account:
    return Account.model_validate(
        dict(row) | {"client_ids": json.loads(row["client_ids"])}
    )


def list_portal_accounts(
    db: sqlite3.Connection, data: Accounts, today: date, *, actor: auth.Principal
) -> Page[Account]:
    """Admin only. List payer accounts, including disabled accounts. Permanently revoked grants are excluded. No credentials are returned."""
    source = SOURCE + AVAILABLE
    if data.company_id is not None:
        source += " AND l.company_id=:company_id"
    params = data.model_dump()
    rows = db.execute(
        ACCOUNT + source + " ORDER BY a.id DESC LIMIT :limit OFFSET :offset", params
    )
    return Page[Account](
        total=db.execute("SELECT count(*)" + source, params).fetchone()[0],
        offset=data.offset,
        limit=data.limit,
        items=[_account(row) for row in rows],
    )


def save_portal_account(
    db: sqlite3.Connection, data: SaveAccount, today: date, *, actor: auth.Principal
) -> Account:
    """Admin only. Create a payer login with a password or edit with id and version. Supply the full scope. The payer is always allowed in addition to client_ids. Every change signs out all devices. Never send request_id or share credentials without approval."""
    if data.id is not None:
        row = db.execute(
            "SELECT a.version,l.company_id" + SOURCE + AVAILABLE + " AND a.id=?",
            (data.id,),
        ).fetchone()
        if not row:
            raise Problem("Запись не найдена", 404)
        if row["version"] != data.version:
            raise Problem("Данные изменились. Обновите страницу и повторите действие")
        if row["company_id"] != data.company_id:
            raise Problem("Нельзя изменить компанию учётной записи", 422)
    clients = sorted(set(data.client_ids) - {data.company_id})
    found = db.execute(
        """SELECT count(*) FROM companies WHERE archived=0
           AND id IN (SELECT value FROM json_each(?))""",
        (json.dumps([data.company_id, *clients]),),
    ).fetchone()[0]
    if found != len(clients) + 1:
        raise Problem("Компания не найдена", 404)
    if db.execute(
        "SELECT 1 FROM portal_accounts WHERE login=? AND id<>?",
        (data.login, data.id or 0),
    ).fetchone():
        raise Problem("Логин уже занят")

    encoded = auth.hash_password(data.password) if data.password is not None else None
    if data.id is None:
        account_id = db.execute(
            """INSERT INTO portal_links(company_id,role,allow_statements,allow_details,
               digest,issued_by,issued,expires) VALUES(?,'payer',?,?,?,?,unixepoch(),?)""",
            (
                data.company_id,
                data.allow_statements,
                data.allow_details,
                auth.digest(secrets.token_urlsafe(32)),
                actor.user.id,
                PERMANENT,
            ),
        ).lastrowid
        assert account_id is not None
        db.execute(
            "INSERT INTO portal_accounts(id,login,password_hash,active) VALUES(?,?,?,?)",
            (account_id, data.login, encoded, data.active),
        )
    else:
        account_id = data.id
        db.execute(
            """UPDATE portal_accounts SET login=?,password_hash=coalesce(?,password_hash),
               active=?,version=version+1 WHERE id=?""",
            (data.login, encoded, data.active, account_id),
        )
        db.execute(
            "UPDATE portal_links SET allow_details=?,allow_statements=? WHERE id=?",
            (data.allow_details, data.allow_statements, account_id),
        )
        db.execute("DELETE FROM portal_clients WHERE account_id=?", (account_id,))
    db.executemany(
        "INSERT INTO portal_clients(account_id,client_id) VALUES(?,?)",
        ((account_id, client) for client in clients),
    )
    return _account(
        db.execute(
            ACCOUNT + SOURCE + AVAILABLE + " AND a.id=?", (account_id,)
        ).fetchone()
    )


def allowed_clients(db: sqlite3.Connection, grant: sqlite3.Row) -> list[dict[str, Any]]:
    """Recipient choices for an authorized account, with the payer first."""
    if not grant["account_id"]:
        return []
    rows = db.execute(
        """SELECT id,name FROM companies WHERE archived=0 AND (id=? OR id IN
           (SELECT client_id FROM portal_clients WHERE account_id=?))
           ORDER BY id<>?,fold(name),id""",
        (grant["company_id"], grant["account_id"], grant["company_id"]),
    )
    return [dict(row) for row in rows]


def _cookie(request: Request) -> str:
    return "__Secure-portal_sid" if request.state.secure else "portal_sid"


def _digest(request: Request) -> str | None:
    token = request.cookies.get(_cookie(request), "")
    return auth.digest(token) if re.fullmatch(r"[A-Za-z0-9_-]{43}", token) else None


def session_grant(db: sqlite3.Connection, request: Request) -> sqlite3.Row | None:
    """Recheck the entire payer grant on each request in the caller's transaction."""
    if request.headers.get("authorization") != "Portal session":
        return None
    digest = _digest(request)
    if not digest:
        return None
    grant = db.execute(
        """SELECT l.id,l.role,l.allow_statements,l.allow_details,l.company_id,
               c.name company,s.expires,a.id account_id,a.login"""
        + SOURCE
        + " JOIN portal_sessions s ON s.account_id=a.id "
        + AVAILABLE
        + " AND a.active=1 AND s.digest=? AND s.expires>unixepoch()",
        (digest,),
    ).fetchone()
    # A different tab may have signed in as another payer in this browser.
    expected = request.headers.get("x-portal-account")
    if grant and expected is not None and expected != str(grant["account_id"]):
        raise Problem("Войдите снова", 401)
    return grant


def _signed_in(db: sqlite3.Connection, request: Request) -> sqlite3.Row:
    grant = session_grant(db, request)
    if not grant:
        raise Problem("Войдите снова", 401)
    return grant


def _clear(request: Request, response: Response) -> dict[str, bool]:
    response.delete_cookie(
        _cookie(request),
        path="/portal",
        httponly=True,
        secure=request.state.secure,
        samesite="strict",
    )
    return {"ok": True}


def mount(app: FastAPI, path: Path) -> None:
    dummy = auth.hash_password(SecretStr(secrets.token_urlsafe(32)))

    @app.post("/portal/login", include_in_schema=False)
    def login(request: Request, response: Response, data: Login) -> dict[str, bool]:
        # Guard checks Origin, Sec-Fetch-Site and JSON before handling credentials.
        with connection(path) as db:
            row = db.execute(
                "SELECT a.id,a.version,a.password_hash"
                + SOURCE
                + AVAILABLE
                + " AND a.active=1 AND a.login=?",
                (data.login,),
            ).fetchone()
            if (
                not auth.verify(data.password, row["password_hash"] if row else dummy)
                or not row
            ):
                raise Problem("Неверный логин или пароль", 401)
            # Don't hold the write lock during Argon2. Recheck in case the
            # password, scope, or issuer changed during verification.
            db.execute("BEGIN IMMEDIATE")
            if not db.execute(
                "SELECT 1"
                + SOURCE
                + AVAILABLE
                + " AND a.active=1 AND a.id=? AND a.version=?",
                (row["id"], row["version"]),
            ).fetchone():
                raise Problem("Данные изменились. Попробуйте снова")
            db.execute(
                "DELETE FROM portal_sessions WHERE digest=? OR expires<=unixepoch()",
                (_digest(request),),
            )
            token = secrets.token_urlsafe(32)
            db.execute(
                "INSERT INTO portal_sessions(digest,account_id,expires) VALUES(?,?,unixepoch()+?)",
                (auth.digest(token), row["id"], auth.SESSION_TTL),
            )
            log_event(db, "portal_login", None, source="portal", entity_id=row["id"])
        response.set_cookie(
            _cookie(request),
            token,
            path="/portal",
            max_age=auth.SESSION_TTL,
            httponly=True,
            secure=request.state.secure,
            samesite="strict",
        )
        return {"ok": True}

    @app.post("/portal/logout", include_in_schema=False)
    def logout(request: Request, response: Response, data: m.Input) -> dict[str, bool]:
        with connection(path) as db:
            _signed_in(db, request)
            db.execute("BEGIN IMMEDIATE")
            grant = _signed_in(db, request)
            db.execute(
                "DELETE FROM portal_sessions WHERE digest=?", (_digest(request),)
            )
            log_event(db, "portal_logout", None, source="portal", entity_id=grant["id"])
        return _clear(request, response)

    @app.post("/portal/password", include_in_schema=False)
    def password(request: Request, response: Response, data: Change) -> dict[str, bool]:
        with connection(path) as db:
            grant = _signed_in(db, request)
            current = db.execute(
                "SELECT password_hash FROM portal_accounts WHERE id=?", (grant["id"],)
            ).fetchone()[0]
            if not auth.verify(data.current_password, current):
                raise Problem("Проверьте текущий пароль", 403)
            encoded = auth.hash_password(data.password)
            db.execute("BEGIN IMMEDIATE")
            # Every account update invalidates all sessions, including this one.
            grant = _signed_in(db, request)
            db.execute(
                "UPDATE portal_accounts SET password_hash=?,version=version+1 WHERE id=?",
                (encoded, grant["id"]),
            )
            log_event(
                db, "portal_password", None, source="portal", entity_id=grant["id"]
            )
        return _clear(request, response)


OPERATIONS = (list_portal_accounts, save_portal_account)
RULES = {"list_portal_accounts": "admin", "save_portal_account": "admin"}
RESPONSES: dict[type[m.Input], type[Output]] = {
    Accounts: Page[Account],
    SaveAccount: Account,
}
CATALOG: dict[str, tuple[str, str, dict[str, Any]]] = {
    "list_portal_accounts": (
        "Кабинеты",
        "Учётные записи плательщика",
        {"company_id": 1},
    ),
    "save_portal_account": (
        "Кабинеты",
        "Создать или изменить учётную запись плательщика",
        {"id": 1, "version": 1, "company_id": 1, "login": "payer", "client_ids": [2]},
    ),
}
