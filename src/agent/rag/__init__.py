"""ERP-AGENT 企业知识库 RAG 模块。"""
from .config import DEFAULT_RAG_CONFIG, RAGConfig
from .models import (
    SUPPORTED_CATEGORIES,
    ChunkRecord,
    DocumentRecord,
    IngestResult,
    ParsedSection,
    SearchHit,
)
from .service import RAGService, get_rag_service, set_rag_service

__all__ = [
    "DEFAULT_RAG_CONFIG",
    "RAGConfig",
    "SUPPORTED_CATEGORIES",
    "ChunkRecord",
    "DocumentRecord",
    "IngestResult",
    "ParsedSection",
    "SearchHit",
    "RAGService",
    "get_rag_service",
    "set_rag_service",
]
