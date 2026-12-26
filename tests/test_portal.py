"""Guest credentials never convey CRM access or access to another company."""

import secrets
from collections.abc import AsyncIterator
from datetime import date
from pathlib import Path
from unittest.mock import patch

import httpx
import pytest

from app import auth
from app.db import connection
from app.main import create_app
from app.service import Result, execute, operations


def run(path: Path, operation: str, **kwargs: object) -> Result:
    with connection(path) as db:
        owner = auth.Principal(auth.account(db, 1))
    return execute(
        path,
        operation,
        operations[operation][0].model_validate(kwargs),
        owner,
        date(2026, 4, 1),
    )


@pytest.fixture
def path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    path = tmp_path / "portal.db"
    monkeypatch.setenv("WORKTASK_DB", str(path))
    monkeypatch.delenv("WORKTASK_TOKEN_SHA256", raising=False)
    monkeypatch.delenv("WORKTASK_PUBLIC_HOST", raising=False)
    return path


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
async def guest(path: Path) -> AsyncIterator[httpx.AsyncClient]:
    app = create_app()
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1"
        ) as client,
    ):
        for name in ["Client", "Agent", "Other"]:
            run(path, "save_company", name=name, note="Private company note")
        for i, (customer, payer, status) in enumerate(
            [
                (1, 2, "done"),
                (3, 2, "done"),
                (3, 3, "done"),
                (1, 2, "planned"),
                (2, 3, "done"),
            ]
        ):
            run(
                path,
                "save_work",
                title=f"Work {i}",
                client_id=customer,
                payer_id=payer,
                work_date="2026-01-01",
                price_minor=10100,
                minutes=65,
                note="Private note",
                state=status,
            )
        for work_id in (1, 3):
            run(
                path,
                "record_payment",
                work_id=work_id,
                version=1,
                amount_minor=3000,
                paid_date="2026-02-02",
                note="Private payment",
            )
        yield client


def grant(path: Path, company: int, role: str, docs: bool = False) -> dict[str, str]:
    token = run(
        path, "issue_portal_link", company_id=company, role=role, allow_statements=docs
    )["token"]
    return {"Authorization": "Portal " + token}


@pytest.mark.anyio
async def test_portal_scope(guest: httpx.AsyncClient, path: Path) -> None:
    client = grant(path, 1, "client")
    payer = grant(path, 2, "payer")
    assert (await guest.post("/portal/view", json={})).status_code == 401
    assert (
        await guest.post("/api/v1/list_works", headers=client, json={})
    ).status_code == 401
    assert (
        await guest.post("/portal/view", headers=client, json={"company_id": 3})
    ).status_code == 422
    response = await guest.post("/portal/view", headers=client, json={})
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json()["total"] == 1
    assert response.json()["items"][0]["minutes"] == 65
    for hidden in (
        "price",
        "currency",
        "minor",
        "note",
        "Private",
        "Agent",
        "Other",
        "attachment",
    ):
        assert hidden not in response.text
    for section in ("payments", "statements"):
        assert (
            await guest.post("/portal/view", headers=client, json={"section": section})
        ).status_code == 403
    agent = await guest.post("/portal/view", headers=payer, json={"limit": 1})
    assert "Private" not in agent.text
    assert agent.json()["total"] == 2 and len(agent.json()["items"]) == 1
    assert agent.json()["billed_minor"] == 20200 and agent.json()["paid_minor"] == 3000
    payments = await guest.post(
        "/portal/view", headers=payer, json={"section": "payments"}
    )
    assert payments.json()["total"] == 1 and payments.json()["items"][0]["work_id"] == 1
    assert "Private" not in payments.text
    # The same company acting as an end client may see only work performed for it.
    own = await guest.post("/portal/view", headers=grant(path, 2, "client"), json={})
    assert [w["id"] for w in own.json()["items"]] == [5]


