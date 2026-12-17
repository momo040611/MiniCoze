# 知识库 / 变量 / 长期记忆 方案 B 实施计划书

> 状态：**已完成**（2026-12-17：5 个阶段代码与单测均已落地；后端 `typecheck` 通过、25 个测试套件 / 218 个用例全过，前端 `typecheck` 通过）
> 日期：2026-12-17
> 来源：`docs/knowledge-database-audit-2026-12-16.md`（§4.2 方案 B）
> 分支：`jxh_work_text`

## 1. 目标与范围

把 Agent 配置页里「文本 / 表格 / 照片」三种知识库、变量、长期记忆开关从**纯前端占位**补成真实链路：

| 阶段 | 内容 | 说明 |
|---|---|---|
| 阶段 1 | 知识库类型 `kbType` | `KnowledgeBase.kbType` 落库（TEXT / TABLE / IMAGE），创建可选类型，配置页三类入口各自筛选对应类型 |
| 阶段 2 | 表格知识库 | 表格文档入库时额外持久化结构化表（`KnowledgeTable`），检索增加行列结构化匹配通道，返回精确行 |
| 阶段 3 | 照片知识库 | 允许上传图片到知识库；用视觉 LLM 生成图片描述文本后走现有向量检索（成本低，非真多模态） |
| 阶段 4 | 变量系统 | `AgentVariable` 表 + `/agents/:agentId/variables` API + 前端 `VariableModal` + 保存同步 + 运行时 `{{var}}` 注入 |
| 阶段 5 | 长期记忆接线 | `longMemoryEnabled` 开关从 orchestration JSON 解析进 `AgentConfig`，控制 `ConversationMemoryService` 是否生成/注入历史摘要 |

非目标（本期不做）：
- 不接入外部数据库/API 作为真实数据源（`api_source` 保持 disabled）。
- 不做多模态 embedding（以图搜图）；照片知识库采用「图片 → 文字描述 → 向量检索」。
- 不改工作流引擎、不改 SSE 协议、不改发布门禁逻辑。
- 不与 `ImageReferenceCache`（生图参考图缓存）混用。

## 2. 关键决策（对应审计 Q1–Q7）

| # | 决策 | 理由 |
|---|---|---|
| Q1 | 保留三种真实类型：`enum KnowledgeBaseType { TEXT TABLE IMAGE }`，`KnowledgeBase.kbType @default(TEXT)` | 让前端三种入口名副其实；旧数据默认 TEXT |
| Q2 | 「数据库」入口保持为知识库绑定别名，本期不做真实外部数据源 | 避免引入新数据源模块；`api_source` 继续禁用 |
| Q3 | 变量为 **Agent 级**，`AgentVariable` 唯一键 `(agentId, name)`，`scope` 字段默认 `agent` 预留扩展；运行时不回写变量 | 满足「在对话中可引用」的最小闭环；回写链路复杂，留待后续 |
| Q4 | 照片知识库采用**视觉 LLM 描述 → 文本向量检索** | 复用现有 `imageUnderstanding` 配置与 OpenAI 兼容视觉接口，零新增模型依赖；检索结果 = 图片描述文本（可回答图中文字/图表/场景问题） |
| Q5 | `conversation_memory` 服务已存在但不受开关控制；本次把 `longMemoryEnabled` 解析进运行时并**真正控制**摘要生成与注入。未开启时仅按 `contextLimit` 截断最近消息，不调用摘要 LLM、不读取旧摘要 | 开关语义变真实；默认关闭（UI 默认 false），旧 Agent 需手动开启 |
| Q6 | `orchestration.*.databases` 保持 `string[]` 不变 | 旧数据零迁移；知识库类型由后端 `kbType` 决定，前端按类型筛选展示，绑定接口不感知类型 |
| Q7 | 运行时对**所有**已绑定且启用的知识库全部召回（`RuntimeKnowledgeService` 现状）；预览提示沿用 `databases[0]` 判断是否显示「未绑定」提示 | 多 KB 召回已实现，无需改运行时召回范围 |

额外约定：
- `variables` 在 orchestration JSON 中从 `string[]` 升级为对象数组 `{ name, type, defaultValue, scope?, description? }`；读取时兼容旧字符串数组（规整为 `{ name, type: 'text', defaultValue: '' }`）。
- 变量真源为 `AgentVariable` 表；保存时沿用 `syncPluginBindings` 模式全量替换（`PUT /agents/:agentId/variables`），同时保留在 orchestration JSON 中作前端回显冗余。
- 发布快照新增可选 `variables` 字段，旧快照无该字段时回落空数组；`longMemoryEnabled` 直接由快照内 `orchestration` 解析，旧快照仍可用。

