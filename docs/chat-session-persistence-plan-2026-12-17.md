# 聊天页切页中断与会话重建 — 修复方案

> 日期：2026-12-17
> 状态：待 review，未动手
> 现象：在对话页跑任务（含生图）时，点击左侧菜单切到别的页面，任务被中断；切回来后会话被重建，之前的对话消失。

---

## 一、现状分析

两个现象看起来是两个 bug，实际**同源**：会话状态被绑在一个「切页就会被 React 卸载」的组件上。

- 所有主功能页共用 `AppLayout` 里的同一个 `<Outlet />`（`apps/web/src/modules/layout/AppLayout.tsx:254-256`），点击左侧菜单走 `navigate(target.path)`（`AppLayout.tsx:199-204`）切路由时，`HomepageIndex` 组件被卸载。
- 对话页的全部状态——消息列表、当前 `conversationId`、运行态、SSE 控制器——都活在这个组件内部（通过 `useAgentChat` hook）。组件一卸载，状态随内存一起销毁。

### 链路 A：任务为什么中断

```
点击左侧菜单 navigate()
  → 路由切换，HomepageIndex 组件卸载
  → useAgentChat 的 cleanup effect 触发 abortRef.current?.abort()
      （apps/web/src/modules/chat/hooks/useAgentChat.ts:441-444）
  → 前端掐断 SSE 连接
  → 后端 res.on('close') 监听到断流，disconnectController.abort('canceled')
      （apps/backend/src/modules/agent-runtime/agent-runtime.controller.ts:37-43）
  → 后端 signal.aborted，run 落库为 CANCELED
      （agent-runtime.ts:242、runtime-prisma.repository.ts:170）
  → 任务彻底取消，不可续跑
```

注意这里有个**设计意图**：后端断流即取消，是为了「避免客户端关页面后继续空烧 token」（controller 注释原话）。所以这不只是前端副作用，而是前后端约定好的行为——前端一旦 abort，任务就真没了。

### 链路 B：会话为什么重建

```
HomepageIndex 卸载
  → items / conversationId / agentSessionsRef / conversations / selectedAgent 全部销毁
      （home.tsx:52-64、122；useAgentChat.ts:52-70）
  → conversationId 从未写回 URL（只在 run.created 时 setConversationId 到 state，
      useAgentChat.ts:220-224；URL 读取见 home.tsx:209）
  → 切回来组件重新 mount，selectedAgent 重新异步加载
  → 恢复逻辑里 agentSessionsRef 是空 Map、URL 无 conversationId 参数
  → 走 else 分支 startNewConversation()（home.tsx:226-230）
  → 全新空会话
```

home.tsx 其实**已经写了会话缓存的意图**——`agentSessionsRef: Map<agentId, {conversationId, messages}>`（home.tsx:122、277-295）和 `handleAgentSwitch` 里的保存逻辑。但这个 ref 是组件内的，切页卸载就没了，只在同一页面内「切换智能体」时有效，**跨页面切换完全失效**。

### 对照：PreviewChat 为什么没这么严重

Agent 配置页的调试预览 `PreviewChat.tsx` 用的是同一个 `useAgentChat`，但它额外做了两件事（`PreviewChat.tsx:131-151`）：

- 用 `sessionStorage` 按 `STORAGE_PREFIX + agentId` 缓存 `conversationId`；
- mount 时先 `startNewConversation()`，若有缓存则 `loadConversation(cachedId)` 恢复。

所以它切页后**会话 ID 能恢复**（消息从后端重新加载），但**任务仍会被中断**（用的是同一个 hook，cleanup 一样 abort）。而正式对话页 `home.tsx` 连会话都没保住——这是两个页面行为不一致的根因。

---

## 二、问题清单

| # | 问题 | 性质 | 影响 |
|---|---|---|---|
| P1 | 组件卸载时 cleanup 无条件 abort SSE | 前后端约定行为 | 任务被中断且不可恢复 |
| P2 | 会话状态全在组件内 `useState/useRef` | 架构问题 | 切页消息丢失 |
| P3 | `conversationId` 不写回 URL / 不持久化 | 缺失持久化 | 刷新、切页都无法恢复会话 |
| P4 | `agentSessionsRef` 缓存在组件内 | 设计缺陷 | 跨页失效，形同虚设 |
| P5 | home 与 PreviewChat 会话策略不一致 | 不一致 | 用户体验割裂 |

⚠️ 范围提醒：本次只改**正式对话页**（`/workspace/chat`，即 `home.tsx`）。`PreviewChat` 的调试场景在同一份方案里一并考虑，但可独立取舍（见第六节）。

