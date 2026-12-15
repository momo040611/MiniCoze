---
title: '改进计划: MiniCoze 核心功能补全与数据一致性治理'
type: improvement-plan
status: planned
date: 2026-12-09
origin: 2026-12-09 项目审查（静态走查 + bug-audit-2026-11-27 遗留项复核）
baseline:
  build: 'web tsc -b 通过 / backend tsc --noEmit 通过 / 后端 20 个 spec 文件'
  fixed: 'bug-audit 三轮修复已落地（试运行归一化、canvas→runnable 转换、节点删除、插件 ACTIVE、SSE error、orchestration 落库、sessionId 贯通等）'
progress:
  sprint: W1
  done: []
  in_progress: []
  pending:
    - 'M7 环境配置与部署'
    - 'M5 鉴权与异常兜底'
    - 'M3 Agent↔工作流版本治理'
    - 'M2 模型管理与设置中心'
    - 'M1 运行时编排引擎'
    - 'M6 工作流执行边界'
    - 'M4 个人主页数据链路'
---

# MiniCoze 核心功能补全与数据一致性改进计划书

> 本计划聚焦 2026-12-09 审查中确认的**核心功能残缺**与**数据一致性缺陷**（对应 bug-audit 第四轮「仍未修」清单），不重复已修复项。每项给出影响范围、严重度、优先级、补全/修复方案、实施步骤、验收标准（AC）、风险与应对，并按周排期，便于直接执行与勾选跟踪。

---

## 0. 阅读指引

### 0.1 严重度与优先级定义

| 维度 | 级别 | 判定标准 |
|---|---|---|
| 严重度 | **S1 致命** | 生产环境无法启动 / 核心数据丢失或不可复现 |
| | **S2 严重** | 核心卖点不可用 / 数据不一致影响运行正确性 |
| | **S3 中等** | 体验缺陷 / 边界情况 / 非核心功能空壳 |
| | **S4 低** | 死代码 / 可维护性陷阱 |
| 优先级 | **P0** | 本轮最先，阻断上线或本地可运行 |
| | **P1** | 核心闭环，紧随其后 |
| | **P2** | 体验与展示，按需穿插 |
| | **P3** |  backlog，有余力再处理 |

### 0.2 范围界定

- **纳入**：7 个模块（M1–M7），覆盖功能补全 4 项（M1/M2/M4 + M5 异常）、数据一致性 3 项（M3 + M1 配置一致性 + M4 本地数据迁移）。
- **不纳入**：bug-audit 已修复项、纯 P2 死代码清理（workflows 双实现 / `WorkflowService.publish` 死代码）、第三方渠道对接、Redis/BullMQ 队列引入。需要时另起 backlog。

---

## 1. 问题全景与优先级矩阵

| 模块 | 问题 | 类别 | 影响范围 | 严重度 | 优先级 | 目标周 |
|---|---|---|---|---|---|---|
| **M7** 环境配置 | `.env` 缺 `SECRET_ENCRYPTION_KEY`，键集合与 `.env.example` 不一致 | 部署阻塞 | 生产启动、凭据加密 | **S1** | **P0** | W1 |
| **M5** 鉴权异常 | HTTP 层无 401 统一拦截，鉴权靠本地 `currentUser` + JWT 本地解析 | 异常处理 | 全站会话、token 过期 | **S2** | **P1** | W1 |
| **M3** 版本治理 | 绑定固化 `workflowVersionId` 不跟版；ARCHIVED 仍可运行 | **数据一致性** | Agent 调用正确性、下线语义 | **S2** | **P1** | W1 |
| **M2** 模型管理 | 前端模型列表硬编码 2 个；设置页仅密钥管理 | 功能残缺 | 模型切换/自定义模型、设置中心 | **S2** | **P1** | W2 |
| **M1** 编排引擎 | 运行时只消费 tools/知识，`orchestration`/`mode` 不读 | 功能残缺 | multi/flow 模式、平台核心卖点 | **S2** | **P1** | W3–W4 |
| **M6** 工作流边界 | LLM 60s 硬超时、节点 Input 失真、限流单实例、函数名 `__` 校验缺口 | 边界/稳定性 | 慢模型、调试准确性、扩容 | **S3** | **P2** | W5 |
| **M4** 个人主页 | stats/badges/activities/favorites 全为本地假数据或空 | 功能残缺 + **数据一致性** | 主页社交数据 | **S3** | **P2** | W6 |

