"""RAG 核心配置（环境变量驱动，支持本地向量 / 在线兼容 API / 纯 BM25 降级）。"""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[3]


def _env_str(name: str, default: str) -> str:
    val = os.getenv(name)
    return val.strip() if val is not None and val.strip() != "" else default


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default


def _env_float(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default


def _env_bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class RAGConfig:
    """企业知识库 RAG 配置项。"""

    enabled: bool = True
    # local (fastembed) | openai_compat | none
    embedding_provider: str = "local"
    embedding_model: str = "BAAI/bge-small-zh-v1.5"
    embedding_api_base: str = ""
    embedding_api_key: str = ""
    embedding_cache_dir: str = ""
    embedding_timeout: float = 30.0
    embedding_batch_size: int = 32

    # 切分参数（字符粒度，兼容中英文）
    chunk_size: int = 600
    chunk_overlap: int = 100
    min_chunk_size: int = 20

    # 检索与混合排序参数
    default_top_k: int = 5
    max_top_k: int = 20
    vector_weight: float = 0.6
    bm25_weight: float = 0.4
    rrf_k: int = 60
    min_vector_similarity: float = 0.25
    min_bm25_score: float = 0.05

    # 存储配置（复用现有 MongoDB）
    mongodb_uri: str = "mongodb://localhost:27017"
    mongodb_db_name: str = "erp_agent"
    docs_collection: str = "rag_documents"
    chunks_collection: str = "rag_chunks"
    upload_dir: str = str(PROJECT_ROOT / "data" / "rag_uploads")
    max_file_size_mb: int = 20

    @classmethod
    def from_env(cls) -> "RAGConfig":
        default_cache = str(PROJECT_ROOT / "data" / "rag_cache")
        return cls(
            enabled=_env_bool("RAG_ENABLED", True),
            embedding_provider=_env_str("RAG_EMBEDDING_PROVIDER", "local").lower(),
            embedding_model=_env_str("RAG_EMBEDDING_MODEL", "BAAI/bge-small-zh-v1.5"),
            embedding_api_base=_env_str("RAG_EMBEDDING_API_BASE", ""),
            embedding_api_key=_env_str("RAG_EMBEDDING_API_KEY", ""),
            embedding_cache_dir=_env_str("RAG_EMBEDDING_CACHE_DIR", default_cache),
            embedding_timeout=_env_float("RAG_EMBEDDING_TIMEOUT", 30.0),
            embedding_batch_size=max(1, _env_int("RAG_EMBEDDING_BATCH_SIZE", 32)),
            chunk_size=max(100, _env_int("RAG_CHUNK_SIZE", 600)),
            chunk_overlap=max(0, _env_int("RAG_CHUNK_OVERLAP", 100)),
            min_chunk_size=max(1, _env_int("RAG_MIN_CHUNK_SIZE", 20)),
            default_top_k=max(1, _env_int("RAG_TOP_K", 5)),
            max_top_k=max(1, _env_int("RAG_MAX_TOP_K", 20)),
            vector_weight=max(0.0, _env_float("RAG_VECTOR_WEIGHT", 0.6)),
            bm25_weight=max(0.0, _env_float("RAG_BM25_WEIGHT", 0.4)),
            rrf_k=max(1, _env_int("RAG_RRF_K", 60)),
            min_vector_similarity=_env_float("RAG_MIN_VECTOR_SIMILARITY", 0.25),
            min_bm25_score=_env_float("RAG_MIN_BM25_SCORE", 0.05),
            mongodb_uri=_env_str("MONGODB_URI", "mongodb://localhost:27017"),
            mongodb_db_name=_env_str("MONGODB_DB_NAME", "erp_agent"),
            docs_collection=_env_str("RAG_DOCS_COLLECTION", "rag_documents"),
            chunks_collection=_env_str("RAG_CHUNKS_COLLECTION", "rag_chunks"),
            upload_dir=_env_str("RAG_UPLOAD_DIR", str(PROJECT_ROOT / "data" / "rag_uploads")),
            max_file_size_mb=max(1, _env_int("RAG_MAX_FILE_SIZE_MB", 20)),
        )


try:
    from .. import env_utils as _env_utils  # noqa: F401
except Exception:
    pass

DEFAULT_RAG_CONFIG = RAGConfig.from_env()
