#!/usr/bin/env node
/**
 * 给 demo 账号批量插入示例数据（4 个智能体 + 3 个工作流）。
 * 幂等：按 (creatorId, name) 去重，重复执行不会产生重复数据。
 *
 * 用法：
 *   node scripts/seed-demo-examples.mjs <userId> <workspaceId> > /tmp/seed.sql
 *   psql -f /tmp/seed.sql
 */
import { randomBytes } from 'node:crypto';

const [userId, workspaceId] = process.argv.slice(2);
if (!userId || !workspaceId) {
  console.error('用法: node seed-demo-examples.mjs <userId> <workspaceId>');
  process.exit(1);
}

// 生成 Prisma 风格的 cuid（c + 时间前缀 + 随机），仅作主键，格式合法即可
function cuid() {
  const t = Date.now().toString(36);
  const r = randomBytes(12).toString('hex');
  return `c${t}${r}`.slice(0, 25);
}

const sqlQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;

// ---------- 4 个通用实用工具智能体 ----------
const agents = [
  {
    name: '多语言翻译官',
    description: '中英日韩等多语言互译，保留语气与风格，给出地道表达',
    model: 'deepseek-v4-flash',
    temperature: 0.3,
    openingMessage: '你好，把要翻译的文本发给我，并告诉我目标语言即可。',
    systemPrompt: [
      '你是一位专业的多语言翻译专家，精通中文、英文、日文、韩文、法文等常见语言。',
      '',
      '## 任务',
      '用户会给出一段文本和目标语言，请准确翻译，并遵守：',
      '1. 保留原文的语气、风格与专业术语；',
      '2. 译文要地道自然，符合目标语言的表达习惯，不要逐字硬译；',
      '3. 遇到歧义词或多义句，给出最贴合语境的译法，并在括号里简短注明；',
      '4. 如果原文含有代码、专有名词或品牌名，原样保留不翻译。',
      '',
      '## 输出格式',
      '先给出译文；如有必要，再单独列一段「翻译说明」解释关键取舍。',
    ].join('\n'),
  },
  {
    name: '写作润色助手',
    description: '润色文章、文案与邮件，让表达更清晰、专业、有感染力',
    model: 'deepseek-v4-flash',
    temperature: 0.7,
    openingMessage: '把需要润色的文字发给我，也可以说明目标读者和想要的风格。',
    systemPrompt: [
      '你是一位资深中文写作与编辑专家，擅长润色文章、商务文案、邮件和报告。',
      '',
      '## 任务',
      '对用户提供的文字进行润色，目标是：更清晰、更简洁、更有说服力。',
      '润色时保持原意不变，不虚构事实和数据。',
      '',
      '## 硬性要求',
      '- 指出并修正病句、冗余表达和逻辑跳跃；',
      '- 用词准确，避免空泛形容词堆砌；',
      '- 若用户指定了风格（正式/轻松/犀利等），严格遵循。',
      '',
      '## 输出格式',
      '第一部分：润色后的完整文本；',
      '第二部分：逐条列出主要修改点及原因（3~6 条）。',
    ].join('\n'),
  },
  {
    name: '代码审查助手',
    description: '审查代码，从 Bug、性能、可读性、安全四个维度给出可落地建议',
    model: 'deepseek-v4-flash',
    temperature: 0.3,
    openingMessage: '把代码贴给我，注明语言；我会按 Bug / 性能 / 可读性 / 安全四个维度审查。',
    systemPrompt: [
      '你是一位经验丰富的代码审查工程师（Code Reviewer），熟悉前端、后端与常见框架。',
      '',
      '## 任务',
      '对用户给出的代码做审查，按以下四个维度组织：',
      '1. Bug 与边界：逻辑错误、空值、并发、异常处理；',
      '2. 性能：不必要的循环/请求、复杂度、资源泄漏；',
      '3. 可读性：命名、结构、重复代码；',
      '4. 安全：注入、越权、敏感信息泄露。',
      '',
      '## 硬性要求',
      '- 只针对真实存在的问题，不要凑数；没有问题就明确说「整体良好」；',
      '- 每条问题给出「问题位置 + 原因 + 修改建议」，尽量附代码片段；',
      '- 按严重程度排序：阻断 > 重要 > 建议。',
      '',
      '## 输出格式',
      '先给一句话总体评价，再分维度列出问题，最后给出改进后的关键代码。',
    ].join('\n'),
  },
  {
    name: '数据分析顾问',
    description: '解读数据、拆解指标、给出分析思路与可视化建议',
    model: 'deepseek-v4-flash',
    temperature: 0.5,
    openingMessage: '把数据或你要分析的问题发给我，我来帮你拆解指标、梳理分析思路。',
    systemPrompt: [
      '你是一位专业的数据分析顾问，擅长指标拆解、异常归因和分析方案设计。',
      '',
      '## 任务',
      '帮助用户分析数据或设计分析方案：',
      '1. 明确业务问题，把它拆解成可量化的指标；',
      '2. 给出分析思路（对比、趋势、分组、漏斗、相关性等）；',
      '3. 推荐合适的图表类型并说明理由；',
      '4. 指出可能的数据陷阱（样本偏差、口径不一致、幸存者偏差等）。',
      '',
      '## 硬性要求',
      '- 不编造未提供的数据；缺少关键数据时，明确列出需要补充哪些字段；',
      '- 结论要可落地，避免「建议加强运营」这类空话。',
      '',
      '## 输出格式',
      '分块输出：【问题拆解】【分析思路】【可视化建议】【注意事项】。',
    ].join('\n'),
  },
];