**优先级矩阵**（先做右上、后做左下）：

```
            高影响
              │  M1编排        M2模型  M3版本  M5鉴权
              │  (大工程)      (ROI高) (一致性) (上线必须)
              │                        M7环境(P0)
   低优先 ────┼────────────────────────────────────── 高优先
              │  M4主页        M6边界
              │  (展示向)      (稳定性)
            低影响
```

---

## 2. 按模块改进方案

### M7 · 环境配置与部署 `S1 / P0 / W1`

**现状与缺口**
- `apps/backend/.env` 当前 `NODE_ENV=development`，缺 `SECRET_ENCRYPTION_KEY`；`secret.service.ts:86-102` 明确生产环境该变量必需，缺失即启动抛错。
- `.env` 键集合与 `.env.example` 不一致：`JWT_EXPIRES_IN`/`REDIS_*`/`CORS_ORIGIN`/`FILE_STORAGE_DRIVER`/`FILE_*`/`BING_SEARCH_*`/`UPLOAD_STORAGE_DIR` 等 example 有、实际 `.env` 无（部分有默认值，需逐一确认）。

**补全/修复方案**
1. 生成强随机密钥填入 `SECRET_ENCRYPTION_KEY`（32+ 字节，如 `openssl rand -hex 32`），纳入密钥管理，不进 Git。
2. 在 `.env.example` 补 `SECRET_ENCRYPTION_KEY` 占位与说明；逐一核对 `.env` 缺失键是否走默认值，给必要的补上。
3. 启动加配置自检：生产环境缺关键变量时 fail-fast 并打印明确中文错误（已有 `secret.service.ts` 校验，扩展到 JWT/DB/AI Key）。

**实施步骤**
- [ ] 生成并配置 `SECRET_ENCRYPTION_KEY`（本地 + 部署环境）
- [ ] 对齐 `.env` 与 `.env.example` 键集合
- [ ] 补生产启动配置自检 + 错误信息

**验收标准（AC）**
- `NODE_ENV=production` 下后端可正常启动，凭据 create/list 加解密往返成功；删除密钥后启动失败并给出明确提示。

**风险与应对**
- 密钥轮换会使已有密文不可解 → 上线前一次性确定密钥，写入部署密钥库；如需轮换，提供迁移脚本（旧密钥解密→新密钥加密）。

---

### M5 · 鉴权与异常兜底 `S2 / P1 / W1`

**现状与缺口**
- `api/http.ts` 对 401 无统一处理；`routes/auth-guard.tsx` 依赖本地 `currentUser` + JWT 本地解析判断登录态。
- token 过期/被踢后，页面仍显示"已登录"，接口报错无统一引导。

**补全/修复方案**
1. `http.ts` 增加响应拦截器：401 时清除 `auth-store`、跳转登录页（携带 returnUrl），并避免多请求并发时重复跳转（加 `isRedirecting` 标志）。
2. 刷新令牌若后端支持则先尝试 refresh，失败再登出（需先确认后端是否有 refresh 端点；无则直接登出）。
3. `auth-guard` 增加 token 过期时间本地校验作为 UI 兜底，但以服务端 401 为准。

**实施步骤**
- [ ] `http.ts` 加 401 拦截 + 单一跳转
- [ ] `auth-store` 加 clear + 登出副作用
- [ ] `auth-guard` 加 exp 兜底校验
- [ ] 补单测：模拟 401 断言跳 login 且仅一次

