# 接入 AgentGate

默认保留直连模式。启用前在网关配置中为各角色创建独立租户，使用随机虚拟密钥的 SHA-256 摘要，配置逻辑模型 deepseek-flash、真实 DeepSeek 节点和 ERP FastMCP 的 SSE 地址。单个 ERP 服务使用 flat 模式，工具名按实际注册名配置。建议先让 reader 只允许 part_search，buyer 额外允许 inventory_warning。请勿使用演示环境的通配权限。

在 ERP 服务端设置 AG_URL（例如 http://127.0.0.1:18080，不加 /v1）、AG_IDENTITY_FILE（仓库外受限文件的绝对路径）、AG_READER_KEY 和 AG_BUYER_KEY（对应的虚拟密钥原文）。真实 DeepSeek 凭证只交给网关。使用专用部署目录，原有 .env 可能覆盖同名变量。

身份文件格式如下。每人独立生成至少 32 字节随机凭证，保存它的 64 位十六进制 SHA-256 摘要，禁止直接拿租户密钥当用户凭证。

```json
{
  "roles": {"reader": "AG_READER_KEY", "buyer": "AG_BUYER_KEY"},
  "users": {
    "alice": {"sha256": "<alice 个人凭证摘要>", "role": "reader"},
    "bob": {"sha256": "<bob 个人凭证摘要>", "role": "buyer"}
  }
}
```

客户端请求携带 Authorization Bearer 个人凭证，user_id 必须匹配。现有前端支持在当前标签页的 sessionStorage 设置 erp.user 和 erp.bearer 后刷新。使用可信浏览器或由同源认证代理注入凭证，远程连接必须用 HTTPS。修改用户映射后重启 ERP 进程，清空已构建的用户 Agent。网关策略本身可热更新。

客户端无法直接指定角色。聊天、恢复、状态、历史及知识库路由校验身份，工具目录按用户构建。该接入不替代整个 ERP 的权限系统，已有文件下载接口仍需单独保护。用户与 thread_id 共同生成稳定的会话摘要，同一会话多轮共享预算。API 运行期间通过 ContextVar 绑定，脱离请求的脚本应显式调用 src.agent.gateway.session.set((uid, thread)) 并在 finally 中 reset。启用时禁用个性化对话回答缓存。MCP 使用独立的 SSE 会话。

## 只读复测

使用只允许 part_search 的账户。设置 ERP_AGENT_URL、ERP_USER、ERP_BEARER 后运行 python tests/live/gateway_readonly.py。会产生真实模型费用，并写入聊天记录。脚本仅输出匹配结果。验收样本要求后端存在“刹车片”且工具事件内容未被展示层的长度上限截断。网关审计中的 session_id 会再次对请求头做 SHA-256。

## 动态鉴权缓存

托管登录复用后端 HTTP 连接，每次请求独立携带登录令牌。权限校验和版本失效由网关完成，ERP 不缓存授权决定。参见[真实联调记录与复现步骤](reports/identity-cache.md)。
