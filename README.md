<div align="center">

<img src="docs/assets/banner.jpg" alt="ERP-AGENT Banner" width="100%" />

# ERP-AGENT · 智能采购助手

**面向摩托车零部件采购场景的生产级 AI Agent 系统**  
严格遵循 **Harness Engineering**（Planning → Executing → Review → Result）· 融合 **Agentic Hybrid RAG** · **MCP 协议** · **7 层 Docker 安全沙箱**

<p>
  <img src="https://img.shields.io/badge/Python-3.11+-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python" />
  <img src="https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js" />
  <img src="https://img.shields.io/badge/LangGraph-DeepAgents-1C3C3C?style=flat-square" alt="LangGraph" />
  <img src="https://img.shields.io/badge/RAG-Hybrid%20Vector%20%2B%20BM25-2563EB?style=flat-square" alt="Hybrid RAG" />
  <img src="https://img.shields.io/badge/MCP-FastMCP%20SSE-0EA5E9?style=flat-square" alt="FastMCP" />
  <img src="https://img.shields.io/badge/Storage-MongoDB-47A248?style=flat-square&logo=mongodb&logoColor=white" alt="MongoDB" />
  <img src="https://img.shields.io/badge/Sandbox-Docker%207--Layer-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker" />
  <img src="https://img.shields.io/badge/Observability-Langfuse-6366F1?style=flat-square" alt="Langfuse" />
  <img src="https://img.shields.io/badge/License-MIT-10B981?style=flat-square" alt="MIT License" />
</p>

