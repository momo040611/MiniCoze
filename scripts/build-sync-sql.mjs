#!/usr/bin/env node
// 把 /tmp/sync/*.json（本地 demo 资产）转成线上可执行的幂等 SQL。
// 策略：资源 ID 保持不变；本地 user/workspace/内置插件 ID 映射到线上对应 ID（含 JSON 内嵌引用）。
import fs from 'node:fs';
import crypto from 'node:crypto';

const SRC = process.env.SYNC_DIR || '/tmp/sync';

// 本地 → 线上 ID 映射
const ID_MAP = {
  // user / workspace
  'cmxlnmfrb0000w8pwg05caxq2': 'cmwapaz7u0000p2n52cls4rad',
  'cmxlnmfrq0002w8pwp6qee290': 'cmwapaz7y0002p2n5thzb63eb',
  // 内置插件（按 code 对应线上 workspace 内的实例）
  'cmxlqdy4w000uw8pwd7m19duc': 'cmwapcdg7000mp2n546yhj6yj', // image_understanding 图片理解
  'cmxlqdy1p000gw8pw49dyvsxs': 'cmwapcddw0008p2n5s27zm3n3', // system_tools 系统工具
  'imggena213a8eeeafc4765bc7d': 'cmxrict940001p2aomrmnlds3', // image_generation 图片生成（线上已安装）
  'cmxlqdy43000mw8pwui9yel6c': 'cmwapcdfn000ep2n52jerhagd', // bing_web_search 必应搜索
  'cmxlqdy5v0014w8pwatw3gz6m': 'cmwapcdgt000wp2n568d8ont6', // link_reader 链接读取
};

function replaceIds(s) {
  let out = s;
  for (const [from, to] of Object.entries(ID_MAP)) {
    if (out.includes(from)) out = out.split(from).join(to);
  }
  return out;
}

// 列类型
let columns = JSON.parse(fs.readFileSync(`${SRC}/columns.json`, 'utf8'));
for (const extra of ['columns_wfv.json', 'columns_more.json', 'columns_pub.json']) {
  const p = `${SRC}/${extra}`;
  if (fs.existsSync(p)) columns = columns.concat(JSON.parse(fs.readFileSync(p, 'utf8')));
}
const colType = {};
for (const c of columns) (colType[c.table_name] ||= {})[c.column_name] = c.udt_name;

function q(v, table, col) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'object') v = replaceIds(JSON.stringify(v));
  else if (typeof v === 'string') v = replaceIds(v);
  const udt = colType[table]?.[col];
  let s = "'" + String(v).replace(/'/g, "''") + "'";
  if (udt === 'vector') s += '::vector';
  else if (udt === 'jsonb') s += '::jsonb';
  return s;
}

// 循环外键列：先置 NULL，最后回填
const NULL_ON_INSERT = {
  Workflow: new Set(['currentVersionId']),
  Agent: new Set(['currentVersionId']),
};

function insertSQL(table, rows) {
  if (!rows.length) return `-- ${table}: 0 rows\n`;
  const cols = Object.keys(rows[0]);
  const out = [`-- ===== ${table} (${rows.length}) =====`];
  for (const r of rows) {
    const colList = cols.map((c) => `"${c}"`).join(', ');
    const vals = cols.map((c) => (NULL_ON_INSERT[table]?.has(c) ? 'NULL' : q(r[c], table, c))).join(', ');
    out.push(`INSERT INTO "${table}" (${colList}) VALUES (${vals}) ON CONFLICT (id) DO NOTHING;`);
  }
  return out.join('\n') + '\n';
}

// 博查凭据：本地用 fallback key 加密，线上用自己的 SECRET_ENCRYPTION_KEY，需解密后重加密
function reencryptCredential() {
  const p = `${SRC}/PluginCredential.json`;
  const rows = JSON.parse(fs.readFileSync(p, 'utf8'));
  const onlineKeyFile = process.env.ONLINE_SECRET_KEY_FILE;
  if (!rows.length || !onlineKeyFile || !fs.existsSync(onlineKeyFile)) return rows;
  const onlineRaw = fs.readFileSync(onlineKeyFile, 'utf8').trim();
  const localKey = crypto.createHash('sha256').update('minicoze-dev-stable-secret-encryption-key').digest();
  const onlineKey = crypto.createHash('sha256').update(onlineRaw).digest();
  for (const row of rows) {
    if (!row.secretEncrypted) continue;
    const [ver, ivB64, tagB64, encB64] = row.secretEncrypted.split(':');
    if (ver !== 'v1') continue;
    const d = crypto.createDecipheriv('aes-256-gcm', localKey, Buffer.from(ivB64, 'base64'));
    d.setAuthTag(Buffer.from(tagB64, 'base64'));
    const plain = Buffer.concat([d.update(Buffer.from(encB64, 'base64')), d.final()]);
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', onlineKey, iv);
    const enc = Buffer.concat([c.update(plain), c.final()]);
    const tag = c.getAuthTag();
    row.secretEncrypted = ['v1', iv.toString('base64'), tag.toString('base64'), enc.toString('base64')].join(':');
  }
  return rows;
}

const tables = [
  'FileAsset',
  'PluginDefinition',
  'PluginTool',
  ['PluginCredential', reencryptCredential],
  'Workflow',
  'WorkflowVersion',
  'KnowledgeBase',
  'KnowledgeDocument',
  'KnowledgeChunk',
  'KnowledgeChunkVector',
  'Agent',
  'AgentVersion',
  'KnowledgeBaseAgentBinding',
  'AgentPluginBinding',
  'AgentWorkflow',
  'PublishChannel',
  'PublishRecord',
];

let sql = 'BEGIN;\n\n';
for (const t of tables) {
  let rows;
  let name;
  if (Array.isArray(t)) {
    name = t[0];
    rows = t[1]();
  } else {
    name = t;
    rows = JSON.parse(fs.readFileSync(`${SRC}/${t}.json`, 'utf8'));
  }
  sql += insertSQL(name, rows) + '\n';
}

sql += '-- ===== 回填 currentVersionId =====\n';
for (const a of JSON.parse(fs.readFileSync(`${SRC}/Agent.json`, 'utf8'))) {
  if (a.currentVersionId) {
    sql += `UPDATE "Agent" SET "currentVersionId"='${a.currentVersionId}' WHERE id='${a.id}' AND ("currentVersionId" IS NULL OR "currentVersionId"<> '${a.currentVersionId}');\n`;
  }
}
for (const w of JSON.parse(fs.readFileSync(`${SRC}/Workflow.json`, 'utf8'))) {
  if (w.currentVersionId) {
    sql += `UPDATE "Workflow" SET "currentVersionId"='${w.currentVersionId}' WHERE id='${w.id}' AND ("currentVersionId" IS NULL OR "currentVersionId"<> '${w.currentVersionId}');\n`;
  }
}
sql += '\nCOMMIT;\n';

fs.writeFileSync(`${SRC}/sync-online.sql`, sql, 'utf8');
console.log(`生成 ${SRC}/sync-online.sql, ${sql.length} 字符, ${sql.split('\n').length} 行`);
