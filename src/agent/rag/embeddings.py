"""可插拔 Embedding 提供器：支持本地 fastembed、OpenAI 兼容 API 与无向量降级。"""
from __future__ import annotations

import logging
import math
import threading
from abc import ABC, abstractmethod
from pathlib import Path
from typing import List, Optional, Sequence

from .config import RAGConfig

logger = logging.getLogger("erp_agent.rag")

_BGE_ZH_QUERY_PREFIX = "为这个句子生成表示以用于检索相关文章："


def _l2_normalize(vec: Sequence[float]) -> List[float]:
    norm = math.sqrt(sum(float(x) * float(x) for x in vec))
    if norm <= 1e-12:
        return [0.0 for _ in vec]
    return [float(x) / norm for x in vec]


class EmbeddingProvider(ABC):
    """向量生成统一接口。"""

    mode: str = "none"
    model_name: str = ""

    @property
    def is_available(self) -> bool:
        return False

    @abstractmethod
    def embed_documents(self, texts: Sequence[str]) -> List[List[float]]:
        """批量编码文档切片，返回 L2 归一化后的向量列表。"""

    @abstractmethod
    def embed_query(self, text: str) -> List[float]:
        """编码单条检索查询，返回 L2 归一化向量。"""


class NullEmbeddingProvider(EmbeddingProvider):
    """纯 BM25 降级模式占位提供器。"""

    mode = "none"
    model_name = "bm25-only"

    @property
    def is_available(self) -> bool:
        return False

    def embed_documents(self, texts: Sequence[str]) -> List[List[float]]:
        return [[] for _ in texts]

    def embed_query(self, text: str) -> List[float]:
        return []


class FastEmbedProvider(EmbeddingProvider):
    """本地轻量 ONNX 向量模型（默认 BAAI/bge-small-zh-v1.5，90MB，免费离线）。

    采用懒加载：只在首次向量化或检索时加载模型，避免拖慢 FastAPI 启动。
    如果本地模型因离线且无缓存而加载失败，会自动标记为不可用并回退到 BM25。
    """

    mode = "local"

    def __init__(
        self,
        model_name: str = "BAAI/bge-small-zh-v1.5",
        cache_dir: Optional[str] = None,
        batch_size: int = 32,
    ):
        self.model_name = model_name
        self.cache_dir = cache_dir
        self.batch_size = max(1, batch_size)
        self._model = None
        self._load_failed = False
        self._lock = threading.Lock()

    def _ensure_model(self):
        if self._model is not None:
            return self._model
        if self._load_failed:
            return None
        with self._lock:
            if self._model is not None:
                return self._model
            if self._load_failed:
                return None
            try:
                from fastembed import TextEmbedding

                kwargs = {"model_name": self.model_name}
                if self.cache_dir:
                    Path(self.cache_dir).mkdir(parents=True, exist_ok=True)
                    kwargs["cache_dir"] = self.cache_dir
                logger.info("Loading local FastEmbed model: %s", self.model_name)
                self._model = TextEmbedding(**kwargs)
                return self._model
            except Exception as exc:
                self._load_failed = True
                logger.warning(
                    "FastEmbed model '%s' unavailable (%s); falling back to BM25-only retrieval",
                    self.model_name,
                    exc,
                )
                return None

    @property
    def is_available(self) -> bool:
        return not self._load_failed

    def _format_query(self, text: str) -> str:
        lower = self.model_name.lower()
        if "bge" in lower and "zh" in lower and not text.startswith(_BGE_ZH_QUERY_PREFIX):
            return f"{_BGE_ZH_QUERY_PREFIX}{text}"
        return text

    def embed_documents(self, texts: Sequence[str]) -> List[List[float]]:
        if not texts:
            return []
        model = self._ensure_model()
        if model is None:
            return [[] for _ in texts]
        vectors = list(model.embed(list(texts), batch_size=self.batch_size))
        return [_l2_normalize(v.tolist() if hasattr(v, "tolist") else v) for v in vectors]

    def embed_query(self, text: str) -> List[float]:
        if not text:
            return []
        model = self._ensure_model()
        if model is None:
            return []
        formatted = self._format_query(text)
        vectors = list(model.embed([formatted], batch_size=1))
        if not vectors:
            return []
        v = vectors[0]
        return _l2_normalize(v.tolist() if hasattr(v, "tolist") else v)


class OpenAICompatEmbeddingProvider(EmbeddingProvider):
    """OpenAI 兼容 Embedding API 提供器（适配硅基流动 / DashScope / OpenAI / Ollama / vLLM）。"""

    mode = "openai_compat"

    def __init__(
        self,
        base_url: str,
        api_key: str,
        model_name: str,
        timeout: float = 30.0,
        batch_size: int = 32,
    ):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model_name = model_name
        self.timeout = timeout
        self.batch_size = max(1, batch_size)
        self._failed = False

    @property
    def is_available(self) -> bool:
        return bool(self.base_url and self.model_name) and not self._failed

    def _request_batch(self, batch: Sequence[str]) -> List[List[float]]:
        import httpx

        url = f"{self.base_url}/embeddings"
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"

        payload = {"model": self.model_name, "input": list(batch)}
        with httpx.Client(timeout=self.timeout) as client:
            resp = client.post(url, headers=headers, json=payload)
            resp.raise_for_status()
            body = resp.json()

        data = sorted(body.get("data", []), key=lambda item: item.get("index", 0))
        return [_l2_normalize(item["embedding"]) for item in data]

    def embed_documents(self, texts: Sequence[str]) -> List[List[float]]:
        if not texts or not self.is_available:
            return [[] for _ in texts]
        results: list[list[float]] = []
        try:
            for start in range(0, len(texts), self.batch_size):
                batch = texts[start : start + self.batch_size]
                results.extend(self._request_batch(batch))
            return results
        except Exception as exc:
            logger.warning("OpenAI-compatible embedding request failed (%s); falling back to BM25", exc)
            return [[] for _ in texts]

    def embed_query(self, text: str) -> List[float]:
        if not text or not self.is_available:
            return []
        vecs = self.embed_documents([text])
        return vecs[0] if vecs else []


def build_embedding_provider(config: RAGConfig) -> EmbeddingProvider:
    """按配置构造 Embedding Provider，失败或配置不完整时降级为 BM25。"""
    provider = (config.embedding_provider or "local").strip().lower()
    if provider in {"none", "bm25", "off", "disabled"}:
        return NullEmbeddingProvider()

    if provider in {"openai", "openai_compat", "api"}:
        if not config.embedding_api_base:
            logger.warning(
                "RAG_EMBEDDING_PROVIDER=%s but RAG_EMBEDDING_API_BASE is empty; falling back to BM25",
                provider,
            )
            return NullEmbeddingProvider()
        return OpenAICompatEmbeddingProvider(
            base_url=config.embedding_api_base,
            api_key=config.embedding_api_key,
            model_name=config.embedding_model,
            timeout=config.embedding_timeout,
            batch_size=config.embedding_batch_size,
        )

    # 默认 local (fastembed)
    return FastEmbedProvider(
        model_name=config.embedding_model,
        cache_dir=config.embedding_cache_dir or None,
        batch_size=config.embedding_batch_size,
    )
