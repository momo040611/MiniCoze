---
title: '诊断与规格: MiniCoze 多 Agent 能力（引用式子 Agent）'
type: diagnosis-and-spec
status: draft
date: 2026-12-09
updated: 2026-12-09
origin: 2026-12-09 对「多Agent不可用 / Agent功能单一」的专项代码走查
decisions:
  sub_agent_semantics: '引用工作区已有 Agent（按 agentId），主控 Agent 调度'
  scope_this_round: '仅诊断与实施规格，不改代码'
  publish_gate: '非预览运行/公开访问的子 Agent 必须已发布（发布态取快照配置）；预览模式允许草稿态'
  session_scope: '提供 shared/isolated 配置项，默认 isolated（隔离），shared 用于需完整多轮上下文的场景'
  cycle_check: '保存 + 发布 + 运行时三层校验，成环给出环路径错误'
  upstream_protocol: '统一 UpstreamPayload 结构与消息构造函数，空输出跳过、长度截断、格式单测'
related:
  - '2026-12-09-001-core-feature-and-consistency-plan.md (M1 编排引擎)'
  - 'bug-audit-2026-11-27.md (第四节「仍未修」: 运行时编排引擎)'
---

# MiniCoze 多 Agent 能力诊断与实施规格

> 本轮只做诊断 + 规格，不改代码。子 Agent 语义已定为**引用工作区已有 Agent**（按 `agentId`），主控 Agent 负责调度。第 2.3 节的四项设计决策已定案。本文所有行号基于 2026-12-09 代码快照，标注「待核实」处需在实施前复核。

---

## 0. 一句话结论

多 Agent 不可用不是单点 bug，而是**三层断裂叠加**：

1. **前端编排不落库** —— 画布上的子 Agent prompt/model/连线只存在于 `useCanvas` 本地 state，从不写回 `config.multi`，刷新即丢，后端永远拿不到编排意图。
2. **运行时契约无编排字段** —— `AgentConfig` / `RunAgentCommand` 均无 `mode`/`orchestration`，`AgentConfigFactory` 不解析编排。
3. **执行策略只有单 Agent** —— 运行时对所有模式走同一个 `SingleAgentRunner`，架构虽预留 `multi_agent` 枚举但无实现、无注册。

三层中任意一层不修，多 Agent 都跑不起来。因此本规格按「数据落库 → 契约贯通 → 执行策略 → 事件流」四段推进；第 2.3 节四项决策贯穿全程。

---

## 1. 证据链（逐层诊断）

### 1.1 数据模型层：mode/orchestration 已落库，但内容残缺

| 事实 | 位置 |
|---|---|
| `mode: 'chat' \| 'single' \| 'multi'`；`OrchestrationConfig { planner?, flow?, multi?, opening? }` | `apps/web/src/modules/agent-config/agent-detail/types.ts:1, 47-55` |
| `MultiConfig.subAgents: Array<{ id: string; name: string }>` —— **只有 id 和 name**，无 agentId 语义标注、无顺序字段、无 prompt/model | `agent-detail/types.ts:34-42` |
| `serializeOrchestration()` 只序列化 planner/flow/multi/opening；`subAgents` 原样写入 | `agent-detail/utils.ts:14-21` |
| `mode`/`orchestration` 已入 DB（schema + DTO + 发布快照），第二轮修复完成 | `bug-audit-2026-11-27.md` 第七节 |

**问题**：落库的 `subAgents` 无法表达"引用哪个 Agent、以什么顺序、主控如何调度"。`{id,name}` 里的 `id` 是画布展示 id 还是 agentId，代码无明确约定（见 1.2）。

### 1.2 前端编排层：画布是纯展示，编辑不落库（关键断点）

