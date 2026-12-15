#!/usr/bin/env bash
# 停止本地开发基础设施容器（保留数据卷）
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"
docker compose -f docker-compose.dev.yml down
echo "已停止 PostgreSQL + Redis 容器，数据保留在 deploy/docker/.data"
