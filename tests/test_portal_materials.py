"""A portal link only exposes explicitly shared materials within its current role."""

import base64
from pathlib import Path

import httpx
import pytest
from test_activity import image_upload
from test_portal import run

from app.db import Problem, connection

pytest_plugins = ("test_portal",)
pytestmark = pytest.mark.anyio


def details(path: Path, company: int, role: str) -> dict[str, str]:
    link = run(
        path, "issue_portal_link", company_id=company, role=role, allow_details=True
    )
    return {"Authorization": "Portal " + link["token"]}


async def test_task_details_for_both_parties(
    guest: httpx.AsyncClient, path: Path
) -> None:
    first = run(path, "save_work_task", work_id=1, title="Setup")
    second = run(path, "save_work_task", work_id=1, title="Handover")
    for task, message in [
        (None, "Entire job"),
        (first["id"], "First step"),
        (first["id"], "Second step"),
        (second["id"], "Signed"),
    ]:
        run(path, "add_work_comment", work_id=1, task_id=task, message=message)
    payload = image_upload()
    photo = run(path, "add_attachment", **payload, task_id=first["id"])
    for headers in (details(path, 1, "client"), details(path, 2, "payer")):
        view = await guest.post("/portal/view", headers=headers, json={})
        assert view.json()["allow_details"] is True
        assert "Private note" not in view.text
        found = set()
        messages = set()
        for offset in (0, 1):
            page = {"work_id": 1, "limit": 1, "offset": offset}
            res = await guest.post("/portal/work", headers=headers, json=page)
            assert res.status_code == 200 and res.headers["cache-control"] == "no-store"
            body = res.json()
            assert body["note"] == "Private note" and body["minutes"] == 65
            assert body["work_id"] == 1 and body["tasks"]["total"] == 2
            (task_row,) = body["tasks"]["items"]
            found.add(task_row["title"])
            for field in (
                "Private payment",
                "Private company",
                "minor",
                "currency",
                "price",
                "uploader",
                "sha256",
                "content_base64",
            ):
                assert field not in res.text
            comments = await guest.post(
                "/portal/comments",
                headers=headers,
                json=page | {"task_id": first["id"]},
            )
            assert comments.json()["total"] == 2
            (comment,) = comments.json()["items"]
            assert comment["task_id"] == first["id"] and "author_id" not in comment
            messages.add(comment["message"])
        assert found == {"Setup", "Handover"}
        assert messages == {"First step", "Second step"}
        root = await guest.post(
            "/portal/comments", headers=headers, json={"work_id": 1}
        )
        assert [row["message"] for row in root.json()["items"]] == ["Entire job"]
        overview = await guest.post(
            "/portal/work", headers=headers, json={"work_id": 1}
        )
        (file,) = overview.json()["attachments"]
        assert file["task_id"] == first["id"] and file["id"] == photo["id"]
        data = await guest.post(
            "/portal/attachment", headers=headers, json={"work_id": 1, "id": file["id"]}
        )
        assert data.content == base64.b64decode(str(payload["content_base64"]))
        assert data.headers["content-type"] == "image/png"
        assert data.headers["content-disposition"].startswith("attachment")
        assert data.headers["cache-control"] == "no-store"
        assert data.headers["x-content-type-options"] == "nosniff"