| 事实 | 位置 |
|---|---|
| `MultiAgents` 用 `useCanvas({ agent, subAgents: config.subAgents })` 初始化画布 | `agent-multi/MultiAgents.tsx:246` |
| `initializeNodes()` 读取 `subAgents` 的 `{id,name}` 生成节点，但节点的 `prompt`/`modelName`/`skills` 全是**硬编码常量**（如 `'你是一个对话管理专家…'`、`'DeepSeek V4 Flash'`） | `agent-multi/utils.ts:86-121` |
| `initializeConnections()` 连接关系（start→agent→subAgents）初始化时算死 | `agent-multi/utils.ts:63-85` |
| 画布的 `nodes`/`connections` 只在 `useCanvas` 的 `useState` 中；`addNode`/连线/拖动/删除/编辑只改本地 state + `pushHistory`，**从不调用 `onConfigChange` 写回 `config.multi`** | `agent-multi/hooks/useCanvas.ts:28-95`、`MultiAgents.tsx:394` |
| `MultiAgents` 中 `onConfigChange` 仅用于 plugins/workflows/databases/longMemory，**无一处写 subAgents** | `MultiAgents.tsx:181,210,219,476,479,487,490,499` |

**结论**：用户在画布上拖节点、连线、改 prompt，全部是"看得见的假象"——保存 Agent 时 `orchestration.multi.subAgents` 仍是初始的 `{id,name}` 空壳，连线与自定义配置从不持久化。这是"多 Agent 不可用"的**第一因**。

### 1.3 运行时契约层：编排字段从未进入执行上下文

| 事实 | 位置 |
|---|---|
| `AgentConfig` 无 `mode`/`orchestration` 字段 | `apps/backend/src/shared/types/agent.ts:84-98` |
| `RunAgentCommand` 无编排字段；`publishedSnapshot.agent` 也无 | `shared/types/agent.ts:183-219`（agent 子对象 `:205-215`） |
| `AgentConfigFactory.build()` 只组装 systemPrompt/model/temperature/contextLimit/tools/knowledgeBindings，**不读 mode/orchestration**；发布快照分支直接 return，同样不读 | `agent-runtime/runtime/agent-config.factory.ts:24-100` |
| `AgentRuntime.run()` 对所有模式走同一个 `executionStrategy.stream()`，无 mode 分发 | `agent-runtime/runtime/agent-runtime.ts:59,170-176` |

**结论**：即使前端把编排落库，运行时也拿不到、更不会用。契约层是**第二因**。

> **已核实（原待核实项）**：发布快照**确实存了** mode/orchestration —— `publish/types/publish.types.ts:88-89` 有 `mode?: string` / `orchestration?: string`，`agent-publish-snapshot.util.ts:27-30` 校验其为字符串；`findRunnableAgentForUser`（`agent.service.ts:158-160`）也把快照值回落到 Agent 对象。**唯一断点**是运行时命令类型 `RunAgentCommand.publishedSnapshot.agent`（`shared/types/agent.ts:205-215`）没声明这两字段，需在 B1 补齐。

### 1.4 执行策略层：multi_agent 枚举存在但无实现

| 事实 | 位置 |
|---|---|
| `AgentExecutionMode = 'single_agent' \| 'workflow' \| 'multi_agent'` —— 已预留枚举 | `shared/types/runtime.ts:62` |
| `AgentExecutionStrategy { readonly mode; stream(input): AsyncGenerator<RuntimeEvent,string,void> }` —— 抽象已定义 | `shared/types/runtime.ts:75-80` |
| `SingleAgentRunner implements AgentExecutionStrategy`，`async *stream({...})` | `single-agent/single-agent-runner.ts:20,28` |
| DI 只注册 `SingleAgentRunner` 一个实现：`{ provide: AGENT_EXECUTION_STRATEGY, useExisting: SingleAgentRunner }` | `single-agent/agent.module.ts:17` |

**结论**：策略模式骨架已经搭好，新增 `MultiAgentRunner` 并注册即可接入，无需改运行时主流程结构。这是**最有利的实现条件**。

### 1.5 事件流层：无子 Agent 执行事件

`RuntimeEvent` 联合类型（`shared/types/agent.ts:139-179`）只有 text_delta / tool.call / knowledge.status / run.* / stream.done，**没有任何"子 Agent 开始/完成"事件**。要实现多 Agent 执行过程可视化，必须扩展事件类型并让前端消费。

