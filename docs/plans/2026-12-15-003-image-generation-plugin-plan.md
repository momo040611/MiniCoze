# MiniCoze 图片生成（生图）能力方案

> 状态：**待 review**（未实现）
> 日期：2026-12-15
> 范围：让 Agent 具备"文生图"能力，作为内置插件接入现有 Function Calling 体系

---

## 1. 背景与结论

### 1.1 为什么"换 LLM"解决不了生图

调研代码后的明确结论：**当前平台无法生图，且切换 Agent 的 LLM 也无法改变这一点**。两层原因：

| 层 | 现状 | 证据 |
|---|---|---|
| 平台层 | AI 网关所有 provider（`openai`/`deepseek`/`gemini`/`anthropic`）只暴露一个 `generate()` 方法，底层全部走 `chat/completions` | `ai-gateway/providers/*`，`openai.provider.ts:98` |
| 模型层 | 生图是独立端点 `POST /v1/images/generations`，与对话补全协议完全不同；返回的是图片 URL/base64，不是文本 token 流 | 硅基流动 API |

"能看懂图" ≠ "能生成图"。现有 `image_understanding` 插件是把图片作为 `image_url` 塞进对话上下文（输入方向），而生图是调用另一个端点产出图片（输出方向）。换模型只换"谁生成文本"，不会让平台突然去调生图端点。

### 1.2 目标

- **目标**：给平台增加一个文生图能力，Agent 通过 Function Calling 调用，对话中能直接看到生成的图片。
- **非目标**：本期不做图生图 / 多图编辑 / 局部重绘；不做图片续存到知识库；不改运行时核心和 SSE 协议。

### 1.3 方案选型

| 方案 | 做法 | 优 | 劣 | 结论 |
|---|---|---|---|---|
| A. 换支持生图的 LLM | 把 Agent 模型切到多模态大模型 | 零改动 | 不成立，见 1.1 | ❌ |
| B. 新增内置插件 | 仿 `image_understanding` 造 `image_generation` 插件 | 复用现有插件/Function Calling/权限/配置体系，改动可控 | 需新增 client + seed + 前端展示 | ✅ **推荐** |
| C. 工作流生图节点 | 在工作流引擎加独立图片节点 | 可视化编排 | 改动大、与 Agent 对话割裂、解析层要大改 | ⏸ 后续可选 |

**推荐 B**，并把生图结果存为 FileAsset（原因见 §4.2）。

---

## 2. 架构与数据流

```
用户："画一只赛博朋克风格的猫"
  │
  ▼
Agent 主模型（DeepSeek，Function Calling 判断要生图）
  │  tool_call: image_generation__text_to_image({prompt: "赛博朋克风格的猫"...})
  ▼
BuiltinPluginExecutor.execute()
  │  handlerKey 命中 → ImageGenerationClient.generateImage()
  ▼
硅基流动 POST /v1/images/generations  ──► 返回图片临时 URL
  │
  ├─► 下载图片字节 → FileService 存入本地存储 → 得到稳定 fileId
  │
  └─► 返回结构化结果给模型：
      { imageUrl: "/api/files/<id>/content", prompt, model, ... }
  │
  ▼
SSE tool.call.completed 事件 → 前端 ToolCallCard 显示缩略图 + 下载链接
  │
  ▼
主模型拿到结果，在回复里用 Markdown 输出图片（可选，见 §6 决策点 2）
```

关键设计：**硅基流动返回的临时外链不直接暴露给前端**，而是先落地为平台自己的 FileAsset，用 `/api/files/:id/content` 对外提供。这样避免外链过期失效，也统一走现有文件权限/鉴权链路。

---

## 3. 后端改动清单

### 3.1 新增生图客户端

**文件**：`apps/backend/src/modules/plugins/builtin/image-generation.client.ts`（新建）

仿 `image-understanding.client.ts` 结构：

