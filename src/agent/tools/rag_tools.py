"""知识库 RAG 工具：供主 Agent 与子 Agent 按需检索企业制度、SOP、合同、技术规格书与手册。

与 memory_tools.py 遵循相同原则：知识库正文不塞进 system_prompt，靠工具按需精准检索，
并返回带结构化引用标签（[KB-1] 文件名 §章节 / 页码）的证据片段。
"""
from __future__ import annotations

from langchain_core.tools import tool

from ..observability import event as obs_event
from ..rag.config import DEFAULT_RAG_CONFIG
from ..rag.service import get_rag_service
from ..runtime_context import get_current_user_id


@tool
def search_knowledge_base(
    query: str,
    category: str = "",
    top_k: int = 5,
    doc_id: str = "",
) -> str:
    """检索企业知识库（采购制度、审批规范、SOP、供应商合同条款、零部件规格书、验收标准、操作手册）。

    当用户询问以下内容时，必须优先调用本工具获取真实依据，不得凭空编造：
    - 采购制度、审批权限与金额门槛、合规/风控流程、SOP
    - 供应商准入条件、合同条款、违约赔付、质保与结算约定
    - 零部件技术规格参数、国标/行标验收规范、故障排查与选型手册

    注意：实时库存、订单金额、供应商列表等 ERP 动态业务数据请继续调用 MCP 工具。

    Args:
        query: 检索问题或关键词（可包含零件型号、SKU、条款主题等）
        category: 可选文档分类过滤（policy / sop / contract / spec / manual / general），留空表示全库检索
        top_k: 返回最相关的片段数量，默认 5（上限 20）
        doc_id: 可选，限定只在某个文档 ID 内检索

    Returns:
        带编号引用标签（如 [KB-1] 文件名 §章节）的检索结果列表；未命中时会明确说明。
    """
    user_id = get_current_user_id()
    service = get_rag_service()
    k = max(1, min(int(top_k or DEFAULT_RAG_CONFIG.default_top_k), DEFAULT_RAG_CONFIG.max_top_k))

    try:
        hits, meta = service.search(
            query,
            top_k=k,
            category=(category or "").strip().lower() or None,
            doc_id=(doc_id or "").strip() or None,
            user_id=user_id,
            include_shared=True,
        )
    except Exception as exc:
        obs_event("rag.search", success=False)
        return f"检索企业知识库失败: {exc}"

    obs_event(
        "rag.search",
        success=True,
        hybrid=(meta.get("mode") == "hybrid"),
        hit_count=int(meta.get("hit_count", 0)),
        total_candidates=int(meta.get("total_candidates", 0)),
        top_score=float(meta.get("top_score", 0.0)),
        latency_ms=float(meta.get("latency_ms", 0.0)),
    )

    if not hits:
        docs = service.list_docs(user_id=user_id, include_shared=True)
        if not docs:
            return "当前企业知识库中尚无任何已入库文档。请先在「知识库管理」中上传相关制度、合同或手册文档。"
        return (
            f"在知识库中未检索到与“{query}”直接相关的内容（检索模式: {meta.get('mode')}，"
            f"候选切片数: {meta.get('total_candidates', 0)}）。可尝试换用更具体的关键词，或先调用 list_knowledge_docs 查看已入库文档目录。"
        )

    lines = [
        f"共命中 {len(hits)} 条知识库证据（检索模式: {meta.get('mode')}, 耗时: {meta.get('latency_ms')}ms）。"
        "回答时请标注对应的 [KB-编号] 来源引用：",
        "",
    ]
    for hit in hits:
        c = hit.chunk
        score_info = f"score={hit.score:.4f}"
        if hit.vector_score is not None:
            score_info += f", vec={hit.vector_score:.3f}"
        if hit.bm25_score is not None:
            score_info += f", bm25={hit.bm25_score:.2f}"
        lines.append(
            f"### {hit.format_citation()}  "
            f"(doc_id={c.doc_id}, chunk={c.chunk_index}, category={c.category}, {score_info})"
        )
        lines.append(c.content)
        lines.append("")
    return "\n".join(lines).strip()


@tool
def list_knowledge_docs(category: str = "") -> str:
    """查看企业知识库中已入库的文档清单（含文档 ID、文件名、分类、切片数和简介）。

    当不确定知识库里有哪些制度/手册/合同时，或需要定向检索某份文档前，调用本工具。

    Args:
        category: 可选分类过滤（policy / sop / contract / spec / manual / general），留空列出全部
    """
    user_id = get_current_user_id()
    service = get_rag_service()
    try:
        docs = service.list_docs(
            category=(category or "").strip().lower() or None,
            user_id=user_id,
            include_shared=True,
        )
    except Exception as exc:
        return f"获取知识库文档清单失败: {exc}"

    if not docs:
        return "当前知识库中没有符合条件的文档。"

    lines = [f"当前知识库共有 {len(docs)} 份可用文档：", ""]
    lines.append("| doc_id | 文件名 | 分类 | 切片数 | 可见范围 | 更新时间 |")
    lines.append("| --- | --- | --- | --- | --- | --- |")
    for d in docs:
        scope_label = "共享" if d.scope == "shared" else "个人"
        lines.append(
            f"| {d.doc_id} | {d.filename} | {d.category} | {d.chunk_count} | {scope_label} | {d.updated_at} |"
        )
    return "\n".join(lines)


@tool
def get_chunk_context(doc_id: str, chunk_index: int, window: int = 1) -> str:
    """获取某条命中知识切片的前后相邻上下文。

    当 search_knowledge_base 返回的某个片段在关键条款、表格或步骤处被截断时，
    传入其 doc_id 与 chunk_index 调用本工具补全上下文。

    Args:
        doc_id: 文档 ID（由 search_knowledge_base 或 list_knowledge_docs 返回）
        chunk_index: 目标切片序号（从 0 开始）
        window: 向前和向后各扩展几个切片，默认 1（最大 3）
    """
    user_id = get_current_user_id()
    service = get_rag_service()
    safe_window = max(0, min(int(window if window is not None else 1), 3))

    doc = service.get_doc(doc_id)
    if doc is None:
        return f"未找到文档: {doc_id}"
    if doc.scope != "shared" and doc.scope != f"user:{user_id}":
        return f"无权访问该文档: {doc_id}"

    chunks = service.get_chunk_context(doc_id, int(chunk_index), window=safe_window)
    if not chunks:
        return f"未找到文档 {doc_id} 在切片 {chunk_index} 附近的上下文。"

    lines = [f"文档 `{doc.filename}` ({doc_id}) 切片 #{chunk_index} 周边上下文：", ""]
    for c in chunks:
        marker = " [当前命中]" if c.chunk_index == int(chunk_index) else ""
        sec = f" §{c.section_path}" if c.section_path else ""
        page = f" (p.{c.page})" if c.page is not None else ""
        lines.append(f"#### Chunk #{c.chunk_index}{marker}{sec}{page}")
        lines.append(c.content)
        lines.append("")
    return "\n".join(lines).strip()
