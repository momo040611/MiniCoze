import type { RetrievedChunk } from './retrieval.service';

export interface TableSearchRecord {
  id: string;
  knowledgeBaseId?: string;
  documentId: string;
  worksheet: string;
  headers: unknown;
  rows: unknown;
  document?: { name?: string | null } | null;
}

export interface TableMatchOptions {
  knowledgeBaseId: string;
  minScore: number;
}

const STOP_PATTERN =
  /请问|请帮我|帮我|麻烦|查询一下|查一下|告诉我|我想知道|想知道|是什么|是多少|有多少|怎么样|怎么办|怎么|如何|哪些|哪个|哪里|什么时候|是否|可以|能否|一下|分别|具体|的|了|吗|呢|啊|呀|吧|和|与|及|中|里|内|是|有|在|为|值|数据|表格|内容/g;

const CJK_OR_WORD = /[\u4e00-\u9fff]+|[a-z0-9]+(?:\.[0-9]+)?/g;
const CJK_RUN = /^[\u4e00-\u9fff]+$/;

/** 轻量分词：去停用词后，英文/数字按词、中文按二元组（单字保留）切分。 */
export function tokenizeTableQuery(query: string): string[] {
  const normalized = query.normalize('NFKC').toLowerCase().replace(STOP_PATTERN, ' ');
  const tokens: string[] = [];
  const seen = new Set<string>();
  const push = (token: string) => {
    if (!token || seen.has(token)) return;
    seen.add(token);
    tokens.push(token);
  };

  for (const run of normalized.match(CJK_OR_WORD) ?? []) {
    if (CJK_RUN.test(run)) {
      if (run.length === 1) {
        push(run);
        continue;
      }
      for (let i = 0; i < run.length - 1; i++) {
        push(run.slice(i, i + 2));
      }
    } else {
      push(run);
    }
  }
  return tokens;
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) =>
    item === null || item === undefined ? '' : String(item).trim(),
  );
}

function cellToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function toRows(value: unknown, width: number): string[][] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((row): row is unknown[] => Array.isArray(row))
    .map((row) =>
      Array.from({ length: width }, (_, i) => cellToString(row[i])),
    );
}

export function buildTableRowContent(
  worksheet: string,
  headers: string[],
  row: string[],
  rowIndex: number,
): string {
  const pairs: string[] = [];
  for (let i = 0; i < headers.length; i++) {
    const value = row[i] ?? '';
    if (!value) continue;
    pairs.push(`${headers[i] || `列${i + 1}`}：${value}`);
  }
  const content = `【表格：${worksheet}】第 ${rowIndex + 1} 行\n${pairs.join('；')}`;
  return content.length > 1500 ? `${content.slice(0, 1500)}…` : content;
}

/** 按 query 词命中比例给每行打分，返回命中行的精确内容。 */
export function matchTableRows(
  query: string,
  tables: TableSearchRecord[],
  options: TableMatchOptions,
): RetrievedChunk[] {
  const tokens = tokenizeTableQuery(query);
  if (tokens.length === 0) return [];

  const hits: RetrievedChunk[] = [];
  for (const table of tables) {
    const headers = toStringArray(table.headers);
    const rows = toRows(table.rows, headers.length);
    if (headers.length === 0 || rows.length === 0) continue;
    const headerValues = headers.map((h) => h.toLowerCase());

    rows.forEach((row, rowIndex) => {
      const cells = row.map((cell) => cell.toLowerCase()).filter(Boolean);
      if (cells.length === 0) return;
      let matched = 0;
      let headerMatched = 0;
      for (const token of tokens) {
        if (cells.some((cell) => cell.includes(token))) {
          matched += 1;
        } else if (headerValues.some((header) => header.includes(token))) {
          headerMatched += 1;
        }
      }
      const score = Math.min(1, (matched + 0.5 * headerMatched) / tokens.length);
      if (score < options.minScore || matched === 0) return;
      hits.push({
        chunkId: `table-row:${table.id}:${rowIndex}`,
        knowledgeBaseId: table.knowledgeBaseId ?? options.knowledgeBaseId,
        documentId: table.documentId,
        documentName: table.document?.name ?? table.worksheet,
        index: rowIndex,
        content: buildTableRowContent(table.worksheet, headers, row, rowIndex),
        score,
      });
    });
  }
  return hits;
}
