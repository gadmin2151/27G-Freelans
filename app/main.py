import asyncio
import logging
import os
import re
import secrets
from collections import deque
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from pathlib import Path
from time import monotonic

from fastapi import Depends, FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import HTTPBearer
from fastapi.staticfiles import StaticFiles
from pydantic import SecretStr
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.routing import Route
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from . import (
    __version__,
    activation,
    attachments,
    auth,
    docs,
    portal,
    portal_accounts,
    tokens,
    twofactor,
)
from .db import (
    Problem,
    connection,
    database_path,
    initialize,
    preferences,
    tick,
    today_local,
)
from .mcp_api import MCP
from .models import Input
from .results import User, responses
from .service import Result, execute, operations

log = logging.getLogger(__name__)
COOKIE = "worktask_sid"

WEB = Path(__file__).resolve().parent.parent / "web" / "dist"


def configured_host() -> str:
    host = os.environ.get("WORKTASK_PUBLIC_HOST", "").strip().lower()
    if not host:
        return ""
    label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
    if len(host) > 253 or not re.fullmatch(rf"(?:{label}\.)+[a-z]{{2,63}}", host):
        raise RuntimeError(
            "WORKTASK_PUBLIC_HOST must be a DNS name without scheme or port"
        )
    return host


async def clock(path: Path) -> None:
    while True:
        await asyncio.sleep(60)
        try:
            await asyncio.to_thread(tick, path, today_local())
        except Exception:
            log.exception("Scheduled billing failed. Will retry in 60s")


class Guard:
    def __init__(
        self,
        app: ASGIApp,
        digest: str | None,
        private: Path,
        public_host: str,
    ):
        self.app = app
        self.digest = digest
        self.private = private
        self.public_host = public_host

        self.failed: deque[float] = deque(maxlen=32)
        self.portal_failed: deque[float] = deque(maxlen=32)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        req = Request(scope)
        path = scope["path"]
        headers = req.headers

        async def reject(code: int, reason: str) -> None:
            response = JSONResponse(
                {"detail": reason},
                status_code=code,
                headers={"WWW-Authenticate": "Bearer"} if code == 401 else {},
            )
            await response(scope, receive, send)

        host = headers.get("host", "")
        public = bool(self.public_host and host.partition(":")[0] == self.public_host)
        # Only a local TLS terminator can reach the published loopback port.
        if public and (
            host not in (self.public_host, self.public_host + ":443")
            or headers.get("x-forwarded-proto", scope["scheme"]) != "https"
        ):
            return await reject(403, "Требуется HTTPS")
        origin = "https://" + self.public_host if public else "http://" + host
        req.state.secure = public
        req.state.cookie = "__Host-" + COOKIE if public else COOKIE
        if (
            headers.get("origin") not in (None, origin)
            or headers.get("sec-fetch-site") == "cross-site"
            and req.method != "GET"
        ):
            return await reject(403, "Недопустимый источник")
        large = path == "/api/v1/add_attachment" or path.rstrip("/") == "/mcp"
        length = int(headers.get("content-length", "0"))
        if req.method not in ("GET", "HEAD") and (
            headers.get("transfer-encoding")
            or length > (attachments.MAX_BODY if large else 65536)
        ):
            return await reject(413, "Превышен размер запроса")
        now = monotonic()
        mcp = path.rstrip("/") == "/mcp"
        api = path.startswith("/api/")
        setup = path == "/session/setup"
        security = path.startswith(("/session/2fa/", "/session/tokens/"))
        portal_auth = path in ("/portal/login", "/portal/password")
        if (
            portal_auth or path in ("/portal/logout", "/portal/create_task")
        ) and headers.get("content-type", "").split(";")[
            0
        ].strip().lower() != "application/json":
            return await reject(415, "Ожидается JSON")
        failed = self.portal_failed if portal_auth else self.failed
        browser_auth = (
            portal_auth
            or (security and path != "/session/tokens/list")
            or path
            in {
                "/session/login",
                "/session/activate",
                "/session/change",
                "/session/setup",
            }
        )
        while failed and failed[0] < now - 60:
            failed.popleft()
        if browser_auth and len(failed) >= 15:
            return await reject(429, "Слишком много попыток. Повторите через минуту")
        if (
            api
            or mcp
            or security
            or setup
            or path in {"/session/change", "/session/logout"}
        ):
            header = headers.get("authorization", "")
            sid = "" if setup or mcp else req.cookies.get(req.state.cookie, "")
            actor = await asyncio.to_thread(
                auth.authenticate,
                self.private,
                self.digest,
                header,
                sid,
                channel="mcp" if mcp else "api",
            )
            if not actor:
                if setup:
                    self.failed.append(now)
                return await reject(401, "Войдите в систему или проверьте токен")
            if length > 65536 and not actor.can("add_attachment"):
                return await reject(413, "Превышен размер запроса")
            if security and not actor.session:
                return await reject(403, "Требуется вход через браузер")
            if actor.session and headers.get("x-worktask-user") != str(actor.user.id):
                return await reject(409, "Сменился пользователь. Обновите страницу")
            if (
                api
                and path.removeprefix("/api/v1/") in operations
                and not actor.can(path.removeprefix("/api/v1/"))
            ):
                return await reject(403, "Недостаточно прав")
            req.state.actor = actor
            req.state.database = self.private

        async def secure_send(message: Message) -> None:
            if message["type"] == "http.response.start":
                if (
                    browser_auth
                    and message["status"] >= 400
                    and message["status"] != 428
                ):
                    failed.append(now)
                if public:
                    message["headers"].append(
                        (b"strict-transport-security", b"max-age=31536000")
                    )
                message["headers"].extend(
                    [
                        (b"x-content-type-options", b"nosniff"),
                        (b"x-frame-options", b"DENY"),
                        (b"referrer-policy", b"no-referrer"),
                        (
                            b"cache-control",
                            b"public,max-age=31536000,immutable"
                            if path.startswith("/assets/") and message["status"] == 200
                            else b"no-store",
                        ),
                        (
                            b"content-security-policy",
                            b"default-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; style-src 'self' 'unsafe-inline'; form-action 'self'",
                        ),
                    ]
                )
            await send(message)

        await self.app(scope, receive, secure_send)


