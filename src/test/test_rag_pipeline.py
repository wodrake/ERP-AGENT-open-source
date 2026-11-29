"""RAG 核心流水线单元测试（纯本地离线可运行，无外部网络或数据库依赖）。"""
from __future__ import annotations

import io
import math
import unittest
from typing import List, Sequence

from src.agent.rag.chunker import StructureAwareChunker
from src.agent.rag.config import RAGConfig
from src.agent.rag.embeddings import EmbeddingProvider, NullEmbeddingProvider
from src.agent.rag.loaders import load_document_bytes, parse_markdown
from src.agent.rag.service import RAGService
from src.agent.rag.store import InMemoryRAGStore


class _FakeSemanticEmbedder(EmbeddingProvider):
    """确定性轻量假向量器：把同义词映射到同一语义维度，验证向量语义召回与 RRF 融合。"""

    mode = "local"
    model_name = "fake-bge-zh"

    _CONCEPTS = (
        ("审批", "批准", "签字", "权限", "门槛", "金额"),
        ("违约", "逾期", "延迟", "扣款", "赔付", "罚款"),
        ("刹车", "制动", "摩擦片", "摩阻", "耐磨", "国标"),
        ("供应商", "准入", "资质", "信用", "评级", "黑名单"),
    )

    @property
    def is_available(self) -> bool:
        return True

    def _encode(self, text: str) -> List[float]:
        vec = []
        for group in self._CONCEPTS:
            vec.append(float(sum(text.count(word) for word in group)))
        norm = math.sqrt(sum(v * v for v in vec))
        if norm <= 1e-12:
            return [0.0 for _ in vec]
        return [v / norm for v in vec]

    def embed_documents(self, texts: Sequence[str]) -> List[List[float]]:
        return [self._encode(t) for t in texts]

    def embed_query(self, text: str) -> List[float]:
        return self._encode(text)


class TestRAGLoadersAndChunker(unittest.TestCase):
    def test_markdown_preserves_heading_breadcrumbs_and_code_blocks(self):
        md = (
            "# 采购管理制度\n"
            "总则说明。\n\n"
            "## 审批权限\n"
            "### 紧急采购\n"
            "金额超过 50,000 元需副总审批。\n"
            "```bash\n"
            "# 这是代码块内的注释，不应被当作标题\n"
            "echo ok\n"
            "```\n"
            "## 验收标准\n"
            "所有刹车片需附带质检报告。\n"
        )
        sections = parse_markdown(md)
        paths = [s.section_path for s in sections]
        self.assertIn("采购管理制度", paths)
        self.assertIn("采购管理制度 > 审批权限 > 紧急采购", paths)
        self.assertIn("采购管理制度 > 验收标准", paths)
        urgent = next(s for s in sections if "紧急采购" in s.section_path)
        self.assertIn("# 这是代码块内的注释", urgent.content)

    def test_docx_loader_extracts_headings_and_tables(self):
        from docx import Document

        doc = Document()
        doc.add_heading("零部件质检规范", level=1)
        doc.add_paragraph("本规范适用于摩托车盘式制动器刹车片。")
        table = doc.add_table(rows=2, cols=2)
        table.cell(0, 0).text = "型号"
        table.cell(0, 1).text = "耐磨标准"
        table.cell(1, 0).text = "BP-2026-X1"
        table.cell(1, 1).text = "GB 5763-2018"

        buf = io.BytesIO()
        doc.save(buf)
        sections = load_document_bytes(buf.getvalue(), "qc_spec.docx")
        self.assertEqual(len(sections), 1)
        self.assertEqual(sections[0].section_path, "零部件质检规范")
        self.assertIn("| 型号 | 耐磨标准 |", sections[0].content)
        self.assertIn("BP-2026-X1", sections[0].content)

    def test_chunker_splits_with_overlap(self):
        long_text = "\n\n".join(
            [f"第{i}段：摩托车零部件采购订单审批流程与质量验收细则说明。" * 3 for i in range(1, 12)]
        )
        chunker = StructureAwareChunker(chunk_size=180, chunk_overlap=40)
        pieces = chunker.split_text(long_text)
        self.assertGreater(len(pieces), 2)
        for p in pieces[:-1]:
            self.assertLessEqual(len(p), 240)