@pytest.mark.anyio
async def test_payer_debt_includes_direct_and_partner_work(
    guest: httpx.AsyncClient, path: Path
) -> None:
    payer = grant(path, 2, "payer")

    def charge(title: str, amount: int, **fields: object) -> int:
        work = run(
            path,
            "save_work",
            client_id=2,
            work_date="2026-03-01",
            title=title,
            price_minor=amount,
            note="Private",
            **fields,
        )
        return int(work["id"])

    direct = charge("Настройка", 8000, due_date="2026-03-31")
    paid = charge("Closed", 7000, due_date="2026-03-31")
    today = charge("Renewal", 2000, due_date="2026-04-01")
    for work_id, amount in ((direct, 1500), (paid, 7000)):
        run(path, "record_payment", work_id=work_id, version=1, amount_minor=amount)
    charge("In progress", 5000, state="active")
    cancelled = charge("Cancelled", 9000)
    run(path, "cancel_work", id=cancelled, version=1, reason="Private")

    async def view(**filters: object) -> Result:
        with patch("app.portal.today_local", return_value=date(2026, 4, 1)):
            response = await guest.post("/portal/view", headers=payer, json=filters)
        assert response.status_code == 200
        assert "Private" not in response.text
        result = response.json()
        assert result["billed_minor"] == 37200 and result["paid_minor"] == 11500
        return dict(result)

    # Two partner charges from the fixture, and three of our own. The company
    # is also a beneficiary on work #5, but that charge belongs to another payer.
    all_works = await view()
    rows = {item["id"]: item for item in all_works["items"]}
    assert rows.keys() == {1, 2, direct, today, paid}
    assert rows[1]["scope"] == "partner" and rows[1]["outstanding_minor"] == 7100
    assert (
        rows[direct]["scope"] == "direct" and rows[direct]["outstanding_minor"] == 6500
    )
    assert rows[paid]["outstanding_minor"] == 0
    # A missing date, today's deadline and paid charges cannot be overdue.
    assert {key for key, row in rows.items() if row["overdue"]} == {direct}

    expected = {
        "count": 4,
        "billed_minor": 30200,
        "paid_minor": 4500,
        "outstanding_minor": 25700,
        "overdue_minor": 6500,
        "direct_minor": 8500,
        "partner_minor": 17200,
    }
    home = await view(section="home")
    assert expected.items() <= home["summary"].items()
    assert {item["id"] for item in home["items"]} == {1, 2, direct, today}
    staff = run(path, "payer_works", payer_id=2, limit=1)
    assert expected.items() <= staff["summary"].items()
    assert staff["total"] == 4 and len(staff["items"]) == 1
    ids: list[int] = []
    for offset in (0, 2, 4):
        page = await view(status="outstanding", limit=2, offset=offset)
        assert page["total"] == 4
        assert expected.items() <= page["summary"].items()
        assert len(page["items"]) == (0 if offset == 4 else 2)
        ids.extend(item["id"] for item in page["items"])
    assert set(ids) == {1, 2, direct, today}

    for filters, matches in (
        ({"status": "paid"}, {paid}),
        ({"status": "overdue"}, {direct}),
        ({"status": "partial"}, {1, direct}),
        ({"scope": "direct", "status": "outstanding"}, {direct, today}),
        ({"scope": "partner", "month": "2026-01"}, {1, 2}),
        ({"search": "нАСтРоЙ"}, {direct}),
        ({"search": "OTHER"}, {2}),
        ({"search": "#1"}, {1}),
        ({"search": "#5"}, set()),
        ({"search": "Private"}, set()),
        ({"month": "2026-03", "scope": "partner"}, set()),
    ):
        filtered = await view(**filters)
        assert {item["id"] for item in filtered["items"]} == matches
        assert filtered["summary"]["count"] == len(matches)
        assert filtered["summary"]["outstanding_minor"] == sum(
            rows[i]["outstanding_minor"] for i in matches
        )


