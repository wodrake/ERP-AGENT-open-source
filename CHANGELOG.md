# Changelog · 更新日志

本文件按时间倒序记录 **ERP-AGENT** 的重要功能演进、工程修复、评测口径与验证结果。  
格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。

---

## [2026-12-18] 7 层 Docker 沙箱兼容性修复、大图下载与评审流净化

### 修复
- **Docker `--read-only` 沙箱文件上传兼容（`src/agent/backends/custom_opensandbox.py`、`sandbox_setup.py`、`main_agent.py`）**：
  - 兼容新版 Docker Engine（API 1.55）对 `--read-only` 容器及 `tmpfs` 子目录拒绝 `put_archive`（400/404）的行为：新增 `_put_archive_safe()`，失败时自动回退至 `exec_create` + `stdin` 管道流式执行 `tar --no-same-permissions --no-same-owner` 解压，完整保留 7 层安全隔离（`--read-only` + `seccomp` + `cap-drop ALL`）。
  - 在 `tmpfs` 中新增 `/large_tool_results`（64m）可写挂载点，支持大工具结果在只读容器内原生落盘；项目初始化上传跳过 `rag_cache`、`logs` 与 `.run`，沙箱冷启动由 ~27 s 降至 **~2.5 s**。
- **`seccomp.json` 现代 glibc / Python 兼容（`src/agent/backends/seccomp.json`）**：
  - 在 `SCMP_ACT_ALLOW` 白名单补齐 `faccessat2`、`fchmodat2` 与 `ioctl`，解决 Debian 12 / Python 3.11+ 在容器内直接执行 `python script.py` 及 `generate_chart` 报 `[Errno 1] Operation not permitted` 的问题。
- **沙箱大图下载截断与容器绑定修复（`custom_opensandbox.py`、`src/agent/tools/download_sandbox_file.py`、`chart_generator.py`）**：
  - `read_file_bytes()` 与 `download_files()` 改为直连 `exec_run(["base64", path])`，消除 `execute()` 100 KB 截断导致 >73 KB 高清 PNG 无法下载的问题。
  - `download_sandbox_file` 与 `list_sandbox_files` 优先走当前会话绑定的 `get_sandbox()`，避免误连历史遗留容器；`generate_chart` 检测到 `matplotlib`/`numpy` 已预装时跳过离线 `pip install`。
- **思考模式长输出与内部评审流净化（`src/agent/config.py`、`middlewares/json_grader.py`、`src/api_view/api/chat.py`）**：
  - `LLM_MAX_TOKENS` 默认值由 `4096` 提升至 `16384`（支持环境变量覆盖），避免思考模式下长表输出将额度耗尽于推理过程导致正文为空。
  - 为 `JsonModeRubricMiddleware` 打上 `internal_grader` 标签，并在 `chat.py` 仅向前端流式输出 AI 消息，彻底阻止内部评审器 JSON 与 `RubricMiddleware` 内部提示泄漏进用户聊天气泡。

### 验证
- `/health` 恢复全绿 `status: ok`（`mode: docker`、`seccomp: enforced`、`local_fallback: false`）。
- 7 层只读 + `seccomp` 沙箱实测：`python script.py` 退出码 0、`generate_chart` 2 s 内生成 PNG、`download_sandbox_file` 及 220 KB 二进制往返 SHA-256 字节级一致。
- 端到端重跑「查询所有零部件的库存和价格信息」与「对所有供应商进行综合分析并生成对比图表」，完整输出结构化明细与 PNG 图表，无超限中断与评审文本泄漏。

---

## [2026-11-29] 企业知识库（Agentic Hybrid RAG）与一键启停脚本

### 新增
- **全栈 Agentic Hybrid RAG 引擎（`src/agent/rag/`）**：
  - 多格式解析：支持 `.md` / `.markdown`（保留标题面包屑）、`.txt`（兼容 UTF-8 / GB18030）、`.pdf`（逐页保留页码）、`.docx`（保留标题层级并将 Word 表格转为 Markdown 表格）。
  - 结构感知切分 + SHA-256 去重与覆盖更新，复用现有 MongoDB（`rag_documents` / `rag_chunks` 集合），无 MongoDB 时优雅降级为内存存储。
  - 双路混合检索：本地轻量中文向量模型 `BAAI/bge-small-zh-v1.5`（via `fastembed`，约 90MB，免费离线）+ 中英混合分词 BM25 + RRF 倒数排名融合；支持切换至任意 OpenAI 兼容 Embedding API（硅基流动 / DashScope / OpenAI / Ollama），无向量环境自动降级为纯 BM25。