class TestRAGServiceHybridPipeline(unittest.TestCase):
    def _build_service(self, embedder=None) -> RAGService:
        cfg = RAGConfig(
            chunk_size=300,
            chunk_overlap=50,
            vector_weight=0.6,
            bm25_weight=0.4,
            min_vector_similarity=0.1,
            min_bm25_score=0.01,
        )
        return RAGService(
            config=cfg,
            store=InMemoryRAGStore(),
            embedder=embedder or _FakeSemanticEmbedder(),
        )

    def test_ingest_dedup_and_overwrite(self):
        svc = self._build_service()
        raw = "# 采购制度\n单笔采购金额超过 50000 元必须经采购总监与分管副总双签。".encode("utf-8")

        r1 = svc.ingest_bytes(raw, "policy.md", category="policy", persist_file=False)
        self.assertEqual(r1.status, "created")
        self.assertEqual(r1.embedding_mode, "local")
        self.assertGreaterEqual(r1.chunks_indexed, 1)

        r2 = svc.ingest_bytes(raw, "policy.md", category="policy", persist_file=False)
        self.assertEqual(r2.status, "duplicate")
        self.assertEqual(r2.document.doc_id, r1.document.doc_id)

        r3 = svc.ingest_bytes(raw, "policy.md", category="policy", overwrite=True, persist_file=False)
        self.assertEqual(r3.status, "replaced")
        self.assertEqual(r3.document.doc_id, r1.document.doc_id)

    def test_hybrid_retrieval_semantic_and_exact_sku(self):
        svc = self._build_service()
        svc.ingest_bytes(
            (
                "# 采购合同范本\n\n"
                "## 交付与违约条款\n"
                "供应商逾期交付货物每延迟一天，需按合同总价的 0.5% 支付违约金。\n"
            ).encode("utf-8"),
            "supplier_contract.md",
            category="contract",
            persist_file=False,
        )
        svc.ingest_bytes(
            (
                "# 零部件技术手册\n\n"
                "## 制动系统\n"
                "零件编号 BP-9045-PRO 为高温陶瓷刹车片，适配 250cc 排量车型，执行国标 GB 5763。\n"
            ).encode("utf-8"),
            "parts_manual.md",
            category="spec",
            persist_file=False,
        )

        # 语义查询：不含“逾期”“违约金”原词，用“扣款 赔付”靠向量召回
        hits_sem, meta_sem = svc.search("供货拖延怎么扣款赔付", top_k=3)
        self.assertEqual(meta_sem["mode"], "hybrid")
        self.assertTrue(hits_sem)
        self.assertEqual(hits_sem[0].chunk.filename, "supplier_contract.md")
        self.assertIn("[KB-1]", hits_sem[0].format_citation())

        # 精确零件编号查询：靠 BM25 精准命中
        hits_sku, _ = svc.search("BP-9045-PRO 适配什么车型", top_k=3)
        self.assertTrue(hits_sku)
        self.assertEqual(hits_sku[0].chunk.filename, "parts_manual.md")

        # 分类过滤
        hits_filtered, _ = svc.search("刹车片", category="contract", top_k=3)
        self.assertEqual(len(hits_filtered), 0)

    def test_scope_isolation_and_delete(self):
        svc = self._build_service(embedder=NullEmbeddingProvider())
        r_shared = svc.ingest_bytes(
            b"# Shared\nCompany wide procurement rule 10000.",
            "shared.md",
            scope="shared",
            user_id="alice",
            persist_file=False,
        )
        r_alice = svc.ingest_bytes(
            b"# Alice Notes\nSecret supplier negotiation note X99.",
            "alice_note.md",
            scope="private",
            user_id="alice",
            persist_file=False,
        )

        alice_hits, meta = svc.search("X99", user_id="alice")
        self.assertEqual(meta["mode"], "bm25")
        self.assertEqual(len(alice_hits), 1)
        self.assertEqual(alice_hits[0].chunk.doc_id, r_alice.document.doc_id)

        bob_hits, _ = svc.search("X99", user_id="bob")
        self.assertEqual(len(bob_hits), 0)

        bob_shared, _ = svc.search("procurement rule", user_id="bob")
        self.assertEqual(len(bob_shared), 1)
        self.assertEqual(bob_shared[0].chunk.doc_id, r_shared.document.doc_id)

        self.assertTrue(svc.delete_doc(r_alice.document.doc_id))
        self.assertIsNone(svc.get_doc(r_alice.document.doc_id))
        self.assertEqual(len(svc.get_doc_chunks(r_alice.document.doc_id)), 0)

    def test_chunk_context_window(self):
        svc = self._build_service(embedder=NullEmbeddingProvider())
        text = "\n\n".join([f"第{i}节说明：库存安全线与补货规则详述。" * 8 for i in range(1, 6)])
        res = svc.ingest_bytes(text.encode("utf-8"), "sop.txt", category="sop", persist_file=False)
        chunks = svc.get_doc_chunks(res.document.doc_id)
        self.assertGreaterEqual(len(chunks), 3)
        window = svc.get_chunk_context(res.document.doc_id, chunk_index=1, window=1)
        self.assertEqual([c.chunk_index for c in window], [0, 1, 2])