async def test_scope_rechecked_for_each_material(
    guest: httpx.AsyncClient, path: Path
) -> None:
    # Company 3 receives both services but pays only its direct charge (work 3).
    client = details(path, 3, "client")
    payer = details(path, 3, "payer")
    partner = details(path, 2, "payer")
    task = run(path, "save_work_task", work_id=2, title="Partner work")
    run(
        path,
        "add_work_comment",
        work_id=2,
        task_id=task["id"],
        message="Only on partner job",
    )
    photo = run(
        path, "add_attachment", **(image_upload() | {"work_id": 2}), task_id=task["id"]
    )
    for headers in (client, payer):
        direct = await guest.post("/portal/work", headers=headers, json={"work_id": 3})
        assert direct.status_code == 200 and direct.json()["attachments"] == []
        assert "Partner work" not in direct.text
    assert (
        await guest.post("/portal/work", headers=partner, json={"work_id": 5})
    ).status_code == 404
    assert (
        await guest.post("/portal/work", headers=partner, json={"work_id": 4})
    ).status_code == 404
    calls = [
        ("work", {}),
        ("comments", {"task_id": task["id"]}),
        ("attachment", {"id": photo["id"]}),
    ]
    for endpoint, params in calls:
        url = "/portal/" + endpoint
        for headers, work_id, expected in [
            (partner, 2, 200),
            (client, 2, 200),
            (payer, 2, 404),
            (partner, 3, 404),
            (client, 3, 200 if endpoint == "work" else 404),
        ]:
            answer = await guest.post(
                url, headers=headers, json={"work_id": work_id, **params}
            )
            assert answer.status_code == expected
    work = run(path, "get_work", id=2)
    run(path, "cancel_work", id=2, version=work["version"], reason="Cancelled")
    for endpoint, params in calls:
        denied = await guest.post(
            "/portal/" + endpoint, headers=partner, json={"work_id": 2, **params}
        )
        assert denied.status_code == 404


async def test_material_grants_and_guest_read_only(
    guest: httpx.AsyncClient, path: Path
) -> None:
    link = run(path, "issue_portal_link", company_id=1, role="client")
    headers = {"Authorization": "Portal " + link["token"]}
    file = run(path, "add_attachment", **image_upload())
    task = run(path, "save_work_task", work_id=1, title="Original")
    endpoints = [
        ("work", {"work_id": 1}),
        ("comments", {"work_id": 1, "task_id": task["id"]}),
        ("attachment", {"work_id": 1, "id": file["id"]}),
    ]

    async def check(status: int) -> None:
        for endpoint, body in endpoints:
            response = await guest.post(
                "/portal/" + endpoint, headers=headers, json=body
            )
            assert response.status_code == status

    assert (await guest.post("/portal/view", headers=headers, json={})).json()[
        "allow_details"
    ] is False
    await check(403)
    update = {"id": link["id"], "allow_details": True}
    staff = run(
        path,
        "save_user",
        login="worker",
        name="Worker",
        permissions=["companies.read", "works.read", "works.write"],
    )["user"]
    key = run(path, "set_user_token", id=staff["id"], version=staff["version"])
    access = await guest.post(
        "/api/v1/set_portal_details",
        headers={"Authorization": "Bearer " + key["token"]},
        json=update,
    )
    assert access.status_code == 403
    await check(403)
    assert run(path, "set_portal_details", **update)["allow_details"] is True
    await check(200)
    for operation, data in [
        (
            "save_work_task",
            {
                "work_id": 1,
                "id": task["id"],
                "version": task["version"],
                "title": "Edited",
            },
        ),
        ("add_work_comment", {"work_id": 1, "message": "Added"}),
        ("remove_attachment", {"work_id": 1, "id": file["id"]}),
        ("set_portal_details", update),
    ]:
        response = await guest.post("/api/v1/" + operation, headers=headers, json=data)
        assert response.status_code == 401
    assert run(path, "list_work_tasks", work_id=1)["items"] == [task]
    assert run(path, "list_work_comments", work_id=1)["total"] == 0
    assert run(path, "list_attachments", work_id=1)["items"] == [file]
    run(path, "set_portal_details", id=link["id"], allow_details=False)
    await check(403)
    run(path, "set_portal_details", **update)
    run(path, "revoke_portal_link", id=link["id"])
    await check(401)
    with pytest.raises(Problem):
        run(path, "set_portal_details", **update)
    expired = run(
        path, "issue_portal_link", company_id=1, role="client", allow_details=True
    )
    with connection(path) as db:
        db.execute(
            "UPDATE portal_links SET issued=1,expires=2 WHERE id=?", (expired["id"],)
        )
    headers["Authorization"] = "Portal " + expired["token"]
    await check(401)
    with pytest.raises(Problem):
        run(path, "set_portal_details", id=expired["id"], allow_details=True)
