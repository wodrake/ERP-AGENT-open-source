"""Per-request delegation plus service authentication. Never use connection-scoped identity."""
import json
import os

import httpx
from fastmcp.server.dependencies import get_context


def register_parts_mode(mcp):
    async def read(path, *, payload=None, **params):
        root = os.environ["ERP_BASE_URL"].rstrip("/")
        headers = {"Authorization": "Bearer " + os.environ["PARTS_TOOL_SECRET"]}
        meta = get_context().request_context.meta
        handle = meta.model_dump().get("parts/delegation") if meta else None
        if not isinstance(handle, str) or not handle.startswith("agd_"):
            raise ValueError("缺少本次工具调用的委托授权")
        headers["X-Parts-Delegation"] = handle
        async with httpx.AsyncClient(timeout=12, trust_env=False) as client:
            result = await client.request("POST" if payload is not None else "GET", root + path, headers=headers, json=payload,
                                      params={k: v for k, v in params.items() if v is not None})
        if result.status_code in (401, 403):
            raise PermissionError("委托已失效或当前岗位没有业务权限")
        try:
            body = result.json()
        except ValueError:
            body = {"code": 503, "message": "ERP 查询暂不可用", "data": None}
        if result.is_error:
            body = {"code": result.status_code, "message": body.get("message", "业务校验未通过"), "data": None}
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

    @mcp.tool()
    async def pr_submissions() -> str:
        """查询本人最近从助手提交的申请编号。"""
        return await read("/api/workflow/submissions", payload={})

    @mcp.tool()
    async def pr_receipt(pr_id: int) -> str:
        """仓管查询本人申请状态和审批意见。"""
        return await read("/api/workflow/receipt", payload={"prId": pr_id})

    @mcp.tool()
    async def approval_inbox() -> str:
        """主管的待审批清单，不能批准。"""
        return await read("/api/workflow/inbox", payload={})

    @mcp.tool()
    async def quote_compare(pr_id: int) -> str:
        """按申请编号查询申请版本与供应商比价。"""
        return await read("/api/workflow/compare", payload={"prId": pr_id})

    @mcp.tool()
    async def pr_preview(reason: str, due_date: str, lines: list[dict]) -> str:
        """仓管预览申请。日期 YYYY-MM-DD，明细含 partId、quantity、unitPrice。不能提交。"""
        return await read("/api/workflow/pr", payload={"reason": reason, "dueDate": due_date, "lines": lines})

    @mcp.tool()
    async def po_preview(pr_id: int, version: int, supplier_id: int, delivery_date: str, lines: list[dict]) -> str:
        """采购员预览已批准申请的订单。日期 YYYY-MM-DD，明细含 partId、quantity、unitPrice。不能下单。"""
        return await read("/api/workflow/po", payload={
            "prId": pr_id, "version": version, "supplierId": supplier_id,
            "deliveryDate": delivery_date, "lines": lines,
        })