---

## 2. 目标语义定义（引用式子 Agent）

### 2.1 核心概念

- **主控 Agent**：用户当前编辑的 Agent（画布 `agent` 节点），负责理解任务、决定调用哪些子 Agent、汇总结果。
- **子 Agent**：工作区中**已存在的其他 Agent**，通过 `agentId` 引用。每个子 Agent 使用它自己已配置好的 systemPrompt / 模型 / 插件 / 知识库绑定，**不复制配置、不内嵌 prompt**。
- **执行模式**：分两级，先做 L1。

| 级别 | 语义 | 说明 | 本轮 |
|---|---|---|---|
| **L1 顺序管线** | 按 `subAgents` 有序列表，把用户消息依次交给每个子 Agent；前一个输出作为后一个的上下文输入；最后一个输出为整体回复 | 简单、可控、可验证；足以证明"多 Agent 真的在协作" | ✅ 先做 |
| **L2 主控协调** | 主控 Agent 通过 function calling 把"子 Agent 调用"当作工具，自主决定调用哪个/是否并行 | 更接近 Coze，但需把子 Agent 注册为运行时工具，复杂度高 | ⏸ 后续 |

### 2.2 数据结构

```ts
// 单个子 Agent 引用
interface SubAgentRef {
  agentId: string;        // 引用工作区已有 Agent（主控自身除外）
  order: number;          // 执行顺序（L1 管线），从 0 起、连续、无重复
  alias?: string;         // 画布显示名，可选
}

// MultiConfig 扩展
interface MultiConfig {
  subAgents: SubAgentRef[];
  sessionScope: 'isolated' | 'shared';  // 会话策略，默认 isolated
  onEmptyOutput: 'skip' | 'fail';       // 子 Agent 空输出策略，默认 skip
  maxUpstreamChars?: number;            // 单段上游输出注入上限，默认 8000
  // ...原有 plugins/workflows/triggers/variables/databases/longMemoryEnabled
}

// 运行时统一的上游输出载荷（传递协议，见 2.3-④）
interface UpstreamPayload {
  agentId: string;
  alias?: string;
  order: number;
  content: string;        // 该子 Agent 的最终文本输出（非中间事件）
  truncated: boolean;     // 是否被 maxUpstreamChars 截断
}
```

配套前端：画布 `subAgent` 节点从"内嵌 prompt 的自由节点"改为"从已有 Agent 列表选择"的选择器；`order` 由列表顺序或连线拓扑生成（MVP 用列表顺序）。

### 2.3 四项设计决策（已定案）

#### ① 功能是否必须发布后才可使用

**决策：区分运行场景，发布态严格、预览态宽松。**

| 场景 | 主控 Agent | 子 Agent | 配置来源 | 依据 |
|---|---|---|---|---|
| 普通聊天 / 公开访问 / API（非预览） | 必须 ACTIVE + 有 currentVersion（沿用现状） | **必须已发布**（ACTIVE + currentVersion） | 各自**发布快照** | `findRunnableAgentForUser` 已强制校验（`agent.service.ts:130`），直接复用 |
| 预览调试（`preview=true`） | 允许草稿态 | **允许草稿态** | Agent 表当前草稿值 | `findPreviewAgentForUser`（`agent.service.ts:164-171`）允许草稿 |

**理由**：发布态用快照保证"发布即所见即所得"和可复现；预览态放开是为了让用户在编排阶段就能调试，不必每改一次子 Agent 都先发布——这对本项目的演示/求职场景尤其重要。

**发布门禁**：发布主控 Agent 时，逐个校验 `subAgents` 引用的 Agent 均处于 ACTIVE 态；未发布的列出名称并阻断发布，提示"请先发布以下子 Agent：A、B"。避免运行时才发现不可引用。

**引用已下线子 Agent**：运行时若发现子 Agent 已下线，发 `sub_agent.failed` 事件并跳过/终止（按 `onEmptyOutput` 同类策略处理），不静默降级。