@pytest.mark.anyio
async def test_payer_filter_permissions(guest: httpx.AsyncClient, path: Path) -> None:
    payer = grant(path, 2, "payer")
    client = grant(path, 2, "client")
    home = await guest.post("/portal/view", headers=client, json={"section": "home"})
    assert home.status_code == 200 and [w["id"] for w in home.json()["items"]] == [5]
    assert all(
        field not in home.text for field in ("minor", "currency", "scope", "Private")
    )
    for invalid in (
        {"status": "active"},
        {"scope": "other"},
        {"month": "2026-13"},
        {"limit": 51},
        {"offset": -1},
        {"payer_id": 3},
        {"client_id": 1},
    ):
        response = await guest.post("/portal/view", headers=payer, json=invalid)
        assert response.status_code == 422
    for filters in ({"status": "partial"}, {"scope": "partner"}):
        denied = await guest.post("/portal/view", headers=client, json=filters)
        assert denied.status_code == 403 and "minor" not in denied.text

    endpoint = "/api/v1/payer_works"
    query = {"status": "partial", "scope": "partner"}
    payload = query | {"payer_id": 2}
    assert (await guest.post(endpoint, headers=payer, json=payload)).status_code == 401
    profile = {"login": "auditor", "name": "Auditor"}
    user = run(
        path, "save_user", **profile, permissions=["companies.read", "works.read"]
    )["user"]
    issued = run(path, "set_user_token", id=user["id"], version=user["version"])
    headers = {"Authorization": "Bearer " + issued["token"]}
    assert (await guest.post(endpoint, headers=headers, json=query)).status_code == 422
    staff = await guest.post(endpoint, headers=headers, json=payload)
    assert staff.status_code == 200
    portal = await guest.post("/portal/view", headers=payer, json=query)
    assert staff.json()["summary"] == portal.json()["summary"]
    assert staff.json()["total"] == 1 and staff.json()["items"][0]["id"] == 1
    assert "Private" not in staff.text
    run(
        path,
        "save_user",
        **profile,
        id=user["id"],
        version=issued["user"]["version"],
        permissions=["companies.read"],
    )
    assert (
        await guest.post(endpoint, headers=headers, json=payload)
    ).status_code == 403


@pytest.mark.anyio
async def test_guest_responses(guest: httpx.AsyncClient, path: Path) -> None:
    client = grant(path, 1, "client")
    reply = {
        "work_id": 1,
        "version": 2,
        "response": "comment",
        "message": "Please check the time",
    }

    async def respond(**params: object) -> int:
        return (
            await guest.post("/portal/respond", headers=client, json=reply | params)
        ).status_code

    assert (await respond(work_id=2)) == 404
    assert (await respond(work_id=4)) == 404
    assert (await respond(version=1)) == 409
    assert (await respond(message="  ")) == 422
    assert (await respond(response="approved")) == 422
    assert (await respond()) == (await respond()) == 200
    assert (await respond(message="Second")) == 409
    assert (await guest.post("/portal/view", headers=client, json={})).json()["items"][
        0
    ]["message"] == reply["message"]
    agent = grant(path, 2, "payer")
    assert (
        str(reply["message"])
        not in (await guest.post("/portal/view", headers=agent, json={})).text
    )
    assert (
        await guest.post(
            "/portal/respond",
            headers=agent,
            json={"work_id": 1, "version": 2, "response": "approved"},
        )
    ).status_code == 200
    assert run(path, "get_work", id=1)["paid_minor"] == 3000
    assert run(path, "list_portal_feedback", company_id=1)["total"] == 1
    assert run(path, "list_portal_feedback", work_id=1)["total"] == 2
    audit = run(path, "list_audit", source="portal", work_id=1)
    assert audit["total"] == 2 and str(reply["message"]) not in str(audit)
    run(path, "record_payment", work_id=1, version=2, amount_minor=500)
    assert not run(path, "list_portal_feedback")["items"][0]["current"]


