# 知识库与数据库/变量模块审查报告

> 审查日期：2026-12-16
> 审查范围：`apps/backend`（Prisma schema、knowledge、single-agent、agent-runtime 模块）与 `apps/web`（agent-config、knowledge-base、api/knowledge-base）
> 触发场景：Agent 配置页「技能 → 知识」下的三种知识库、「记忆 → 数据库/变量/长期记忆」与界面实际能力不符
> 结论摘要：**三种知识库类型是纯文案占位（后端无类型字段）；「数据库」本质是知识库绑定的重命名；「变量」是完全未实现的空壳。三处 UI 与其背后的数据模型/运行时能力存在系统性错位。**

---

## 一、现状分析

### 1.1 界面呈现（用户所见）

Agent 配置页左侧面板（见 `SingleAgentPlanner.tsx`）：

| 分组 | 条目 | 界面描述 | 界面控件 |
|---|---|---|---|
| 技能 | 插件 | "添加 AI 能力插件" | 真实：可增删（`AddPluginModal`） |
| 技能 | 工作流 | "配置对话流程" | 真实：可增删（`WorkflowSelectModal`） |
| 知识 | 文本知识库 | "基于文档内容的语义检索" | `+` 按钮 |
| 知识 | 表格知识库 | "按行列结构化的数据检索" | `+` 按钮 |
| 知识 | 照片知识库 | "图片内容的图文检索" | `+` 按钮 |
| 记忆 | 变量 | "在对话中可引用的自定义变量" | `+` 按钮 |
| 记忆 | 数据库 | "关联用于检索的知识库" | 标签 + `+`（截图中已绑 "VALORANT 特工..."） |
| 记忆 | 长期记忆 | "跨会话记住用户偏好与历史" | 开关 |

界面让人理解成：有 3 种能力各异的知识库、有独立的数据库能力、有可配置的变量系统。

### 1.2 数据模型（真实存储）

Prisma schema 中与本审查相关的模型（`apps/backend/prisma/schema.prisma`）：

- `KnowledgeBase`（L788-807）：字段仅 `id / workspaceId / creatorId / name / description / status / createdAt / updatedAt`。**没有任何 `type` / `kind` 字段**，无法区分文本/表格/照片。
- `KnowledgeDocument`（L809-838）：关联 `fileId`，记录 `chunkCount / tokenCount / chunkType / chunkConfig / status`。`chunkType` 是切分策略（default/custom/leveled），不是知识库类型。
- `KnowledgeChunk`（L840-864）+ `KnowledgeChunkVector`（L866-876）：统一的文本块 + pgvector 向量，**只有一套文本向量检索结构，无图片向量、无表格行列结构**。
- `KnowledgeBaseAgentBinding`（L878-894）：Agent ↔ 知识库的多对多绑定，带 `enabled` 和 `config`。
- `Agent`（L387-425）：只有 `orchestration`（JSON 字符串，前端序列化后原样存储），**没有 variables 表、没有数据库表**。

### 1.3 三种知识库类型：三条按钮，殊途同归

前端 `SingleAgentPlanner.tsx` L282-317：三个类型行分别渲染，但三个 `+` 按钮的点击 handler **完全相同**：

```
文本知识库 +  -> onClick={() => setKnowledgeModalOpen(true)}   (L292)
表格知识库 +  -> onClick={() => setKnowledgeModalOpen(true)}   (L304)
照片知识库 +  -> onClick={() => setKnowledgeModalOpen(true)}   (L316)
```

三处都只切换同一个 `knowledgeModalOpen` 状态；弹窗 `KnowledgeSelectModal` 的选中结果写入 `config.databases`（L446-451），**写入的是知识库 ID，与点击的是哪种"类型"无关**。换句话说：

- 类型无法被选择或记录——用户点"表格知识库"和点"文本知识库"没有任何区别；
- 三个类型行没有各自的标签区、没有独立的 ID 数组，界面上的三行只是三段静态文案。

### 1.4 "数据库"绑定的真实身份

`DatabaseTags.tsx`（L1-46）自身已经写明：

- 引入 `KnowledgeBase` 类型（L2），调用 `fetchKnowledgeBases()` 拉取知识库列表（L3、L16）；
- 展示的图标是 `kb.icon`，名字是 `kb.name`（L28-29）——**渲染的就是知识库**。