#### ② 会话：共享 / 独立 / 可切换

**决策：提供配置项 `sessionScope`，默认 `isolated`；两者适用场景明确。**

| 取值 | 行为 | 默认值 | 适用场景 |
|---|---|---|---|
| `isolated`（隔离） | 每个子 Agent 用**派生 conversationId**（`${parentConvId}::sub::${agentId}`），不加载主控历史；只接收显式注入的 `原始问题 + UpstreamPayload` | ✅ **默认** | 管线语义下下游只需上游结果；上下文可控、token 可预测、子 Agent 消息不污染用户主会话；便于调试与演示 |
| `shared`（共享） | 子 Agent 沿用主控 `conversationId`，通过 `conversation-memory.service` 读到完整历史；其输出也 append 到同一会话（消息带 `agentId` 标记以区分） | 可选 | 子 Agent 需要完整多轮上下文（如"对话管理专家"需知道用户之前说过什么）；跨 Agent 记忆延续比隔离更重要 |

**为何默认 isolated**：L1 是管线，下游的依赖是"上游输出"而非"全部历史"，显式注入已足够；隔离能避免上下文膨胀、token 累积和主会话污染，行为更可预测。`shared` 作为需要完整上下文时的显式选择。

**一致性约束**：无论哪种模式，下游收到的"上游输出"格式完全相同（统一由 `buildUpstreamMessage()` 构造，见 ④），会话策略只改变历史可见性与消息落库位置，不改变传递协议。

#### ③ 循环引用校验（成环给清晰错误）

**决策：保存、发布、运行时三层拦截，报错带环路径。**

引用图：每个 Agent 的 `orchestration.multi.subAgents` 定义「本 Agent → 子 Agent」有向边。成环包括自引用（A→A）与多节点环（A→B→C→A）。

| 层 | 时机 | 做法 | 错误提示 |
|---|---|---|---|
| 保存 | `agent.service.create/update`（mode=multi 时） | 加载每个被引子 Agent 的编排，DFS 检测是否回到主控自身；校验无自引用、无重复引用 | `Agent 循环依赖：A → B → A，请断开其中一个引用` |
| 发布 | 发布门禁流程 | 用**发布快照**中的编排再做一次拓扑校验（防草稿期引用变化后成环） | 同上，指出环路径 |
| 运行时兜底 | `MultiAgentRunner` 执行中 | 维护 `visited: Set<agentId>` + `maxDepth`（默认 8）；入栈前检测重复 agentId 立即 fail | `sub_agent.failed` + `run.failed`：循环引用已中断（路径 …） |

**关键**：保存/发布校验读取的编排来源必须与运行时一致（发布态读快照、预览态读草稿），否则会出现"保存时无环、运行时成环"的不一致。DFS 需限制深度并去重访问，避免校验本身栈溢出。

#### ④ 上游输出的获取、校验、传递规则

**决策：定义统一 `UpstreamPayload` 协议，所有下游用同一构造函数消费。**

**获取**：在 `MultiAgentRunner` 中，对每个子 Agent 执行 `yield* childStream`，其 generator 的 `return` 值即该子 Agent 的**最终完整文本输出**（`SingleAgentRunner.stream(): AsyncGenerator<..., string, void>` 返回 answer）。只取最终文本，**不传递中间 tool.call / delta 事件**给下游。

**校验**：
1. 空输出或仅空白 → 按 `onEmptyOutput`（默认 `skip`）：跳过该 Agent，用上一有效输出继续；`fail` 则发 `sub_agent.failed` 并终止管线。两种都发事件，绝不静默。
2. 输出超过 `maxUpstreamChars`（默认 8000）→ 截断，标记 `truncated=true`，尾部提示"（内容已截断）"。
3. 保留 `agentId/alias/order` 元数据，下游可标注来源。

