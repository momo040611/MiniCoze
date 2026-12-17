# 图片知识库直连生图参考图改造方案

> 状态：**待实施**
> 日期：2026-12-17
> 背景：当前「VALORANT 特工」生图依赖 systemPrompt / 文本知识库中的官方头像 URL，`ImageReferenceCache` 只是缓存兜底；一旦外链访问慢、失败或缓存未命中，生图效果不稳定。同时照片知识库目前只生成图片描述文本，检索结果不带原图，没有真正参与图生图。

## 1. 目标

把「照片知识库」从“图片 → 描述文本 → 向量检索”升级为可支撑 Agent 生图的参考图来源：

1. 用户问「画捷风」时，Agent 从照片知识库检索到对应特工头像文档。
2. 检索结果携带本地图片文件引用（`fileId` / 内部文件 URL），而不是只携带描述文本。
3. `image_generation__text_to_image` 工具优先使用本地 `FileAsset` 二进制转 base64 data URL 发给生图模型。
4. 不再依赖 SiliconFlow 回源下载 VALORANT 官方 CDN，减少外链超时、失败、缓存未命中导致的效果波动。
5. 保留现有 URL + `ImageReferenceCache` 作为兼容兜底，避免旧 Agent 立即失效。

## 2. 非目标

- 不做真正的多模态 embedding / 以图搜图。本期仍用文本检索定位图片文档。
- 不把生成的新图片自动回写知识库；生成结果仍只落 `FileAsset` 并在工具卡片展示。
- 不改 SSE 事件协议、聊天主链路、发布快照结构。
- 不要求所有照片知识库都必须配置视觉模型；对“参考图头像库”允许文件名兜底检索。

## 3. 当前问题

| 现状 | 问题 |
|---|---|
| 照片知识库入库调用视觉模型生成描述，再切分/向量化 | 检索命中的是描述文本，不返回原图 `fileId`，无法直接作为图生图参考图 |
| `image_generation` 工具参数只有 `image: URL` | 模型只能传外部 URL；本地知识库图片无法自然表达为可访问 URL |
| `ImageGenerationClient.resolveReferenceImagePayload` 只按 URL 查 `ImageReferenceCache` | 缓存命中时稳定，缓存未命中时仍依赖服务商回源下载外链 |
| VALORANT Agent 的 systemPrompt 内置大量官方头像 URL | 准确但脆弱，和照片知识库重复，知识库没有被真正利用 |
| `RetrievalService.search` 返回 `chunkId/documentId/documentName/content/score` | 缺少 `fileId`、`kbType`，运行时无法判断哪些结果是图片参考图 |

## 4. 推荐架构

```
用户上传特工头像到 IMAGE 知识库
  文件名：捷风_Jett_Wushu.png
  入库：视觉描述可选；至少保留文件名/别名文本 chunk
          ↓
用户问：画捷风
  RuntimeKnowledgeService 检索照片知识库
          ↓
RetrievedChunk 返回：
  content = 图片描述/文件名别名
  fileId = 本地 FileAsset id
  kbType = IMAGE
          ↓
运行时注入：
  system 知识片段 + 可用参考图 imageFileId=...
  context.knowledgeImageRefs = [{ fileId, documentName, score }]
          ↓
Agent 调用 image_generation__text_to_image：
  prompt = 像素风模板
  imageFileId = 捷风头像 fileId
          ↓
ImageGenerationClient：
  FileService.getFileBufferForInternal(fileId)
  → data:image/png;base64,...
  → SiliconFlow /images/generations
          ↓
生成结果落 FileAsset → ToolCallCard 展示
```

核心原则：**参考图优先来自本地 FileAsset，URL 只作为旧链路兜底。**

## 5. 改动范围

### 5.1 数据与检索层