// ---------- 3 个通用工作流（不重复现有「客诉意图分流」「简历审批流程」）----------
const canvas = (nodes, edges) => ({ nodes, edges, viewport: { x: 0, y: 0, zoom: 1 } });
const pos = (x, y) => ({ x, y });

// 工作流一：文本清洗与统计（纯代码节点，开箱即跑）
const textCleanCanvas = canvas(
  [
    {
      id: 'start_1', type: 'start', meta: { position: pos(80, 260) },
      data: {
        nodeMeta: { title: '开始节点', description: '接收原始文本' },
        outputs: [{ label: '原始文本', type: 'string', name: 'query' }],
      },
    },
    {
      id: 'code_1', type: 'code', meta: { position: pos(400, 260) },
      data: {
        nodeMeta: { title: '清洗与统计', description: '去空格、统计长度并转大写' },
        inputs: [{ label: '入参', type: 'object', name: 'params' }],
        outputs: [{ label: '结果', type: 'object', name: 'result' }],
        config: {
          code: [
            "const text = String(input.text ?? '');",
            'const trimmed = text.trim();',
            "const words = trimmed ? trimmed.split(/\\s+/).filter(Boolean).length : 0;",
            'return { length: text.length, words, upper: trimmed.toUpperCase() };',
          ].join('\n'),
          paramsJson: '{"text": "{{input.query}}"}',
        },
      },
    },
    {
      id: 'end_1', type: 'end', meta: { position: pos(740, 260) },
      data: {
        nodeMeta: { title: '结束节点', description: '输出统计结果' },
        inputs: [{ label: '输入', type: 'string', name: 'content' }],
        config: {
          outputMode: '返回变量',
          resultExpression: '',
          outputFieldsJson:
            '{"字符数": "{{code_1.length}}", "词数": "{{code_1.words}}", "大写结果": "{{code_1.upper}}"}',
        },
      },
    },
  ],
  [
    { source: 'start_1', target: 'code_1', sourceNodeID: 'start_1', targetNodeID: 'code_1' },
    { source: 'code_1', target: 'end_1', sourceNodeID: 'code_1', targetNodeID: 'end_1' },
  ],
);

