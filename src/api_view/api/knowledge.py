"""
企业知识库（RAG）管理与检索 API
支持：文档上传入库（MD/TXT/PDF/DOCX）、文档列表、切片预览、在线检索调试、文档删除、状态统计
"""
from __future__ import annotations

import asyncio
from typing import Optional

from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field

from ...agent.rag.loaders import SUPPORTED_EXTENSIONS
from ...agent.rag.models import SUPPORTED_CATEGORIES
from ...agent.rag.service import get_rag_service

router = APIRouter(prefix="/api/knowledge", tags=["knowledge"])


class KnowledgeSearchRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=2000)
    top_k: int = Field(default=5, ge=1, le=20)
    category: Optional[str] = Field(default=None)
    doc_id: Optional[str] = Field(default=None)
    user_id: str = Field(default="default_user")


@router.get("/stats")
async def get_knowledge_stats(user_id: str = Query(default="default_user")):
    """获取知识库整体状态与索引统计"""
    service = get_rag_service()
    stats = await asyncio.to_thread(service.stats, user_id=user_id)
    return {
        **stats,
        "supported_extensions": sorted(SUPPORTED_EXTENSIONS),
        "supported_categories": list(SUPPORTED_CATEGORIES),
    }


@router.get("/docs")
async def list_knowledge_docs(
    user_id: str = Query(default="default_user"),
    category: Optional[str] = Query(default=None),
):
    """获取当前用户可见的知识库文档列表"""
    service = get_rag_service()
    docs = await asyncio.to_thread(
        service.list_docs,
        category=(category or "").strip().lower() or None,
        user_id=user_id,
        include_shared=True,
    )
    return {
        "documents": [d.to_dict() for d in docs],
        "total": len(docs),
    }


@router.post("/upload")
async def upload_knowledge_doc(
    file: UploadFile = File(...),
    category: str = Form(default="general"),
    scope: str = Form(default="shared"),
    user_id: str = Form(default="default_user"),
    description: str = Form(default=""),
    overwrite: bool = Form(default=False),
):
    """上传并解析入库企业知识文档（支持 .md / .txt / .pdf / .docx）"""
    filename = file.filename or ""
    data = await file.read()
    service = get_rag_service()

    try:
        result = await asyncio.to_thread(
            service.ingest_bytes,
            data,
            filename,
            category=category,
            user_id=user_id,
            scope=scope,
            description=description,
            overwrite=overwrite,
            persist_file=True,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"文档入库失败: {exc}") from exc

    return result.to_dict()


@router.get("/docs/{doc_id}/chunks")
async def get_knowledge_doc_chunks(
    doc_id: str,
    user_id: str = Query(default="default_user"),
):
    """查看指定文档的切片详情（不含原始向量）"""
    service = get_rag_service()
    doc = await asyncio.to_thread(service.get_doc, doc_id)
    if doc is None:
        raise HTTPException(status_code=404, detail=f"文档不存在: {doc_id}")
    if doc.scope != "shared" and doc.scope != f"user:{user_id}":
        raise HTTPException(status_code=403, detail="无权访问该私有文档")

    chunks = await asyncio.to_thread(service.get_doc_chunks, doc_id)
    return {
        "document": doc.to_dict(),
        "chunks": [c.to_dict(include_embedding=False) for c in chunks],
        "total": len(chunks),
    }


@router.delete("/docs/{doc_id}")
async def delete_knowledge_doc(
    doc_id: str,
    user_id: str = Query(default="default_user"),
):
    """删除文档及其全部切片与本地源文件"""
    service = get_rag_service()
    doc = await asyncio.to_thread(service.get_doc, doc_id)
    if doc is None:
        raise HTTPException(status_code=404, detail=f"文档不存在: {doc_id}")
    if doc.scope != "shared" and doc.scope != f"user:{user_id}":
        raise HTTPException(status_code=403, detail="无权删除该私有文档")

    deleted = await asyncio.to_thread(service.delete_doc, doc_id)
    return {"success": deleted, "doc_id": doc_id, "message": f"文档 {doc.filename} 已删除"}


@router.post("/search")
async def search_knowledge(req: KnowledgeSearchRequest):
    """混合检索调试接口（向量 + BM25 RRF）"""
    service = get_rag_service()
    hits, meta = await asyncio.to_thread(
        service.search,
        req.query,
        top_k=req.top_k,
        category=(req.category or "").strip().lower() or None,
        doc_id=(req.doc_id or "").strip() or None,
        user_id=req.user_id,
        include_shared=True,
    )
    return {
        "query": req.query,
        "hits": [h.to_public_dict() for h in hits],
        "meta": meta,
    }
