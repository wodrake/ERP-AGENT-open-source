# ERP 智能采购助手与 AgentGate 动态授权验收

2026-12-19 · 真实 Next.js、FastAPI、AgentGate、PostgreSQL、Redis、DeepSeek、FastMCP 和 ERP 只读服务。基线 ERP eae2d63，网关 becc414，测试使用本次优化后的工作区。查看[原始脱敏结果](identity-cache.json)。

ERP 在 FastAPI 生命周期内复用 HTTP 连接池，请求的 Authorization 单独注入。权限仍逐次向 AgentGate 查询。前端的 5 秒轮询只影响显示，不参与决定是否授权。

| 操作 | 第一条请求结果 |
|---|---|
| 使用新账号登录，未授权库存预警 | MCP 返回 403 |
| 增加库存预警权限 | MCP 返回 200，ERP 身份查询显示该工具 |
| 移除库存预警权限 | MCP 返回 403，ERP 身份查询已移除该工具 |
| ERP 聊天要求查询物料 | DeepSeek 调用 part_search，返回 3 条，首条名称及物料编号与模型回答一致，收到正常结束事件 |
| 吊销登录使用的个人凭证 | MCP 返回 401，ERP 查询身份、旧凭证登录、原会话继续聊天分别返回 401 |

权限变化测试使用同一登录令牌直接发出 MCP 请求，聊天经 ERP 同源 API。管理操作完成后不等待、不重试。JSON 中 elapsed_ms 是单次 HTTP 调用耗时，包含下游执行时间，不能用来推算权限传播延迟。网关审计记录本次 3 次模型调用，共 21,056 Token。未执行采购写入。网关独立热缓存压测见 AgentGate 仓库 reports/iam-cache.md。

复现前启动服务，网关启用 AG_IAM_CACHE=1，ERP 后端启用 AG_MANAGED=1。通过环境变量提供 AG_URL、ERP_AGENT_URL（前端根地址）、AG_ADMIN 和 AG_TEST_TENANT，测试租户仅允许只读工具，须包含 part_search 和 inventory_warning。运行 `python tests/live/identity_cache.py` 会消耗真实模型额度，创建独立角色与测试用户，结束后停用该用户并保留审计记录。

定向回归覆盖连接复用时的身份隔离、即时失效、网关对接、聊天中断和 MCP 会话恢复。10 项通过。

```sh
python -m unittest src.test.test_managed_login src.test.test_gateway_link src.test.test_chat_interrupts src.test.test_mcp_session_recovery
```