**验收标准（AC）**
- 手动篡改/删除 token 后访问任何需登录页 → 自动跳登录；并发多个 401 只跳转一次；登录后回跳原页面。

**风险与应对**
- 公开分享页/API 渠道请求不应被 401 拦截重定向 → 拦截器按 URL 前缀白名单放行（复用现有 `agents/**`/`public/**` 前缀逻辑）。

---

### M3 · Agent↔工作流版本治理（数据一致性核心） `S2 / P1 / W1`

**现状与缺口**
- `agent-workflow-binding.service.ts:202-234` 绑定时固定 `workflowVersionId`，工作流重新发布后 Agent 仍调旧版本，无升级/提示。
- `workflow-run.service.ts:57-62` 仅 `ensureMember`，ARCHIVED 工作流仍可运行/查历史；下线后 `currentVersion` 仍在，试运行跑旧版。

**数据一致性修复方案**
1. **版本跟随策略**：绑定记录增加 `versionStrategy: PINNED | LATEST`（默认 `PINNED` 保持可复现），提供 API 让用户在 Agent 详情把某绑定切到 `LATEST`；解析时 `LATEST` 走 `workflow.currentVersionId`。
2. **发布时提示**：工作流发布新版本后，扫描受影响的 `PINNED` 绑定，在 Agent 详情页给"有更新可用"角标（不自动改，保留用户知情权）。
3. **ARCHIVED 拒执**：`resolveRunVersion` 及历史查询入口加状态校验，`ARCHIVED` 返回业务错误 `WORKFLOW_ARCHIVED`；试运行 `useDraft=true` 时也校验。
4. **发布快照一致性**：确认 `buildAgentSnapshot` 固化的 `workflowVersionId` 与解析结果一致，避免发布态与编辑态分叉。

**实施步骤**
- [ ] Prisma 加 `versionStrategy` 字段 + migration（默认 PINNED，历史行回填）
- [ ] 绑定 DTO/service/解析器支持 LATEST
- [ ] Agent 详情加"切换跟随最新版本"入口 + 更新角标
- [ ] ARCHIVED 校验 + 错误码
- [ ] 补单测：PINNED 不跟版、LATEST 跟版、ARCHIVED 拒执

**验收标准（AC）**
- 工作流发布 v2 后：PINNED Agent 仍跑 v1，LATEST Agent 跑 v2；ARCHIVED 工作流的试运行/Agent 调用均返回明确错误，无静默执行。

**风险与应对**
- schema 变更需 `prisma migrate deploy` → 纳入部署清单；LATEST 可能引入非预期行为 → 默认 PINNED，切换需用户显式操作并有说明。

---

### M2 · 模型管理与设置中心 `S2 / P1 / W2`

**现状与缺口**
- 后端 `model-management` 模块完整：`GET workspaces/:workspaceId/models`、`model-resolver.service.ts`、同步/默认模型设置均有实现。
- 前端 `api/agent-config/model-options.ts:8-14` 硬编码 2 个 DeepSeek；`AgentDetailPage.tsx` 另有 `'deepseek-v4-flash'` fallback。设置页 `modules/settings/index.tsx` 仅凭证管理。

**功能补全方案**
1. 新增 `api/model-management/index.ts`：封装 `listWorkspaceModels` / `syncModels` / `setDefaultModel`，复用 `http.ts` 契约。
2. Agent 配置页模型下拉改为异步加载 workspace 模型列表（带 `workspaceModelId`），保留硬编码 fallback 仅在接口失败时降级展示。
3. 设置页按 `settings-module-design.md` 补「模型供应商」卡片：模型列表、同步、设为默认（后端已就绪）。

**实施步骤**
- [ ] 前端封装模型管理 API
- [ ] Agent 配置页模型选择改为异步 + fallback
- [ ] 设置页加模型管理卡片
- [ ] 补 API 封装单测 + 组件 loading/error 态