保存链路（`agent-detail/hooks/useAgentSave.ts`）：

```
collectKnowledgeBaseIds(config)  // 从 planner/flow/multi 的 .databases 汇总去重 (L39-45)
        │
        ▼
replaceAgentKnowledgeBindings(agentId, ids.map(...enabled:true))  // L89-95
        │
        ▼
KnowledgeBaseAgentBinding 表（后端 PUT /agents/:agentId/knowledges）
```

运行时（`agent-runtime/runtime/runtime-knowledge.service.ts`）：

```
context.agentConfig.knowledgeBindings (filter enabled)  // L36-38
        │
        ▼ retrievalService.search(knowledgeBaseIds:[binding.knowledgeBaseId], query, topK, minScore)  // L86-91
        ▼
注入 system 消息 "Use the following retrieved knowledge snippets..."  // L127-132
```

**"数据库"里的标签 = `KnowledgeBaseAgentBinding` = 知识库绑定**。所谓数据库能力，就是知识库检索绑定，没有任何结构化数据库（SQL 查询、表/行/字段）的影子。

### 1.5 变量与长期记忆：纯前端占位

- 类型定义：`agent-detail/types.ts` L29 等处 `variables: string[]`——只是字符串数组，没有 `{name, type, value, scope}` 结构。
- UI：`SingleAgentPlanner.tsx` L334 `<button aria-label="添加变量">` **无 `onClick`**——点击无任何反应，也没有 `VariableModal` 组件存在。
- 持久化：后端 `orchestration` 只是把前端 JSON 原样存/取（`agent.service.ts` L55/198-201/275；`serializeOrchestration` 在 `agent-detail/utils.ts` L14-20），**不解析 `variables`**。
- 运行时：全文检索 `single-agent` / `agent-runtime`，无 `variables` 消费点；注入给 LLM 的只有 systemPrompt + 检索片段 + 历史。
- 结论：变量在界面上显示 `N 个变量`（实际永远是 0），无法创建、无法存储、无法在对话中引用。
- 同类问题：`longMemoryEnabled` 开关（L362-367）同样只存 JSON，后端运行时无消费点——"跨会话记住用户偏好"未落地（项目实际有 `conversation_memory` 迁移，需另行核对其是否与此开关关联）。

### 1.6 知识库的真实能力边界

`DocumentParserService.parse()`（`knowledge/parsing/document-parser.service.ts` L48-72）：

```
txt/md/markdown -> 直读 UTF-8
pdf            -> pdf-parse（无 OCR，扫描件失败，上限 100 页）
docx           -> mammoth 抽取纯文本
xlsx/xls/csv   -> xlsx 逐表转 CSV 文本
其他（含 png/jpg） -> 抛"暂不支持解析 .xx 文档"
```

检索（`knowledge/retrieval/retrieval.service.ts`）：query embedding → pgvector 余弦相似度 → 文本片段注入。**只有文本向量检索一条路**。

这说明：
- "文本知识库" ≈ 真实能力（文档转文本 → 向量检索）；
- "表格知识库"只是把 xlsx 转成 CSV 文本走同一套向量检索，**没有按行列精确查询**；
- "照片知识库"**完全无实现**——图片上传后解析阶段直接失败，更没有"图文检索"。

---

## 二、问题清单

| # | 问题 | 严重度 | 证据 |
|---|---|---|---|
| P1 | 三种知识库类型无数据模型支撑，是纯文案；点哪个按钮都写同一个 `databases` | 高 | schema 无 type 字段；L292/304/316 同 handler |
| P2 | "表格知识库"无结构化查询，只是 xlsx→CSV 文本向量化 | 中 | `parseSpreadsheet` L141-153 + 单一 RetrievalService |
| P3 | "照片知识库"无实现，图片上传解析即失败，无图文检索 | 高 | parser L67-71 抛异常；无图片向量表 |
| P4 | "数据库"实为知识库绑定，命名与概念双重误导；与"知识"分组职责重叠 | 高 | `DatabaseTags` 拉 `fetchKnowledgeBases`；落库到 `KnowledgeBaseAgentBinding` |
| P5 | 预览只用 `databases[0]`，绑定多个知识库时调试结果不代表全量 | 中 | L420 `knowledgeBaseId={databases[0]}`（flow/multi 同） |
| P6 | 变量不可创建/存储/引用，`+` 按钮无事件，是空壳 | 高 | L334 无 onClick；schema 无表；运行时无消费 |
| P7 | 长期记忆开关后端不消费，宣传与实现脱节 | 中 | orchestration 原样存取；需核对 conversation_memory 关联 |
| P8 | 前端 `mapBackendKnowledgeBase` 硬编码 sourceType/indexMode/检索配置，UI 展示的配置项与后端无关 | 中 | `knowledge-base-helpers.ts` L22-48 |
| P9 | `KnowledgeBase` 前端有 `sourceType`（来源类型），与 planner 的"文本/表格/照片"（内容类型）是两套正交概念，容易混淆 | 低 | types.ts L71 `local_file/text/url/notion/api_source` |

