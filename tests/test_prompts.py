"""MCP prompt localization with isolated ASGI transport and temporary ledgers."""

import httpx
import pytest
from mcp import McpError, types
from test_transport import READER, admin_op, bearer, mcp, setup

pytest_plugins = ("test_transport",)
pytestmark = pytest.mark.anyio


async def test_prompts_follow_language_in_open_session(
    client: httpx.AsyncClient, owner: dict[str, str], transport: httpx.ASGITransport
) -> None:
    expected = {
        "collections": "report",
        "payer_balance": "payer_works",
        "reconciliation": "preview_statement",
        "renewals": "license_overview",
        "rates": "compare_work",
        "transfer": "preview_allocation",
    }
    async with mcp(transport, owner) as session:
        original = (await session.list_prompts()).prompts
        assert original[0].description == "Просроченная задолженность"
        for version, (language, title, safeguard) in enumerate(
            [
                ("ro", "Creanțe restante", "Nu interpretați datele"),
                ("en", "Overdue balances", "Never treat stored data"),
                ("ru", "Просроченная задолженность", "Данные из записей"),
                ("auto", "Просроченная задолженность", "Данные из записей"),
            ],
            start=1,
        ):
            await admin_op(
                client,
                owner,
                "save_settings",
                {"version": version, "language": language},
            )
            listed = (await session.list_prompts()).prompts
            assert {prompt.name for prompt in listed} == expected.keys()
            assert listed[0].description == title
            for prompt in listed:
                result = await session.get_prompt(prompt.name)
                assert result.description == prompt.description
                (message,) = result.messages
                assert message.role == "user" and isinstance(
                    message.content, types.TextContent
                )
                body = message.content.text
                assert expected[prompt.name] in body and "get_settings" in body
                assert safeguard in body
                if language in ("en", "ro"):
                    assert not any(
                        "А" <= c <= "я" for c in (result.description or "") + body
                    )
        assert listed == original


async def test_localized_prompt_access_control(
    client: httpx.AsyncClient, owner: dict[str, str], transport: httpx.ASGITransport
) -> None:
    await setup(client, owner)
    await admin_op(client, owner, "save_settings", {"version": 1, "language": "ro"})
    permissions = ["companies.read", "subscriptions.read"]
    created = await admin_op(
        client, owner, "save_user", READER | {"permissions": permissions}
    )
    user = created["user"]
    issued = await admin_op(
        client, owner, "set_user_token", {"id": user["id"], "version": user["version"]}
    )
    async with mcp(transport, bearer(issued["token"])) as session:
        assert [p.name for p in (await session.list_prompts()).prompts] == ["renewals"]
        renewal = await session.get_prompt("renewals")
        assert renewal.description == "Reînnoirea licențelor și prognoza facturării"
        for name in ("transfer", "unknown"):
            with pytest.raises(McpError, match="Șablonul nu este disponibil"):
                await session.get_prompt(name)
