"""Read-only smoke test against a running instance. Never prints credentials or CRM entries."""

import asyncio
import os
from pathlib import Path

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client


async def main() -> None:
    url = f"http://127.0.0.1:{int(os.environ.get('WORKTASK_PORT', '8765'))}"
    token = (
        (Path(__file__).resolve().parents[1] / ".secrets" / "worktask.token")
        .read_text()
        .strip()
    )
    async with httpx.AsyncClient(timeout=10, trust_env=False) as client:
        assert (await client.get(url + "/health")).json() == {"ok": True}
        schema = (await client.get(url + "/openapi.json")).raise_for_status().json()
        for endpoint in ("/mcp", "/api/v1/report"):
            assert (await client.post(url + endpoint, json={})).status_code == 401
        client.headers["Authorization"] = "Bearer " + token
        report = (
            (await client.post(url + "/api/v1/report", json={}))
            .raise_for_status()
            .json()
        )
        async with (
            streamable_http_client(url + "/mcp", http_client=client) as (
                read,
                write,
                _,
            ),
            ClientSession(read, write) as session,
        ):
            info = await session.initialize()
            tools = await session.list_tools()
            assert set(schema["paths"]) == {
                "/api/v1/" + tool.name for tool in tools.tools
            }
            result = await session.call_tool("report", {})
            assert not result.isError and result.structuredContent == report
            print(
                info.serverInfo.name,
                info.serverInfo.version,
                "MCP",
                info.protocolVersion,
                len(tools.tools),
                "tools. Bearer auth, OpenAPI parity, report OK.",
            )


if __name__ == "__main__":
    asyncio.run(main())