---

## 三、方案对比

| 方案 | 做法 | 解决 P1/P2 | 代价 | 推荐度 |
|---|---|---|---|---|
| **A 全局状态化** | 把 `useAgentChat` 提到挂在整个受保护区外的 Provider，切页不卸载 | ✅ 全部 | 中等改动，需重构 options 依赖 | ⭐⭐⭐⭐⭐ |
| B URL + sessionStorage | 会话 ID 写 URL/缓存，回来时 `loadConversation` 恢复 | ❌ 只解决 P2/P3 | 改动小，但任务仍中断 | ⭐⭐⭐ |
| C keep-alive 保活 | 路由切换时用 CSS 隐藏而非卸载组件 | ✅ 全部 | 需引入/手写保活容器，路由耦合高 | ⭐⭐ |
| D 改后端断流语义 | 断流不取消，任务后台跑完 | ❌ 只解决 P1 | 违背「防空烧 token」设计，需加结果拉取 | ⭐ |

**推荐 A（全局状态化）为主，叠加 B 的 URL 同步作为刷新/分享兜底。** A 保证切页不丢失任何运行时状态（任务继续、消息、工具卡片、生成图片都在），B 补齐「刷新页面」这个 A 管不到的场景。

---

## 四、推荐方案详细改动点（方案 A + URL 兜底）

### 4.1 核心思路

把 `useAgentChat()` 的调用位置从 `HomepageIndex` 组件内部，上移到一个**生命周期覆盖整个受保护区域的 Provider**。因为 Provider 不随子路由切换而卸载，hook 内部的所有 state 和 `abortRef` 都得以保留 —— 切页时 SSE 不断、任务继续、消息还在。

挂载点选在 `ProtectedAppLayout`（`app-routes.tsx:51-59`）内部、`AppLayout` 外层，这样所有需要对话的页面都能共享同一份会话状态：

```
<RequireAuth>
  <WorkspaceProvider>
    <ChatSessionProvider>      ← 新增，位于 Outlet 之上，切页不卸载
      <AppLayout />
    </ChatSessionProvider>
  </WorkspaceProvider>
</RequireAuth>
```

### 4.2 文件改动清单

| 文件 | 改动 | 说明 |
|---|---|---|
| `apps/web/src/modules/chat/chat-session-context.tsx`（新建） | Context + `ChatSessionProvider` + `useChatSession()` | Provider 内调用 `useAgentChat`，把 hook 返回值 + `selectedAgent` / `allAgents` / 会话列表 / `agentSessionsRef` 全部提升进来 |
| `apps/web/src/routes/app-routes.tsx` | `ProtectedAppLayout` 里包一层 `ChatSessionProvider` | 唯一的挂载点改动 |
| `apps/web/src/modules/homepage/home.tsx` | 删掉本地 `useAgentChat` 调用与相关 state，`useChatSession()` 消费 | 275-295 行的 `agentSessionsRef` / `handleAgentSwitch` 等随之上移；渲染逻辑不动 |
| `apps/web/src/modules/chat/hooks/useAgentChat.ts` | `run.created` 时把 `conversationId` 写回 URL | 见 4.4；hook 本身逻辑尽量不改，保持 PreviewChat 兼容 |
| `apps/web/src/modules/agent-config/components/PreviewChat.tsx` | 评估是否接入（见第六节） | 可独立决策 |

### 4.3 `ChatSessionProvider` 要托管的状态

从 `home.tsx` 上移到 Provider：

- `allAgents` / `selectedAgent`（home.tsx:61-62）及其加载逻辑 `loadAgents`（169-191）
- `conversations` / `loadingConversations`（64-65）及 `loadConversations`（135-163）
- `agentSessionsRef` 多智能体会话缓存（122）及 `handleAgentSwitch`（277-295）
- `useAgentChat(...)` 的整份返回值（86-113）

Provider 通过 Context 暴露：`messages / conversationId / sending / currentRunId / currentToolCalls / knowledgeEvent / sendMessage / stop / loadConversation / replaceSession / startNewConversation / deleteCurrentConversation / selectedAgent / setSelectedAgent / conversations / loadConversations / handleAgentSwitch` 等，具体按 home.tsx 实际引用裁剪。

⚠️ **options 依赖的处理**：`useAgentChat` 的 `options` 里 `agentId / model / systemPrompt / temperature / knowledgeBaseId` 都来自 `selectedAgent`（home.tsx:102-110）。上移后 Provider 内直接读 `selectedAgent?.xxx` 即可，依赖链更干净。`selectedAgent` 仍在 Provider 内异步加载，`agentId` 为 null 期间 `sendMessage` 会被 hook 开头拦住（useAgentChat.ts:166），行为不变。