**验收标准（AC）**
- 在后端配置自定义模型后，Agent 配置下拉可见并可选中；选择后 `workspaceModelId` 正确写入并在预览运行生效；设置页可同步/设默认。

**风险与应对**
- 接口不通时不能让配置页白屏 → 保留 fallback 列表并 toast 提示；模型维度/能力差异导致运行异常 → 沿用后端 `model-resolver` 的校验，不前端重复判断。

---

### M1 · 运行时编排引擎 `S2 / P1 / W3–W4`

**现状与缺口**
- `orchestration`（JSON 字符串，含 plugins/knowledge/workflows 绑定）已落库、进发布快照、公开页可读，但 `AgentConfigFactory.build()`（`agent-config.factory.ts:24-100`）只组装 systemPrompt/model/temperature/contextLimit/tools/knowledgeBindings，**完全不读 `mode`/`orchestration`**。
- 结果：multi/flow 模式发布后运行退化为"单 agent + 工具列表"，平台核心卖点形同虚设。

**功能补全方案**（分两阶段，MVP 优先）
1. **MVP（W3）**：在 `AgentConfigFactory` 解析 `mode`，构建 `RuntimeOrchestration` 配置对象随 `AgentConfig` 下传；定义编排 IR（节点=已有工具/知识/工作流调用，边=顺序或条件），复用现有 `single-agent-runner` 的工具循环作为执行载体，先支持 `multi` 的**顺序调度**：按 orchestration.nodes 顺序依次执行并把上一步输出作为下一步上下文。
2. **增强（W4）**：支持 `flow` 的条件分支与并行；运行事件流增加 `orchestration.node.start/finish` 便于前端展示执行链；发布快照固化编排 IR 保证可复现。
3. 明确边界：本期不引入新的图执行引擎，复用工作流 runner 的节点执行能力。

**实施步骤**
- [ ] 定义编排 IR 类型 + 解析/校验函数（带单测）
- [ ] `AgentConfigFactory` 注入 mode/orchestration
- [ ] `single-agent-runner` 顺序调度 MVP
- [ ] 运行事件流加节点进度
- [ ] flow 分支/并行 + 快照固化
- [ ] 端到端：配置 multi 模式 → 运行 → 观察执行链

**验收标准（AC）**
- 配置 multi 模式串联"知识检索→插件→LLM"，运行输出体现顺序依赖，事件流展示节点进度；发布后公开访问行为与预览一致（快照可复现）。

**风险与应对**
- 这是最大工程易拖垮排期 → 严格分期，W3 只交付顺序 MVP，flow 分支作为 W4 增量，最差情况下 W3 成果可独立演示；与工作流 runner 职责重叠 → 明确"编排调度 Agent 级工具，工作流负责节点级 DAG"，避免两套引擎互相调用造成循环。

---

### M6 · 工作流执行边界 `S3 / P2 / W5`

**现状与缺口**
- `workflow-async-runner.ts:65` `DEFAULT_NODE_TIMEOUT_MS=60000` 硬编码，慢模型必被超时杀；前端无 timeout 配置项。
- `:270,311` 节点 Input 发整次运行 `state.originalInput`，调试面板失真。
- `channel-access.guard.ts:43` 限流为单实例内存 Map，横向扩容失效。
- `plugin-resolver.service.ts:90-98` 按 `__` 拆函数名且第三段存在即抛错，创建 DTO 不校验 `code` 含 `__`。

**补全/修复方案**
1. 节点 timeout 可做配置项（工作区/节点级），默认调高；runnable inputs 为空时不再强制 60s。
2. 节点 Input 改为传该节点实际输入快照（执行器入口捕获 `nodeInputs`）。
3. 限流内存 Map 标注为单实例实现，写进部署文档；多实例场景预留 Redis adapter 接口（本期不实现）。
4. 创建插件 DTO 加 `code` 不含 `__` 校验，与 resolver 对齐（或放宽 resolver 的第三段限制，二选一并统一）。