## 3. 分阶段改动清单

### 阶段 1 — kbType 数据模型
**Backend**
- `prisma/schema.prisma`：新增 `enum KnowledgeBaseType`；`KnowledgeBase.kbType KnowledgeBaseType @default(TEXT)`。
- 迁移 `prisma/migrations/20261217090000_add_kb_type_tables_and_agent_variables/migration.sql`（与阶段 2/4 表结构合并一个迁移）。
- `knowledge/bases/dto/create-knowledge-base.dto.ts`：`kbType?` (@IsEnum)。
- `knowledge/bases/dto/knowledge-base-response.dto.ts` + `knowledge-base.service.ts`：创建写入 `kbType`（默认 TEXT）、响应返回 `kbType`。

**Frontend**
- `api/knowledge-base/types.ts`：`KnowledgeBaseType`、`KnowledgeBase.kbType`、`CreateKnowledgeBasePayload.kbType?`。
- `api/knowledge-base/adapters.ts` / `knowledge-base-helpers.ts`：DTO 透传 `kbType`（默认 TEXT）。
- `api/knowledge-base/index.ts`：`createKnowledgeBase` 请求体带 `kbType`。
- `modules/knowledge-base/document/KnowledgeCreate.tsx`：新增「知识库类型」单选（文本/表格/照片）。
- `modules/agent-config/components/KnowledgeSelectModal.tsx`：支持 `kbType` 过滤；`DatabaseTags.tsx` 支持按 `kbType` 展示；`SingleAgentPlanner.tsx` 三类知识行分别绑定 `TEXT/TABLE/IMAGE` 筛选并回显各自标签。
- `KnowledgeUploadModal.tsx`：按目标知识库类型校验可接受扩展名（文本：文档/表格；表格：xlsx/xls/csv；照片：png/jpg/jpeg/webp/gif）。

### 阶段 2 — 表格知识库
**Backend**
- `prisma/schema.prisma`：新增 `KnowledgeTable`（knowledgeBaseId / documentId / worksheet / headers Json / rows Json / rowCount）。
- `knowledge/parsing/document-parser.service.ts`：新增 `parseSpreadsheetTables()`（`sheet_to_json({header:1})` 规整为 `{worksheet, headers, rows}`）。
- `knowledge/documents/knowledge-document.service.ts`：
  - 校验按 KB 类型：TABLE 仅接受 `xlsx/xls/csv`；TEXT 保持原文档/表格集合；IMAGE 仅接受图片。
  - 入库流水线：TABLE 知识库解析结构化表，并在同一事务中写入 `KnowledgeTable`（重处理先清旧表）；文本切分/向量仍照常生成作为语义兜底。
- `knowledge/retrieval/table-retrieval.util.ts` + `retrieval.service.ts`：TABLE 类型 KB 在向量召回之外执行结构化行匹配（query 分词去停用词 → 行命中比例打分 → 按 `列名：值` 拼文本），与向量结果按 `chunkId` 合并去重、按分数截断 `topK`。

**Frontend**
- 上传入口扩展名校验按类型放开（见阶段 1）；其余沿用检索测试 / 调试展示。

### 阶段 3 — 照片知识库
**Backend**
- `file/file.service.ts`：`KNOWLEDGE_DOCUMENT` 允许图片 MIME（复用 `imageMimeTypes`）与 `text/csv`；大小上限沿用文档 50MB。
- `knowledge/parsing/image-describer.service.ts`：调用 OpenAI 兼容视觉接口（复用 `imageUnderstanding.*` → `ai.openai.*` 回落配置），生成中文描述（含 OCR 文字、图表数据、场景）；未配置 Key 时给出清晰错误。
- `knowledge-document.service.ts`：IMAGE 知识库文档入库时先调用视觉描述，将描述文本作为 `parsed.text` 走原有切分/embedding/检索链路；`reprocess` 同样生效。

### 阶段 4 — 变量系统
**Backend**
- `prisma/schema.prisma`：新增 `AgentVariable`（agentId / name / type / defaultValue / scope / description，`@@unique([agentId, name])`，级联删除）；`Agent.variables` 关系。
- `single-agent/agent-variable.controller.ts` + `agent-variable.service.ts` + dto：`GET /agents/:agentId/variables`、`PUT /agents/:agentId/variables`（全量替换，成员/管理权限校验、重名/非法名校验）。
- 发布快照：`publish.types.ts` / `publish.service.ts` 保存 `variables`；`agent-publish-snapshot.util.ts` 兼容校验。
- 运行时：`shared/types/agent.ts` 新增 `AgentVariableDefinition`、`AgentConfig.variables`；`AgentConfigFactory` 草稿读表（空时回落 orchestration JSON），快照读快照字段；`shared/utils/agent-variables.util.ts` 实现 `{{var}}` 占位符替换 + 未引用变量默认值附录；`AgentRuntime` 顶层与 `MultiAgentRunner` 子 Agent 均注入。