def endpoint(name: str, model: type[Input]) -> Callable[..., Result]:
    def invoke(data: Input, request: Request) -> Result:
        actor = request.state.actor
        expected = request.headers.get(
            "x-worktask-currency", "MDL" if actor.session else None
        )
        return execute(
            request.state.database, name, data, actor, expected_currency=expected
        )

    invoke.__annotations__["data"] = model
    return invoke


def create_app() -> FastAPI:
    private = database_path()
    digest = os.environ.get("WORKTASK_TOKEN_SHA256")
    if digest is not None and not re.fullmatch("[0-9a-f]{64}", digest):
        raise RuntimeError("Invalid WORKTASK_TOKEN_SHA256")
    public_host = configured_host()
    mcp = MCP(private, public_host)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        initialize(private)
        tick(private, today_local())
        async with mcp.manager.run(), asyncio.TaskGroup() as tasks:
            job = tasks.create_task(clock(private))
            try:
                yield
            finally:
                job.cancel()

    app = FastAPI(
        title="27G Freelance",
        version=__version__,
        docs_url=None,
        redoc_url=None,
        lifespan=lifespan,
        description=docs.DESCRIPTION,
    )
    app.include_router(twofactor.router)
    app.include_router(tokens.router)
    portal.mount(app, private)
    portal_accounts.mount(app, private)
    app.add_middleware(Guard, digest=digest, private=private, public_host=public_host)
    app.add_middleware(
        TrustedHostMiddleware,
        allowed_hosts=["127.0.0.1", "localhost"]
        + ([public_host] if public_host else []),
        www_redirect=False,
    )

    @app.exception_handler(Problem)
    async def problem(request: Request, exc: Problem) -> JSONResponse:
        return JSONResponse({"detail": str(exc)}, status_code=exc.code)

    @app.exception_handler(RequestValidationError)
    async def validation(request: Request, exc: RequestValidationError) -> JSONResponse:
        if request.url.path.startswith(("/session/tokens/", "/session/2fa/")):
            return JSONResponse(
                {"detail": "Проверьте поля формы, пароль и одноразовый код"},
                status_code=422,
            )
        if request.url.path.startswith("/session/"):
            return JSONResponse(
                {
                    "detail": "Проверьте данные. Новый пароль должен содержать от 12 до 256 символов."
                },
                status_code=422,
            )
        first = exc.errors()[0]
        field = ".".join(str(part) for part in first["loc"][1:])
        msg = first["msg"].removeprefix("Value error, ")
        return JSONResponse(
            {"detail": (field + ": " if field else "") + msg}, status_code=422
        )

    @app.get("/health", include_in_schema=False)
    def health() -> Result:
        return {"ok": private.is_file()}

    dummy = auth.hash_password(SecretStr(secrets.token_urlsafe(32)))

    def info(user: User | None, setup: bool = False) -> Result:
        with connection(private) as db:
            settings = preferences(db)
        return {
            "setup": setup,
            "setup_owner_key": setup and digest is not None,
            "user": user,
            "today": today_local().isoformat(),
            "currency": settings["currency"] if user else "MDL",
            "language": settings["language"],
            "requires": auth.REQUIRES,
        }

    @app.post("/session/start", include_in_schema=False)
    def start(request: Request) -> Result:
        actor = auth.authenticate(
            private, digest, "", request.cookies.get(request.state.cookie, "")
        )
        if actor:
            return info(actor.user)
        return info(None, auth.needs_setup(private))

    def issue(request: Request, response: Response, data: auth.Credentials) -> Result:
        user, sid = auth.sign_in(
            private,
            data,
            request.cookies.get(request.state.cookie, ""),
            dummy,
            getattr(request.state, "actor", None),
        )
        if user.id == 1 and request.url.path in ("/session/activate", "/session/setup"):
            activation.clear_cache()
        twofactor.set_session_cookie(request, response, sid)
        return info(user)

    @app.post("/session/setup", include_in_schema=False)
    def setup(data: auth.Credentials, request: Request, response: Response) -> Result:
        return issue(request, response, data)

    @app.post("/session/login", include_in_schema=False)
    def login(data: auth.Login, request: Request, response: Response) -> Result:
        return issue(request, response, data)

    @app.post("/session/activate", include_in_schema=False)
    def activate(data: auth.Activation, request: Request, response: Response) -> Result:
        return issue(request, response, data)

    @app.post("/session/change", include_in_schema=False)
    def change(data: auth.Change, request: Request, response: Response) -> Result:
        return issue(request, response, data)

    @app.post("/session/logout", include_in_schema=False)
    def logout(request: Request, response: Response) -> Result:
        auth.end_session(private, request.cookies.get(request.state.cookie, ""))
        response.delete_cookie(
            request.state.cookie,
            httponly=True,
            samesite="strict",
            secure=request.state.secure,
        )
        return info(None)

    app.add_api_route("/docs", docs.swagger, methods=["GET"], include_in_schema=False)
    app.add_api_route(
        "/swagger", docs.swagger, methods=["GET"], include_in_schema=False
    )
    bearer = HTTPBearer(
        auto_error=False,
        scheme_name="Freelance27G",
        description="Токен с доступом к HTTP API",
    )
    for name, (model, handler) in operations.items():
        app.add_api_route(
            "/api/v1/" + name,
            endpoint(name, model),
            methods=["POST"],
            name=name,
            operation_id=name,
            response_model=responses[model],
            dependencies=[Depends(bearer)],
            **docs.metadata(name, handler.__doc__),
        )
    app.router.routes.append(Route("/mcp", mcp, methods=["POST", "GET", "DELETE"]))
    if WEB.is_dir():
        app.mount("/", StaticFiles(directory=WEB, html=True), name="web")
    return app
