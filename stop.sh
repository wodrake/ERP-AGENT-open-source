#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# ERP-AGENT 一键停止脚本（安全停止 MCP / FastAPI 后端 / Next.js 前端）
# ==============================================================================

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$PROJECT_DIR/.run"

stop_pid_file() {
  local name="$1"
  local pid_file="$2"

  if [[ ! -f "$pid_file" ]]; then
    return 0
  fi

  local pid
  pid="$(cat "$pid_file" 2>/dev/null || true)"
  rm -f "$pid_file"

  if [[ -z "$pid" ]] || ! kill -0 "$pid" 2>/dev/null; then
    return 0
  fi

  echo "[STOP] 正在停止 $name (PID $pid)..."
  # 先终止子进程（如 npm -> next dev）
  pkill -TERM -P "$pid" 2>/dev/null || true
  kill -TERM "$pid" 2>/dev/null || true

  for _ in $(seq 1 10); do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "[ OK ] $name 已停止"
      return 0
    fi
    sleep 0.5
  done

  pkill -KILL -P "$pid" 2>/dev/null || true
  kill -KILL "$pid" 2>/dev/null || true
  echo "[ OK ] $name 已强制停止"
}

stop_pid_file "Next.js 前端" "$RUN_DIR/frontend.pid"
stop_pid_file "FastAPI 后端" "$RUN_DIR/backend.pid"
stop_pid_file "MCP Server"   "$RUN_DIR/mcp.pid"

# 兜底清理仍可能残留在本项目目录下的对应进程
pkill -f "$PROJECT_DIR/.venv/bin/python -m src.api_view.web_main" 2>/dev/null || true
pkill -f "$PROJECT_DIR/.venv/bin/python -m src.mcp_server.server_main" 2>/dev/null || true

echo "[DONE] 所有 ERP-AGENT 服务已停止。"