[界面预览](#-界面预览) · [近期更新](#-近期更新-whats-new) · [系统架构](#-系统架构) · [核心能力](#-核心能力) · [一键快速启动](#-快速启动) · [评测与验证](#-评测与验证) · [完整更新日志](CHANGELOG.md)

</div>

---

## ✨ 界面预览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/ui-home.png" alt="ERP-AGENT 主工作台" />
      <br />
      <sub><b>智能采购对话工作台</b> · 流式对话、四阶段状态栏、HITL 人工审批与历史会话管理</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/ui-rag-search.png" alt="企业知识库 RAG 混合检索调试" />
      <br />
      <sub><b>企业知识库（RAG）</b> · 多格式文档入库、本地向量 + BM25 RRF 混合检索与 <code>[KB-1]</code> 引用溯源</sub>
    </td>
  </tr>
</table>

---

## 📢 近期更新（What's New）

### 自适应两级缓存（2026-12-31）

用户直接提问，助手自动选择缓存策略。首轮公共术语问答使用独立的无工具请求，只发送固定提示词和当前问题。六个采购术语的定义可使用精确缓存和语义缓存，采购申请与采购订单的英文缩写只使用精确缓存。实时库存、个人数据、多轮追问、审批和写操作继续走原有 Agent 流程，跳过回答缓存。

命中后，助手仍保存对话和检查点。联调中，首轮命中后继续追问“刚才解释的术语是什么”，助手能从对话历史接上前文。

在本地 PartsERP 环境中使用真实 DeepSeek、Redis 和多语言 MiniLM 联调。两组各发起 100 次单用户串行请求，循环使用 14 种问法，统计从发起请求到收完 SSE 的耗时，包含首次生成。

| 公共术语问答 | 模型调用 | P50 | P95 | P99 |
| --- | ---: | ---: | ---: | ---: |
| 关闭回答缓存 | 100 次 | 529.38 ms | 706.61 ms | 760.31 ms |
| 开启自适应缓存 | 9 次 | 20.03 ms | 512.43 ms | 632.93 ms |

**本组命中率 91%，P99 降低 16.75%。** L1 命中 56 次，L2 命中 35 次。逐条核对未发现跨术语或跨意图复用，另外 21 个易混或修改提示词的请求均绕过缓存。样本重复度较高，结果仅适用于这组公共问答，不能直接推算全部采购流量的命中率和延迟。

[接入与开关](AGENTGATE.md#自适应回答缓存) · [联调报告、原始记录与复现步骤](reports/public-cache/) · [网关校验机制](https://github.com/wodrake/AgentGate/blob/main/reports/public-cache.md)

### 补货分析 Skill 自迭代 V2 试点

登录 PartsERP 后从采购助手打开「技能迭代」，或访问 `/evolution`。员工可以评价回答、撤回反馈和管理个人经验。维护者可以逐行对比技能正文，查看同一用例的三轮决策，再决定是否发布。候选由白名单规则生成，发布需要人工批准，支持回滚。

本次候选明确区分“查询失败”和“建议为零”。在真实模型、模拟工具返回的 40 个场景中，11 个改善、29 个保持通过，执行通过数从 87/120 提升到 120/120。直接提供正文的分类实验中两版均为 120/120，候选成本更高。另用真实 PartsERP 完成只读联调，未据此推断生产收益。

[界面截图](reports/evolution-ui.png) · [测试报告与运行说明](reports/evolution-v2.md) · [产品需求](docs/EVOLUTION_PRD.md) · [技术设计](docs/EVOLUTION_TDD.md)


| 日期 | 里程碑 | 核心内容 | 详情 |
| :--- | :--- | :--- | :--- |
| **2026-12-29** | **统一登录与业务权限管理** | 工作台和助手共用 HttpOnly 会话，新增岗位权限配置页。FastMCP 按请求传递一次性委托，Chrome 实测跨标签退出和真实模型采购审批通过 | [联调报告](https://github.com/wodrake/PartsERP/blob/main/docs/IDENTITY_E2E.md) |
| **2026-12-27** | **聊天内提交、跟进和批准 PR** | 独立聊天和工作台侧栏共享回执、主管待办与审批流程 | [跨页面实测](#partserp-聊天审批与跨页面联调) |
| **2026-12-29** | **统一登录与业务权限管理** | 工作台和助手共用 HttpOnly 会话，新增岗位权限配置页。FastMCP 按请求传递一次性委托，Chrome 实测跨标签退出和真实模型采购审批通过 | [联调报告](https://github.com/wodrake/PartsERP/blob/main/docs/IDENTITY_E2E.md) |
| **2026-12-27** | **接入 PartsERP 采购工作台** | 共用 AgentGate 登录态，MCP 只读查询，人工确认后提交采购单据 | [接入说明与联调](#partserp-采购工作台) |
| **2026-12-19** | **托管鉴权与连接复用** | 96 并发下网关身份查询 P99 降低 34.4%，真实 ERP 联调验证撤权与吊销后的首个请求 | [压测与联调](#动态鉴权性能与联调) |
| **2026-12-19** | **采购助手登录与动态授权** | 支持个人凭证登录、会话内刷新工具权限和吊销后自动退出。已通过真实模型只读查询验证 | [配置与实测](#agentgate-托管登录) |
| **2026-12-19** | **可选接入 AgentGate** | 将用户身份映射到工具权限，同一对话的模型请求共享预算。已验证真实 DeepSeek、FastMCP 和 ERP 后端只读查询 | [接入指南](AGENTGATE.md) |
| **2026-12-18** | **Docker 沙箱加固修复 & 图表/流式净化** | 兼容新版 Docker 只读容器 tar 上传、补齐 `seccomp`（`faccessat2`/`fchmodat2`/`ioctl`）、修复大图下载 100 KB 截断与容器绑定、提升思考模式输出上限并过滤内部评审流泄漏 | [CHANGELOG](CHANGELOG.md#2026-12-18-7-层-docker-沙箱兼容性修复大图下载与评审流净化) |
| **2026-11-29** | **企业知识库 RAG & 本机一键启停** | 全栈落地 Agentic Hybrid RAG（MD/TXT/PDF/DOCX + `bge-small-zh-v1.5` + BM25 RRF + 前端抽屉），新增 `start.sh` / `stop.sh` 本机开发一键启停 | [RAG 说明](docs/RAG.md) |
| **2026-11-18** | **写操作安全闭环（R1）& 工程基线（R4）** | 8 个写工具统一 `WRITE_TOOLS` + `approval_id` 审计幂等；DeepSeek `json_object` 审查修复；新增 `docker compose up`、GitHub Actions CI 与 MIT 协议 | [CHANGELOG](CHANGELOG.md#2026-11-18-写操作安全闭环r1与工程化基线r4) |
| **2026-10-23** | **Langfuse 可观测性与实测验收** | 元数据级隐私追踪（HMAC 假名化）、修复 SSE 中断遗漏；模拟 ERP 真实模型验收 **36/36**、87 项组件回归通过 | [Langfuse 接入](docs/LANGFUSE.md) |
| **2026-10-11** | **业务自动验收基准** | 覆盖 12 类采购场景 36 条冻结用例，含写操作审批通过/拒绝副作用断言与 WARM 记忆限长验证 | [复现说明](evals/business/README.md) |
| **2026-10-09** | **Skills 三层渐进式披露** | 目录 → 正文 → 资源按需加载，9 个基础技能系统提示词缩减 **~86%**（10,516 → 1,476 字符） | [渐进披露](docs/PROGRESSIVE_SKILLS.md) |
| **2026-09-17** | **三层记忆 & 混合审查路由** | HOT/WARM/COLD 记忆治理与规则/模型混合审查，写操作与委派任务单轮审查防重放 | [WSL 启动指南](WSL_START.md) |

> 📜 **想查看每一版的详细改动、实测指标与边界说明？** 请跳转完整更新日志 👉 **[CHANGELOG.md](CHANGELOG.md)**

---

### PartsERP 聊天审批与跨页面联调

- 配置 `PARTS_ERP_ORIGIN` 后，根路径 `/` 打开独立采购聊天，`/parts-erp` 保留工作台侧栏。两处复用同一个采购聊天组件、AgentGate 登录态和 PartsERP 业务接口。原有聊天历史和知识库可从「通用助手与知识库」进入。
- 仓管在聊天中确认提交采购申请（PR）后，可以从任一入口找到本人回执，点「查看最新状态」查询审批进度和意见。主管问「我现在有哪些需要批准的 PR？」可查看待审列表，选一张核对明细后点击「确认批准」。审批由 Java ERP 校验岗位和单据版本并落库。
- Chrome 联调使用独立的仓管和主管会话。仓管在独立页通过真实模型生成并提交 PR，主管在独立页批准，随后仓管在新的浏览器会话打开工作台侧栏，查到同一单的「已批准」状态和审批意见。还验证了仓管的待办查询和审批请求返回 403，重复提交旧版本返回 409。[PartsERP 更新说明](https://github.com/wodrake/PartsERP#最近更新)

### PartsERP 采购工作台

- **接入方式**。在 `/parts-erp` 查看库存、采购申请、订单和内嵌助手。Next.js 用 `PARTS_ERP_ORIGIN` 将业务请求转给 Java ERP。FastMCP 设置 `ERP_SOURCE=parts`，将 `ERP_BASE_URL` 指向 PartsERP 的 `/internal/parts`，两端配置相同的 `PARTS_TOOL_SECRET`，并在网关启用 `AG_PARTS_SERVER=parts`。FastMCP 还需通过请求元数据接收网关签发的一次性委托，服务凭证单独不能查询。[完整启动步骤](https://github.com/wodrake/PartsERP#用-docker-compose-本地运行)
- **登录**。Next.js 设置服务端 `IAM_ORIGIN` 指向 AgentGate，浏览器通过同源 `/identity/login`、`/identity/me`、`/identity/logout` 登录、查身份和退出。FastAPI 保留 `AG_MANAGED=1` 和 `AG_URL`，负责校验聊天请求。员工用用户 ID 和个人凭证登录一次，工作台和助手共用临时会话。PartsERP 按当前身份校验审批、建单和收货权限。
- **工具调用**。PartsERP 模式按岗位提供 L1 查询（11 个）和 L2 申请、订单预览（2 个）。同源代理只接收 6 个流程工具名，带本人会话调用 AgentGate。L3 正式提交、批准、建单由用户确认，Java 重新核对身份、权限和业务状态。DeepSeek 已实测自主调用申请和订单预览，Chrome 通过三个岗位的确认流程。[真实联调报告](docs/MCP_TIERS_E2E.md) · [分级授权、升级清单与验证结果](https://github.com/wodrake/PartsERP/blob/main/docs/MCP_TIERS.md)
- **真实联调**。Chrome 验证了登录、助手生成申请卡片、编辑和确认提交。DeepSeek 经 AgentGate 和 FastMCP 查到了 MySQL 新建物料，回答中的名称和编码与工具返回一致。独立 Docker Compose 环境也复跑了采购审批、70 件分两批收货、并发出库和凭证吊销。吊销后的首条 Java 和 MCP 请求均返回 401。外部下单与供货使用演示登记。[截图与联调报告](https://github.com/wodrake/PartsERP/blob/main/docs/VERIFICATION.md)

## 🏗️ 系统架构

```mermaid
flowchart TB
    subgraph UI["Frontend · Next.js 16 (:3000)"]
        ChatUI["SSE 流式对话 / 阶段进度条 / HITL 审批卡片"]
        KBUI["企业知识库抽屉 · 文档上传 / 切片预览 / 混合检索调试"]
    end

    subgraph API["Backend API · FastAPI (:8000)"]
        ChatAPI["chat.py (SSE + Interrupt/Resume)"]
        HistAPI["history.py (会话历史 CRUD)"]
        RAGAPI["knowledge.py (RAG 文档与检索接口)"]
    end

    subgraph Core["Agent Core · DeepAgents + LangGraph"]
        Harness["Harness 四阶段状态机\nPlanning → Executing → Review → Result"]
        Agents["Main Agent + 2 声明式子 Agent\n(procurement-analyst / procurement-order)"]
        Memory["三层记忆 (HOT/WARM/COLD)\n+ 渐进式 Skills"]
        RAG["Agentic Hybrid RAG\nbge-small-zh-v1.5 + BM25 + RRF"]
        Sandbox["7 层防护 Docker 安全沙箱\n(Python / Go / Node.js)"]
    end

    subgraph Infra["数据与外部网关"]
        MCP["FastMCP Server (:9000)\n23 个标准化 ERP 工具"]
        ERP["Java ERP 后端 (:8081)"]
        Mongo[("MongoDB\nCheckpointer / Store / RAG")]
        Obs["Langfuse\n元数据可观测性"]
    end

    ChatUI --> ChatAPI & HistAPI
    KBUI --> RAGAPI
    ChatAPI --> Harness --> Agents
    Agents --> Memory & RAG & Sandbox
    RAGAPI --> RAG
    Agents -- "MCP SSE" --> MCP -- "HTTP REST" --> ERP
    Memory & RAG & API --> Mongo
    Core -. "Metadata Only" .-> Obs
```

---

## 🚀 核心能力

| 模块 | 核心设计 | 关键亮点 |
| :--- | :--- | :--- |
| **1. Harness 四阶段工作流** | `Planning → Executing → Review → Result` | 混合审查路由（简单问候直通、复杂任务触发 Grader）；执行信号动态升级；写操作单轮评审防重放；LangGraph `interrupt/resume` 人工审批（HITL） |
| **2. 企业知识库 Hybrid RAG** | 向量语义 + 中英 BM25 + RRF 融合 | 解析 `.md/.txt/.pdf/.docx`（保留标题面包屑、页码与 Word 表格）；默认本地 `BAAI/bge-small-zh-v1.5` 免费离线，支持切换硅基流动/DashScope/OpenAI/Ollama；强制 `[KB-x]` 来源引用 |
| **3. MCP 协议 & 38 工具** | FastMCP SSE 网关彻底解耦 ERP | **23 个 MCP 工具**（供应商/零件/订单/库存）+ **10 个自定义工具**（26 种图表、文档生成、联网搜索等）+ **2 个记忆工具** + **3 个 RAG 工具**；主 Agent 按 YAML 委派 `procurement-analyst` 与 `procurement-order` |
| **4. 7 层防护 Docker 沙箱** | 生产级隔离执行 + 五态生命周期 | `--read-only` + `tmpfs` + 512M/1CPU 限额 + 网络隔离 + `--cap-drop ALL` + `seccomp` 白名单；预热池 `<100ms` 分配，MongoDB 持久化容器绑定，故障自动重建热替换 |
| **5. 三层记忆 & 渐进 Skills** | 上下文经济，拒绝无脑全量注入 | **HOT**（会话状态）/ **WARM**（动态偏好与近 7 天摘要，上限 4000 字符）/ **COLD**（`read_memory` BM25+时间衰减按需检索）；Skills 三层按需披露节省 ~86% 提示词 |
| **6. 可观测性 & 自动化评测** | Langfuse 追踪 + 可复现评测集 | 默认不上传原文、HMAC 假名化；内置 **36 例业务验收**、**200 例路由对比**、**12 例 RAG 检索评测** 与 **64+ 离线单元测试** |

---

## 🛠️ 技术栈

| 层级 | 技术选型 | 说明 |
| :--- | :--- | :--- |
| **大语言模型** | DeepSeek (`deepseek-flash`) | 主对话、混合审查路由、Grader 共用 |
| **Agent 框架** | DeepAgents 0.7 + LangGraph 1.2+ | 状态图、中间件栈、子 Agent 委派、HITL 中断恢复 |
| **RAG 检索** | FastEmbed (`BAAI/bge-small-zh-v1.5`) + BM25 + RRF | 本地免费中文向量 + 精确型号关键词双路融合，兼容在线 Embedding API |
| **工具协议** | FastMCP + SSE | 标准化桥接 23 个 Java ERP 接口 |
| **后端 & 前端** | FastAPI + Uvicorn / Next.js 16 + React 19 + TailwindCSS 4 | 全链路 SSE 流式推送 + 知识库抽屉 + 审批卡片 |
| **存储 & 沙箱** | MongoDB (PyMongo/Motor) + Docker SDK | 会话/记忆/RAG 统一持久化 + 7 层安全沙箱 |
| **可观测性** | Langfuse (Opt-in) | 元数据级链路追踪、Token 统计与评测评分关联 |

---

## ⚡ 快速启动

### 环境要求
- **Python 3.11+**（推荐使用虚拟环境 `.venv`）
- **Node.js 20.9+**（Next.js 16 要求，推荐使用 `nvm use 22`）
- **MongoDB 6.0+** & **Docker Desktop**（如需安全沙箱）
- **DeepSeek API Key**

### 1. 克隆并安装依赖

```bash
git clone https://github.com/wodrake/ERP-AGENT-open-source.git
cd ERP-AGENT-open-source

# 后端 Python 依赖
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

# 前端依赖（确保 Node >= 20.9）
cd frontend && npm install && cd ..
```

### 2. 配置环境变量

默认直连模式按下方示例配置。使用网关时，可选择[托管登录](#agentgate-托管登录)或[文件映射模式](AGENTGATE.md)。真实模型密钥由网关保管。

```bash
cp .env.example .env
# 编辑 .env，至少填入 DEEPSEEK_API_KEY 与 MONGODB_URI
```

### 3. 一键启动全部服务（两种方式任选）

**方式 A：Docker Compose 一键启动（包含 MongoDB + 模拟 ERP + MCP + 后端 + 前端）**

```bash
docker compose up -d
```

**方式 B：WSL / 本机开发一键启停（[`start.sh`](start.sh) / [`stop.sh`](stop.sh)，支持热重载与 RAG 示例灌库）**

```bash
# 首次体验 RAG：自动灌入 3 份示例采购制度/质检/合同文档并一键启动
./start.sh --seed-rag

# 日常前台启动（聚合日志输出，按 Ctrl+C 一键全停）
./start.sh

# 后台守护运行 & 一键停止
./start.sh -d
./stop.sh
```

打开浏览器访问 **http://localhost:3000** 即可开始对话，点击左侧 **「企业知识库（RAG）」** 即可上传文档或调试混合检索。

<details>
<summary>📌 展开查看：手动分终端启动方式 & 完整 <code>.env</code> 配置参考</summary>

#### 分终端手动启动（适合单独调试某个服务）
```bash
# 终端 1：MCP Server (:9000，须先于后端启动)
.venv/bin/python -m src.mcp_server.server_main

# 终端 2：FastAPI 后端 (:8000)
.venv/bin/python -m src.api_view.web_main

# 终端 3：Next.js 前端 (:3000)
cd frontend && nvm use 22 && npm run dev
```

#### `.env` 核心配置示例
```env
# DeepSeek LLM
DEEPSEEK_API_KEY=sk-your-api-key
LLM_MODEL=deepseek-flash
LLM_BASE_URL=https://api.deepseek.com

# MongoDB & ERP
MONGODB_URI=mongodb://localhost:27017
MONGODB_DB_NAME=erp_agent
ERP_BASE_URL=http://localhost:8081
MCP_SERVER_URL=http://localhost:9000
SANDBOX_IMAGE=python:3.11-slim

# RAG 知识库（默认本地 bge-small-zh-v1.5 免费离线；也可切换 openai_compat）
RAG_ENABLED=true
RAG_EMBEDDING_PROVIDER=local
RAG_EMBEDDING_MODEL=BAAI/bge-small-zh-v1.5
# RAG_EMBEDDING_PROVIDER=openai_compat
# RAG_EMBEDDING_API_BASE=https://api.siliconflow.cn/v1
# RAG_EMBEDDING_API_KEY=sk-xxxx
```

</details>

---

## AgentGate 托管登录

管理员在 [AgentGate 控制台](https://github.com/wodrake/AgentGate#可视化身份管理) 创建角色和用户，按需分配 MCP 工具并签发个人凭证。采购助手无需为每个用户维护本地身份文件。

- **后端**设置 `AG_MANAGED=1` 与 `AG_URL`（网关根地址，本机联调示例为 `http://127.0.0.1:18080`）。确保网关已连接 PostgreSQL、模型和 MCP 服务。
- **前端**构建时将 `INTERNAL_API_ORIGIN` 指向 FastAPI，本机示例为 `http://127.0.0.1:8000`。浏览器通过同源 `/api` 访问后端。管理令牌和模型密钥均不下发到前端。
- **登录后**可在左下角查看角色、工具或退出。用户 ID 和个人凭证用于换取最长 8 小时的会话，且不会超过凭证有效期。会话由同站 HttpOnly Cookie 保存。标签页只保留用户信息和不能单独鉴权的会话绑定值。HTTPS 反向代理部署请设置服务端 `ERP_PUBLIC_ORIGIN` 为完整 HTTPS 来源，不带路径或末尾斜杠；本机 HTTP 仅用于开发。未配置 `IAM_ORIGIN` 时保留独立助手的 FastAPI 登录适配。
- **在线改权**后，页面每 5 秒刷新身份信息。后端在后续请求中检查会话、会话所属用户及工具变化，按需重新绑定 Agent。网关在实际调用时再次校验，不依赖页面刷新。

### 真实联调结果

| 操作 | 实测结果 |
|---|---|
| Chrome 从控制台签发凭证，再到 ERP 登录 | 登录返回 200，重启服务后体验账号仍可登录和退出 |
| 在控制台给角色增加再移除库存预警权限 | ERP 工具列表随之更新。使用同一登录会话直接调用 MCP 的 `inventory_warning`，依次返回 403 → 200 → 403 |
| 轮换个人凭证 | 旧会话和旧凭证均返回 401，新凭证登录返回 200 |
| 吊销正在使用的凭证 | 页面自动回到登录页，原凭证无法再次登录 |
| 通过 ERP 聊天流向 DeepSeek 发起只读查询 | 模型调用 `part_search` 返回 3 条记录，首条物料名称和编码与 ERP 后端一致。退出后查询身份返回 401 |

动态改权和真实模型查询分开验证。本次未执行采购写入，未等待凭证自然到期。详见[网关联调记录](https://github.com/wodrake/AgentGate/blob/main/IDENTITY.md)。

## 🔍 工程细节（按需展开）

<details>
<summary>🧱 14 层显式注册中间件栈</summary>

| 顺序 | 中间件 | 职责 |
| :---: | :--- | :--- |
| 1 | `SandboxHealthMiddleware` | 沙箱健康检查、自动重建与 Proxy 热替换 |
| 2 | `HarnessPhaseMiddleware` | 阶段状态机 + 规则/模型混合审查路由 |
| 3 | `ContextInjectionMiddleware` | 用户上下文注入（工厂模式防串扰） |
| 3.5 | `WarmMemoryMiddleware` | 每次调用动态刷新 WARM 记忆摘要（上限 4000 字符） |
| 3.8 | `ProgressiveSkillsMiddleware` | 渐进式 Skills 元数据目录注入 |
| 4 | `SkillsSyncMiddleware` | 基础技能 SHA-256 增量同步至沙箱 |
| 5 | `UserSkillsRestoreMiddleware` | 用户持久化自定义技能恢复 |
| 6 | `ToolsSummarizationMiddleware` | 工具调用摘要监控 |
| 7 | `MemoryUpdateMiddleware` | 语义偏好自动抽取与版本合并（WARM） |
| 8 | `MemoryConsolidationMiddleware` | 情节归档与遗忘扫描（COLD） |
| 9 | `SandboxCircuitBreakerMiddleware` | 沙箱三态熔断器 |
| 10 | `SafeRubricMiddleware` | Harness 评审器（写操作后禁止自动重放） |
| 10.5 | `ReviewExecutionGate` | 按本轮工具错误/写操作/委派信号升级评审 |
| 11–12 | `ModelCallLimit` / `ToolCallLimit` | 模型与工具调用次数护栏 |

</details>

<details>
<summary>📂 项目目录结构</summary>

```text
ERP-AGENT-open-source/
├── start.sh / stop.sh                  # 一键启停脚本（MCP + Backend + Frontend）
├── CHANGELOG.md                        # 完整版本更新日志
├── docs/                               # 专题文档与视觉资源
│   ├── assets/                         # README Banner 与 UI 截图
│   ├── RAG.md                          # 企业知识库 RAG 架构与配置说明
│   ├── LANGFUSE.md                     # Langfuse 元数据追踪接入指南
│   └── PROGRESSIVE_SKILLS.md           # Skills 渐进披露设计说明
├── frontend/                           # Next.js 16 前端 (:3000)
│   └── src/components/
│       ├── chat/                       # 流式对话、阶段条、RAG 引用徽章卡片
│       ├── knowledge/                  # KnowledgeDrawer 企业知识库管理抽屉
│       ├── interrupt/                  # HITL 审批卡片 & 字段补充表单
│       └── sidebar/                    # 侧边栏（历史检索 + 知识库入口）
├── src/
│   ├── agent/
│   │   ├── main_agent.py               # 主 Agent 7 步组装入口
│   │   ├── harness.py / review_policy.py # Harness 状态机与混合审查路由
│   │   ├── observability.py            # Langfuse 元数据追踪
│   │   ├── rag/                        # Hybrid RAG 核心引擎（loaders/chunker/embeddings/store/retriever/service）
│   │   ├── memory/                     # 三层记忆治理（HOT/WARM/COLD）与系统提示词
│   │   ├── backends/                   # 7 层防护 Docker 沙箱与五态生命周期管理
│   │   ├── middlewares/                # 自定义中间件栈
│   │   ├── tools/                      # 15 个内置工具（含 3 个 RAG 工具 + 2 个记忆工具）
│   │   └── subagents/configs/          # YAML 声明式子 Agent 配置
│   ├── api_view/                       # FastAPI Web 层 (:8000)
│   │   └── api/                        # chat.py / history.py / knowledge.py
│   ├── mcp_server/                     # FastMCP 网关 (:9000, 23 个 ERP 工具)
│   └── test/                           # 单元测试与离线集成回归套件
└── evals/
    ├── rag/                            # RAG 样例知识文档 + 离线 Recall/MRR 评测与灌库
    ├── business/                       # 12 类 36 例业务自动验收套件
    └── review_routing/                 # 200 例审查路由配对评测
```

</details>

<details>
<summary>🔌 完整 REST & SSE API 端点</summary>

| 分类 | 方法 | 路径 | 说明 |
| :--- | :---: | :--- | :--- |
| **对话** | `POST` | `/api/chat/stream` | SSE 流式对话（thinking/token/tool/phase/interrupt） |
| **对话** | `POST` | `/api/chat/{thread_id}/resume` | HITL 审批批准/拒绝或缺失字段补充恢复 |
| **对话** | `GET` | `/api/chat/{thread_id}/state` | 查询当前中断状态 |
| **历史** | `GET` | `/api/history?user_id=...` | 获取用户会话列表 |
| **历史** | `GET` | `/api/history/{thread_id}/messages` | 获取指定会话历史消息 |
| **历史** | `DELETE` | `/api/history/{thread_id}` | 删除会话 |
| **知识库** | `GET` | `/api/knowledge/stats` | 获取知识库文档/切片统计与 Embedding 状态 |
| **知识库** | `GET` | `/api/knowledge/docs` | 按分类/用户范围列出知识库文档 |
| **知识库** | `POST` | `/api/knowledge/upload` | 上传并解析入库文档（MD/TXT/PDF/DOCX） |
| **知识库** | `GET` | `/api/knowledge/docs/{doc_id}/chunks` | 预览文档切片详情 |
| **知识库** | `POST` | `/api/knowledge/search` | 在线混合检索调试（返回 RRF/Vec/BM25 分数与引用） |
| **知识库** | `DELETE` | `/api/knowledge/docs/{doc_id}` | 级联删除文档、切片与源文件 |
| **系统** | `GET` | `/api/download/{filename}` | 下载沙箱生成的图表/报告文件 |
| **系统** | `GET` | `/health` | 服务健康检查 |

</details>

---

## 🧪 评测与验证

### 动态鉴权性能与联调

FastAPI 在应用生命周期内复用到 AgentGate 的 HTTP 连接池。每次请求单独携带登录令牌，ERP 不缓存授权结果。网关启用 `AG_IAM_CACHE=1` 后使用 Redis Lua 校验版本，权限变化无需等待前端下一次轮询。下表只测网关，不量化 ERP 连接复用的收益。

| 网关接口 | 并发 | P99 优化前 → 优化后 | P99 降幅 | 每秒请求数优化前 → 优化后 |
|---|---:|---:|---:|---:|
| `/identity/me` | 16 | 2.010 → 1.715 ms | 14.7% | 12,385 → 15,921 |
| `/identity/me` | 96 | 9.398 → 6.168 ms | 34.4% | 16,235 → 28,478 |
| `/mcp` ping | 16 | 2.113 → 1.741 ms | 17.6% | 11,871 → 15,850 |
| `/mcp` ping | 96 | 8.632 → 6.216 ms | 28.0% | 16,531 → 27,214 |

同机热缓存测试使用 64 个登录会话，每组预热 2,048 次后测 20,000 次，表中为三轮中位数。共计时 48 万次，错误数为 0。MCP ping 只经过鉴权与协议处理，数据不含模型生成和下游业务耗时。

**即时撤权验证**。同一会话调用库存预警工具，初始返回 403，授权后第一次调用返回 200，移除权限后第一次调用返回 403。单张凭证吊销后，MCP 调用、ERP 身份查询、继续聊天和旧凭证登录均返回 401。未等待或重试，已发往上游的请求不会被强制终止。两个网关实例交替读写测试中，20 轮改权后的 640 次并发检查全部符合预期。

**真实只读查询**。ERP 聊天通过 DeepSeek 调用 `part_search`，返回 3 条记录，回答中的首条名称和编号与工具返回一致。未执行采购写入。

[ERP 联调报告](reports/identity-cache.md) · [脱敏响应记录](reports/identity-cache.json) · [网关压测与复现步骤](https://github.com/wodrake/AgentGate/blob/main/reports/iam-cache.md)


### 真实采购查询与权限验证

启用 [AgentGate](https://github.com/wodrake/AgentGate) 后，服务端校验个人凭证，再按用户角色选择网关虚拟密钥。用户 ID 与 LangGraph 的 `thread_id` 共同生成稳定的 `X-Session-Id`，让同一对话里的多次模型调用累计记账。工具列表按用户加载，实际调用时由网关再次授权。

本次从 FastAPI 聊天入口发起零件查询，DeepAgents 通过网关调用真实 DeepSeek 和 ERP FastMCP。**只读查询返回 3 条记录，回答中的首条名称和编号均与工具结果匹配**（忽略大小写和空白）。未执行采购或库存写入。

| 验证项 | 结果 |
| --- | --- |
| 身份与会话隔离 | 缺少个人凭证返回 401，冒用用户身份或读取他人历史返回 403 |
| 工具授权 | 只读角色可见 `part_search`。直接请求未授权工具返回 403 |
| 用量与预算 | 3 次模型调用合计 **21,026 Token**，与 Redis 会话记录一致。下调预算后，另一网关实例拒绝同会话追加请求（429） |

按[接入指南](AGENTGATE.md)准备仅允许零件查询的账户后，可运行 [只读复测脚本](tests/live/gateway_readonly.py)。复测会消耗模型额度并产生聊天记录。[完整联调报告](https://github.com/wodrake/AgentGate/blob/main/reports/erp-gateway-verification.md)列出了测试边界和原版也存在的 4 项回归测试失败。

### 本地离线评测

所有核心单元测试均支持**纯本地离线运行**（不消耗付费 API Key，不强依赖 Docker/MongoDB）：

```bash
# 1. 运行全量核心单元测试（RAG + 混合审查 + 可观测性 + 三层记忆 + 渐进 Skills + 路由）
.venv/bin/python -m unittest \
  src.test.test_rag_pipeline \
  src.test.test_hybrid_review \
  src.test.test_observability \
  src.test.test_memory_layer \
  src.test.test_progressive_skills \
  src.test.test_jev_router -v

# 2. 运行 RAG 离线检索评测（对比纯 BM25 与本地 bge-small-zh-v1.5 混合检索）
.venv/bin/python -m evals.rag.run --mode bm25
.venv/bin/python -m evals.rag.run --mode local
```

---

## 📚 专题文档索引

| 文档 | 说明 |
| :--- | :--- |
| [AGENTGATE.md](AGENTGATE.md) | 身份与角色映射、会话预算、只读联调复测 |
| [CHANGELOG.md](CHANGELOG.md) | 完整版本更新日志与历次验证指标 |
| [docs/RAG.md](docs/RAG.md) | 企业知识库 RAG 架构、Embedding 切换与 API 指南 |
| [docs/LANGFUSE.md](docs/LANGFUSE.md) | Langfuse 元数据级可观测性接入与隐私边界 |
| [docs/PROGRESSIVE_SKILLS.md](docs/PROGRESSIVE_SKILLS.md) | Skills 三层渐进式披露实现与实测数据 |
| [WSL_START.md](WSL_START.md) | WSL 本机启动、环境说明与 Git 回退指引 |
| [evals/business/README.md](evals/business/README.md) | 36 例业务自动验收复现说明 |
| [evals/review_routing/FINDINGS.md](evals/review_routing/FINDINGS.md) | 审查路由 DeepSeek vs JEV 配对评测结论 |
