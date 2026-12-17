/**
 * 图生图参考图缓存脚本
 *
 * 把 Agent systemPrompt 里引用的外链参考图（如 VALORANT 官方特工头像）
 * 一次性下载并写入 ImageReferenceCache 表。后端生图时会优先从表里取二进制
 * 转成 base64 data URL 传给服务商，避免服务商回源下载外链超时。
 *
 * 用法：
 *   cd apps/backend
 *   NODE_USE_ENV_PROXY=1 node scripts/cache-reference-images.mjs            # 缓存所有 systemPrompt 里的 VALORANT 头像
 *   NODE_USE_ENV_PROXY=1 node scripts/cache-reference-images.mjs <url> ...  # 额外缓存指定 URL
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 裸 Node 脚本不会自动加载 .env，这里手动解析 backend/.env 里的 DATABASE_URL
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
    // 无 .env 时依赖外部环境变量
  }
}

loadEnv();

const prisma = new PrismaClient();

const VALORANT_ICON_RE =
  /https:\/\/media\.valorant-api\.com\/agents\/[a-f0-9-]+\/displayicon\.png/gi;

// wsrv.nl 图片代理：把原图缩放成 512px PNG 再下载。
// 直连 media.valorant-api.com 在受限网络下会被限速到几乎不可用。
function toProxyUrl(originalUrl) {
  const parsed = new URL(originalUrl);
  return `https://images.weserv.nl/?url=${parsed.host}${parsed.pathname}&w=512&output=png`;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function download(url, attempt = 1) {
  const source = toProxyUrl(url);
  try {
    const res = await fetch(source, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const contentType = (res.headers.get('content-type') ?? '').split(';')[0].trim();
    const buffer = Buffer.from(await res.arrayBuffer());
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
      return download(url, attempt + 1);
    }
    throw error;
  }
}

async function main() {
  // 传了 URL 参数则只处理这些 URL（补单张失败用）；否则从所有 Agent 的 systemPrompt 提取。
  const cliUrls = process.argv.slice(2).filter((arg) => /^https?:\/\//.test(arg));
  const urlSet = new Set(cliUrls);
  if (cliUrls.length === 0) {
    const agents = await prisma.agent.findMany({ select: { systemPrompt: true } });
    for (const agent of agents) {
      const matches = (agent.systemPrompt ?? '').match(VALORANT_ICON_RE) ?? [];
      for (const url of matches) urlSet.add(url);
    }
  }
  const urls = [...urlSet];
  console.log(`待缓存参考图：${urls.length} 张`);

  let ok = 0;
  const failed = [];
  let cursor = 0;

  async function worker(workerNo) {
    while (cursor < urls.length) {
      const index = cursor++;
      const url = urls[index];
      const shortId = url.split('/').slice(-2, -1)[0]?.slice(0, 8) ?? '?';
      try {
        const { buffer, mimeType } = await download(url);
        await prisma.imageReferenceCache.upsert({
          where: { url },
          update: { mimeType, data: buffer, size: buffer.length },
          create: { url, mimeType, data: buffer, size: buffer.length },
        });
        ok += 1;
        console.log(
          `[${index + 1}/${urls.length}] OK   ${shortId} ${mimeType} ${buffer.length}B (w${workerNo})`,
        );
      } catch (error) {
        failed.push(url);
        console.log(
          `[${index + 1}/${urls.length}] FAIL ${shortId} ${error instanceof Error ? error.message : error}`,
        );
      }
    }
  }

  const concurrency = Math.min(4, urls.length);
  await Promise.all(
    Array.from({ length: concurrency }, (_, i) => worker(i + 1)),
  );

  const total = await prisma.imageReferenceCache.count();
  console.log(`完成：成功 ${ok}，失败 ${failed.length}，表内共 ${total} 条`);
  if (failed.length > 0) {
    console.log('失败列表：');
    for (const url of failed) console.log('  - ' + url);
  }
  await prisma.$disconnect();
  process.exit(failed.length > 0 ? 1 : 0);
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