---

## 三、逻辑流程

### 3.1 当前真实的数据流（含错位标注）

```mermaid
flowchart TD
    subgraph UI["Agent 配置页（SingleAgentPlanner）"]
        A1["文本知识库 +"]
        A2["表格知识库 +"]
        A3["照片知识库 +"]
        DB["数据库标签<br/>(DatabaseTags)"]
        VAR["变量 +（无 onClick）"]
        A1 --> M["同一个 KnowledgeSelectModal"]
        A2 --> M
        A3 --> M
        M -->|写入 kb.id| CFG["config.databases[]"]
        DB -->|"也是 kb.id 列表"| CFG
    end

    CFG -->|"序列化进 orchestration JSON"| SAVE["useAgentSave.syncKnowledgeBindings"]
    SAVE -->|collectKnowledgeBaseIds| BIND[("KnowledgeBaseAgentBinding 表")]
    BIND --> RT["运行时 agentConfig.knowledgeBindings"]
    RT --> RET["RetrievalService.search<br/>query embedding + pgvector"]
    RET --> SYS["注入 system 消息 → LLM"]

    VAR -.->|"无后端、无运行时"| X["❌ 断链"]

    subgraph KB["知识库内部：只有一条文本流水线"]
        UP["上传文件"] --> FA[("FileAsset")]
        FA --> PARSE["DocumentParserService<br/>txt/md/pdf/docx/xlsx→文本<br/>图片❌不支持"]
        PARSE --> CHUNK[("KnowledgeChunk")]
        CHUNK --> EMB[("KnowledgeChunkVector<br/>vector(1024)")]
        EMB --> RET
    end

    style VAR fill:#ffe6e6,stroke:#c00
    style A2 fill:#fff4e0,stroke:#e90
    style A3 fill:#ffe6e6,stroke:#c00
    style DB fill:#fff4e0,stroke:#e90
```

### 3.2 三种知识库按钮的调用链（证明"三条路同一终点"）

```mermaid
sequenceDiagram
    participant U as 用户
    participant P as SingleAgentPlanner
    participant M as KnowledgeSelectModal
    participant C as config
    participant S as useAgentSave
    note over U,P: 无论点击"文本"/"表格"/"照片"
    U->>P: click 任一 + 按钮
    P->>P: setKnowledgeModalOpen(true)
    P->>M: selectedIds = config.databases
    U->>M: 勾选某个知识库
    M->>C: onSelect(kb) → databases.push(kb.id)
    C->>S: orchestration 变更 → syncKnowledgeBindings
    S->>S: collectKnowledgeBaseIds(planner/flow/multi)
    S->>S: replaceAgentKnowledgeBindings(...)
    note over P,S: 全程没有"类型"参数参与，类型是否为文本/表格/照片对结果零影响
```

### 3.3 期望模型 vs 当前模型

```mermaid
flowchart LR
    subgraph 期望["用户心智模型"]
        E1["文本知识库<br/>文档语义检索"]
        E2["表格知识库<br/>行列结构化查询"]
        E3["照片知识库<br/>图文检索"]
        E4["数据库<br/>结构化数据源"]
        E5["变量<br/>可引用键值"]
    end
    subgraph 当前["实际实现"]
        C1["KnowledgeBase<br/>(无 type) → 统一文本向量检索"]
        C2["KnowledgeBaseAgentBinding<br/>= 数据库"]
        C3["variables: string[] 空壳"]
    end
    E1 --> C1
    E2 --> C1
    E3 --> C1
    E4 --> C2
    E5 --> C3
```

