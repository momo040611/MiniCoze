#!/usr/bin/env bash
# ============================================================
# MiniCoze 本地开发一键启动
#   1) 起 PostgreSQL(pgvector) + Redis 容器
#   2) 等数据库就绪后跑 Prisma 迁移
#   3) 本地起后端 NestJS + 前端 Vite（热更新，跑的是本地最新代码）
#   Ctrl+C 会一起停掉前后端；数据库容器保留，下次启动更快
# ============================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

COMPOSE_FILE="docker-compose.dev.yml"

echo "==> [1/4] 检查 Docker"
if ! command -v docker >/dev/null 2>&1; then
  echo "未找到 docker，请先安装 Docker Desktop 并启动。" >&2
  exit 1
fi

# 旧的手动容器（minicoze-pg / redis）会占用 5433/6379 端口，
# 这里只 stop（不 rm、不删卷），避免端口冲突；数据仍在旧匿名卷里不会丢。
for legacy in minicoze-pg redis; do
  if docker ps --format '{{.Names}}' | grep -qx "$legacy"; then
    echo "==> 停止占用端口的旧容器：$legacy（数据未删除）"
    docker stop "$legacy" >/dev/null
  fi
done

echo "==> [2/4] 启动 PostgreSQL + Redis 容器"
docker compose -f "$COMPOSE_FILE" up -d

echo "==> [3/4] 等待数据库就绪"
docker compose -f "$COMPOSE_FILE" exec -T postgres \
  bash -c 'until pg_isready -U postgres -d miniCoze >/dev/null 2>&1; do sleep 1; done'

# Prisma 引擎在国内可能拉不动，带镜像兜底（本地已生成过则可忽略）
export PRISMA_ENGINES_MIRROR="${PRISMA_ENGINES_MIRROR:-https://registry.npmmirror.com/-/binary/prisma}"
echo "==> 同步数据库结构（prisma migrate deploy）"
pnpm --filter backend exec prisma migrate deploy

echo "==> [4/4] 启动前后端（本地热更新）"
echo "    前端 http://localhost:5173    后端 http://localhost:3000/api"
echo "    按 Ctrl+C 停止前后端"

CLEANED=0
cleanup() {
  [[ "$CLEANED" -eq 1 ]] && return
  CLEANED=1
  echo ""
  echo "==> 正在停止前后端..."
  [[ -n "${API_PID:-}" ]] && kill "$API_PID" 2>/dev/null || true
  [[ -n "${WEB_PID:-}" ]] && kill "$WEB_PID" 2>/dev/null || true
  wait "${API_PID:-}" "${WEB_PID:-}" 2>/dev/null || true
  echo "完成。数据库容器仍在运行，需要关闭请执行：pnpm run dev:docker:down"
}
trap cleanup INT TERM EXIT

pnpm --filter backend start:dev &
API_PID=$!
pnpm --filter web dev &
WEB_PID=$!

wait || true
