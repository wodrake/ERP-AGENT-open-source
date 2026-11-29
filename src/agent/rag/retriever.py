"""双路混合检索器：向量语义检索 + BM25 关键词检索 + RRF 倒数排名融合。"""
from __future__ import annotations

import time
from typing import Any, List, Optional, Tuple

from ..memory.scoring import bm25, tokenize
from .config import RAGConfig
from .embeddings import EmbeddingProvider
from .models import ChunkRecord, SearchHit
from .store import BaseRAGStore


def _cosine_scores(query_vec: list[float], chunks: list[ChunkRecord]) -> list[Optional[float]]:
    """计算 query 与候选切片的余弦相似度（向量已 L2 归一化，点积即余弦相似度）。"""
    if not query_vec:
        return [None] * len(chunks)

    dim = len(query_vec)
    valid_indices: list[int] = []
    valid_vecs: list[list[float]] = []
    for idx, chunk in enumerate(chunks):
        emb = chunk.embedding
        if emb and len(emb) == dim:
            valid_indices.append(idx)
            valid_vecs.append(emb)

    if not valid_indices:
        return [None] * len(chunks)

    scores: list[Optional[float]] = [None] * len(chunks)
    try:
        import numpy as np

        mat = np.asarray(valid_vecs, dtype=np.float32)
        q = np.asarray(query_vec, dtype=np.float32)
        dots = mat @ q
        for pos, val in zip(valid_indices, dots.tolist()):
            scores[pos] = float(val)
    except Exception:
        for pos, vec in zip(valid_indices, valid_vecs):
            scores[pos] = sum(a * b for a, b in zip(query_vec, vec))
    return scores


class HybridRetriever:
    """结合语义向量与中英混合 BM25 的 RRF 混合检索器。"""

    def __init__(
        self,
        store: BaseRAGStore,
        embedder: EmbeddingProvider,
        config: RAGConfig,
    ):
        self.store = store
        self.embedder = embedder
        self.config = config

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
        t0 = time.perf_counter()
        cleaned_query = (query or "").strip()
        k = max(1, min(int(top_k or self.config.default_top_k), self.config.max_top_k))

        if not cleaned_query:
            return [], {
                "mode": "empty",
                "total_candidates": 0,
                "hit_count": 0,
                "latency_ms": 0.0,
            }

        candidates = self.store.query_chunks(
            category=category or None,
            doc_id=doc_id or None,
            user_id=user_id,
            include_shared=include_shared,
        )
        if not candidates:
            return [], {
                "mode": "empty",
                "total_candidates": 0,
                "hit_count": 0,
                "latency_ms": round((time.perf_counter() - t0) * 1000, 2),
            }

        # 1. BM25 路（精确型号/SKU/条款编号保障）
        query_tokens = tokenize(cleaned_query)
        doc_tokens = [tokenize(c.searchable_text()) for c in candidates]
        bm25_raw = bm25(query_tokens, doc_tokens) if query_tokens else [0.0] * len(candidates)

        # 2. Vector 路（语义相似度）
        query_vec: list[float] = []
        if self.embedder.is_available and self.config.vector_weight > 0:
            query_vec = self.embedder.embed_query(cleaned_query)

        vec_raw = _cosine_scores(query_vec, candidates)
        has_vector = any(v is not None for v in vec_raw)

        # 3. RRF 排名融合
        rrf_k = self.config.rrf_k
        vec_ranks: dict[int, int] = {}
        if has_vector:
            vec_order = [
                idx
                for idx, val in sorted(
                    enumerate(vec_raw),
                    key=lambda pair: pair[1] if pair[1] is not None else -1.0,
                    reverse=True,
                )
                if val is not None and val >= self.config.min_vector_similarity
            ]
            for rank_pos, idx in enumerate(vec_order, start=1):
                vec_ranks[idx] = rank_pos

        bm25_ranks: dict[int, int] = {}
        bm25_order = [
            idx
            for idx, val in sorted(
                enumerate(bm25_raw),
                key=lambda pair: pair[1],
                reverse=True,
            )
            if val >= self.config.min_bm25_score
        ]
        for rank_pos, idx in enumerate(bm25_order, start=1):
            bm25_ranks[idx] = rank_pos

        fused_entries: list[tuple[int, float, Optional[float], float]] = []
        v_w = self.config.vector_weight if has_vector else 0.0
        b_w = self.config.bm25_weight if has_vector else 1.0

        active_indices = set(vec_ranks.keys()) | set(bm25_ranks.keys())
        for idx in active_indices:
            score = 0.0
            if idx in vec_ranks and v_w > 0:
                score += v_w / (rrf_k + vec_ranks[idx])
            if idx in bm25_ranks and b_w > 0:
                score += b_w / (rrf_k + bm25_ranks[idx])
            if score > 0:
                fused_entries.append((idx, score, vec_raw[idx], bm25_raw[idx]))

        fused_entries.sort(
            key=lambda item: (
                item[1],
                item[2] if item[2] is not None else -1.0,
                item[3],
            ),
            reverse=True,
        )

        hits: list[SearchHit] = []
        for rank_num, (idx, score, v_score, b_score) in enumerate(fused_entries[:k], start=1):
            hit = SearchHit(
                chunk=candidates[idx],
                score=score,
                rank=rank_num,
                vector_score=v_score,
                bm25_score=b_score,
            )
            hit.citation = hit.format_citation()
            hits.append(hit)

        latency_ms = round((time.perf_counter() - t0) * 1000, 2)
        mode = "hybrid" if has_vector else "bm25"
        meta = {
            "mode": mode,
            "embedding_model": self.embedder.model_name if has_vector else "bm25-only",
            "total_candidates": len(candidates),
            "hit_count": len(hits),
            "top_score": round(hits[0].score, 6) if hits else 0.0,
            "latency_ms": latency_ms,
        }
        return hits, meta
