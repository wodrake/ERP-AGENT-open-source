"""Per-request delegation plus service authentication. Never use connection-scoped identity."""
import json
import os

import httpx
from fastmcp.server.dependencies import get_context


def register_parts_mode(mcp):
    async def read(path, **params):
        root = os.environ["ERP_BASE_URL"].rstrip("/")
        headers = {"Authorization": "Bearer " + os.environ["PARTS_TOOL_SECRET"]}
        meta = get_context().request_context.meta
        handle = meta.model_dump().get("parts/delegation") if meta else None
        if not isinstance(handle, str) or not handle.startswith("agd_"):
            raise ValueError("缺少本次工具调用的委托授权")
        headers["X-Parts-Delegation"] = handle
        async with httpx.AsyncClient(timeout=12, trust_env=False) as client:
            result = await client.get(root + path, headers=headers,
                                      params={k: v for k, v in params.items() if v is not None})
        if result.status_code in (401, 403):
            raise PermissionError("委托已失效或当前岗位没有业务权限")
        try:
            body = result.json()
        except ValueError:
            body = {"code": 503, "message": "ERP 查询暂不可用", "data": None}
        return json.dumps(body, ensure_ascii=False)

    @mcp.tool()
    async def part_search(name: str) -> str:
        """按名称或编码查找启用的零部件。"""
        return await read("/api/parts/search", name=name)

    @mcp.tool()
    async def part_query(id: int) -> str:
        """查询零部件公共档案。"""
        return await read(f"/api/parts/get/{id}")

    @mcp.tool()
    async def part_page(current: int = 1, size: int = 10, name: str | None = None) -> str:
        """分页查询启用的零部件。"""
        return await read("/api/parts/page", current=current, size=size, name=name)

    @mcp.tool()
    async def inventory_warning() -> str:
        """列出库存低于预警线的物料。"""
        return await read("/api/inventory/warning")

    @mcp.tool()
    async def inventory_page(current: int = 1, size: int = 10, part_name: str | None = None) -> str:
        """分页查询仓库库存。"""
        return await read("/api/inventory/page", current=current, size=size, partName=part_name)

    @mcp.tool()
    async def inventory_get(id: int) -> str:
        """按物料 ID 查询库存及确认待到货。"""
        return await read(f"/api/inventory/get/{id}")

    @mcp.tool()
    async def replenishment_suggest(part_id: int | None = None) -> str:
        """返回实际库存、已确认待到货、在办需求和建议补货数。"""
        return await read("/api/replenishment/suggest", partId=part_id)