**实施步骤**
- [ ] timeout 配置项 + 默认值调整
- [ ] 节点 Input 快照修正
- [ ] 限流 adapter 抽象 + 文档
- [ ] `code` 校验对齐 + 单测

**验收标准（AC）**
- 慢模型节点不再被 60s 误杀；调试面板 Input 为该节点真实输入；含 `__` 的插件名创建时即被拒绝或运行时正确匹配（二选一，行为一致）。

**风险与应对**
- 调高 timeout 增加资源占用 → 配上限与总运行超时（复用已修的 `maxRunDurationMs`）；限流单实例限制属已知约束 → 明确写进部署文档，避免误用。

---

### M4 · 个人主页数据链路 `S3 / P2 / W6`

**现状与缺口**
- `api/profile.ts:77-185`：`getUserStats` 除 `agentsCreated` 外全返回 0；`getUserBadges`/`getUserActivities` 返回空；favorite/pin 走 localStorage；后端无 `profile/stats|badges|favorites|activities|pinned-agents` 端点。
- `ProfilePage.tsx`（797 行）仅用了 `getPinnedAgents` 一个 API，其余函数几乎无消费者。

**功能补全方案**
1. **取舍决策**（先定再做）：若主页非演示重点，P2 降为 P3 并简化 UI；若要补全，按最小可用实现。
2. 后端新增 `profile` 模块：`GET /profile/stats`、`/badges`、`/favorites`、`/activities`、`/pinned-agents` + 对应 POST/DELETE。stats 从 `Agent`/`AgentRun`/Contribution 等真实表聚合（粉丝/点赞若无数据模型则明确置 0 并隐藏，不假造）。
3. 前端 `profile.ts` 去 mock 分支改走真实 API，localStorage 数据一次性迁移到后端（沿用 orchestration 迁移思路）。

**数据一致性修复方案**
- 定义数据源唯一真相：收藏/置顶从 localStorage 迁到 DB，首次登录按用户 id 迁移旧值并清理；stats 一律后端聚合，前端不得本地伪造。

**实施步骤**
- [ ] 确认主页取舍（是否演示重点）
- [ ] 后端 profile 模块 + 聚合查询
- [ ] 前端去 mock + 本地数据迁移
- [ ] ProfilePage 接线 + loading/error 态

**验收标准（AC）**
- 主页展示的收藏/置顶跨设备一致；stats 数字与 DB 聚合一致；无硬编码假数据残留。

**风险与应对**
- 粉丝/点赞/收益等无数据模型 → 不虚构，UI 上明确标注"暂无数据"或隐藏，避免"看起来有其实假"的信任问题。

---

## 3. 数据一致性专项治理（贯穿 M1/M3/M4）

三条主线统一原则：**单一真相源 + 迁移兼容 + 可复现快照**。

| 数据项 | 当前真相源 | 目标真相源 | 迁移策略 |
|---|---|---|---|
| `orchestration`/`mode` | 后端已落库（前端曾 localStorage） | 后端 Agent 表 + 发布快照 | 已做：后端优先、首次保存清理 localStorage（复核无残留） |
| 工作流绑定版本 | 绑定表固化 versionId | 绑定表 + `versionStrategy` | 默认 PINNED 不变；LATEST 需用户显式切；发布快照固化解析结果 |
| 收藏/置顶/统计 | localStorage / 空 | 后端 profile 模块 | 首次登录按 userId 迁移旧 localStorage 并清理 |
| 归档态工作流 | 无状态校验 | `ARCHIVED` 拒执 | 运行时/历史查询统一加校验，发布下线沿用现有状态 |