**传递**：统一构造函数 `buildUpstreamMessage(originalInput, payloads: UpstreamPayload[]): ChatMessage[]`：
```
[system] 你正在与其他 Agent 协作处理任务。以下是上游 Agent 的处理结果，请基于它们继续完成你的部分。
[user]   【上游 Agent：{alias|agentId}（第 {order} 步）】
         {content}  // truncated 时带"（内容已截断）"
         …
         【用户原始问题】
         {originalInput}
```
多上游时按 `order` 升序拼接；格式由该函数唯一定义，并有单测锁定，确保每个下游看到的输入结构一致。

**一致性保障**：`UpstreamPayload` 类型 + `buildUpstreamMessage` 放在 `shared/types` 或共享 util，前后端/各子 Agent 引用同一实现；禁止在 runner 内手写消息拼接。

---

## 3. 实施规格

### 3.1 前端：让编排真正落库

| 步骤 | 文件 | 内容 |
|---|---|---|
| F1 | `agent-detail/types.ts` | `SubAgentRef` 新类型；`MultiConfig.subAgents` 改为 `SubAgentRef[]`；加 `sessionScope`/`onEmptyOutput`/`maxUpstreamChars` 字段（旧数据一次性读取兼容） |
| F2 | `agent-multi/MultiAgents.tsx` + `agent-multi/hooks/useCanvas.ts` | 画布节点编辑/连线/增删后，把节点映射为 `SubAgentRef[]`（含 agentId、order）并调用 `onConfigChange({ ...config, subAgents })`；去掉硬编码 prompt/model |
| F3 | `agent-multi/components/CanvasNodes.tsx` | 子 Agent 节点改为"选择已有 Agent"下拉，展示被引用 Agent 的名称/模型，而非可编辑的自由 prompt |
| F4 | `agent-detail/utils.ts` | `serializeOrchestration` 规整 `subAgents`（去重、校验 agentId、order 连续）；加"会话策略/空输出策略"配置 UI |
| F5 | 新增 `api/workspace-agents.ts`（或复用现有 agent 列表 API） | 提供"可选子 Agent 列表"数据源；保存前调用后端环校验或在保存错误中展示环路径 |

**验收**：画布选择 2 个子 Agent、调整顺序、切换会话策略、保存 → 刷新后保持；DB 中 `orchestration.multi.subAgents` 含有序 `agentId` 且 `sessionScope` 正确。

### 3.2 后端契约：贯通编排字段

| 步骤 | 文件 | 内容 |
|---|---|---|
| B1 | `shared/types/agent.ts` | `AgentConfig` 加 `mode`/`orchestration`；`RunAgentCommand` 与 `publishedSnapshot.agent` 同步加 `mode`/`orchestration`（**补齐 1.3 断点**） |
| B2 | `shared/types/runtime.ts` | 新增服务端 `MultiOrchestration` / `SubAgentRef` / `UpstreamPayload` / `SessionScope` 类型；`RuntimeContext` 携带编排 |
| B3 | `agent-config.factory.ts` | 解析 `agent.orchestration`（JSON）为结构化编排，校验引用合法性（存在性、权限、成环）；发布快照分支同样解析 |
| B4 | 新增共享 util `build-upstream-message.ts` | 实现 `buildUpstreamMessage()` 与截断/空输出处理，配单测锁定格式 |

**验收**：`AgentConfigFactory.build()` 对 multi Agent 返回结构化编排；`buildUpstreamMessage` 单测覆盖单/多上游、截断、空输出。

### 3.3 执行策略：MultiAgentRunner

| 步骤 | 文件 | 内容 |
|---|---|---|
| E1 | 新增 `modules/agent-runtime/runtime/strategies/multi-agent-runner.ts` | `implements AgentExecutionStrategy`，`mode='multi_agent'`；按 `subAgents` 顺序执行，每个子 Agent 用其自身配置（发布态取 `findRunnableAgentForUser`，预览态取 `findPreviewAgentForUser`）；获取输出→校验→组装 `UpstreamPayload`→ `buildUpstreamMessage` 传给下游 |
| E2 | 会话策略 | `isolated` 用派生 conversationId 且不加载主历史；`shared` 沿用主 conversationId 并 append 带 agentId 标记的输出 |
| E3 | 环校验兜底 | `visited` + `maxDepth`，入栈检测重复即 fail 并发事件 |
| E4 | 取消与超时 | 取消信号贯穿每个子 Agent；复用工作区 `maxRunDurationMs` 总超时；空输出/下线子 Agent 按策略处理并发事件 |
| E5 | `agent.module.ts` | 把单 token DI 改为**策略注册表**（`Map<AgentExecutionMode, AgentExecutionStrategy>` + facade），注册 single/multi 两个 runner |
| E6 | `agent-runtime.ts` | 按 `agentConfig.mode` 经注册表取策略执行 |