---

## 四、方案建议

给出两个方向：**方案 A（收敛/对齐，快）** 与 **方案 B（补全实现，彻底但重）**，可组合分阶段实施。

### 4.1 方案 A：收敛 UI 与真实能力对齐（推荐先做，低风险）

目标：消除"看到的 ≠ 能用的"，不新增后端能力，只做命名、入口、文案的收口。

1. **知识区三行合并为一行**
   - 删除"表格知识库""照片知识库"两个按钮行，保留一个"知识库（文档语义检索）"，描述改为"上传 txt/pdf/docx/表格文档，按内容语义检索"；
   - 三个类型行本就写同一个 `databases`，合并后行为零变化，不破坏已有数据。
   - 若产品上必须保留三类作为"分类展示"，则至少让 `+` 按钮带 `kbType` 参数并在创建时落库（见方案 B 步骤 1），否则不得声称能力差异。

2. **"数据库"改名，明确它是知识库绑定**
   - 记忆分组里的"数据库"改名为"知识库引用 / 已关联知识库"，描述改为"选择 Agent 检索时使用的知识库"；
   - 或者：把它并入"知识"分组，与知识库入口统一——因为二者底层是同一份 `databases` 数据，在第 1.3、1.4 节可见它们完全重复，出现两次只会让用户困惑。
   - 图标从 `database` 改为 `book`/`link`，避免 SQL 数据库联想。

3. **变量与长期记忆：诚实标注或隐藏**
   - 短期：`+` 按钮禁用并加 title "即将支持"，或整行移入"实验功能"折叠区；避免用户点击无反应；
   - 描述改为"规划中"，不再承诺"在对话中可引用的自定义变量"；
   - 长期记忆开关同理：除非确认 `conversation_memory` 已由该开关控制，否则标注为实验功能。

4. **预览修正**：`knowledgeBaseId={databases[0]}` 改为展示全部已绑知识库的检索结果，或明确提示"当前仅预览第一个知识库的召回"。

### 4.2 方案 B：补全能力，让分类名副其实（重，按优先级分期）

**阶段 1 — 数据模型加类型（基础）**

```prisma
model KnowledgeBase {
  // ...
  kbType KnowledgeBaseType @default(TEXT)   // TEXT | TABLE | IMAGE
}
enum KnowledgeBaseType { TEXT TABLE IMAGE }
```

- 后端 DTO 增加 `kbType`，前端三种按钮各自传对应类型写入；
- `config.databases` 从 `string[]` 升级为 `{id, type}[]`，保存时按类型分发写入绑定 `config`；
- 这是让"三种知识库"从文案变成真实概念的前提。

**阶段 2 — 表格知识库（结构化检索）**

- 复用 `parseSpreadsheet` 的 CSV 结果额外存一份结构化表（如 `KnowledgeTable` 表：kbId / headers / rows JSON）；
- 检索增加"按行列查询"通道：识别 query 中的列名/条件，返回精确行，而非只做向量相似；
- 或接入真实数据源（数据库/API）作为 `sourceType`，对应前端已有的 `api_source`（当前 disabled）。

**阶段 3 — 照片知识库（多模态检索）**

- 现状无图片解析能力，需二选一：
  - a) 用多模态模型（如已有生图的 Qwen-Image 系列或视觉 LLM）对图片生成描述文本，再走文本向量检索（低成本，非真图文检索）；
  - b) 引入多模态 embedding（如 SiliconFlow 的图文向量模型），新增 `KnowledgeChunkVector` 的图片向量通道，实现以图搜图/图文互检。
- 注意：这与刚完成的"参考图缓存表 `ImageReferenceCache`"用途不同——后者是生图参考图，不是知识库检索，勿混用。

**阶段 4 — 变量系统（完整链路）**

- 新建 `AgentVariable` 表：`agentId / name / type / defaultValue / scope / updatedAt`，唯一键 `(agentId, name)`；
- 前端 `VariableModal` 支持增删改，类型从 `string[]` 改为对象数组；
- 保存时同步变量到后端（类似 `syncPluginBindings` 的模式）；
- 运行时在 `agent-runtime` 注入：把变量以 system 消息或占位符替换（如 `{{var}}`）的方式送进 LLM，并在工具调用结果中可写回。