- **Agent 工具与 Harness / Langfuse 联动**：
  - 新增 `search_knowledge_base`、`list_knowledge_docs`、`get_chunk_context` 工具，挂载至主 Agent 及采购分析/下单子 Agent。
  - `src/agent/harness_config.yaml` 新增 `knowledge` 任务类型与评审 Rubric，校验 `[KB-编号]` 来源引用与事实一致性；检索指标按 `metadata_only` 策略接入 Langfuse。
- **FastAPI 接口与 Next.js 知识库抽屉**：
  - 新增 `/api/knowledge/{stats,docs,upload,search}` 与切片预览/级联删除接口。
  - 侧边栏新增「企业知识库（RAG）」抽屉，支持拖拽上传、分类/权限筛选、切片预览与在线混合检索调试；对话区工具卡片展示命中引用徽章。
- **一键启停脚本**：新增 `start.sh`（支持前台聚合日志、`Ctrl+C` 一键全停、`-d` 后台运行、`--seed-rag` 灌库、`--restart`、`--no-mcp`）与 `stop.sh`。
- **离线评测与样例语料（`evals/rag/`）**：内置 3 份摩托车零部件采购制度/质检规范/合同范本及 12 题检索评测集。

### 验证
- 后端单元测试与核心回归：64 / 64 通过（含 9 项 RAG 流水线、工具与 FastAPI 端到端测试）。
- 12 题离线检索评测：本地 `BAAI/bge-small-zh-v1.5` 混合检索 Recall@1 **91.67%**、Recall@3 **100%**、Recall@5 **100%**、MRR **0.9444**（平均耗时 **4.18 ms**）；纯 BM25 基线 Recall@5 **100%**、MRR **0.9375**（平均耗时 **0.41 ms**）。
- 前端 `tsc --noEmit` 与 Next.js 16 生产构建（Node `v22.23.2`）零错误通过。
- 详见 [docs/RAG.md](docs/RAG.md)。

---

## [2026-11-18] 写操作安全闭环（R1）与工程化基线（R4）

本次合并 PR #5（工程化基线）与 PR #6（写操作安全闭环），确保所有修改 ERP 的操作均须人工审批、落盘审计且幂等不重复写入，同时提供 Docker Compose 一键启动、GitHub Actions CI 与 MIT 许可证。

### 新增与修复
- **写操作全量审批**：`order_create`、`order_update`、`inventory_inbound` 等 8 个写工具集中声明在 `WRITE_TOOLS`，主 Agent 与全部子 Agent 的审批中断统一由该清单生成；启动自检严格校验未登记的疑似写工具。
- **审批审计与幂等**：每次审批生成 `approval_id`，先写入 MongoDB 后执行 ERP 写入；同一 `approval_id` 重复 resume 只返回首次结果；MongoDB 不可用时 fail-closed 拒绝写入。
- **Resume 与 MCP 双层校验**：`/resume` 强制校验当前中断的 `approval_id`；编辑参数受白名单与金额/数量校验约束；MCP 写工具在调用 ERP 前二次核验审批记录。
- **DeepSeek 审查兼容修复**：改用 `json_object` 并在本地解析（`src/agent/middlewares/json_grader.py`），修复 DeepSeek 返回 `json_schema` 400 导致中断审批链路的问题。
- **Docker Compose 与工程基线**：新增 `docker compose up` 一键拉起 MongoDB、模拟 ERP、MCP、后端与前端；默认 `SANDBOX_BACKEND=state`（真 Docker 沙箱见 `docker-compose.docker-sandbox.yml`）；新增 `/health` 探针、seccomp `clone3` 返回 `ENOSYS`、GET 重试 12s 上限、GitHub Actions CI、`requirements.lock` 与 MIT 许可证。

### 验证
- 本地 `docker compose` 全部服务健康，下单批准/拒绝冒烟通过；合并前 50 项相关回归与 GitHub Actions CI 全绿。

---

## [2026-10-23] Langfuse 元数据可观测性与真实 ERP 能力验收

### 新增与修复
- **可关闭元数据追踪（`src/agent/observability.py`）**：覆盖网页请求、模型与工具调用、审查、审批中断恢复、记忆注入、Skills 读取及沙箱恢复。默认不上传业务对话或工具参数，用户与会话标识使用 HMAC 假名化。
- **历史评测导入**：支持将 36 条业务验收与 200 条路由样本的两模型历史结果导入 Langfuse 评分，并明确标注为历史导入。
- **修复 SSE 遗漏 `__interrupt__`**：在真实 ERP 与订单审批联调中定位并修复了中断事件遗漏问题，真实下单批准与拒绝复测均通过。