```ts
@Injectable()
export class ImageGenerationClient {
  constructor(
    private readonly configService: ConfigService,
    private readonly fileService: FileService,   // 用于把生成的图片落库
  ) {}

  async generateImage(args: TextToImageArgs, context?: RuntimeContext): Promise<unknown> {
    // 1. 读配置（baseUrl / apiKey / model / timeoutMs / imageSize / steps）
    // 2. POST {baseUrl}/images/generations
    //    body: { model, prompt, image_size, num_inference_steps, negative_prompt?, seed?, n: 1 }
    // 3. 解析 data[0].url 或 data[0].b64_json
    // 4. 下载图片字节 → fileService 上传为 KNOWLEDGE/OTHER 用途的 FileAsset
    // 5. 返回 { imageUrl: '/api/files/<id>/content', fileId, model, prompt, ... }
  }
}
```

要点：
- **错误解析**：复用 §本次已修的教训——硅基流动把错误放在**顶层** `message`/`code`，不是 `error.message`。client 里两者都要读，欠费/未实名时给出"请先到硅基流动控制台实名/充值"的清晰提示，而不是裸露的 402。
- **超时**：生图比对话慢，默认给 60s（`IMAGE_GENERATION_TIMEOUT_MS`），用 `AbortController`。
- **模型白名单**：参数 `model` 只允许配置白名单内的值，防止模型名注入。

### 3.2 声明插件与工具定义

**文件**：`apps/backend/src/modules/plugins/constants/builtin-plugin-definitions.ts`

在 `BUILTIN_PLUGIN_DEFINITIONS` 数组追加一项：

```ts
{
  code: 'image_generation',
  name: '图片生成',
  description: '根据文字描述生成图片，支持国风插画、产品配图、海报背景等场景。',
  version: 'v1.0.0',
  tools: [
    {
      code: 'text_to_image',
      name: '文生图',
      description: '根据提示词生成一张图片，返回可直接展示的图片地址。',
      handler: 'text_to_image',
      inputSchema: {
        type: 'object',
        properties: {
          prompt: { type: 'string' },            // 必填：画面描述
          negativePrompt: { type: 'string' },    // 可选：排除元素
          imageSize: { type: 'string', enum: ['1024x1024','1024x1792','1792x1024'] },
          steps: { type: 'integer' },            // 推理步数，默认 20
          seed: { type: 'integer' },             // 可选：固定种子便于复现
        },
        required: ['prompt'],
      },
      outputSchema: {
        type: 'object',
        properties: {
          imageUrl: { type: 'string' },
          fileId: { type: 'string' },
          model: { type: 'string' },
          prompt: { type: 'string' },
        },
      },
    },
  ],
}
```

> seed 机制：`PluginService.ensureBuiltinPlugins()` 在 workspace 初始化时遍历定义，幂等写入 `PluginDefinition` + `PluginTool`（已存在只补工具，不覆盖）。新增定义后，已存在的 workspace 需要触发一次 seed（`ensureBuiltinPlugins`）或直接写库——见 §5 实施步骤。

### 3.3 注册 handler

**文件**：`apps/backend/src/modules/plugins/executors/builtin-plugin.executor.ts`

- 构造函数注入 `ImageGenerationClient`
- 注册：`this.register('text_to_image', (args, context) => this.imageGenerationClient.generateImage({...}, context))`
- 函数全名遵循现有约定：`image_generation__text_to_image`

### 3.4 模块注入

**文件**：`apps/backend/src/modules/plugins/plugin.module.ts`

在 `providers` 和 `exports` 都加入 `ImageGenerationClient`（参照 `ImageUnderstandingClient`，它同时出现在两处；`RuntimeAttachmentService` 也会用到，导出是必要的）。

### 3.5 配置注入

**文件**：`apps/backend/src/config/configuration.ts`