**阶段 5 — 长期记忆开关接线**

- 核对 `conversation_memory` 相关表/服务，确认该开关是否控制记忆的读写；未接线的补上，或在 UI 标注实验性。

### 4.3 推荐落地顺序

```
第 1 步（本次可立即做）：方案 A 全部 —— UI 收口，零后端改动，消除误导（1 天内）
第 2 步：变量系统（阶段 4）—— 用户价值高、实现独立，可作为"变量能力缺失"的正解
第 3 步：表格知识库（阶段 2）
第 4 步：照片知识库（阶段 3）—— 依赖多模态模型选型，成本最高
第 5 步：长期记忆接线核对（阶段 5）
```

---

## 五、待确认项（需产品/技术决策）

| # | 待确认 | 影响 |
|---|---|---|
| Q1 | 三种知识库类型是否要保留为真分类？还是直接合并成一种"知识库"？ | 决定走方案 A 还是方案 B 阶段 1 |
| Q2 | "数据库"入口是要做成真正的外部结构化数据源（连 MySQL/API），还是仅作为"知识库绑定"的别名？ | 决定是否新增数据源模块与 `api_source` 解禁 |
| Q3 | 变量的作用域：仅 Agent 级，还是工作区级共享？是否需要在对话中回写？ | 决定 `AgentVariable` 表设计与运行时注入方式 |
| Q4 | 照片知识库是否接受"图片转文字描述后向量检索"（近似）？还是必须做真多模态图文检索？ | 决定阶段 3 技术选型与成本 |
| Q5 | 长期记忆开关是否已由 `conversation_memory` 服务消费？ | 决定阶段 5 是"接线"还是"改文案" |
| Q6 | 已有 Agent 的 orchestration JSON 中若已写入 `databases`，改名/合并后如何兼容旧数据？ | 决定迁移策略（保留字段读取 vs 数据迁移） |
| Q7 | 多知识库绑定时，预览/运行时是否都需要"全部召回"而非只取 `databases[0]`？ | 决定预览组件与 `RuntimeKnowledgeService` 的调整范围 |

---

## 附：关键文件索引（便于逐条核对）

**前端**
- `apps/web/src/modules/agent-config/agent-planner/SingleAgentPlanner.tsx` — 三种知识库按钮（L282-319）、变量（L321-336）、数据库（L337-352）、预览取 `databases[0]`（L420）、KnowledgeSelectModal 绑定（L443-453）
- `apps/web/src/modules/agent-config/components/DatabaseTags.tsx` — 数据库标签实为知识库
- `apps/web/src/modules/agent-config/components/knowledge-base-helpers.ts` — 硬编码映射
- `apps/web/src/modules/agent-config/agent-detail/hooks/useAgentSave.ts` — `collectKnowledgeBaseIds`（L39-45）、`syncKnowledgeBindings`（L84-96）
- `apps/web/src/modules/agent-config/agent-detail/types.ts` — `variables: string[]`（L29/36/62）
- `apps/web/src/modules/knowledge-base/document/KnowledgeCreate.tsx` — sourceType 单选（L114-122，notion/api_source 禁用）
- `apps/web/src/api/knowledge-base/types.ts` — `KnowledgeSourceType`（L71）

**后端**
- `apps/backend/prisma/schema.prisma` — `KnowledgeBase`（L788）、`KnowledgeDocument`（L809）、`KnowledgeChunk`（L840）、`KnowledgeChunkVector`（L866）、`KnowledgeBaseAgentBinding`（L878）、`Agent`（L387）
- `apps/backend/src/modules/knowledge/parsing/document-parser.service.ts` — 支持类型与图片拒绝（L39-72）
- `apps/backend/src/modules/knowledge/retrieval/retrieval.service.ts` — 单一文本向量检索（L138-211）
- `apps/backend/src/modules/knowledge/bases/dto/create-knowledge-base.dto.ts` — 无类型字段
- `apps/backend/src/modules/agent-runtime/runtime/runtime-knowledge.service.ts` — 绑定检索与注入（L32-132）
- `apps/backend/src/modules/single-agent/agent.service.ts` — orchestration 原样存取（L55/198-201/275）
