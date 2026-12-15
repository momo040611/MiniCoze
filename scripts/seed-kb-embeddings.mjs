/**
 * 知识库补向量脚本
 *
 * 用途：当 EMBEDDING_API_KEY 从欠费/未实名恢复后，把处于 CHUNKED 状态的文档
 *       补做向量化，写入 KnowledgeChunkVector 并置为 READY，知识库检索即刻可用。
 *
 * 前置：数据库容器 minicoze-dev-pg 正在运行（pnpm run dev:docker 会拉起）。
 * 用法：node scripts/seed-kb-embeddings.mjs
 *
 * 幂等：只对 status = 'CHUNKED' 的文档处理；重复运行不会重复写入向量
 *       （ON CONFLICT (chunkId) DO UPDATE）。
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_PATH = path.join(ROOT, 'apps/backend/.env');
const CONTAINER = process.env.KB_PG_CONTAINER || 'minicoze-dev-pg';
const DB = process.env.KB_PG_DATABASE || 'miniCoze';

function readEnv() {
  const out = {};
  for (const line of readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/);
    if (m && !m[1].startsWith('#')) out[m[1]] = m[2];
  }
  return out;
}

const env = readEnv();
const BASE = (env.EMBEDDING_BASE_URL || 'https://api.siliconflow.cn/v1').replace(/\/$/, '');
const KEY = env.EMBEDDING_API_KEY || '';
const MODEL = env.EMBEDDING_MODEL || 'BAAI/bge-large-zh-v1.5';
const DIM = Number(env.EMBEDDING_DIM || 1024);
const BATCH = Number(env.EMBEDDING_BATCH_SIZE || 32);

function psql(sql, { tupleOnly = false } = {}) {
  const args = ['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-d', DB, '-v', 'ON_ERROR_STOP=1', '-A', '-t'];
  if (!tupleOnly) args.push('-F', '\t');
  return execFileSync('docker', args, { input: sql, encoding: 'utf8' }).toString().trim();
}

function vectorLiteral(vec) {
  return '[' + vec.map((n) => Number(n).toFixed(8)).join(',') + ']';
}

async function embed(texts) {
  const res = await fetch(`${BASE}/embeddings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ model: MODEL, input: texts }),
  });
  const data = await res.json();
  if (!res.ok) {
    const msg = data?.message || data?.error?.message || JSON.stringify(data);
    throw new Error(`embedding 失败 HTTP ${res.status}: ${msg}`);
  }
  const rows = (data.data || []).slice().sort((a, b) => a.index - b.index);
  return rows.map((r) => r.embedding);
}

console.log('==> 检查 embedding 服务可用性');
try {
  const probe = await embed(['连通性测试']);
  if (probe.length !== 1 || probe[0]?.length !== DIM) {
    throw new Error(`维度不符：期望 ${DIM}，实际 ${probe[0]?.length}`);
  }
  console.log(`    OK：${MODEL}，${DIM} 维\n`);
} catch (e) {
  console.error(`    ${e.message}`);
  console.error('\n请先到服务商控制台完成实名认证 / 充值，再运行本脚本。');
  process.exit(1);
}

console.log('==> 查询待向量化文档（status=CHUNKED）');
const pending = psql(
  `SELECT "id" FROM "KnowledgeDocument" WHERE status='CHUNKED' ORDER BY "createdAt";`,
  { tupleOnly: true },
);
if (!pending) {
  console.log('    没有待处理文档，知识库已是最新。');
  process.exit(0);
}
const docIds = pending.split(/\r?\n/).filter(Boolean);
console.log(`    找到 ${docIds.length} 个文档\n`);

for (const docId of docIds) {
  const name = psql(`SELECT name FROM "KnowledgeDocument" WHERE id='${docId}';`, { tupleOnly: true });
  const raw = psql(
    `SELECT "id" || E'\\t' || content FROM "KnowledgeChunk" WHERE "documentId"='${docId}' ORDER BY "index";`,
  );
  const chunks = raw.split(/\r?\n/).filter(Boolean).map((line) => {
    const i = line.indexOf('\t');
    return { id: line.slice(0, i), content: line.slice(i + 1) };
  });
  console.log(`==> 处理文档「${name}」，${chunks.length} 个分块`);

  const vectors = [];
  for (let i = 0; i < chunks.length; i += BATCH) {
    const batch = chunks.slice(i, i + BATCH);
    const got = await embed(batch.map((c) => c.content));
    vectors.push(...got);
  }
  if (vectors.length !== chunks.length) {
    throw new Error(`向量数量不符：chunks=${chunks.length}, vectors=${vectors.length}`);
  }

  const esc = (s) => String(s).replace(/'/g, "''");
  let sql = `BEGIN;\n`;
  for (let i = 0; i < chunks.length; i++) {
    sql += `INSERT INTO "KnowledgeChunkVector" ("id","chunkId","embedderModel","dim","vector","createdAt","updatedAt")
VALUES (gen_random_uuid()::text,'${chunks[i].id}','${esc(MODEL)}',${DIM},'${vectorLiteral(vectors[i])}'::vector,NOW(),NOW())
ON CONFLICT ("chunkId") DO UPDATE SET "vector"=EXCLUDED."vector","embedderModel"=EXCLUDED."embedderModel","dim"=EXCLUDED."dim","updatedAt"=NOW();\n`;
  }
  sql += `UPDATE "KnowledgeDocument" SET status='READY',"updatedAt"=NOW() WHERE id='${docId}';\nCOMMIT;\n`;

  try {
    psql(sql);
    console.log(`    DONE：${name} 已就绪\n`);
  } catch (e) {
    console.error(`    FAILED：${e.message}`);
    process.exit(1);
  }
}

console.log('全部完成。知识库检索现在可用。');
