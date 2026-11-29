"""RAG 核心数据模型（纯标准库 dataclass）。"""
from __future__ import annotations

from dataclasses import dataclass, field, asdict
from typing import Any, Optional


SUPPORTED_CATEGORIES = (
    "policy",     # 采购制度 / 审批规范
    "sop",        # 标准作业流程
    "contract",   # 供应商合同 / 协议条款
    "spec",       # 零部件技术规格书 / 质检标准
    "manual",     # 维修 / 选型 / 操作手册
    "general",    # 通用知识文档
)


@dataclass
class ParsedSection:
    """文档解析后的逻辑段落/章节。"""

    content: str
    section_path: str = ""
    page: Optional[int] = None
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass
class DocumentRecord:
    """知识库文档元数据记录。"""

    doc_id: str
    filename: str
    file_ext: str
    file_hash: str
    file_size: int
    category: str = "general"
    scope: str = "shared"       # "shared" 或 "user:<user_id>"
    owner_id: str = "default_user"
    chunk_count: int = 0
    status: str = "indexed"     # "indexed" | "failed"
    embedding_model: str = ""
    embedding_mode: str = "bm25"
    description: str = ""
    stored_path: str = ""
    created_at: str = ""
    updated_at: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "DocumentRecord":
        payload = {k: v for k, v in data.items() if k != "_id"}
        return cls(**payload)


@dataclass
class ChunkRecord:
    """文档切片记录（含可选向量）。"""

    chunk_id: str
    doc_id: str
    chunk_index: int
    content: str
    filename: str
    section_path: str = ""
    page: Optional[int] = None
    category: str = "general"
    scope: str = "shared"
    owner_id: str = "default_user"
    char_count: int = 0
    embedding: Optional[list[float]] = None
    metadata: dict[str, Any] = field(default_factory=dict)

    def searchable_text(self) -> str:
        """拼接标题与正文，用于向量化与 BM25 索引。"""
        parts = []
        if self.filename:
            parts.append(self.filename)
        if self.section_path:
            parts.append(self.section_path)
        parts.append(self.content)
        return "\n".join(parts)

    def to_dict(self, include_embedding: bool = True) -> dict[str, Any]:
        data = asdict(self)
        if not include_embedding:
            data.pop("embedding", None)
        return data

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ChunkRecord":
        payload = {k: v for k, v in data.items() if k != "_id"}
        return cls(**payload)


@dataclass
class SearchHit:
    """混合检索单条命中结果。"""

    chunk: ChunkRecord
    score: float
    rank: int
    vector_score: Optional[float] = None
    bm25_score: Optional[float] = None
    citation: str = ""

    def format_citation(self) -> str:
        if self.citation:
            return self.citation
        loc_parts = []
        if self.chunk.section_path:
            loc_parts.append(f"§{self.chunk.section_path}")
        if self.chunk.page is not None:
            loc_parts.append(f"p.{self.chunk.page}")
        loc = f" ({', '.join(loc_parts)})" if loc_parts else ""
        return f"[KB-{self.rank}] {self.chunk.filename}{loc}"

    def to_public_dict(self) -> dict[str, Any]:
        return {
            "rank": self.rank,
            "citation": self.format_citation(),
            "score": round(self.score, 6),
            "vector_score": round(self.vector_score, 4) if self.vector_score is not None else None,
            "bm25_score": round(self.bm25_score, 4) if self.bm25_score is not None else None,
            "doc_id": self.chunk.doc_id,
            "chunk_id": self.chunk.chunk_id,
            "chunk_index": self.chunk.chunk_index,
            "filename": self.chunk.filename,
            "category": self.chunk.category,
            "section_path": self.chunk.section_path,
            "page": self.chunk.page,
            "content": self.chunk.content,
        }


@dataclass
class IngestResult:
    """文档入库返回结果。"""

    document: DocumentRecord
    status: str                  # "created" | "duplicate" | "replaced"
    chunks_indexed: int
    embedding_mode: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "status": self.status,
            "chunks_indexed": self.chunks_indexed,
            "embedding_mode": self.embedding_mode,
            "document": self.document.to_dict(),
        }