**文件**
- [retrieval.service.ts](file:///D:/workHome/miniCoze/MiniCoze/apps/backend/src/modules/knowledge/retrieval/retrieval.service.ts)
- [retrieve-response.dto.ts](file:///D:/workHome/miniCoze/MiniCoze/apps/backend/src/modules/knowledge/retrieval/dto/retrieve-response.dto.ts)
- [table-retrieval.util.ts](file:///D:/workHome/miniCoze/MiniCoze/apps/backend/src/modules/knowledge/retrieval/table-retrieval.util.ts)（可选，表格结果不带 fileId，保持空值）
- [adapters.ts](file:///D:/workHome/miniCoze/MiniCoze/apps/web/src/api/knowledge-base/adapters.ts)
- [types.ts](file:///D:/workHome/miniCoze/MiniCoze/apps/web/src/api/knowledge-base/types.ts)

**后端改动**
1. `RawSearchRow` 增加：
   - `fileId: string`
   - `kbType: KnowledgeBaseType`
2. 向量检索 SQL 增加：
   - `d."fileId" AS "fileId"`
   - `kb."kbType" AS "kbType"`
3. `RetrievedChunk` 增加可选字段：
   - `fileId?: string`
   - `kbType?: KnowledgeBaseType`
4. `RetrievedChunkDto` 增加可选字段：
   - `fileId?: string`
   - `kbType?: string`
5. 图片知识库结果保留 `content` 文本，同时携带 `fileId`，让运行时既能读描述又能取原图。

**前端改动**
1. `RetrievalResultDto` 类型增加 `fileId` / `kbType`。
2. 检索测试页对 `kbType === 'IMAGE' && fileId` 的结果显示缩略图：
   - 图片地址：`/api/files/<fileId>/content`
3. 这一步不是生图必需，但能直观证明“图片知识库被利用”。

### 5.2 照片知识库入库增强

**文件**
- [knowledge-document.service.ts](file:///D:/workHome/miniCoze/MiniCoze/apps/backend/src/modules/knowledge/documents/knowledge-document.service.ts)
- [image-describer.service.ts](file:///D:/workHome/miniCoze/MiniCoze/apps/backend/src/modules/knowledge/parsing/image-describer.service.ts)

**改动**
1. IMAGE 知识库入库文本从：

   ```text
   【图片内容描述】
   {description}
   ```

   调整为：

   ```text
   【图片文件】捷风_Jett_Wushu.png
   【图片内容描述】
   {description}
   ```

2. 文件名进入 chunk 文本后，用户说「捷风」「Jett」「Wushu」时更容易召回对应图片文档。
3. 视觉模型不可用或未配置时，对照片知识库增加降级策略：
   - 如果 `describeImage` 因 `AiConfigError` 失败，不阻断文档入库；
   - 使用 `【图片文件】{documentName}` 作为最低限度检索文本；
   - 文档状态仍进入 `READY`，但可在 `errorMessage` 或 metadata 标记“无视觉描述，仅文件名检索”。
4. 可选增强：给 `KnowledgeChunk.metadata` 写入：

   ```json
   {
     "sourceType": "image",
     "fileId": "...",
     "referenceImage": true
   }
   ```

   当前 raw INSERT 未写 metadata，若要落库需同步扩展插入列。第一期可以只靠 `fileId` join，metadata 作为后续增强。

### 5.3 Runtime 知识注入暴露参考图

**文件**
- [runtime-knowledge.service.ts](file:///D:/workHome/miniCoze/MiniCoze/apps/backend/src/modules/agent-runtime/runtime/runtime-knowledge.service.ts)
- [agent-runtime.ts](file:///D:/workHome/miniCoze/MiniCoze/apps/backend/src/modules/agent-runtime/runtime/agent-runtime.ts)
- [runtime.ts](file:///D:/workHome/miniCoze/MiniCoze/apps/backend/src/shared/types/runtime.ts)
- [agent.ts](file:///D:/workHome/miniCoze/MiniCoze/apps/backend/src/shared/types/agent.ts)

**改动**
1. `KnowledgeRetrievalResult` 增加：

   ```ts
   imageRefs?: Array<{
     fileId: string;
     documentId: string;
     documentName: string;
     score: number;
   }>;
   ```

2. `RuntimeKnowledgeService.buildKnowledgeSystemMessage` 对 `kbType === 'IMAGE' && fileId` 的 chunk 生成参考图列表。
3. 注入给模型的 system 知识片段增加机器可读提示：

   ```text
   可用参考图：
   - imageFileId=<fileId> name=<documentName> score=<score>
   如需图生图，请优先把最匹配的 imageFileId 传给 image_generation__text_to_image 的 imageFileId 参数。
   ```

4. `RuntimeContext` 增加：

   ```ts
   knowledgeImageRefs?: Array<{
     fileId: string;
     documentId: string;
     documentName: string;
     score: number;
   }>;
   ```

5. `AgentRuntime` 在知识检索完成后写入 `context.knowledgeImageRefs`，供工具执行兜底使用。

### 5.4 生图工具支持本地文件 ID

**文件**
- [builtin-plugin-definitions.ts](file:///D:/workHome/miniCoze/MiniCoze/apps/backend/src/modules/plugins/constants/builtin-plugin-definitions.ts)
- [builtin-plugin.executor.ts](file:///D:/workHome/miniCoze/MiniCoze/apps/backend/src/modules/plugins/executors/builtin-plugin.executor.ts)
- [image-generation.client.ts](file:///D:/workHome/miniCoze/MiniCoze/apps/backend/src/modules/plugins/builtin/image-generation.client.ts)
- [file.service.ts](file:///D:/workHome/miniCoze/MiniCoze/apps/backend/src/modules/file/file.service.ts)

**工具定义**
`image_generation__text_to_image` 的 `inputSchema.properties` 增加：

```json
{
  "imageFileId": {
    "type": "string",
    "description": "本地图片文件 ID。优先使用照片知识库返回的 imageFileId；提供后后端会读取 FileAsset 并转 base64 发给生图模型。"
  }
}
```

同时更新 `image` 描述：
- 支持 `http/https` 外链；
- 支持平台内部文件地址 `/api/files/:fileId/content`；
- 如果照片知识库已提供 `imageFileId`，优先使用 `imageFileId`。

**参数透传**
`BuiltinPluginExecutor.register('text_to_image')` 增加：

```ts
imageFileId: typeof args.imageFileId === 'string' ? args.imageFileId : undefined
```

**参考图解析优先级**
`ImageGenerationClient` 内部按以下顺序决定最终发给服务商的 `image`：

1. 显式 `imageFileId`：读取本地 `FileAsset`，校验后转 base64 data URL。
2. `image` 是内部文件 URL：从 `/api/files/<fileId>/content` 提取 `fileId`，读取本地 `FileAsset`。
3. 未传参考图但 `context.knowledgeImageRefs` 有值：取最高分图片作为默认参考图。
4. `image` 是外部 URL：查 `ImageReferenceCache`，命中则转 base64 data URL。
5. 外部 URL 未命中缓存：透传原 URL，保持旧行为。

**安全校验**
读取 `fileId` 时不能只调用 `getReadyFileForInternal`，必须校验归属：
- FileAsset 状态为 `READY`；
- `mimeType` 以 `image/` 开头；
- `workspaceId` 等于当前 Agent 的 `context.agentConfig.workspaceId`，或 `ownerId` 等于 `context.userId`；
- 如果来自知识库，建议进一步确认对应 `KnowledgeDocument.workspaceId` 属于当前 workspace。

否则返回明确错误：`参考图文件不存在或无权访问`。

### 5.5 内置插件 schema 更新机制

当前 `PluginService.ensureBuiltinTools` 对已存在工具只跳过，不更新 `inputSchema`。新增 `imageFileId` 后，老 workspace 的 `image_generation__text_to_image` 工具 schema 不会自动刷新，模型看不到新参数。

**建议改动**
1. 对 `isBuiltin = true` 的插件工具，启动/访问 workspace 时同步内置定义：
   - 不存在则 create；
   - 已存在则 update `name/description/inputSchema/outputSchema/meta.handler/status`。
2. 用户自定义插件不自动覆盖，只覆盖内置插件。
3. 或者新增一次性脚本更新 builtin tool schema；但从长期维护看，同步内置定义更稳。

### 5.6 VALORANT 示例数据改造

**目标**
让现有「VALORANT像素画师」从“URL 生图”切换为“本地照片知识库生图”。

**步骤**
1. 新建照片知识库：`VALORANT特工头像库`，类型 `IMAGE`。
2. 上传 30 张官方头像，文件名包含中文名、英文代号、别名，例如：
   - `捷风_Jett_Wushu.png`
   - `贤者_Sage_Thorne.png`
   - `幽影_Omen_Wraith.png`
3. 将知识库绑定到「VALORANT像素画师」。
4. 更新 Agent systemPrompt：
   - 保留像素风 prompt 模板；
   - 把“必须逐字复制官方头像 URL”改成“优先使用知识库返回的 `imageFileId`”；
   - 保留官方头像 URL 映射作为旧链路兜底。
5. 可选提供脚本：
   - `apps/backend/scripts/import-valorant-avatar-kb.mjs`
   - 复用现有 `cache-reference-images.mjs` 的下载逻辑；
   - 把 30 张图导入照片知识库或直接写入 `FileAsset + KnowledgeDocument + KnowledgeChunk`；
   - 第一期更推荐走 API/人工上传，避免脚本直接拼底层表。

## 6. 兼容性设计

1. **旧 Agent 仍可用**：如果模型继续传 `image=https://media.valorant-api.com/...`，后端仍走 `ImageReferenceCache` / 外链兜底。
2. **旧知识库不受影响**：文本知识库、表格知识库检索结果可不带 `fileId` 或带但不使用。
3. **旧照片知识库需要重新处理**：为了让文件名进入 chunk 文本并生成新的检索内容，已存在的照片知识库文档需要重新处理或重传。
4. **视觉模型可缺省**：照片知识库作为“头像参考图库”时，文件名别名可支撑基本检索；视觉描述只是增强，不是硬依赖。
5. **生成结果仍走 FileAsset**：不改变 `/api/files/:id/content` 展示方式。

## 7. 实施阶段

### 阶段 1：打通本地图片引用链路

- 扩展 `RetrievedChunk` / DTO / SQL，返回 `fileId` 与 `kbType`。
- 扩展照片知识库入库文本，加入文件名。
- `RuntimeKnowledgeService` 输出 `imageRefs` 并写入 `context.knowledgeImageRefs`。
- `image_generation` 工具支持 `imageFileId` 和内部文件 URL。
- `ImageGenerationClient` 从 `FileAsset` 读取图片并转 base64。

验收：单元测试能证明传入 `imageFileId` 时，请求体里的 `image` 是 `data:image/...;base64,...`，不是外部 URL。

### 阶段 2：更新内置工具 schema 与运行时兜底

- 内置插件工具定义同步更新，保证老 workspace 也能看到 `imageFileId`。
- 当模型没有传 `image/imageFileId` 但 context 有知识库图片时，自动选最高分参考图。
- 补充工具返回字段 `referenceImage: file:<fileId>`，方便排查。

验收：模拟模型只传 `prompt`，但 context 有 `knowledgeImageRefs`，仍能完成图生图。

### 阶段 3：VALORANT 示例迁移

- 建立照片头像库并导入 30 张本地图片。
- 更新 Agent prompt，优先使用 `imageFileId`。
- 手工验证断掉 VALORANT CDN 后仍能生成。

验收：用户说「画捷风」，工具卡片显示生成图；日志中参考图来源为 `file:<fileId>`，不是 `media.valorant-api.com`。

### 阶段 4：检索测试页展示图片结果

- 前端检索测试结果显示图片缩略图。
- 照片知识库不再只是“描述文本”，用户能看到命中的原图。

验收：知识库检索测试输入「捷风」，结果卡片显示对应头像和 `fileId`。

## 8. 测试计划

### 后端单测

1. `retrieval.service.spec.ts`
   - 向量检索 SQL 返回 `fileId/kbType` 后，`search` 结果带这两个字段。
   - IMAGE 类型结果保留 `fileId`，TABLE/TEXT 不影响现有断言。

2. `runtime-knowledge.service.spec.ts`（如不存在则新增）
   - 检索结果包含 IMAGE chunk 时，返回 `imageRefs`。
   - system 知识片段包含 `imageFileId=<fileId>`。

3. `image-generation.client.spec.ts`（新增或扩展）
   - 传 `imageFileId` 时，通过 FileService 读取 buffer，请求体 `image` 为 base64 data URL。
   - 传 `/api/files/<fileId>/content` 时，能解析 fileId。
   - 未传 image 但 context 有 `knowledgeImageRefs` 时，选择最高分 fileId。
   - 跨 workspace 的 `fileId` 被拒绝。
   - 外部 URL 仍保留 `ImageReferenceCache` 命中逻辑。

4. `builtin-plugin.executor.spec.ts`
   - `text_to_image` handler 透传 `imageFileId`。

5. `plugin.service.spec.ts`（如已有或新增）
   - 内置工具 schema 更新后，已存在 builtin tool 的 `inputSchema` 被同步。

### 前端验证

- `pnpm --filter web typecheck`
- 检索测试页能显示图片缩略图；无图片结果不报错。

### 手工验收

1. 创建 IMAGE 知识库，上传 `捷风_Jett_Wushu.png`。
2. 检索「捷风」，结果返回该图片文档，并显示缩略图。
3. Agent 绑定该知识库和 `image_generation` 插件。
4. 对话输入「画捷风」。
5. 工具调用参数应出现 `imageFileId`，或后端日志显示参考图来自 `file:<fileId>`。
6. 即使 VALORANT 官方 CDN 不可访问，也能生成像素头像。

## 9. 风险与处理

| 风险 | 处理 |
|---|---|
| 照片知识库文件名不含别名，用户说英文名召不回 | 导入时文件名必须包含中文名/英文代号/别名；后续可加 metadata 别名字段 |
| 视觉模型未配置导致图片入库失败 | 视觉描述失败时降级为文件名文本 chunk，不阻断参考图入库 |
| 模型忘记传 `imageFileId` | 后端根据 `context.knowledgeImageRefs` 自动兜底选择最高分参考图 |
| 任意 fileId 被工具读取造成越权 | 生图前校验 FileAsset 归属 workspace/user，并限制图片 MIME |
| base64 图片过大导致请求体过大 | 示例头像建议 512px PNG；后续可对参考图做尺寸压缩 |
| 老 workspace 工具 schema 不刷新 | 内置插件工具定义同步更新，或提供一次性 seed 脚本 |

## 10. 最终判断

这个改造比“URL + 缓存表”更合理：

- 对 VALORANT 这种固定头像库，本地 `FileAsset` 是稳定数据源，官网 URL 只应作为导入来源，不应作为运行时生图依赖。
- 照片知识库会从“只能回答图片内容”升级为“能向 Agent 提供可操作的多模态资源”，真正参与图生图链路。
- 改动集中在检索结果元信息、runtime 知识注入和生图工具参数，不需要重做向量模型或改聊天协议，风险可控。
