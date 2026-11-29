"""RAG 存储抽象：支持 MongoDB 持久化存储与内存回退存储（单测零外部依赖）。"""
from __future__ import annotations

import logging
from abc import ABC, abstractmethod
from typing import List, Optional, Sequence

from .models import ChunkRecord, DocumentRecord

logger = logging.getLogger("erp_agent.rag")


def _scope_matches(
    item_scope: str,
    user_id: Optional[str],
    include_shared: bool = True,
) -> bool:
    if user_id is None:
        return True
    if include_shared and item_scope == "shared":
        return True
    return item_scope == f"user:{user_id}"


class BaseRAGStore(ABC):
    """知识库文档与切片存储接口。"""

    backend_name: str = "base"

    @abstractmethod
    def get_document(self, doc_id: str) -> Optional[DocumentRecord]:
        ...

    @abstractmethod
    def find_document_by_hash(self, file_hash: str, scope: str) -> Optional[DocumentRecord]:
        ...

    @abstractmethod
    def list_documents(
        self,
        *,
        category: Optional[str] = None,
        user_id: Optional[str] = None,
        include_shared: bool = True,
    ) -> List[DocumentRecord]:
        ...

    @abstractmethod
    def save_document_and_chunks(
        self,
        document: DocumentRecord,
        chunks: Sequence[ChunkRecord],
    ) -> None:
        ...

    @abstractmethod
    def delete_document(self, doc_id: str) -> bool:
        ...

    @abstractmethod
    def get_chunks_by_doc(self, doc_id: str) -> List[ChunkRecord]:
        ...

    @abstractmethod
    def get_chunk_window(
        self,
        doc_id: str,
        chunk_index: int,
        window: int = 1,
    ) -> List[ChunkRecord]:
        ...

    @abstractmethod
    def query_chunks(
        self,
        *,
        category: Optional[str] = None,
        doc_id: Optional[str] = None,
        user_id: Optional[str] = None,
        include_shared: bool = True,
    ) -> List[ChunkRecord]:
        ...


class InMemoryRAGStore(BaseRAGStore):
    """纯内存 RAG 存储，适用于离线单元测试或无 MongoDB 环境回退。"""

    backend_name = "memory"

    def __init__(self) -> None:
        self._docs: dict[str, DocumentRecord] = {}
        self._chunks: dict[str, list[ChunkRecord]] = {}

    def get_document(self, doc_id: str) -> Optional[DocumentRecord]:
        return self._docs.get(doc_id)

    def find_document_by_hash(self, file_hash: str, scope: str) -> Optional[DocumentRecord]:
        for doc in self._docs.values():
            if doc.file_hash == file_hash and doc.scope == scope:
                return doc
        return None

    def list_documents(
        self,
        *,
        category: Optional[str] = None,
        user_id: Optional[str] = None,
        include_shared: bool = True,
    ) -> List[DocumentRecord]:
        docs = []
        for doc in self._docs.values():
            if category and doc.category != category:
                continue
            if not _scope_matches(doc.scope, user_id, include_shared):
                continue
            docs.append(doc)
        docs.sort(key=lambda d: d.updated_at or d.created_at, reverse=True)
        return docs

    def save_document_and_chunks(
        self,
        document: DocumentRecord,
        chunks: Sequence[ChunkRecord],
    ) -> None:
        self._docs[document.doc_id] = document
        self._chunks[document.doc_id] = sorted(list(chunks), key=lambda c: c.chunk_index)

    def delete_document(self, doc_id: str) -> bool:
        existed = doc_id in self._docs
        self._docs.pop(doc_id, None)
        self._chunks.pop(doc_id, None)
        return existed

    def get_chunks_by_doc(self, doc_id: str) -> List[ChunkRecord]:
        return list(self._chunks.get(doc_id, []))

    def get_chunk_window(
        self,
        doc_id: str,
        chunk_index: int,
        window: int = 1,
    ) -> List[ChunkRecord]:
        chunks = self._chunks.get(doc_id, [])
        lo = max(0, chunk_index - max(0, window))
        hi = chunk_index + max(0, window)
        return [c for c in chunks if lo <= c.chunk_index <= hi]

    def query_chunks(
        self,
        *,
        category: Optional[str] = None,
        doc_id: Optional[str] = None,
        user_id: Optional[str] = None,
        include_shared: bool = True,
    ) -> List[ChunkRecord]:
        out: list[ChunkRecord] = []
        target_docs = [doc_id] if doc_id else list(self._chunks.keys())
        for d_id in target_docs:
            for chunk in self._chunks.get(d_id, []):
                if category and chunk.category != category:
                    continue
                if not _scope_matches(chunk.scope, user_id, include_shared):
                    continue
                out.append(chunk)
        return out