class TestRAGToolsAndAPI(unittest.TestCase):
    def setUp(self):
        from src.agent.rag.service import set_rag_service

        cfg = RAGConfig(
            chunk_size=240,
            chunk_overlap=40,
            vector_weight=0.6,
            bm25_weight=0.4,
            min_vector_similarity=0.1,
            min_bm25_score=0.01,
        )
        self.svc = RAGService(
            config=cfg,
            store=InMemoryRAGStore(),
            embedder=_FakeSemanticEmbedder(),
        )
        set_rag_service(self.svc)

    def tearDown(self):
        from src.agent.rag.service import set_rag_service

        set_rag_service(None)

    def test_rag_tools_search_list_and_expand(self):
        from src.agent.runtime_context import bind_runtime, reset_runtime
        from src.agent.tools.rag_tools import (
            get_chunk_context,
            list_knowledge_docs,
            search_knowledge_base,
        )

        res = self.svc.ingest_bytes(
            (
                "# 采购审批规范\n\n"
                "## 审批门槛\n"
                "单笔采购金额达到 50,000 元及以上，必须由采购总监与分管副总联合审批。\n"
            ).encode("utf-8"),
            "approval_policy.md",
            category="policy",
            persist_file=False,
        )

        tokens = bind_runtime("buyer_01", None)
        try:
            docs_out = list_knowledge_docs.invoke({"category": "policy"})
            self.assertIn("approval_policy.md", docs_out)
            self.assertIn(res.document.doc_id, docs_out)

            search_out = search_knowledge_base.invoke({"query": "5万以上采购需要谁签字批准", "top_k": 3})
            self.assertIn("[KB-1] approval_policy.md", search_out)
            self.assertIn("采购总监", search_out)

            ctx_out = get_chunk_context.invoke(
                {"doc_id": res.document.doc_id, "chunk_index": 0, "window": 1}
            )
            self.assertIn("Chunk #0 [当前命中]", ctx_out)
        finally:
            reset_runtime(tokens)

    def test_fastapi_knowledge_endpoints_e2e(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from src.api_view.api.knowledge import router as knowledge_router

        app = FastAPI()
        app.include_router(knowledge_router)
        client = TestClient(app)

        # 1. 上传文档
        upload_resp = client.post(
            "/api/knowledge/upload",
            files={
                "file": (
                    "brake_spec.md",
                    "# 刹车片验收规范\n\n## 技术参数\n型号 BP-8800 摩擦系数需满足 0.35-0.45，符合 GB 5763。".encode("utf-8"),
                    "text/markdown",
                )
            },
            data={"category": "spec", "scope": "shared", "user_id": "tester"},
        )
        self.assertEqual(upload_resp.status_code, 200, upload_resp.text)
        body = upload_resp.json()
        self.assertEqual(body["status"], "created")
        doc_id = body["document"]["doc_id"]

        # 2. 统计与列表
        stats_resp = client.get("/api/knowledge/stats", params={"user_id": "tester"})
        self.assertEqual(stats_resp.status_code, 200)
        self.assertEqual(stats_resp.json()["document_count"], 1)

        list_resp = client.get("/api/knowledge/docs", params={"user_id": "tester", "category": "spec"})
        self.assertEqual(list_resp.status_code, 200)
        self.assertEqual(list_resp.json()["total"], 1)

        # 3. 查看切片
        chunks_resp = client.get(f"/api/knowledge/docs/{doc_id}/chunks", params={"user_id": "tester"})
        self.assertEqual(chunks_resp.status_code, 200)
        self.assertGreaterEqual(chunks_resp.json()["total"], 1)
        self.assertNotIn("embedding", chunks_resp.json()["chunks"][0])

        # 4. 混合检索
        search_resp = client.post(
            "/api/knowledge/search",
            json={"query": "BP-8800 摩擦系数标准", "top_k": 3, "user_id": "tester"},
        )
        self.assertEqual(search_resp.status_code, 200)
        search_data = search_resp.json()
        self.assertEqual(len(search_data["hits"]), 1)
        self.assertIn("GB 5763", search_data["hits"][0]["content"])

        # 5. 删除文档并验证 404
        del_resp = client.delete(f"/api/knowledge/docs/{doc_id}", params={"user_id": "tester"})
        self.assertEqual(del_resp.status_code, 200)
        self.assertTrue(del_resp.json()["success"])

        missing_resp = client.get(f"/api/knowledge/docs/{doc_id}/chunks", params={"user_id": "tester"})
        self.assertEqual(missing_resp.status_code, 404)


if __name__ == "__main__":
    unittest.main()