### 4.4 URL 兜底（方案 B 部分，解决刷新/分享）

在 `useAgentChat` 的 `run.created` 分支（useAgentChat.ts:220-224）：

```ts
case 'run.created':
  runIdRef.current = event.runId;
  setCurrentRunId(event.runId);
  if (!conversationIdRef.current) setConversationId(event.conversationId);
  // 新增：同步到 URL（replace，不新增历史记录）
  ...
```

实现要点：

- 用 `useSearchParams` 的 `setSearchParams(prev => {...}, { replace: true })` 更新 `conversationId`，避免每轮对话堆积浏览器历史。
- 只在当前 URL 没有 `conversationId`（或值不同）时更新，防止重复渲染。
- 注意 `useAgentChat` 目前**没有**用 `useSearchParams`（它在 home.tsx:55 那层）。要么把 URL 同步放在 Provider / home.tsx 层监听 `conversationId` 变化后写 URL，要么给 hook 增加一个可选回调 `onConversationIdChange`。**推荐后者**：hook 保持对路由无感，由调用方决定怎么持久化，更通用。
- home.tsx:208-230 已有「从 URL 读 conversationId 并校验归属」的完整恢复逻辑，URL 写回后这条链路自动生效，切页/刷新都能恢复。

### 4.5 关键风险与规避

| 风险 | 说明 | 规避 |
|---|---|---|
| **任务取消语义变化** | Provider 不卸载后，切页不再 abort，任务会在后台继续跑完。这符合预期（用户要的就是「不中断」），但要确认产品上接受「切走后任务仍在后台消耗 token」 | 接受；如需「切走即停」则本方案不适用，应改走方案 B |
| **StrictMode 双挂载** | `app-routes.tsx:105` 用 `strict(<ProtectedAppLayout />)`，开发模式 React 18 会 mount→unmount→mount，Provider 的 cleanup 会在首次 mount 后触发一次 abort | 该 abort 发生在无任务运行时（初始化阶段），无实际影响；但仍需实测确认不会打断首条消息 |
| **跨 Agent 会话隔离** | Provider 全局单例，切到别的 Agent 时要用 `agentSessionsRef` 正确保存/恢复，否则 A 的消息串到 B | 复用 home.tsx 现有的 `handleAgentSwitch` 保存逻辑并上移；切换时 `replaceSession` 恢复对应 Agent 的会话 |
| **conversationId 校验** | URL 里的 conversationId 可能属于别的 Agent，home.tsx:213-224 已有校验逻辑 | 保留该校验，切页恢复走同一入口 |
| **Pane/弹窗场景** | PreviewChat 是独立场景，`preview=true`，不能和正式对话共用一份会话状态 | 见第六节，默认不接入，保持它自己的 sessionStorage 逻辑 |
| **Context 变更频率** | Provider value 变化会让所有 consumer 重渲染，流式 delta 高频更新可能引发整页重渲染 | 用 `useMemo` 拆分 value；消息更新走 `items` 自身 state，Context 只暴露稳定的方法引用 + 必要状态 |

### 4.6 验证清单

- [ ] 前端 `tsc -b` 零错误
- [ ] 在对话页发起生图任务，任务执行中切到「知识库」再切回：任务继续、消息完整、图片正常回显
- [ ] 切到别的 Agent 再切回：原 Agent 会话完整恢复，无串话
- [ ] 刷新页面：URL 带 conversationId 时恢复到原会话，不带时新建
- [ ] 「新建对话」「删除对话」「停止生成」按钮行为不回归
- [ ] PreviewChat（Agent 配置页调试）行为不回归
- [ ] 浏览器历史不被 conversationId 同步污染（replace 生效）

---

## 五、待确认项

1. **范围**：本次是否只改正式对话页 `home.tsx`？`PreviewChat`（调试预览）是否也要接入全局 Provider？（建议：先不改 PreviewChat，它已有 sessionStorage 兜底，且是独立场景。）
2. **后台执行**：确认接受「切走后任务继续在后台跑完」（方案 A 的必然结果）。若产品要求「切走即停」，应改走方案 B，且需明确告知用户任务会被取消。
3. **刷新恢复**：是否需要做到「刷新页面也恢复会话」？方案 A 的 URL 兜底已覆盖；若还要保留流式中的临时消息（未落库的），需额外做 sessionStorage 缓存消息体。
4. **多 Agent 缓存上限**：`agentSessionsRef` 无上限，长期可能累积大量消息内存。是否设上限（如只保留最近 5 个 Agent 的会话）？