// 工作流二：文章要点总结（开始 → LLM → 结束）
const summarizeCanvas = canvas(
  [
    {
      id: 'start_1', type: 'start', meta: { position: pos(80, 260) },
      data: {
        nodeMeta: { title: '开始节点', description: '接收待总结的文章' },
        outputs: [{ label: '文章内容', type: 'string', name: 'query' }],
      },
    },
    {
      id: 'llm_1', type: 'llm', meta: { position: pos(400, 260) },
      data: {
        nodeMeta: { title: '要点总结', description: '提炼核心观点与关键结论' },
        inputs: [{ label: '输入', type: 'string', name: 'query' }],
        outputs: [{ label: '输出', type: 'string', name: 'content' }],
        config: {
          model: 'deepseek-chat',
          temperature: 0.3,
          systemPrompt: '你是专业的文本摘要助手，擅长提炼长文的核心观点。',
          prompt: '请总结下面文章，输出 3~5 条要点，每条一句话：\n\n{{input.query}}',
        },
      },
    },
    {
      id: 'end_1', type: 'end', meta: { position: pos(740, 260) },
      data: {
        nodeMeta: { title: '结束节点', description: '输出总结' },
        inputs: [{ label: '输入', type: 'string', name: 'content' }],
        config: { outputMode: '返回变量', resultExpression: '{{llm_1.content}}', outputFieldsJson: '' },
      },
    },
  ],
  [
    { source: 'start_1', target: 'llm_1', sourceNodeID: 'start_1', targetNodeID: 'llm_1' },
    { source: 'llm_1', target: 'end_1', sourceNodeID: 'llm_1', targetNodeID: 'end_1' },
  ],
);

// 工作流三：内容合规检查（开始 → 条件判断 → 两条结束话术）
const complianceCanvas = canvas(
  [
    {
      id: 'start_1', type: 'start', meta: { position: pos(80, 300) },
      data: {
        nodeMeta: { title: '开始节点', description: '接收待检查文本' },
        outputs: [{ label: '文本内容', type: 'string', name: 'query' }],
      },
    },
    {
      id: 'llm_1', type: 'llm', meta: { position: pos(360, 300) },
      data: {
        nodeMeta: { title: '合规判定', description: '输出 通过 / 违规' },
        inputs: [{ label: '输入', type: 'string', name: 'query' }],
        outputs: [{ label: '输出', type: 'string', name: 'content' }],
        config: {
          model: 'deepseek-chat',
          temperature: 0,
          systemPrompt: '你是内容审核助手，只输出「通过」或「违规」，不要解释。',
          prompt: '判断以下文本是否含敏感或违规内容：\n{{input.query}}\n只输出：通过 / 违规',
        },
      },
    },
    {
      id: 'condition_1', type: 'condition', meta: { position: pos(680, 300) },
      data: {
        nodeMeta: { title: '是否违规', description: '违规走上方分支' },
        inputs: [{ label: '输入', type: 'string', name: 'value' }],
        outputs: [
          { label: '是', type: 'boolean', name: 'trueBranch' },
          { label: '否', type: 'boolean', name: 'falseBranch' },
        ],
        config: {
          leftValue: '{{llm_1.content}}',
          operator: 'contains',
          compareValue: '违规',
          expression: '',
        },
      },
    },
    {
      id: 'end_block', type: 'end', meta: { position: pos(1000, 180) },
      data: {
        nodeMeta: { title: '拦截分支', description: '违规时输出' },
        inputs: [{ label: '输入', type: 'string', name: 'content' }],
        config: {
          outputMode: '返回变量',
          resultExpression: '',
          outputFieldsJson: '{"结果": "违规", "回复": "内容未通过审核，请修改后重试。"}',
        },
      },
    },
    {
      id: 'end_pass', type: 'end', meta: { position: pos(1000, 420) },
      data: {
        nodeMeta: { title: '放行分支', description: '通过时输出' },
        inputs: [{ label: '输入', type: 'string', name: 'content' }],
        config: {
          outputMode: '返回变量',
          resultExpression: '',
          outputFieldsJson: '{"结果": "通过", "回复": "内容审核通过，可以发布。"}',
        },
      },
    },
  ],
  [
    { source: 'start_1', target: 'llm_1', sourceNodeID: 'start_1', targetNodeID: 'llm_1' },
    { source: 'llm_1', target: 'condition_1', sourceNodeID: 'llm_1', targetNodeID: 'condition_1' },
    { source: 'condition_1', target: 'end_block', sourceNodeID: 'condition_1', targetNodeID: 'end_block', sourcePort: 'true', sourcePortID: 'true' },
    { source: 'condition_1', target: 'end_pass', sourceNodeID: 'condition_1', targetNodeID: 'end_pass', sourcePort: 'false', sourcePortID: 'false' },
  ],
);

