"""Named, expiring integration credentials. Issuance is separate from the tool API."""

import json
import secrets
from time import time
from typing import Literal

from fastapi import APIRouter, Request
from pydantic import Field, SecretStr

from . import auth, models, twofactor
from .db import Problem, connection
from .results import Output, Page

router = APIRouter(prefix="/session/tokens", include_in_schema=False)
Channel = Literal["api", "mcp", "both"]


class Issue(twofactor.Reauth):
    otp: SecretStr | None = Field(None, max_length=64)
    name: str = Field(min_length=1, max_length=80)
    user_id: models.Id
    days: int = Field(strict=True, ge=1, le=365)
    channel: Channel = "mcp"
    permissions: list[models.Permission] = Field(min_length=1, max_length=len(auth.ALL))


class Key(Output):
    id: int
    name: str
    login: str
    suffix: str
    channel: Channel
    permissions: list[models.Permission]
    created: int
    expires: int
    last_used: int | None
    revoked: int | None


@router.post("/issue")
def issue(request: Request, data: Issue) -> dict[str, str]:
    actor: auth.Principal = request.state.actor
    if not actor.user.admin or (data.user_id == 1 and actor.user.id != 1):
        raise Problem("Выпуск доступен администратору для себя или сотрудников", 403)
    name = data.name.strip()
    if not name or not name.isprintable():
        raise Problem("Укажите название подключения", 422)
    scopes = sorted(set(data.permissions))
    if any(auth.REQUIRES[p] not in scopes for p in scopes if p in auth.REQUIRES):
        raise Problem("Добавьте зависимые права доступа", 422)
    with twofactor.authorized(request, data) as (db, actor):
        user = auth.account(db, data.user_id)
        if not user.active or not set(scopes).issubset(user.permissions):
            raise Problem("Проверьте пользователя и его права", 403)
        twofactor.verify_code(db, request.state.database, actor.user.id, data.otp)
        token = "wt4." + secrets.token_urlsafe(32)
        now = int(time())
        issued = db.execute(
            """INSERT INTO access_tokens(user_id,issued_by,name,digest,suffix,channel,
                  permissions,created,expires) VALUES (?,?,?,?,?,?,?,?,?)""",
            (
                user.id,
                actor.user.id,
                name,
                auth.digest(token),
                token[-6:],
                data.channel,
                json.dumps(scopes),
                now,
                now + data.days * 86400,
            ),
        )
        auth.log_event(db, "issue_token", actor.user.id, entity_id=issued.lastrowid)
    return {"token": token}


@router.post("/list")
def keys(request: Request, data: models.Page) -> Page[Key]:
    actor: auth.Principal = request.state.actor
    source = """ FROM access_tokens t JOIN users u ON u.id=t.user_id
              WHERE (t.user_id=? OR (? AND t.user_id<>1))
              AND instr(fold(t.name || ' ' || u.login),fold(?))"""
    params = (actor.user.id, actor.user.admin, data.search)
    with connection(request.state.database) as db:
        db.execute("BEGIN")
        total = db.execute("SELECT count(*)" + source, params).fetchone()[0]
        rows = db.execute(
            """SELECT t.id,t.name,u.login,t.suffix,t.channel,t.permissions,t.created,
                t.expires,t.last_used,t.revoked"""
            + source
            + " ORDER BY t.id DESC LIMIT ? OFFSET ?",
            (*params, data.limit, data.offset),
        )
        items = [
            Key.model_validate(dict(r) | {"permissions": json.loads(r["permissions"])})
            for r in rows
        ]
    return Page[Key](items=items, limit=data.limit, offset=data.offset, total=total)


@router.post("/revoke")
def revoke(request: Request, data: models.Detail) -> dict[str, bool]:
    actor: auth.Principal = request.state.actor
    with connection(request.state.database) as db:
        db.execute("BEGIN IMMEDIATE")
        changed = db.execute(
            """UPDATE access_tokens SET revoked=? WHERE id=? AND revoked IS NULL
               AND (user_id=? OR (? AND user_id<>1))
               AND EXISTS(SELECT 1 FROM sessions WHERE user_id=? AND digest=? AND expires>?)""",
            (
                int(time()),
                data.id,
                actor.user.id,
                actor.user.admin,
                actor.user.id,
                actor.session,
                int(time()),
            ),
        )
        if not changed.rowcount:
            raise Problem("Токен недоступен или уже отозван", 404)
        auth.log_event(db, "revoke_token", actor.user.id, entity_id=data.id)
    return {"revoked": True}
