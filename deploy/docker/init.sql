-- ============================================================
-- PostgreSQL 容器首次初始化时执行（仅当数据目录为空）
-- Prisma 迁移里有 embedding vector(1024) 字段和 HNSW 索引，
-- 缺 pgvector 扩展会报：type "vector" does not exist
-- 由 docker-entrypoint 以 postgres 超级用户执行，避免权限问题
-- ============================================================

CREATE EXTENSION IF NOT EXISTS vector;