### 验证
- 模拟 ERP + 真实模型业务验收：12 类场景共 36 条用例通过 **36/36**（136 次模型响应与真实 Token 用量实时关联 Trace）；87 项组件回归通过。
- 上述结果基于模拟 ERP 与限定测试集，不代表线上生产 SLA。
- 详见 [docs/LANGFUSE.md](docs/LANGFUSE.md)、[docs/LANGFUSE_LIVE_EVALUATION_20261023.md](docs/LANGFUSE_LIVE_EVALUATION_20261023.md)、[docs/AGENT_LIVE_TESTS_20261023.md](docs/AGENT_LIVE_TESTS_20261023.md)。

---

## [2026-10-11] 业务自动验收基准与组件评测扩展

### 新增
- **业务自动验收（`evals/business/`）**：构建固定模拟数据、确定性判定与逐题调用轨迹，从 6 类 18 条扩展至 **12 类场景 36 条用例**（含单价查询、金额计算、库存缺口、缺字段追问、工具审批通过与拒绝）。
- **写操作副作用校验**：3 次授权通过均仅创建 1 笔参数正确的订单，3 次拒绝均零写入。

### 验证
- 冻结用例首轮累计通过 **36/36**；7 项沙箱/隔离测试、8 项记忆集成测试全部通过。
- 在 10 / 100 / 300 条合成记忆规模下验证 WARM 注入均不超过 4000 字符（含截断上限，不等同于无损压缩）。
- 详见 [evals/business/README.md](evals/business/README.md)、[evals/business/results/EXPANDED_REPORT.md](evals/business/results/EXPANDED_REPORT.md)。

---

## [2026-10-09] Skills 三层渐进式按需披露

### 新增
- **目录 $\rightarrow$ 正文 $\rightarrow$ 资源**：移除全量技能正文预注入；`ProgressiveSkillsMiddleware` 仅注入限长元数据目录，模型按需通过 `read_skill`、`read_skill_resource`、`list_skills` 加载正文与分页参考文件。
- **主子 Agent 共用 & 动态发现**：主 Agent 与业务子 Agent 均支持中文/空格路径；用户自定义技能安装、更新或删除后无需重建 Session 即可在下一次调用发现。
- **与沙箱同步解耦**：渐进披露仅控制模型上下文可见范围，不影响原有 SHA-256 哈希增量同步与故障恢复。

### 验证
- 19 项渐进披露专项测试、48 项相关回归及 34 项记忆基础测试通过。
- 9 个基础技能的系统提示词片段由 **10,516 字符缩减至 1,476 字符（约 -86%）**（不含新增工具 schema 与后续按需读取消耗）。
- 详见 [docs/PROGRESSIVE_SKILLS.md](docs/PROGRESSIVE_SKILLS.md)。

---

## [2026-09-25] 审查路由实验（DeepSeek vs JEV 配对评测）

### 新增与结论
- 新增可切换的 JEV 结构化路由适配器（`src/agent/jev_router.py`）与 200 条合成样本的真实 API 配对评测（`evals/review_routing/`）。
- 测试集 107 条模糊请求上，DeepSeek 标签一致率为 **93.46%**，JEV 为 **85.98%**；因此保留 DeepSeek 作为默认路由模型。
- 详见 [evals/review_routing/README.md](evals/review_routing/README.md) 与 [evals/review_routing/FINDINGS.md](evals/review_routing/FINDINGS.md)。

---

## [2026-09-17] 三层记忆治理（HOT / WARM / COLD）与混合审查路由

### 新增与修复
- **三层记忆架构（`src/agent/memory/`）**：HOT 使用会话状态与 LangGraph Checkpointer；WARM 通过 `WarmMemoryMiddleware` 每次模型调用前动态加载用户偏好与近 7 天情节摘要（上限 4000 字符）；COLD 由 `read_memory`（BM25 + 时间衰减 + 引用频次 + 置信度）按需检索，新增 `remember` 显式写入工具。
- **混合审查路由（`src/agent/review_policy.py`）**：明确问候/单一概念跳过 Grader，复杂/模糊请求由独立非思考路由判断；执行后 `ReviewExecutionGate` 结合工具异常/写操作升级评审，写操作与委派任务防自动重放。
- **关键修复**：从 LangGraph 运行配置读取真实 `thread_id` 避免跨会话写入 `ep_unknown`；修复 `MongoDBStore` 时间戳兼容；子 Agent 工具匹配改为精确优先。

### 验证
- 34 项记忆基础测试、8 项真实 LangGraph 离线集成测试、15 项混合审查回归测试全部通过。
- 本机 WSL 迁移与回退标签见 [WSL_START.md](WSL_START.md)。
