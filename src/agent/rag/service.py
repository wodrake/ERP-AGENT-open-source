"""RAG 服务统一门面（文档入库、去重、混合检索、上下文扩展、删除、重建索引）。"""
from __future__ import annotations

import hashlib
import logging
import threading
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, List, Optional, Tuple

from .chunker import StructureAwareChunker
from .config import DEFAULT_RAG_CONFIG, RAGConfig
from .embeddings import EmbeddingProvider, build_embedding_provider
from .loaders import is_supported_filename, load_document_bytes
from .models import ChunkRecord, DocumentRecord, IngestResult, SearchHit
from .retriever import HybridRetriever
from .store import BaseRAGStore, InMemoryRAGStore, MongoRAGStore

logger = logging.getLogger("erp_agent.rag")


def _now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _normalize_scope(scope: str, user_id: str) -> str:
    clean = (scope or "shared").strip().lower()
    if clean in {"shared", "public", "global"}:
        return "shared"
    if clean.startswith("user:"):
        return clean
    return f"user:{user_id or 'default_user'}"


class RAGService:
    """企业知识库 RAG 核心服务。"""

    def __init__(
        self,
        config: Optional[RAGConfig] = None,
        store: Optional[BaseRAGStore] = None,
        embedder: Optional[EmbeddingProvider] = None,
    ):
        self.config = config or DEFAULT_RAG_CONFIG
        self.store = store or self._build_default_store(self.config)
        self.embedder = embedder or build_embedding_provider(self.config)
        self.chunker = StructureAwareChunker(
            chunk_size=self.config.chunk_size,
            chunk_overlap=self.config.chunk_overlap,
            min_chunk_size=self.config.min_chunk_size,
        )
        self.retriever = HybridRetriever(self.store, self.embedder, self.config)
        self._upload_dir = Path(self.config.upload_dir)

    @staticmethod
    def _build_default_store(config: RAGConfig) -> BaseRAGStore:
        try:
            return MongoRAGStore(
                uri=config.mongodb_uri,
                db_name=config.mongodb_db_name,
                docs_collection=config.docs_collection,
                chunks_collection=config.chunks_collection,
            )
        except Exception as exc:
            logger.warning(
                "MongoRAGStore unavailable (%s); falling back to InMemoryRAGStore",
                exc,
            )
            return InMemoryRAGStore()

    def _persist_source_file(self, doc_id: str, filename: str, data: bytes) -> str:
        try:
            self._upload_dir.mkdir(parents=True, exist_ok=True)
            safe_name = Path(filename).name.replace(" ", "_")
            target = self._upload_dir / f"{doc_id}_{safe_name}"
            target.write_bytes(data)
            return str(target)
        except Exception as exc:
            logger.warning("Failed to persist source file for %s: %s", filename, exc)
            return ""

    def ingest_bytes(
        self,
        data: bytes,
        filename: str,
        *,
        category: str = "general",
        user_id: str = "default_user",
        scope: str = "shared",
        description: str = "",
        overwrite: bool = False,
        persist_file: bool = True,
    ) -> IngestResult:
        if not filename or not is_supported_filename(filename):
            raise ValueError(f"不支持的文件格式: {filename}")

        max_bytes = self.config.max_file_size_mb * 1024 * 1024
        if len(data) > max_bytes:
            raise ValueError(f"文件大小超过限制 ({self.config.max_file_size_mb} MB)")
        if not data:
            raise ValueError("上传的文件为空")

        norm_scope = _normalize_scope(scope, user_id)
        norm_category = (category or "general").strip().lower() or "general"
        file_hash = hashlib.sha256(data).hexdigest()

        existing = self.store.find_document_by_hash(file_hash, norm_scope)
        if existing and not overwrite:
            return IngestResult(
                document=existing,
                status="duplicate",
                chunks_indexed=existing.chunk_count,
                embedding_mode=existing.embedding_mode,
            )

        doc_id = existing.doc_id if existing else f"doc_{uuid.uuid4().hex[:12]}"
        sections = load_document_bytes(data, filename)
        if not sections:
            raise ValueError(f"无法从文件 '{filename}' 提取有效文本内容")

        chunks = self.chunker.chunk_sections(
            sections,
            doc_id=doc_id,
            filename=Path(filename).name,
            category=norm_category,
            scope=norm_scope,
            owner_id=user_id,
        )
        if not chunks:
            raise ValueError(f"文件 '{filename}' 切分结果为空")

        embedding_mode = "bm25"
        if self.embedder.is_available:
            texts = [c.searchable_text() for c in chunks]
            vectors = self.embedder.embed_documents(texts)
            if vectors and len(vectors) == len(chunks) and any(vectors):
                for chunk, vec in zip(chunks, vectors):
                    chunk.embedding = vec if vec else None
                embedding_mode = self.embedder.mode

        stored_path = (
            self._persist_source_file(doc_id, filename, data)
            if persist_file
            else ""
        )
        now = _now_iso()
        doc = DocumentRecord(
            doc_id=doc_id,
            filename=Path(filename).name,
            file_ext=Path(filename).suffix.lower(),
            file_hash=file_hash,
            file_size=len(data),
            category=norm_category,
            scope=norm_scope,
            owner_id=user_id,
            chunk_count=len(chunks),
            status="indexed",
            embedding_model=self.embedder.model_name if embedding_mode != "bm25" else "bm25-only",
            embedding_mode=embedding_mode,
            description=(description or "").strip(),
            stored_path=stored_path,
            created_at=existing.created_at if existing else now,
            updated_at=now,
        )
        self.store.save_document_and_chunks(doc, chunks)
        status = "replaced" if existing else "created"
        logger.info(
            "RAG ingested %s (%s): doc_id=%s chunks=%d mode=%s",
            doc.filename,
            status,
            doc.doc_id,
            len(chunks),
            embedding_mode,
        )
        return IngestResult(
            document=doc,
            status=status,
            chunks_indexed=len(chunks),
            embedding_mode=embedding_mode,
        )

    def ingest_file(
        self,
        path: str | Path,
        *,
        category: str = "general",
        user_id: str = "default_user",
        scope: str = "shared",
        description: str = "",
        overwrite: bool = False,
        persist_file: bool = False,
    ) -> IngestResult:
        file_path = Path(path)
        return self.ingest_bytes(
            file_path.read_bytes(),
            file_path.name,
            category=category,
            user_id=user_id,
            scope=scope,
            description=description,
            overwrite=overwrite,
            persist_file=persist_file,
        )

    def search(
        self,
        query: str,
        *,
        top_k: Optional[int] = None,
        category: Optional[str] = None,
        doc_id: Optional[str] = None,
        user_id: Optional[str] = None,
        include_shared: bool = True,
    ) -> Tuple[List[SearchHit], dict[str, Any]]:
        return self.retriever.search(
            query,
            top_k=top_k,
            category=category,
            doc_id=doc_id,
            user_id=user_id,
            include_shared=include_shared,
        )

    def list_docs(
        self,
        *,
        category: Optional[str] = None,
        user_id: Optional[str] = None,
        include_shared: bool = True,
    ) -> List[DocumentRecord]:
        return self.store.list_documents(
            category=category or None,
            user_id=user_id,
            include_shared=include_shared,
        )

    def get_doc(self, doc_id: str) -> Optional[DocumentRecord]:
        return self.store.get_document(doc_id)

    def get_doc_chunks(self, doc_id: str) -> List[ChunkRecord]:
        return self.store.get_chunks_by_doc(doc_id)

    def get_chunk_context(
        self,
        doc_id: str,
        chunk_index: int,
        window: int = 1,
    ) -> List[ChunkRecord]:
        return self.store.get_chunk_window(doc_id, chunk_index, window=window)

    def delete_doc(self, doc_id: str) -> bool:
        doc = self.store.get_document(doc_id)
        if doc and doc.stored_path:
            try:
                p = Path(doc.stored_path)
                if p.exists() and p.is_file():
                    p.unlink()
            except Exception as exc:
                logger.warning("Failed to remove stored file %s: %s", doc.stored_path, exc)
        return self.store.delete_document(doc_id)

    def stats(self, *, user_id: Optional[str] = None) -> dict[str, Any]:
        docs = self.list_docs(user_id=user_id, include_shared=True)
        categories: dict[str, int] = {}
        total_chunks = 0
        for d in docs:
            categories[d.category] = categories.get(d.category, 0) + 1
            total_chunks += d.chunk_count
        return {
            "enabled": self.config.enabled,
            "store_backend": self.store.backend_name,
            "embedding_provider": self.embedder.mode,
            "embedding_model": self.embedder.model_name,
            "document_count": len(docs),
            "chunk_count": total_chunks,
            "categories": categories,
        }


_singleton_lock = threading.Lock()
_singleton_service: Optional[RAGService] = None


def get_rag_service() -> RAGService:
    """获取进程级共享 RAGService 单例。"""
    global _singleton_service
    if _singleton_service is not None:
        return _singleton_service
    with _singleton_lock:
        if _singleton_service is None:
            _singleton_service = RAGService()
        return _singleton_service


def set_rag_service(service: Optional[RAGService]) -> None:
    """测试注入或重置 RAGService 单例。"""
    global _singleton_service
    with _singleton_lock:
        _singleton_service = service