**要点**：E5 是本设计唯一结构性改动；保留 `SingleAgentRunner` 为默认分支，注册表仅新增 multi 分支，降低回归风险。

**验收**："主控 + 2 子 Agent"管线，两条消息按顺序执行、后者基于前者输出；`isolated`/`shared` 两种模式行为符合 2.3-②；成环在运行时被拦截并给清晰错误。

### 3.4 事件流扩展

| 步骤 | 文件 | 内容 |
|---|---|---|
| V1 | `shared/types/agent.ts` | `RuntimeEvent` 增加 `sub_agent.started { runId, agentId, name, order, sessionScope }` / `sub_agent.completed { ..., content, truncated }` / `sub_agent.failed { ..., error }` |
| V2 | 前端 `useAgentChat.ts` 及渲染组件 | 消费新事件，展示子 Agent 执行进度卡片（含跳过/截断/失败状态） |

**验收**：前端流式展示"子 Agent 1 完成 → 子 Agent 2 开始 → …"，跳过/失败有可见提示。

### 3.5 发布快照与公开访问

- B1 补齐 `publishedSnapshot.agent.mode/orchestration` 类型后，发布态运行时解析快照编排；`findRunnableAgentForUser` 已回落这两字段（`agent.service.ts:159-160`），无需改发布写入逻辑。
- 发布门禁（2.3-①）接入 publish 流程；公开访问走同一 mode 分派，行为与预览一致。

---

## 4. 实施顺序与依赖

```
F1~F5 (前端落库) ──┐
                    ├──→ B1~B4 (契约+共享协议) ──→ E1~E6 (策略/注册表+环校验) ──→ V1~V2 (事件流) ──→ 3.5 (快照/门禁)
旧数据兼容/校验 ────┘                                  │
                                                        └──→ 全链路冒烟验收
```

- **推荐节奏**：先 B1~B4（契约 + 共享协议，后端可独立自测）→ E1~E6（策略，先用硬编码编排跑通调度与环校验）→ F1~F5（前端落库，接通真实配置 + 会话策略 UI）→ V1~V2（可视化）→ 3.5。
- **可并行**：F 组与 B/E 组可并行（前后端先锁定 `SubAgentRef` / `UpstreamPayload` / `sessionScope` 结构）。

## 5. 验收标准（总）

- [ ] 画布选择的子 Agent 引用 + 顺序 + 会话策略，保存后刷新不丢，DB 可见有序 `agentId` 列表
- [ ] `AgentConfigFactory` 对 multi Agent 解析出结构化编排；发布快照字段贯通到运行时
- [ ] 按 mode 正确分派策略；multi 模式不再退化为单 Agent
- [ ] **发布态**：引用未发布/已下线子 Agent 被阻断并给出明确名称；**预览态**：草稿子 Agent 可运行
- [ ] **会话**：`isolated`（默认）与 `shared` 两种模式行为符合 2.3-②，切换生效
- [ ] **环校验**：保存/发布/运行时三层均能拦截自引用与多节点环，错误含环路径
- [ ] **上游协议**：单/多上游格式一致；空输出按策略跳过或失败且可见；超长输出截断并标记
- [ ] 至少 2 个子 Agent 顺序执行，后者基于前者输出，最终有汇总回复
- [ ] 事件流展示每个子 Agent 的开始/完成/失败/跳过
- [ ] 取消信号能中断管线中任一子 Agent
- [ ] 公开发布态行为与预览一致