class MongoRAGStore(BaseRAGStore):
    """MongoDB 持久化 RAG 存储（复用项目现有 erp_agent 数据库）。"""

    backend_name = "mongodb"

    def __init__(
        self,
        uri: str = "mongodb://localhost:27017",
        db_name: str = "erp_agent",
        docs_collection: str = "rag_documents",
        chunks_collection: str = "rag_chunks",
        timeout_ms: int = 3000,
    ) -> None:
        from pymongo import MongoClient

        self._client = MongoClient(uri, serverSelectionTimeoutMS=timeout_ms)
        # 快速探测连通性，连不上立即抛错让调用方优雅降级
        self._client.admin.command("ping")
        self._db = self._client[db_name]
        self._docs = self._db[docs_collection]
        self._chunks = self._db[chunks_collection]

        self._docs.create_index("doc_id", unique=True)
        self._docs.create_index([("file_hash", 1), ("scope", 1)])
        self._docs.create_index("category")
        self._chunks.create_index("chunk_id", unique=True)
        self._chunks.create_index([("doc_id", 1), ("chunk_index", 1)])
        self._chunks.create_index([("scope", 1), ("category", 1)])
        logger.info("MongoRAGStore initialized: %s.(%s, %s)", db_name, docs_collection, chunks_collection)

    @staticmethod
    def _build_scope_filter(user_id: Optional[str], include_shared: bool) -> dict:
        if user_id is None:
            return {}
        allowed = [f"user:{user_id}"]
        if include_shared:
            allowed.append("shared")
        return {"scope": {"$in": allowed}}

    def get_document(self, doc_id: str) -> Optional[DocumentRecord]:
        raw = self._docs.find_one({"doc_id": doc_id})
        return DocumentRecord.from_dict(raw) if raw else None

    def find_document_by_hash(self, file_hash: str, scope: str) -> Optional[DocumentRecord]:
        raw = self._docs.find_one({"file_hash": file_hash, "scope": scope})
        return DocumentRecord.from_dict(raw) if raw else None

    def list_documents(
        self,
        *,
        category: Optional[str] = None,
        user_id: Optional[str] = None,
        include_shared: bool = True,
    ) -> List[DocumentRecord]:
        query: dict = self._build_scope_filter(user_id, include_shared)
        if category:
            query["category"] = category
        cursor = self._docs.find(query).sort("updated_at", -1)
        return [DocumentRecord.from_dict(doc) for doc in cursor]

    def save_document_and_chunks(
        self,
        document: DocumentRecord,
        chunks: Sequence[ChunkRecord],
    ) -> None:
        self._docs.replace_one(
            {"doc_id": document.doc_id},
            document.to_dict(),
            upsert=True,
        )
        self._chunks.delete_many({"doc_id": document.doc_id})
        if chunks:
            self._chunks.insert_many([c.to_dict(include_embedding=True) for c in chunks])

    def delete_document(self, doc_id: str) -> bool:
        res = self._docs.delete_one({"doc_id": doc_id})
        self._chunks.delete_many({"doc_id": doc_id})
        return res.deleted_count > 0

    def get_chunks_by_doc(self, doc_id: str) -> List[ChunkRecord]:
        cursor = self._chunks.find({"doc_id": doc_id}).sort("chunk_index", 1)
        return [ChunkRecord.from_dict(c) for c in cursor]

    def get_chunk_window(
        self,
        doc_id: str,
        chunk_index: int,
        window: int = 1,
    ) -> List[ChunkRecord]:
        lo = max(0, chunk_index - max(0, window))
        hi = chunk_index + max(0, window)
        cursor = self._chunks.find(
            {"doc_id": doc_id, "chunk_index": {"$gte": lo, "$lte": hi}}
        ).sort("chunk_index", 1)
        return [ChunkRecord.from_dict(c) for c in cursor]

    def query_chunks(
        self,
        *,
        category: Optional[str] = None,
        doc_id: Optional[str] = None,
        user_id: Optional[str] = None,
        include_shared: bool = True,
    ) -> List[ChunkRecord]:
        query: dict = self._build_scope_filter(user_id, include_shared)
        if category:
            query["category"] = category
        if doc_id:
            query["doc_id"] = doc_id
        cursor = self._chunks.find(query)
        return [ChunkRecord.from_dict(c) for c in cursor]