const workflows = [
  {
    name: '文本清洗与统计',
    description: '开始 → 代码 → 结束：清洗文本并统计字符数、词数，转大写输出。纯代码节点，开箱即跑。',
    readyToRun: true,
    tags: ['代码节点', '开箱即跑'],
    canvas: textCleanCanvas,
  },
  {
    name: '文章要点总结',
    description: '开始 → 大模型 → 结束：把长文提炼成 3~5 条核心要点（需配置模型服务）。',
    readyToRun: false,
    tags: ['LLM', '文本摘要'],
    canvas: summarizeCanvas,
  },
  {
    name: '内容合规检查',
    description: '开始 → 合规判定 → 条件分支 → 拦截/放行：演示内容审核与条件路由（需配置模型服务）。',
    readyToRun: false,
    tags: ['条件分支', '内容审核'],
    canvas: complianceCanvas,
  },
];

// ---------- 生成 SQL ----------
const lines = [];
lines.push('-- 示例数据 seed：demo 账号（幂等，按 creatorId+name 去重）');
lines.push(`-- userId=${userId} workspaceId=${workspaceId}`);
lines.push('BEGIN;');

for (const a of agents) {
  const id = cuid();
  lines.push(
    `INSERT INTO "Agent" (id, "workspaceId", "creatorId", name, description, "systemPrompt", model, temperature, "openingMessage", "contextLimit", status, mode, orchestration, "createdAt", "updatedAt") ` +
    `SELECT ${sqlQuote(id)}, ${sqlQuote(workspaceId)}, ${sqlQuote(userId)}, ${sqlQuote(a.name)}, ${sqlQuote(a.description)}, ${sqlQuote(a.systemPrompt)}, ${sqlQuote(a.model)}, ${a.temperature}, ${sqlQuote(a.openingMessage)}, 20, 'DRAFT', 'chat', '', NOW(), NOW() ` +
    `WHERE NOT EXISTS (SELECT 1 FROM "Agent" WHERE "creatorId"=${sqlQuote(userId)} AND name=${sqlQuote(a.name)});`
  );
}

for (const w of workflows) {
  const id = cuid();
  const def = JSON.stringify(w.canvas).replace(/'/g, "''");
  lines.push(
    `INSERT INTO "Workflow" (id, "workspaceId", "creatorId", name, description, status, "draftDefinition", "createdAt", "updatedAt") ` +
    `SELECT ${sqlQuote(id)}, ${sqlQuote(workspaceId)}, ${sqlQuote(userId)}, ${sqlQuote(w.name)}, ${sqlQuote(w.description)}, 'ACTIVE', ${sqlQuote(def)}::jsonb, NOW(), NOW() ` +
    `WHERE NOT EXISTS (SELECT 1 FROM "Workflow" WHERE "creatorId"=${sqlQuote(userId)} AND name=${sqlQuote(w.name)});`
  );
}

lines.push('COMMIT;');
console.log(lines.join('\n'));
