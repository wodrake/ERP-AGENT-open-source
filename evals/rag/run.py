"""RAG 离线检索质量评测脚本 & 示例知识库一键灌库工具。

用法：
  # 1. 离线跑 BM25 基线评测（零网络、秒级）
  python -m evals.rag.run --mode bm25

  # 2. 使用本地 bge-small-zh-v1.5 跑 Hybrid（向量 + BM25 RRF）评测
  python -m evals.rag.run --mode local

  # 3. 把样例知识库直接灌入当前 MongoDB，方便立即在前端/对话中体验
  python -m evals.rag.run --seed-db
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from src.agent.rag.config import RAGConfig
from src.agent.rag.embeddings import NullEmbeddingProvider, build_embedding_provider
from src.agent.rag.service import RAGService
from src.agent.rag.store import InMemoryRAGStore

SAMPLE_DOCS_DIR = Path(__file__).resolve().parent / "sample_docs"

SAMPLE_CORPUS = [
    ("procurement_policy.md", "policy", "摩托车零部件采购审批制度与供应商分级规范"),
    ("brake_pad_qc_spec.md", "spec", "刹车片与传动链条技术参数与国标验收规范"),
    ("supplier_contract_template.md", "contract", "供应商年度框架采购合同范本"),
]

# (query, expected_filename, expected_keyword_in_top_hit)
EVAL_DATASET = [
    ("单笔采购金额达到 8 万元需要哪些领导审批？", "procurement_policy.md", "分管副总裁"),
    ("超过 20 万的采购单要走什么流程？", "procurement_policy.md", "采购委员会"),
    ("生产线快停线了走紧急采购有什么要求？", "procurement_policy.md", "48 小时"),
    ("供应商连续两季度评为 D 级会怎么处理？", "procurement_policy.md", "黑名单"),
    ("BP-9045-PRO 刹车片执行什么国家标准？", "brake_pad_qc_spec.md", "GB 5763-2018"),
    ("刹车片高温 300 度的摩擦系数底线是多少？", "brake_pad_qc_spec.md", "0.28"),
    ("CH-520-HD 传动链条的最低抗拉强度要求？", "brake_pad_qc_spec.md", "32.0 kN"),
    ("链条来料按什么 AQL 标准抽检？", "brake_pad_qc_spec.md", "AQL 0.65"),
    ("供应商拖延交货怎么扣违约金？", "supplier_contract_template.md", "0.5%"),
    ("A 级供应商的付款账期是几天？", "supplier_contract_template.md", "月结 45 天"),
    ("安全关键件的质保期有多长？", "supplier_contract_template.md", "18 个月"),
    ("来料质检不合格后供应商多久必须换货？", "supplier_contract_template.md", "5 个工作日"),
]


def run_eval(mode: str = "bm25", top_k: int = 5) -> dict:
    provider = "none" if mode == "bm25" else mode
    cfg = RAGConfig(
        embedding_provider=provider,
        chunk_size=360,
        chunk_overlap=60,
    )
    embedder = NullEmbeddingProvider() if mode == "bm25" else build_embedding_provider(cfg)
    svc = RAGService(config=cfg, store=InMemoryRAGStore(), embedder=embedder)

    for fname, cat, desc in SAMPLE_CORPUS:
        svc.ingest_file(
            SAMPLE_DOCS_DIR / fname,
            category=cat,
            description=desc,
            persist_file=False,
        )

    recall_at_1 = 0
    recall_at_3 = 0
    recall_at_5 = 0
    mrr_sum = 0.0
    latencies: list[float] = []
    details = []

    for query, exp_file, exp_kw in EVAL_DATASET:
        hits, meta = svc.search(query, top_k=top_k)
        latencies.append(float(meta.get("latency_ms", 0.0)))

        found_rank = None
        for hit in hits:
            if hit.chunk.filename == exp_file and exp_kw in hit.chunk.content:
                found_rank = hit.rank
                break

        if found_rank is not None:
            if found_rank <= 1:
                recall_at_1 += 1
            if found_rank <= 3:
                recall_at_3 += 1
            if found_rank <= 5:
                recall_at_5 += 1
            mrr_sum += 1.0 / found_rank

        details.append(
            {
                "query": query,
                "expected": f"{exp_file} ({exp_kw})",
                "rank": found_rank,
                "mode": meta.get("mode"),
                "latency_ms": meta.get("latency_ms"),
            }
        )

    n = len(EVAL_DATASET)
    summary = {
        "requested_mode": mode,
        "actual_mode": details[0]["mode"] if details else mode,
        "embedding_model": embedder.model_name,
        "queries": n,
        "recall@1": round(recall_at_1 / n, 4),
        "recall@3": round(recall_at_3 / n, 4),
        "recall@5": round(recall_at_5 / n, 4),
        "mrr": round(mrr_sum / n, 4),
        "avg_latency_ms": round(sum(latencies) / max(1, len(latencies)), 2),
        "details": details,
    }
    return summary


def seed_database() -> None:
    svc = RAGService()
    print(f"Seeding sample knowledge docs into store={svc.store.backend_name} (embedding={svc.embedder.mode})...")
    for fname, cat, desc in SAMPLE_CORPUS:
        res = svc.ingest_file(
            SAMPLE_DOCS_DIR / fname,
            category=cat,
            description=desc,
            scope="shared",
            overwrite=True,
            persist_file=True,
        )
        print(f"  - {fname}: status={res.status}, chunks={res.chunks_indexed}, mode={res.embedding_mode}")
    print("Done! Stats:", json.dumps(svc.stats(), ensure_ascii=False))


def main() -> None:
    parser = argparse.ArgumentParser(description="ERP-AGENT RAG 离线评测与示例灌库")
    parser.add_argument("--mode", choices=["bm25", "local", "openai_compat"], default="bm25")
    parser.add_argument("--top-k", type=int, default=5)
    parser.add_argument("--seed-db", action="store_true", help="将样例文档写入当前配置的知识库存储")
    args = parser.parse_args()

    if args.seed_db:
        seed_database()
        return

    report = run_eval(mode=args.mode, top_k=args.top_k)
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