```ts
imageGeneration: {
  apiKey: process.env.IMAGE_GENERATION_API_KEY ?? process.env.EMBEDDING_API_KEY, // 复用同一个 SiliconFlow key
  baseUrl: process.env.IMAGE_GENERATION_BASE_URL ?? 'https://api.siliconflow.cn/v1',
  model: process.env.IMAGE_GENERATION_MODEL ?? 'Kwai-Kolors/Kolors', // 免费
  timeoutMs: Number(process.env.IMAGE_GENERATION_TIMEOUT_MS ?? 60000),
  imageSize: process.env.IMAGE_GENERATION_SIZE ?? '1024x1024',
  steps: Number(process.env.IMAGE_GENERATION_STEPS ?? 20),
},
```

**文件**：`apps/backend/src/config/env.validation.ts`

按现有 `IMAGE_UNDERSTANDING_*` 的风格补一组可选环境变量 + 默认值校验。

**文件**：`apps/backend/.env`（本地，不提交）补：
```
IMAGE_GENERATION_MODEL=Kwai-Kolors/Kolors
```
> key 直接复用现有 `EMBEDDING_API_KEY`（同一 SiliconFlow 账号，已充值），无需重复配置。

---

## 4. 图片落库策略（关键决策点 1）

| 方案 | 做法 | 优 | 劣 |
|---|---|---|---|
| a. 直接用外链 | 把硅基流动返回的 URL 回给前端 | 改动最小 | 外链是临时的，过期后图片全裂；前端跨域/防盗链风险 |
| b. 落地 FileAsset ✅ | 下载字节 → 存本地存储 → 返回 `/api/files/:id/content` | 稳定、走现有鉴权、可管理 | 多一步下载、占用本地磁盘 |

**推荐 b**。复用 `FileService` 的上传能力（参照 `image-understanding.client.ts` 里 `fileService.getContent` 的反向用法），Purpose 用 `OTHER` 或新增 `GENERATED_IMAGE`。

> 需确认：`FileService` 是否已有"从 Buffer 直接入库"的公开方法；若只有流式上传，需在 client 里用 `Readable.from(buffer)` 适配。这是实现时要核对的第一处。

---

## 5. 前端改动清单

### 5.1 工具调用卡片显示缩略图

**文件**：`apps/web/src/modules/agent-config/components/ToolCallCard.tsx`

现有 `ToolCallCard` 只把 `result` 以 JSON `<pre>` 展示。增加识别：当 `data.name` 含 `text_to_image` 且 `result.imageUrl` 存在时，在 JSON 上方渲染一张缩略图：

```tsx
{isImageResult && (
  <img src={result.imageUrl} alt="生成结果" className={styles.generatedImage} />
)}
```

配套 `DebugPanel.module.css`（该组件引用它）加 `.generatedImage` 样式：`max-width: 100%; border-radius: 8px;`。

### 5.2 （可选）对话正文里渲染图片

**文件**：`apps/web/src/modules/homepage/components/chat/MarkdownRenderer.tsx`

现状：`ReactMarkdown` 配了 `rehypeSanitize`，**未自定义 `img` 组件**。标准 Markdown 图片语法 `![](url)` 在 `rehype-sanitize` 默认白名单下可渲染 https 图片；但注意：

- 若走 §4 的 FileAsset 方案，`/api/files/:id/content` 是**相对路径**，rehype-sanitize 默认允许相对路径 img，但需实测。
- `data:` base64 图片默认**不**在 sanitize 白名单里——这也是推荐落地 FileAsset 的另一个理由。

若模型在最终回复里输出 `![生成图](/api/files/xxx/content)`，大概率能直接显示。**是否让模型主动输出图片标记见 §6 决策点 2**。

### 5.3 无需改动的部分

- `useAgentChat.ts`：`tool.call.*` 事件分支已通用处理，结果自动进 `ToolCallCard`，无需为生图加分支。
- 插件绑定 UI：新增内置插件会自动出现在插件市场列表（`ensureBuiltinPlugins` seed），Agent 配置页勾选即可，无需前端改动。

---

## 6. 待你拍板的决策点