@pytest.mark.anyio
async def test_statement_scope(guest: httpx.AsyncClient, path: Path) -> None:
    def issue(payer: int, send: bool) -> int:
        period = {
            "payer_id": payer,
            "from_date": "2026-01-01",
            "to_date": "2026-02-28" if send else "2026-01-31",
        }
        preview = run(path, "preview_statement", **period)
        doc = run(path, "issue_statement", **period, fingerprint=preview["fingerprint"])
        if send:
            run(
                path,
                "set_statement_status",
                id=doc["id"],
                version=doc["version"],
                status="sent",
            )
        return int(doc["id"])

    ok, draft, other = issue(2, True), issue(2, False), issue(3, True)
    plain = grant(path, 2, "payer")
    docs = grant(path, 2, "payer", True)
    assert (
        await guest.post("/portal/view", headers=plain, json={"section": "statements"})
    ).status_code == 403
    visible = await guest.post(
        "/portal/view", headers=docs, json={"section": "statements"}
    )
    assert [d["id"] for d in visible.json()["items"]] == [ok]
    with patch("app.statement_pdf.render", return_value=b"%PDF") as render:
        for invalid in (draft, other):
            assert (
                await guest.post(
                    "/portal/statement", headers=docs, json={"id": invalid}
                )
            ).status_code == 404
        for forbidden in (plain, grant(path, 2, "client")):
            assert (
                await guest.post(
                    "/portal/statement", headers=forbidden, json={"id": ok}
                )
            ).status_code == 403
        render.assert_not_called()
        doc = await guest.post(
            "/portal/statement", headers=docs, json={"id": ok, "language": "ro"}
        )
        assert doc.json()["pdf_base64"] == "JVBERg=="
        render.assert_called_once()


@pytest.mark.anyio
async def test_revocable_secret(guest: httpx.AsyncClient, path: Path) -> None:
    issued = run(path, "issue_portal_link", company_id=1, role="client")
    headers = {"Authorization": "Portal " + issued["token"]}
    listing = run(path, "list_portal_links")
    assert listing["items"][0]["active"]
    assert issued["token"] not in str(listing)
    with connection(path) as db:
        assert issued["token"] not in "\n".join(db.iterdump())
        db.execute(
            "INSERT INTO users(login,name,token_hash) VALUES('reader','Reader',?)",
            (auth.digest(secrets.token_urlsafe(32)),),
        )
        actor = auth.Principal(auth.account(db, 2))
    for op in (
        "issue_portal_link",
        "list_portal_feedback",
        "list_portal_links",
        "revoke_portal_link",
    ):
        assert not actor.can(op)
    run(path, "revoke_portal_link", id=issued["id"])
    assert (
        await guest.post("/portal/view", headers=headers, json={})
    ).status_code == 401
    assert (
        await guest.post(
            "/portal/respond",
            headers=headers,
            json={"work_id": 1, "version": 2, "response": "approved"},
        )
    ).status_code == 401
    expiry = grant(path, 1, "client")
    with connection(path) as db:
        db.execute("UPDATE portal_links SET issued=1,expires=2 WHERE revoked IS NULL")
    assert (
        await guest.post("/portal/view", headers=expiry, json={})
    ).status_code == 401
    archived = grant(path, 1, "client")
    for flag in (True, False):
        run(
            path,
            "save_company",
            id=1,
            version=1 if flag else 2,
            name="Client",
            archived=flag,
        )
    assert (
        await guest.post("/portal/view", headers=archived, json={})
    ).status_code == 401


@pytest.mark.anyio
async def test_admin_issue_and_scope_validation(
    guest: httpx.AsyncClient, path: Path
) -> None:
    secret = secrets.token_urlsafe(32)
    with connection(path) as db:
        db.execute(
            "INSERT INTO users(login,name,admin,token_hash) VALUES('issuer','Issuer',1,?)",
            (auth.digest(secret),),
        )
    owner = {"Authorization": "Bearer " + secret}
    create = "/api/v1/issue_portal_link"
    args = {"company_id": 1, "role": "client"}
    for invalid in (
        {"allow_statements": True},
        {"days": 0},
        {"days": 91},
        {"request_id": "not-replayable"},
    ):
        assert (
            await guest.post(create, headers=owner, json=args | invalid)
        ).status_code == 422
    issued = await guest.post(create, headers=owner, json=args)
    assert issued.status_code == 200
    token = issued.json()["token"]
    view = {"Authorization": "Portal " + token}
    assert (await guest.post("/portal/view", headers=view, json={})).status_code == 200
    with connection(path) as db:
        db.execute("UPDATE users SET active=0 WHERE login='issuer'")
        db.execute("UPDATE users SET active=1 WHERE login='issuer'")
    assert (await guest.post("/portal/view", headers=view, json={})).status_code == 401
    assert run(path, "list_portal_links")["items"][0]["revoked"]
