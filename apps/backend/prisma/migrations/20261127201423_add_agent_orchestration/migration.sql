-- 智能体编排配置落库：mode / orchestration 从浏览器 localStorage 迁移到 Agent 表，
-- 并纳入发布版本快照，保证换设备、清缓存后配置不丢失，且发布后公开访问可读取。
-- 两列均带默认值，历史数据自动回填，不需要数据迁移脚本。
ALTER TABLE "Agent"
  ADD COLUMN "mode" TEXT NOT NULL DEFAULT 'chat',
  ADD COLUMN "orchestration" TEXT NOT NULL DEFAULT '';
