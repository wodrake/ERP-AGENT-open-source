#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# ERP-AGENT 一键启动脚本（MCP :9000 + FastAPI 后端 :8000 + Next.js 前端 :3000）
#
# 用法：
#   ./start.sh              前台启动（Ctrl+C 一键停止全部服务）
#   ./start.sh -d           后台启动（使用 ./stop.sh 一键停止）
#   ./start.sh --seed-rag   启动前先灌入 3 份示例企业知识库文档
#   ./start.sh --no-mcp     跳过 MCP 服务（仅启动后端 + 前端）
#   ./start.sh --restart    先停止已有服务再重新启动
# ==============================================================================

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOG_DIR="$PROJECT_DIR/logs"
RUN_DIR="$PROJECT_DIR/.run"
PYTHON_BIN="$PROJECT_DIR/.venv/bin/python"

DAEMON_MODE=false
SEED_RAG=false
START_MCP=true
FORCE_RESTART=false

for arg in "$@"; do
  case "$arg" in
    -d|--daemon)   DAEMON_MODE=true ;;
    --seed-rag)    SEED_RAG=true ;;
    --no-mcp)      START_MCP=false ;;
    --restart)     FORCE_RESTART=true ;;
    -h|--help)
      sed -n '4,14p' "$0"
      exit 0
      ;;
    *)
      echo "未知参数: $arg (使用 --help 查看用法)"
      exit 1
      ;;
  esac
done

mkdir -p "$LOG_DIR" "$RUN_DIR"

# ---------- 颜色输出 ----------
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BLUE='\033[0;34m'
NC='\033[0m'

info()  { echo -e "${BLUE}[INFO]${NC} $*"; }
ok()    { echo -e "${GREEN}[ OK ]${NC} $*"; }
warn()  { echo -e "${YELLOW}[WARN]${NC} $*"; }
error() { echo -e "${RED}[ERR ]${NC} $*"; }

# ---------- 检查 Python 与 Node 20+ ----------
if [[ ! -x "$PYTHON_BIN" ]]; then
  if command -v python3 >/dev/null 2>&1; then
    PYTHON_BIN="$(command -v python3)"
    warn "未找到 .venv，回退使用系统 Python: $PYTHON_BIN"
  else
    error "未找到 Python，请先准备虚拟环境 .venv"
    exit 1
  fi
fi

# 加载 nvm 并优先选用 Node 22 / >=20
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if [[ -s "$NVM_DIR/nvm.sh" ]]; then
  # shellcheck disable=SC1090
  source "$NVM_DIR/nvm.sh" >/dev/null 2>&1 || true
  if nvm ls 22 >/dev/null 2>&1; then
    nvm use 22 >/dev/null 2>&1 || true
  fi
fi

# 若仍未切到 >=20，直接扫描 ~/.nvm/versions/node
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [[ "$NODE_MAJOR" -lt 20 && -d "$NVM_DIR/versions/node" ]]; then
  BEST_NODE_DIR="$(ls -d "$NVM_DIR"/versions/node/v2* 2>/dev/null | sort -V | tail -n 1 || true)"
  if [[ -n "$BEST_NODE_DIR" && -x "$BEST_NODE_DIR/bin/node" ]]; then
    export PATH="$BEST_NODE_DIR/bin:$PATH"
    NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  fi
fi

if [[ "$NODE_MAJOR" -lt 20 ]]; then
  error "Next.js 需要 Node.js >= 20.9，当前检测到: $(node -v 2>/dev/null || echo '未安装')"
  exit 1
fi

if [[ ! -f "$PROJECT_DIR/.env" ]]; then
  warn "未检测到 .env 文件，请确认已复制 .env.example 并填写 DEEPSEEK_API_KEY"
fi

# ---------- 端口探测工具 ----------
is_port_open() {
  local port="$1"
  "$PYTHON_BIN" -c "
import socket, sys
s = socket.socket()
s.settimeout(0.5)
try:
    s.connect(('127.0.0.1', int(sys.argv[1])))
    sys.exit(0)
except Exception:
    sys.exit(1)
finally:
    s.close()
" "$port"
}

wait_for_port() {
  local name="$1"
  local port="$2"
  local timeout="$3"
  local pid="$4"
  local log_file="$5"
  local elapsed=0

  while [[ "$elapsed" -lt "$timeout" ]]; do
    if ! kill -0 "$pid" 2>/dev/null; then
      error "$name 启动失败（进程已退出），最近日志如下："
      tail -n 25 "$log_file" 2>/dev/null || true
      return 1
    fi
    if is_port_open "$port"; then
      ok "$name 已就绪 (:$port)"
      return 0
    fi
    sleep 1
    elapsed=$((elapsed + 1))
  done

  warn "$name 在 ${timeout}s 内尚未监听 :$port，请查看日志: $log_file"
  return 0
}

# ---------- 如需重启则先清理 ----------
if [[ "$FORCE_RESTART" == "true" ]]; then
  info "正在停止已有服务..."
  "$PROJECT_DIR/stop.sh" || true