**Frontend**
- `agent-detail/types.ts`：`AgentVariableConfig`；`PlannerConfig/FlowConfig/MultiConfig.variables` 改为对象数组。
- `agent-detail/utils.ts`：`normalizeVariables` 兼容 `string[]` 与对象数组；`useOrchestrationConfig` 规整三类配置。
- `components/VariableModal.tsx`：变量增删改（变量名 / 类型 / 默认值）。
- `SingleAgentPlanner.tsx` & `MultiAgents.tsx`：变量行展示标签/数量，`+` 打开 `VariableModal`。
- `hooks/useAgentSave.ts` + `api/agent-config/index.ts`：`replaceAgentVariables` 保存同步（纳入 `Promise.allSettled`，失败提示「变量」）。

### 阶段 5 — 长期记忆开关
- `shared/utils/multi-agent.util.ts`：新增 `parseLongMemoryEnabled(orchestration, mode)`（multi 模式优先 `multi.longMemoryEnabled`，否则 `planner.longMemoryEnabled`，缺省 false）。
- `AgentConfig.longMemoryEnabled` 由 `AgentConfigFactory` 填入（快照/草稿同一解析）。
- `AgentRuntime.run` 将开关传给 `ConversationMemoryService.buildMemory(context, contextLimit, longMemoryEnabled)`；关闭时只做 `contextLimit` 截断（不读/写摘要、不调摘要 LLM、不注入摘要消息）。
- 前端长期记忆描述更新为真实行为说明。

## 4. 兼容性与迁移
- 迁移仅新增枚举列（带默认值）、新表，不修改/删除既有列；`prisma migrate deploy` 可直接应用。
- 旧知识库 `kbType` 默认 `TEXT`；旧前端创建的 `databases: string[]` 继续有效。
- 旧 `variables: string[]` 在读取时规整为对象；下次保存写回对象数组并同步到 `AgentVariable`。
- 旧发布快照无 `variables` 字段 → 空数组；`orchestration` 缺失 → `longMemoryEnabled=false`（行为变化：历史上默认开启摘要，现按开关；需在 UI 开启）。
- 旧快照/旧文档（已入库的表格/图片文档）不回溯生成 `KnowledgeTable`/图片描述，需对文档点「重新处理」或重新上传。

## 5. 验证与验收
1. 后端 `pnpm --filter backend typecheck`、`pnpm --filter backend test` 通过；前端 `pnpm --filter web typecheck` 通过。
2. 新增单测：
   - `KnowledgeBaseService` kbType 默认/指定值写入与响应。
   - 表格行匹配工具（中英文 query 分词、命中打分、格式化输出）。
   - `applyAgentVariables` 占位符替换与附录。
   - `parseLongMemoryEnabled` 解析（planner/multi/缺省/脏数据）。
   - 文档服务：类型校验（TABLE/IMAGE 扩展名不匹配拒绝）、TABLE 写入 `KnowledgeTable`、IMAGE 调用描述器生成 chunk。
   - `ConversationMemoryService` 开关关闭不生成摘要。
3. 手工验收：
   - 创建三类知识库分别带类型落库，配置页三类 `+` 只看到对应类型知识库。
   - 表格 KB 上传 xlsx，提问「某行某列的值」能命中原行（精确数值）。
   - 照片 KB 上传 png，能够基于图片描述回答图中内容。
   - 变量 Modal 增删改保存后刷新仍在；systemPrompt 中 `{{变量名}}` 被默认值替换，对话可见注入。
   - 长期记忆开关关闭时不再出现历史摘要消息；开启且超出 `contextLimit` 时有摘要。

## 6. 风险
- 图片描述依赖外部视觉模型可用性/额度；失败时文档标 FAILED 并展示具体错误，可重试。
- 表格结构化匹配为轻量关键词/二元组匹配，非 NL2SQL；复杂聚合类问题仍依赖向量通道与 LLM 推理。
- 长期记忆默认 OFF 改变旧 Agent 的默认延续行为（按开关语义修正，已在计划中记录）。
