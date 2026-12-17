/**
 * 创建 VALORANT 照片知识库，并把特工头像导入知识库。
 *
 * 用法：
 *   cd apps/backend
 *   node scripts/import-valorant-photo-kb.mjs --test-one
 *   node scripts/import-valorant-photo-kb.mjs
 *
 * 可选：
 *   --kb <name>        知识库名称，默认 VALORANT特工头像库
 *   --base <url>       后端 API 前缀，默认 http://127.0.0.1:3000/api
 *   --no-bind          不绑定到包含 VALORANT 头像 URL 的 Agent
 *   --limit <n>        只导入前 n 张图片
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadEnv() {
  try {
    const envText = readFileSync(path.resolve(__dirname, '../.env'), 'utf8');
    for (const line of envText.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match) continue;
      const [, key, rawValue] = match;
      if (process.env[key] === undefined) {
        process.env[key] = rawValue.replace(/^["']|["']$/g, '');
      }
    }
  } catch {
    // 无 .env 时依赖外部环境变量。
  }
}

loadEnv();
process.env.NODE_USE_ENV_PROXY ||= '1';
process.env.NO_PROXY ||= '127.0.0.1,localhost';
process.env.no_proxy ||= '127.0.0.1,localhost';

const prisma = new PrismaClient();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const VALORANT_ICON_RE =
  /https:\/\/media\.valorant-api\.com\/agents\/[a-f0-9-]+\/displayicon\.png/gi;

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const args = {
  kbName: argValue('--kb') ?? 'VALORANT特工头像库',
  baseUrl:
    argValue('--base') ??
    `http://127.0.0.1:${process.env.PORT ?? 3000}/api`,
  bind: !process.argv.includes('--no-bind'),
  testOne: process.argv.includes('--test-one'),
  limit: Number(argValue('--limit') ?? 0),
};

function base64Url(input) {
  return Buffer.from(input).toString('base64url');
}

function signJwt(user) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('缺少 JWT_SECRET');
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64Url(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      username: user.username,
      iat: now,
      exp: now + 3600,
    }),
  );
  const signature = createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

async function apiRequest(token, pathname, init = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  if (init.body && !(init.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(`${args.baseUrl}${pathname}`, {
    ...init,
    headers: { ...headers, ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(init.timeoutMs ?? 120000),
  });
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${pathname} HTTP ${response.status}: ${text.slice(0, 500)}`);
  }
  if (!response.ok || json.code !== 0) {
    const message = json?.message ?? json?.error ?? text;
    throw new Error(
      `${pathname} 失败 HTTP ${response.status} code=${json?.code}: ${message}`,
    );
  }
  return json.data;
}

function sanitizePart(value) {
  return String(value ?? '')
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .trim();
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function collectEntriesFromText(text, entries = new Map()) {
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const urlMatch = line.match(VALORANT_ICON_RE);
    if (!urlMatch) continue;
    const url = urlMatch[0];
    const labelMatch = line.match(/^(.+?)（([^）]+)）/);
    const label = labelMatch?.[1]?.trim() ?? '';
    const aliasBlock = labelMatch?.[2]?.trim() ?? '';
    const aliases = aliasBlock
      .split(/[／/]+/)
      .map(sanitizePart)
      .filter(Boolean);
    const names = unique([sanitizePart(label), ...aliases]);
    const existing = entries.get(url) ?? { url, names: [] };
    existing.names = unique([...existing.names, ...names]);
    entries.set(url, existing);
  }
  return entries;
}

async function loadEntries() {
  const docsPath = path.resolve(__dirname, '../../../docs/valorant-agents-kb.md');
  const entries = collectEntriesFromText(readFileSync(docsPath, 'utf8'));

  const sourceAgent = await prisma.agent.findFirst({
    where: { systemPrompt: { contains: 'valorant-api' } },
    orderBy: { updatedAt: 'desc' },
    select: { id: true, workspaceId: true, creatorId: true, systemPrompt: true },
  });
  if (!sourceAgent) {
    throw new Error('未找到包含 VALORANT 头像 URL 的 Agent，无法确定工作区');
  }
  collectEntriesFromText(sourceAgent.systemPrompt, entries);
  if (entries.size === 0) throw new Error('未解析到 VALORANT 特工头像');

  const owner = await prisma.workspaceMember.findFirst({
    where: { workspaceId: sourceAgent.workspaceId, role: 'OWNER' },
    include: { user: { select: { id: true, email: true, username: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const authUser = owner?.user ?? null;
  if (!authUser) throw new Error('工作区没有可签名的 OWNER 用户');

  return { entries: [...entries.values()], sourceAgent, authUser };
}

function toProxyUrl(originalUrl) {
  const parsed = new URL(originalUrl);
  return `https://images.weserv.nl/?url=${parsed.host}${parsed.pathname}&w=512&output=png`;
}

async function downloadImage(url, attempt = 1) {
  try {
    const response = await fetch(toProxyUrl(url), {
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const contentType =
      (response.headers.get('content-type') ?? '').split(';')[0].trim() ||
      'image/png';
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!contentType.startsWith('image/')) {
      throw new Error(`无效响应 content-type=${contentType} bytes=${buffer.length}`);
    }
    if (buffer.length < 1024) {
      throw new Error(`图片过小 bytes=${buffer.length}`);
    }
    return { buffer, mimeType: contentType };
  } catch (error) {
    if (attempt < 3) {
      await sleep(2000 * attempt);
      return downloadImage(url, attempt + 1);
    }
    throw error;
  }
}

async function getImageBuffer(url) {
  const cached = await prisma.imageReferenceCache.findUnique({
    where: { url },
    select: { data: true, mimeType: true },
  });
  if (cached?.data) {
    return { buffer: Buffer.from(cached.data), mimeType: cached.mimeType ?? 'image/png' };
  }
  return downloadImage(url);
}

function buildFilename(entry, index) {
  const base = unique(entry.names).join('_') || `agent-${index + 1}`;
  return `${base.slice(0, 140)}.png`;
}

async function ensureKnowledgeBase(token, workspaceId, kbName) {
  const list = await apiRequest(
    token,
    `/knowledge/bases?workspaceId=${encodeURIComponent(workspaceId)}`,
  );
  const items = Array.isArray(list) ? list : (list?.list ?? []);
  const existing = items.find((item) => item.name === kbName);
  if (existing) {
    if (existing.kbType && existing.kbType !== 'IMAGE') {
      throw new Error(`已存在同名知识库但类型不是 IMAGE: ${existing.kbType}`);
    }
    return existing;
  }
  return apiRequest(token, '/knowledge/bases', {
    method: 'POST',
    body: JSON.stringify({
      workspaceId,
      name: kbName,
      description: 'VALORANT 特工官方头像照片知识库，用于按特工名检索并作为图生图参考图。',
      kbType: 'IMAGE',
    }),
  });
}

async function uploadAndIngest(token, kbId, workspaceId, entry, index) {
  const filename = buildFilename(entry, index);
  const { buffer, mimeType } = await getImageBuffer(entry.url);
  const formData = new FormData();
  formData.append('file', new File([buffer], filename, { type: mimeType }));
  formData.append('purpose', 'KNOWLEDGE_DOCUMENT');
  formData.append('workspaceId', workspaceId);
  const uploaded = await apiRequest(token, '/files/upload', {
    method: 'POST',
    body: formData,
    timeoutMs: 180000,
  });
  const result = await apiRequest(
    token,
    `/knowledge/bases/${encodeURIComponent(kbId)}/documents`,
    {
      method: 'POST',
      body: JSON.stringify({ fileId: uploaded.id, config: { chunkType: 'default' } }),
      timeoutMs: 180000,
    },
  );
  return { filename, url: entry.url, document: result.document };
}

async function waitForDocuments(kbId, timeoutMs = 900000) {
  const started = Date.now();
  const terminal = new Set(['READY', 'FAILED']);
  let lastSummary = '';
  while (Date.now() - started < timeoutMs) {
    const docs = await prisma.knowledgeDocument.groupBy({
      by: ['status'],
      where: { knowledgeBaseId: kbId },
      _count: { id: true },
    });
    const summary = docs
      .map((d) => `${d.status}:${d._count.id}`)
      .sort()
      .join(' ');
    if (summary !== lastSummary) {
      console.log(`状态：${summary || 'empty'}`);
      lastSummary = summary;
    }
    const unfinished = docs.filter((d) => !terminal.has(d.status));
    if (docs.length > 0 && unfinished.length === 0) return docs;
    await sleep(3000);
  }
  throw new Error('等待文档处理超时');
}

async function bindAgent(token, agentId, kbId) {
  const pathname = `/agents/${encodeURIComponent(agentId)}/knowledges`;
  const bindings = await apiRequest(token, pathname);
  const normalized = (bindings ?? []).map((binding) => ({
    knowledgeBaseId: binding.knowledgeBaseId,
    enabled: binding.enabled ?? true,
    ...(binding.config ? { config: binding.config } : {}),
  }));
  if (normalized.some((binding) => binding.knowledgeBaseId === kbId)) {
    return { changed: false, bindings: normalized };
  }
  normalized.push({ knowledgeBaseId: kbId, enabled: true });
  const updated = await apiRequest(token, pathname, {
    method: 'PUT',
    body: JSON.stringify({ bindings: normalized }),
  });
  return { changed: true, bindings: updated ?? normalized };
}

async function main() {
  const { entries, sourceAgent, authUser } = await loadEntries();
  let selected = entries.filter((entry) => entry.names.length > 0);
  if (args.testOne) selected = selected.slice(0, 1);
  else if (args.limit > 0) selected = selected.slice(0, args.limit);

  console.log(
    `准备导入：${selected.length}/${entries.length} 张，工作区=${sourceAgent.workspaceId}，知识库=${args.kbName}`,
  );

  const token = signJwt(authUser);
  const kb = await ensureKnowledgeBase(token, sourceAgent.workspaceId, args.kbName);
  console.log(`知识库：${kb.name} (${kb.id}) 类型=${kb.kbType ?? 'IMAGE'}`);

  const existingDocs = await prisma.knowledgeDocument.findMany({
    where: { knowledgeBaseId: kb.id },
    select: { id: true, name: true, status: true, chunkConfig: true },
  });
  const byName = new Map(existingDocs.map((doc) => [doc.name, doc]));

  let cursor = 0;
  let uploaded = 0;
  let skipped = 0;
  let retried = 0;
  const failures = [];

  async function worker() {
    while (cursor < selected.length) {
      const index = cursor++;
      const entry = selected[index];
      const filename = buildFilename(entry, index);
      const existing = byName.get(filename);
      try {
        if (existing?.status === 'READY') {
          skipped += 1;
          console.log(`[${index + 1}/${selected.length}] SKIP ${filename}`);
          continue;
        }
        if (existing) {
          if (!existing.chunkConfig?.chunkType) {
            await prisma.knowledgeDocument.update({
              where: { id: existing.id },
              data: { chunkConfig: { chunkType: 'default' } },
            });
            console.log(`[${index + 1}/${selected.length}] FIX ${filename}`);
          }
          await apiRequest(
            token,
            `/knowledge/documents/${encodeURIComponent(existing.id)}/reprocess`,
            { method: 'POST', timeoutMs: 120000 },
          );
          retried += 1;
          console.log(`[${index + 1}/${selected.length}] RETRY ${filename}`);
          continue;
        }
        const result = await uploadAndIngest(
          token,
          kb.id,
          sourceAgent.workspaceId,
          entry,
          index,
        );
        uploaded += 1;
        console.log(
          `[${index + 1}/${selected.length}] UPLOAD ${result.filename} doc=${result.document.id} ${result.document.status}`,
        );
      } catch (error) {
        failures.push({ filename, message: error instanceof Error ? error.message : String(error) });
        console.log(`[${index + 1}/${selected.length}] FAIL ${filename}: ${failures.at(-1).message}`);
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(3, selected.length) }, () => worker()),
  );

  if (uploaded > 0 || retried > 0 || skipped !== selected.length) {
    await waitForDocuments(kb.id);
  }

  const finalDocs = await prisma.knowledgeDocument.findMany({
    where: { knowledgeBaseId: kb.id },
    select: { name: true, status: true, errorMessage: true },
    orderBy: { name: 'asc' },
  });
  const failedDocs = finalDocs.filter((doc) => doc.status === 'FAILED');
  if (failedDocs.length > 0) {
    console.log(`失败文档 ${failedDocs.length}：`);
    for (const doc of failedDocs.slice(0, 10)) {
      console.log(`  - ${doc.name}: ${doc.errorMessage ?? ''}`);
    }
  }

  let bindResult = null;
  if (args.bind && selected.length > 0 && failedDocs.length === 0) {
    bindResult = await bindAgent(token, sourceAgent.id, kb.id);
    console.log(
      bindResult.changed
        ? `已绑定 Agent ${sourceAgent.id}，当前绑定数=${bindResult.bindings.length}`
        : `Agent ${sourceAgent.id} 已绑定该照片知识库`,
    );
  }

  console.log(
    `完成：新上传=${uploaded}，跳过=${skipped}，重试=${retried}，失败=${failures.length + failedDocs.length}，文档总数=${finalDocs.length}`,
  );
  if (failures.length > 0) {
    console.log('上传失败列表：');
    for (const failure of failures) console.log(`  - ${failure.filename}: ${failure.message}`);
  }

  const firstChunk = await prisma.knowledgeChunk.findFirst({
    where: { knowledgeBaseId: kb.id },
    select: { content: true },
    orderBy: { createdAt: 'desc' },
  });
  if (firstChunk) {
    console.log(`最近切片预览：${firstChunk.content.slice(0, 120)}`);
  }

  await prisma.$disconnect();
  process.exit(failures.length + failedDocs.length > 0 ? 1 : 0);
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