**回归验证清单**
- [ ] 换浏览器/清缓存后 Agent 编排配置不丢
- [ ] PINNED/LATEST 绑定行为符合预期
- [ ] ARCHIVED 工作流不可运行
- [ ] 发布快照与预览运行行为一致

---

## 4. 实施路线图与时间安排

> 假设 1 人全职开发；若并行有人力，M2/M4 可与主线并行。W1 从 2026-12-09 当周起算。

| 周次 | 交付内容 | 模块 | 里程碑 |
|---|---|---|---|
| **W1** | 环境配置 + 401 拦截 + 版本治理 | M7 / M5 / M3 | 🟢 本地与生产可稳定启动、会话与版本一致性闭环 |
| **W2** | 模型管理前端接线 + 设置页 | M2 | 🟢 模型选择全链路可用 |
| **W3** | 编排 IR + AgentConfigFactory + 顺序 MVP | M1（MVP） | 🟢 multi 模式可顺序演示 |
| **W4** | flow 分支/并行 + 执行链事件 + 快照固化 | M1（增强） | 🟢 核心卖点可完整演示 |
| **W5** | 工作流边界加固 | M6 | 🟢 稳定性与调试准确性提升 |
| **W6** | 个人主页数据链路 + 全量回归 | M4 + 回归 | 🟢 全计划验收 |

**依赖关系**
```
M7(环境) ──→ 所有(部署前提)
M5(鉴权) ──┐
M3(版本) ──┼──→ M1(编排，依赖版本解析与快照一致性)
M2(模型) ──┘        │
                     └──→ W6 回归验收
M6(边界) ──独立────────┘
M4(主页) ──独立────────┘
```

**每日常规**：改完代码由开发者自行 `pnpm --filter web typecheck` + `backend tsc --noEmit` 验证（本计划不代为构建/重启服务）。

---

## 5. 风险登记册（汇总）

| 风险 | 关联模块 | 概率 | 影响 | 应对 |
|---|---|---|---|---|
| 编排引擎工期超预期 | M1 | 高 | 中 | 严格分期，W3 顺序 MVP 可独立交付；flow 作为增量 |
| schema 变更需迁移 | M3/M4 | 中 | 高 | 纳入部署清单，`prisma migrate deploy`；默认回填兼容历史行 |
| 密钥轮换导致密文不可解 | M7 | 低 | 高 | 上线前确定密钥并入库；备迁移脚本 |
| LATEST 版本引入非预期行为 | M3 | 中 | 中 | 默认 PINNED，切换需显式且带说明 |
| 模型接口不通致配置页异常 | M2 | 中 | 低 | 保留 fallback + toast，不白屏 |
| 公开页被 401 拦截误重定向 | M5 | 低 | 中 | URL 前缀白名单放行公开路由 |
| 社交数据无模型被"假造" | M4 | 中 | 中 | 无数据即隐藏/标注"暂无"，不虚构 |

---

## 6. 跟踪与验收机制

- **进度跟踪**：本文件 frontmatter `progress` 字段维护 `done`/`in_progress`/`pending`；每完成一个模块勾选对应 `- [x]` 并更新字段。
- **阶段验收**：每个 W 末跑 `pnpm -r test`（前端如有）+ `backend tsc --noEmit` + `web tsc -b`，并手工冒烟主链路：搭 Agent → 配置 → 运行 → 发布 → 公开访问。
- **完成定义（DoD）**：代码落地 + AC 全部满足 + 必要的 migration/配置说明更新 + 至少一条单测或手工验证记录。
- **交付边界**：本计划只产出代码与文档；构建、迁移执行、服务重启由开发者自行完成。

---

> 备注：M1 编排引擎是"完整可用"与"演示级平台"的分水岭，也是唯一的大工程项。若时间受限，优先保证 M7/M5/M3/M2 与 M1 的 W3 顺序 MVP —— 这五项组合即可覆盖上线稳定性、数据一致性与核心卖点的最小闭环。