| # | 决策点 | 选项 | 我的推荐 |
|---|---|---|---|
| 1 | 图片结果存储 | a. 直接显示临时外链 / b. 落地 FileAsset | **b**，稳定可控 |
| 2 | 图片呈现位置 | a. 只在工具卡片 / b. 工具卡片 + 模型回复里也输出图片 | **先 a**，跑通后再开 b（b 需要给主模型加一句 prompt 约束，且要多消耗一次 token） |
| 3 | 默认生图模型 | Kolors（免费）/ FLUX.1-schnell（快）/ Qwen-Image（质量高） | **Kolors**，免费先跑通；模型做成配置可切 |
| 4 | API key 来源 | 复用 `EMBEDDING_API_KEY` / 独立 `IMAGE_GENERATION_API_KEY` | **默认复用**，同时保留独立变量覆盖 |
| 5 | 是否需要图生图 | 本期做 / 后续 | **后续**，本期只做文生图 |

---

## 7. 实施步骤（按依赖顺序）

1. **配置层**：`configuration.ts` + `env.validation.ts` + 本地 `.env` 加生图配置
2. **客户端**：新建 `image-generation.client.ts`（含错误解析、超时、落库）
3. **注册**：`builtin-plugin-definitions.ts` 加定义 → `builtin-plugin.executor.ts` 注册 handler → `plugin.module.ts` 注入
4. **seed 到库**：触发 `ensureBuiltinPlugins`，让已有 workspace 出现新插件；验证 `PluginDefinition` / `PluginTool` 两行
5. **前端**：`ToolCallCard.tsx` + 样式加缩略图
6. **联调**：给"老陈"绑定图片生成插件，问"画一只猫"，看工具卡片是否出图
7. **tsc 校验**：前后端 `tsc --noEmit` 通过（按你的习惯，**不代为构建/重启服务**）

---

## 8. 测试验证清单

- [ ] 单测：`image-generation.client.spec.ts`——正常返回、顶层 `message` 错误解析、超时、非法 model 拦截
- [ ] 插件定义 seed：新 workspace 自动有"图片生成"插件；老 workspace 触发 seed 后出现
- [ ] 端到端：Agent 绑定插件 → 对话"画一只猫" → 工具卡片显示图片
- [ ] 欠费场景：key 失效时前端给出"请实名/充值"提示，不是裸露 402
- [ ] 落库：生成的图片在 `/api/files/:id/content` 可访问、鉴权正常
- [ ] 前端渲染：Markdown 里的图片语法能显示（若启用决策点 2b）

---

## 9. 风险与边界

- **合规**：生图内容需符合服务商内容政策；client 层可加简单 prompt 敏感词拦截（本期可不做，记为风险）。
- **成本**：Kolors 免费但有速率限制；收费模型按张计费，需在文档标注当前单价，避免误用刷爆余额。
- **磁盘**：生成的图片落本地存储，长期会增长；后续可加定期清理或对象存储（COS）适配——现有 `cos-storage.service.ts` 已预留。
- **并发**：生图慢，可能占满 SSE 连接；超时设 60s 并在前端展示"生成中"状态。

---

## 10. 附：硅基流动生图 API 速查

```
POST https://api.siliconflow.cn/v1/images/generations
Authorization: Bearer <KEY>
Content-Type: application/json

{
  "model": "Kwai-Kolors/Kolors",
  "prompt": "一只赛博朋克风格的猫，霓虹灯，电影质感",
  "negative_prompt": "低清, 水印, 文字",
  "image_size": "1024x1024",
  "num_inference_steps": 20,
  "seed": 123456
}

响应：{ "images": [{ "url": "https://...临时链接..." }] }  // 或 data[].b64_json
可用模型：Kwai-Kolors/Kolors（免费）、black-forest-labs/FLUX.1-schnell、
          Qwen/Qwen-Image、Tongyi-MAI/Z-Image-Turbo 等（以控制台 /v1/models 为准）
```

> 注：模型 ID 会变，实现时不要硬编码长列表，默认用环境变量 `IMAGE_GENERATION_MODEL` 单点配置，需要时查 `/v1/models` 确认。
