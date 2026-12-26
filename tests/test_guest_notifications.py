"""Notification delivery and read receipts must follow live portal permissions."""

import secrets
from pathlib import Path

import httpx
import pytest
from test_activity import image_upload
from test_portal import run

from app.db import connection
from app.guest_notifications import Notices

pytest_plugins = ("test_portal",)
pytestmark = pytest.mark.anyio
LIST = "/portal/notifications"
READ = "/portal/read_notification"
SESSION = {"Authorization": "Portal session"}


async def inbox(
    guest: httpx.AsyncClient, headers: dict[str, str], **page: object
) -> Notices:
    response = await guest.post(LIST, headers=headers, json=page)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    return Notices.model_validate(response.json())


async def test_session_and_link_inboxes(guest: httpx.AsyncClient, path: Path) -> None:
    login = {"login": "agency", "password": secrets.token_urlsafe(20)}
    account = run(path, "save_portal_account", **login, company_id=2, client_ids=[1])
    link = run(
        path, "issue_portal_link", company_id=2, role="payer", allow_details=True
    )
    payer = {"Authorization": "Portal " + link["token"]}
    assert (await guest.post("/portal/login", json=login)).status_code == 200
    request = {"client_id": 1, "title": "Setup", "request_id": "request_001"}
    work = (
        await guest.post("/portal/create_task", headers=SESSION, json=request)
    ).json()["work_id"]
    assert (await inbox(guest, SESSION)).total == 0

    first = run(path, "save_work_task", work_id=work, title="Install")
    run(
        path,
        "save_work_task",
        work_id=work,
        title="Test",
        id=first["id"],
        version=first["version"],
    )
    run(path, "add_work_comment", work_id=work, message="Progress")
    run(path, "add_attachment", **(image_upload() | {"work_id": work}))
    # Current title only. Price-only changes must not notify the guest.
    with connection(path) as db:
        db.execute("UPDATE works SET title='Setup ready' WHERE id=?", (work,))
        db.execute(
            "UPDATE works SET price_minor=2500,total_minor=2500 WHERE id=?", (work,)
        )
        db.execute("UPDATE works SET state='done' WHERE id=?", (work,))
    page = await inbox(guest, SESSION, limit=2)
    assert page.total == page.unread == 6
    assert [n.kind for n in page.items] == ["completed", "updated"]
    rest = await inbox(guest, SESSION, offset=2, search="READY")
    assert [n.kind for n in rest.items] == ["file", "comment", "task", "task"]
    for notice in [*page.items, *rest.items]:
        assert notice.work_id == work and notice.title == "Setup ready"
        assert not notice.read and notice.created > 0
    body = {"id": page.items[0].id}
    assert (await guest.post(READ, headers=payer, json=body)).status_code == 404
    for _ in range(2):
        assert (await guest.post(READ, headers=SESSION, json=body)).json() == {
            "ok": True
        }
    assert (await inbox(guest, payer)).unread == 6
    assert (
        await guest.post("/portal/logout", headers=SESSION, json={})
    ).status_code == 200
    assert (await guest.post(LIST, headers=SESSION, json={})).status_code == 401
    assert (await guest.post("/portal/login", json=login)).status_code == 200
    current = await inbox(guest, SESSION)
    assert current.unread == 5 and current.items[0].read

    # The account is inactive during this event and receives no delivery.
    edit = {"login": login["login"], "company_id": 2, "id": account["id"]}
    disabled = run(
        path, "save_portal_account", **edit, version=account["version"], active=False
    )
    run(path, "add_work_comment", work_id=work, message="Update")
    assert (await guest.post(READ, headers=SESSION, json=body)).status_code == 401
    run(path, "save_portal_account", **edit, version=disabled["version"])
    assert (await guest.post("/portal/login", json=login)).status_code == 200
    assert (await inbox(guest, SESSION)).total == 0
    assert (await inbox(guest, payer)).unread == 7


async def test_notice_visibility_on_delivery_and_read(
    guest: httpx.AsyncClient, path: Path
) -> None:
    client_link = run(
        path, "issue_portal_link", company_id=1, role="client", allow_details=True
    )
    payer_link = run(path, "issue_portal_link", company_id=2, role="payer")
    client = {"Authorization": "Portal " + client_link["token"]}
    payer = {"Authorization": "Portal " + payer_link["token"]}
    # Only work 1 is visible to the client. Work 4 is still planned.
    for work in (1, 2, 4):
        run(path, "add_work_comment", work_id=work, message="Work note")
    page = await inbox(guest, client)
    assert page.total == page.unread == 1 and page.items[0].work_id == 1
    notice = {"id": page.items[0].id}
    for url, body in [(LIST, {}), (READ, notice)]:
        assert (await guest.post(url, headers=payer, json=body)).status_code == 403
        assert (await guest.post(url, json=body)).status_code == 401
    run(path, "set_portal_details", id=payer_link["id"], allow_details=True)
    assert (await inbox(guest, payer)).total == 0

    run(path, "add_work_comment", work_id=2, message="Progress")
    event = (await inbox(guest, payer)).items[0]
    assert event.work_id == 2
    # A new recipient must not inherit another party's notices.
    with connection(path) as db:
        db.execute("UPDATE works SET client_id=1,payer_id=1 WHERE id=2")
    assert (await inbox(guest, client)).total == 1
    assert (await inbox(guest, payer)).total == 0
    denied = await guest.post(READ, headers=payer, json={"id": event.id})
    assert denied.status_code == 404
    run(path, "add_work_comment", work_id=2, message="Reassigned")
    recent = (await inbox(guest, client)).items[0]
    assert recent.work_id == 2
    version = run(path, "get_work", id=2)["version"]
    run(path, "cancel_work", id=2, version=version, reason="Cancelled")
    cancelled = await inbox(guest, client)
    assert cancelled.total == 2 and cancelled.items[0].kind == "cancelled"
    assert cancelled.items[0].reply is None
    assert (
        await guest.post(READ, headers=client, json={"id": cancelled.items[0].id})
    ).status_code == 200
    denied = await guest.post(READ, headers=client, json={"id": recent.id})
    assert denied.status_code == 404
    run(path, "revoke_portal_link", id=client_link["id"])
    assert (await guest.post(LIST, headers=client, json={})).status_code == 401
