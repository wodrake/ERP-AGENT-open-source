# 企业知识库 RAG 系统说明

本模块为 `ERP-AGENT` 增加了 **Agentic Hybrid RAG（双路混合检索增强生成）**能力，用于管理与检索采购制度、审批规范、SOP、供应商合同条款、零部件技术规格书与质检验收手册等非结构化企业知识。

---

## 1. 能力边界

- **ERP 实时业务数据**（库存、订单、供应商、零件价格）$\rightarrow$ 继续通过 **MCP 工具**直连 Java ERP
- **跨会话个人记忆与偏好**（习惯图表类型、历史交互结论）$\rightarrow$ 继续通过 **三层 Memory（`read_memory` / `remember`）**
- **企业制度、合同、规格书、SOP** $\rightarrow$ 通过 **RAG 工具（`search_knowledge_base` / `list_knowledge_docs` / `get_chunk_context`）** 按需检索并强制标注 `[KB-编号]` 来源引用

---

## 2. 核心架构

- **多格式解析（`src/agent/rag/loaders.py`）**：支持 `.md` / `.markdown`（保留标题面包屑）、`.txt`（自动兼容 UTF-8 / GB18030）、`.pdf`（逐页保留页码）、`.docx`（保留标题并将 Word 表格转为 Markdown 表格）。
- **结构感知切分（`src/agent/rag/chunker.py`）**：优先按段落与中英文句子边界切分，默认 `chunk_size=600`、`chunk_overlap=100`，带 SHA-256 文件哈希去重。
- **双路混合检索（`src/agent/rag/retriever.py`）**：
  - **向量语义检索**：默认使用本地轻量中文模型 `BAAI/bge-small-zh-v1.5`（via `fastembed`，约 90MB，免费离线）；也可一键切换至任意 OpenAI 兼容 Embedding API（如硅基流动、阿里云 DashScope、OpenAI、Ollama）。
  - **BM25 关键词检索**：复用 `src/agent/memory/scoring.py` 的中英混合分词，保障零件型号、SKU、国标号与合同编号的精确召回；无向量环境时自动优雅降级为纯 BM25。
  - **RRF 融合**：倒数排名融合两路结果，支持按分类（`category`）、文档（`doc_id`）和可见范围（`shared` / `user:<id>`）过滤。
- **存储复用（`src/agent/rag/store.py`）**：直接复用现有 MongoDB（`erp_agent` 库的 `rag_documents` 与 `rag_chunks` 集合），不额外引入重型独立数据库进程；MongoDB 不可用时回退至内存存储。
- **Harness & Langfuse 联动**：
  - `src/agent/harness_config.yaml` 新增 `knowledge` 任务类型与评审 Rubric，核查来源引用与事实一致性；
  - `src/agent/tools/rag_tools.py` 严格遵循 `metadata_only` 策略向 Langfuse 上报检索命中数、模式、最高分与耗时。

---

## 3. 环境变量配置（`.env`）

默认开箱即用（本地 `BAAI/bge-small-zh-v1.5` + MongoDB）。如需切换至在线 Embedding API 或调整参数，可在 `.env` 中配置：

```env
# 是否启用 RAG（默认 true）
RAG_ENABLED=true

# Embedding 模式：local（默认，本地 fastembed）| openai_compat（在线 API）| none（纯 BM25）
RAG_EMBEDDING_PROVIDER=local
RAG_EMBEDDING_MODEL=BAAI/bge-small-zh-v1.5

# 若切换为 openai_compat，请填写以下两项（例如硅基流动 / DashScope / Ollama）
# RAG_EMBEDDING_PROVIDER=openai_compat
# RAG_EMBEDDING_API_BASE=https://api.siliconflow.cn/v1
# RAG_EMBEDDING_API_KEY=sk-xxxx
# RAG_EMBEDDING_MODEL=BAAI/bge-m3

# 切分与混合权重（可选）
RAG_CHUNK_SIZE=600
RAG_CHUNK_OVERLAP=100
RAG_VECTOR_WEIGHT=0.6
RAG_BM25_WEIGHT=0.4
```

---

## 4. API 与前端入口

- **前端管理抽屉**：启动前后端后，点击左侧边栏的 **「企业知识库（RAG）」** 按钮，即可拖拽上传文档、按分类筛选、预览切片、删除文档或在线调试混合检索。
- **FastAPI 接口**：
  - `GET /api/knowledge/stats`：查看文档数、切片数与当前 Embedding 状态
  - `GET /api/knowledge/docs`：列出当前用户可见文档
  - `POST /api/knowledge/upload`：上传并解析入库文档
  - `GET /api/knowledge/docs/{doc_id}/chunks`：预览文档切片
  - `POST /api/knowledge/search`：在线混合检索调试
  - `DELETE /api/knowledge/docs/{doc_id}`：级联删除文档与切片

---

## 5. 快速体验与评测

```bash
# 1. 运行 RAG 单元测试（纯离线）
python -m unittest src.test.test_rag_pipeline -v

# 2. 运行离线检索评测（BM25 基线）
python -m evals.rag.run --mode bm25

# 3. 运行本地 bge-small-zh-v1.5 混合检索评测
python -m evals.rag.run --mode local

# 4. 一键将 3 份摩托车采购样例知识文档灌入 MongoDB
python -m evals.rag.run --seed-db
```