## 6. 风险与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| 策略注册表改造触及运行时核心 | 回归风险高 | SingleAgentRunner 保持默认，注册表仅新增分支；补 mode 分派单测 |
| 发布态/预览态引用来源不一致 | 配置漂移、不可复现 | 引用解析来源与运行模式强绑定（2.3-①）；校验与运行时读同一来源 |
| `shared` 会话导致上下文膨胀/token 失控 | 成本/体验 | 默认 isolated；shared 下限制历史窗口并标记 agentId |
| 循环引用成环或校验递归过深 | 无限递归/栈溢出 | 三层校验 + maxDepth(8) + visited 去重；保存时即拦截 |
| 上游输出超长污染下游上下文 | token 爆炸/格式不一致 | `maxUpstreamChars` 截断 + 统一 `buildUpstreamMessage` + 单测锁定 |
| 多 Agent 串联放大延迟 | 体验 | 管线长度上限（≤3）；复用总运行超时 `maxRunDurationMs` |
| 前端画布改动大 | 交互回归 | F 组先做"选择 + 顺序 + 会话策略"最小闭环，连线编辑后置 |

## 7. 需调整的关键点清单（本轮新增决策带来的改动）

> 相对上一版规格，以下 8 处需要调整/新增，按优先级排列：

1. **`shared/types/agent.ts`**：`AgentConfig`、`RunAgentCommand.publishedSnapshot.agent` 补 `mode`/`orchestration` 字段（原 B1，现明确为发布态断点）。
2. **`agent-detail/types.ts`**：`MultiConfig` 新增 `sessionScope`（默认 `isolated`）、`onEmptyOutput`（默认 `skip`）、`maxUpstreamChars`（默认 8000）；`SubAgentRef` 加 `order` 连续约束。
3. **`agent.service.ts`**：`create/update` 增加保存时环校验；publish 流程增加发布门禁（子 Agent 必须 ACTIVE）；两处错误提示带环路径/未发布名称。
4. **`shared/types/runtime.ts` + 新增共享 util**：新增 `UpstreamPayload`、`SessionScope` 类型与唯一 `buildUpstreamMessage()` 实现（禁止 runner 内手写消息拼接）。
5. **`MultiAgentRunner`（E1–E4）**：实现会话隔离/共享两种分支、环校验兜底、空输出策略、截断、取消贯穿；子 Agent 加载来源按运行模式选择。
6. **`agent.module.ts` / `agent-runtime.ts`**：单 token DI 改为策略注册表，按 `mode` 分派（唯一结构性改动）。
7. **事件流**：`RuntimeEvent` 增加 `sub_agent.started/completed/failed`，前端补进度卡片（含跳过/截断/失败可见状态）。
8. **前端画布 F2–F4**：去掉硬编码 prompt/model，改为"选择已有 Agent"；补会话策略/空输出策略配置 UI 与保存前环校验提示。

## 8. 待核实清单（实施前逐项确认，已核实项划除）

1. ~~发布快照是否含 mode/orchestration~~ → **已核实**：`publish.types.ts:88-89` 存了，断点仅在运行时命令类型（见 1.3）。
2. `agent.module.ts` DI 改造为策略注册表的影响面（是否有其他消费者依赖 `AGENT_EXECUTION_STRATEGY` 单实现）。
3. 工作区 Agent 列表 API 是否可直接作为"可选子 Agent"数据源及其分页/权限约束。
4. 子 Agent 引用在**发布态**应以快照的 `agentId` 还是版本号固化——建议引用 agentId + 运行时取该 Agent 当前发布快照（与现有工作流绑定 LATEST 策略一致）。
5. `shared` 模式下子 Agent 输出 append 到主会话是否需要前端过滤展示（避免用户看到重复/内部消息）。

---

> 本轮交付：诊断 + 规格 + 四项决策定案，未修改任何代码。下一步可从 B1~B4 契约与共享协议开始动手；动手前确认第 8 节待核实项 2/3/4/5。