fi

# 检查端口冲突
check_port_free() {
  local name="$1"
  local port="$2"
  if is_port_open "$port"; then
    error "端口 :$port 已被占用（$name 无法启动）。请先执行 ./stop.sh 或加 --restart 参数。"
    exit 1
  fi
}

[[ "$START_MCP" == "true" ]] && check_port_free "MCP Server" 9000
check_port_free "FastAPI 后端" 8000
check_port_free "Next.js 前端" 3000

# 检查 MongoDB（非阻塞提示）
if ! is_port_open 27017; then
  warn "本机 MongoDB (:27017) 未响应；若使用本地 MongoDB 请先启动 Docker/MongoDB，否则历史会话与知识库将无法持久化。"
fi

# ---------- 可选：灌入 RAG 样例文档 ----------
if [[ "$SEED_RAG" == "true" ]]; then
  info "正在灌入 RAG 示例知识库文档..."
  (cd "$PROJECT_DIR" && "$PYTHON_BIN" -m evals.rag.run --seed-db)
fi

STARTED_PIDS=()

cleanup_foreground() {
  echo ""
  info "收到退出信号，正在停止全部服务..."
  "$PROJECT_DIR/stop.sh" >/dev/null 2>&1 || true
  ok "全部服务已停止。"
  exit 0
}

if [[ "$DAEMON_MODE" == "false" ]]; then
  trap cleanup_foreground INT TERM
fi

# ---------- 1. 启动 MCP Server (:9000) ----------
if [[ "$START_MCP" == "true" ]]; then
  info "启动 MCP Server (:9000)..."
  : > "$LOG_DIR/mcp.log"
  (
    cd "$PROJECT_DIR"
    exec "$PYTHON_BIN" -m src.mcp_server.server_main
  ) >> "$LOG_DIR/mcp.log" 2>&1 &
  MCP_PID=$!
  echo "$MCP_PID" > "$RUN_DIR/mcp.pid"
  STARTED_PIDS+=("$MCP_PID")
  wait_for_port "MCP Server" 9000 20 "$MCP_PID" "$LOG_DIR/mcp.log" || {
    "$PROJECT_DIR/stop.sh" >/dev/null 2>&1 || true
    exit 1
  }
fi

# ---------- 2. 启动 FastAPI 后端 (:8000) ----------
info "启动 FastAPI 后端 (:8000)..."
: > "$LOG_DIR/backend.log"
(
  cd "$PROJECT_DIR"
  exec "$PYTHON_BIN" -m src.api_view.web_main
) >> "$LOG_DIR/backend.log" 2>&1 &
BACKEND_PID=$!
echo "$BACKEND_PID" > "$RUN_DIR/backend.pid"
STARTED_PIDS+=("$BACKEND_PID")
wait_for_port "FastAPI 后端" 8000 35 "$BACKEND_PID" "$LOG_DIR/backend.log" || {
  "$PROJECT_DIR/stop.sh" >/dev/null 2>&1 || true
  exit 1
}

# ---------- 3. 启动 Next.js 前端 (:3000) ----------
info "启动 Next.js 前端 (:3000, Node $(node -v))..."
: > "$LOG_DIR/frontend.log"
(
  cd "$PROJECT_DIR/frontend"
  exec npm run dev
) >> "$LOG_DIR/frontend.log" 2>&1 &
FRONTEND_PID=$!
echo "$FRONTEND_PID" > "$RUN_DIR/frontend.pid"
STARTED_PIDS+=("$FRONTEND_PID")
wait_for_port "Next.js 前端" 3000 35 "$FRONTEND_PID" "$LOG_DIR/frontend.log" || {
  "$PROJECT_DIR/stop.sh" >/dev/null 2>&1 || true
  exit 1
}

echo ""
echo "================================================================="
echo -e " ${GREEN}ERP-AGENT 全部服务启动完成！${NC}"
echo "-----------------------------------------------------------------"
echo " 前端页面:    http://localhost:3000"
echo " 后端接口:    http://localhost:8000  (Swagger: /docs)"
if [[ "$START_MCP" == "true" ]]; then
echo " MCP 服务:    http://localhost:9000/sse"
fi
echo " 日志目录:    $LOG_DIR/{mcp,backend,frontend}.log"
echo "================================================================="

if [[ "$DAEMON_MODE" == "true" ]]; then
  echo "后台运行中。查看日志: tail -f logs/*.log | 停止全部服务: ./stop.sh"
  exit 0
fi

echo "前台日志聚合模式：按 Ctrl+C 可一键停止全部服务。"
echo ""
TAIL_FILES=("$LOG_DIR/backend.log" "$LOG_DIR/frontend.log")
[[ "$START_MCP" == "true" ]] && TAIL_FILES=("$LOG_DIR/mcp.log" "${TAIL_FILES[@]}")
tail -n 20 -f "${TAIL_FILES[@]}" &
TAIL_PID=$!
wait "$TAIL_PID" || true
