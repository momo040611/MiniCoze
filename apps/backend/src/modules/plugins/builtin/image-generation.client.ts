import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FilePurpose, FileStatus, FileVisibility } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { ErrorCode } from '../../../common/constants/error-code';
import { BusinessException } from '../../../common/exceptions/business.exception';
import { PrismaService } from '../../../database/prisma.service';
import type { RuntimeContext } from '../../../shared/types/runtime';
import { FileService } from '../../file/file.service';
import { FILE_STORAGE } from '../../file/storage/storage.interface';
import type { StorageService } from '../../file/storage/storage.interface';

interface ImageGenerationRuntimeConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  imageSize: string;
  steps: number;
  modelWhitelist: string[];
}

export interface TextToImageArgs {
  prompt?: string;
  negativePrompt?: string;
  imageSize?: string;
  steps?: number;
  seed?: number;
  model?: string;
  /** 图生图参考图 URL（http/https）；提供后走图生图，模型据此保留角色/物体外观。 */
  image?: string;
  /** 照片知识库命中的本地图片 FileAsset ID，优先于外部 URL。 */
  imageFileId?: string;
}

interface SiliconFlowImageResponse {
  images?: Array<{ url?: string; b64_json?: string }>;
  data?: Array<{ url?: string; b64_json?: string }>;
  // 硅基流动把错误放在顶层 message / code，而非标准 error 对象。
  error?: { message?: string; code?: string | number };
  message?: string;
  code?: string | number;
}

const IMAGE_SIZES = new Set(['1024x1024', '1024x1792', '1792x1024']);

// SiliconFlow 文档明确：Qwen-Image-Edit 系列不支持 image_size 字段，传了会返回 400。
// 图生图靠参考图本身决定尺寸，故对这些模型省略该字段。
const MODELS_WITHOUT_IMAGE_SIZE = new Set([
  'Qwen/Qwen-Image-Edit-2509',
  'Qwen/Qwen-Image-Edit',
]);

/**
 * 文生图客户端：调用 SiliconFlow /images/generations，落地为平台自己的 FileAsset。
 *
 * 设计要点（对齐生图方案）：
 * - 不把服务商临时外链直接暴露给前端：下载图片字节存本地存储，返回稳定的
 *   /api/files/:id/content。FileAsset 设为 PUBLIC，因为 <img> 标签无法携带 JWT。
 * - 错误解析兼容顶层 message/code（硅基流动风格），欠费/未实名给出可操作提示。
 * - model 只能取配置白名单内的值，防止模型名注入。
 */
@Injectable()
export class ImageGenerationClient {
  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly fileService: FileService,
    @Inject(FILE_STORAGE)
    private readonly storageService: StorageService,
  ) {}

  async generateTextToImage(
    args: TextToImageArgs,
    context?: RuntimeContext,
  ): Promise<Record<string, unknown>> {
    const config = this.getRuntimeConfig();
    const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
    if (!prompt) {
      throw new BusinessException(
        '请提供画面描述（prompt）',
        ErrorCode.BadRequest,
        HttpStatus.BAD_REQUEST,
      );
    }

    const model = this.resolveModel(args.model, config);
    const imageSize = this.resolveImageSize(args.imageSize, config);
    const steps = this.resolveSteps(args.steps, config);

    // 参考图 5 级优先级：imageFileId > 内部URL > context 兜底 > 外部URL缓存 > 透传外链。
    const reference = await this.resolveReferencePayload(args, context);
    const referenceImage = reference.payload;
    const referenceSource = reference.source;

    // 按模型能力组装请求体：
    // - Qwen-Image-Edit 系列不支持 image_size，传了会 400；官方推荐 50 步 + cfg。
    // - guidance_scale 仅 Kolors 支持，其它模型不下发，避免无效参数。
    const isImageEditModel = MODELS_WITHOUT_IMAGE_SIZE.has(model);
    const isKolorsModel = model.startsWith('Kwai-Kolors/');

    const endpoint = `${config.baseUrl.replace(/\/$/, '')}/images/generations`;
    const response = await this.fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model,
          prompt,
          negative_prompt:
            typeof args.negativePrompt === 'string' && args.negativePrompt.trim()
              ? args.negativePrompt.trim()
              : undefined,
          // Qwen-Image-Edit 不支持 image_size；guidance_scale 仅 Kolors 支持；
          // Qwen 系列用 cfg（官方推荐 4.0）。JSON.stringify 会忽略 undefined。
          ...(isImageEditModel ? {} : { image_size: imageSize }),
          ...(isKolorsModel ? { guidance_scale: 7.5 } : {}),
          ...(isImageEditModel ? { cfg: 4 } : {}),
          num_inference_steps: steps,
          seed: Number.isFinite(args.seed) ? args.seed : undefined,
          // 图生图：参考图载荷。命中缓存时是 base64 data URL（不依赖服务商回源）；
          // 未命中时回退透传原始 URL。
          image: referenceImage,
          n: 1,
        }),
      },
      config.timeoutMs,
    );

    const data = (await response.json()) as SiliconFlowImageResponse;
    if (!response.ok) {
      throw new BusinessException(
        this.describeApiError(data, response.status),
        ErrorCode.BusinessError,
        HttpStatus.BAD_GATEWAY,
      );
    }

    const image = data.images?.[0] ?? data.data?.[0];
    if (!image || (!image.url && !image.b64_json)) {
      throw new BusinessException(
        '生图服务未返回图片，请稍后重试或更换提示词',
        ErrorCode.BusinessError,
        HttpStatus.BAD_GATEWAY,
      );
    }

    const { buffer, mimeType } = await this.resolveImageBytes(
      image.url,
      image.b64_json,
      config,
    );
    const file = await this.persistImage({
      buffer,
      mimeType,
      prompt,
      model,
      context,
    });

    // 回写本次运行的生成图片，供最终 assistant 消息落库后返回查看时回显。
    // 与 knowledgeImageRefs 同理：工具执行阶段写 context，落库阶段统一读取。
    if (context) {
      const generatedImage = {
        fileId: file.id,
        url: file.url,
        prompt,
        model,
      };
      context.generatedImages = [...(context.generatedImages ?? []), generatedImage];
    }

    return {
      imageUrl: file.url,
      fileId: file.id,
      model,
      prompt,
      imageSize,
      steps,
      seed: Number.isFinite(args.seed) ? args.seed : null,
      // 返回参考图来源标签而不是 base64 载荷，避免超长字符串进入工具结果。
      referenceImage: referenceSource ?? null,
    };
  }

  private getRuntimeConfig(): ImageGenerationRuntimeConfig {
    const apiKey =
      this.configService.get<string>('imageGeneration.apiKey')?.trim() ?? '';
    const baseUrl =
      this.configService.get<string>('imageGeneration.baseUrl')?.trim() ??
      'https://api.siliconflow.cn/v1';
    const model =
      this.configService.get<string>('imageGeneration.model')?.trim() ??
      'Qwen/Qwen-Image-Edit-2509';
    const timeoutMs =
      this.configService.get<number>('imageGeneration.timeoutMs') ?? 60000;
    const imageSize =
      this.configService.get<string>('imageGeneration.imageSize')?.trim() ??
      '1024x1024';
    const steps = this.configService.get<number>('imageGeneration.steps') ?? 20;
    const modelWhitelist =
      this.configService.get<string[]>('imageGeneration.modelWhitelist') ?? [];

    if (!apiKey) {
      throw new BusinessException(
        '生图 API Key 未配置：请配置 IMAGE_GENERATION_API_KEY 或 EMBEDDING_API_KEY',
        ErrorCode.BusinessError,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    return {
      apiKey,
      baseUrl,
      model,
      timeoutMs,
      imageSize,
      steps,
      modelWhitelist:
        modelWhitelist.length > 0
          ? modelWhitelist
          : ['Qwen/Qwen-Image-Edit-2509'],
    };
  }

  private resolveModel(
    requested: string | undefined,
    config: ImageGenerationRuntimeConfig,
  ): string {
    // 配置默认模型即使不在白名单也允许（避免运维漏配白名单导致整体不可用）。
    if (!requested || !requested.trim()) {
      return config.model;
    }
    const candidate = requested.trim();
    if (candidate !== config.model && !config.modelWhitelist.includes(candidate)) {
      throw new BusinessException(
        `生图模型 ${candidate} 不在允许列表内`,
        ErrorCode.BadRequest,
        HttpStatus.BAD_REQUEST,
      );
    }
    return candidate;
  }

  private resolveImageSize(
    requested: string | undefined,
    config: ImageGenerationRuntimeConfig,
  ): string {
    if (requested && IMAGE_SIZES.has(requested)) {
      return requested;
    }
    return IMAGE_SIZES.has(config.imageSize) ? config.imageSize : '1024x1024';
  }

  private resolveSteps(
    requested: number | undefined,
    config: ImageGenerationRuntimeConfig,
  ): number {
    const value = Number.isFinite(requested) ? (requested as number) : config.steps;
    return Math.min(Math.max(Math.round(value), 1), 50);
  }

  /**
   * 参考图载荷解析，按优先级：
   * 1. 显式 imageFileId（照片知识库命中的本地文件）
   * 2. image 是平台内部文件地址 /api/files/:fileId/content
   * 3. 未传参考图但 context.knowledgeImageRefs 有值 → 取最高分
   * 4. image 是外部 URL → 查 ImageReferenceCache 命中则转 base64
   * 5. 外部 URL 未命中 → 透传原 URL（旧链路兜底）
   *
   * 返回 payload（真正发给服务商的 image 值）与 source（可排查的来源标签）。
   */
  private async resolveReferencePayload(
    args: TextToImageArgs,
    context?: RuntimeContext,
  ): Promise<{ payload: string | undefined; source: string | null }> {
    // 1. 显式 imageFileId（规范化：模型偶发会把注入列表里的 "imageFileId=..." 整段复制过来）
    const rawFileId = this.normalizeImageFileId(args.imageFileId);
    if (rawFileId) {
      const dataUrl = await this.readLocalImageAsDataUrl(rawFileId, context);
      return { payload: dataUrl, source: `file:${rawFileId}` };
    }

    const rawImage = typeof args.image === 'string' ? args.image.trim() : '';

    // 2. 内部文件 URL
    const internalFileId = this.extractInternalFileId(rawImage);
    if (internalFileId) {
      const dataUrl = await this.readLocalImageAsDataUrl(internalFileId, context);
      return { payload: dataUrl, source: `file:${internalFileId}` };
    }

    // 3. context 兜底：模型没传参考图但照片知识库命中了图片
    if (!rawImage && context?.knowledgeImageRefs?.length) {
      const best = context.knowledgeImageRefs[0];
      try {
        const dataUrl = await this.readLocalImageAsDataUrl(best.fileId, context);
        return { payload: dataUrl, source: `kb:${best.fileId}` };
      } catch {
        // 兜底图读取失败不阻断生图，继续走后续分支。
      }
    }

    // 4/5. 外部 URL：校验 → 缓存命中转 base64 → 否则透传。
    if (!rawImage) return { payload: undefined, source: null };
    const externalUrl = this.validateExternalImageUrl(rawImage);
    const cached = await this.readCachedImageAsDataUrl(externalUrl);
    return {
      payload: cached ?? externalUrl,
      source: cached ? `cache:${externalUrl}` : `url:${externalUrl}`,
    };
  }

  /** 校验外部参考图 URL，仅放行 http/https。 */
  private validateExternalImageUrl(requested: string): string {
    try {
      const parsed = new URL(requested);
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('仅支持 http/https 图片地址');
      }
      return requested;
    } catch (error) {
      throw new BusinessException(
        `参考图地址不合法: ${error instanceof Error ? error.message : '无法解析 URL'}`,
        ErrorCode.BadRequest,
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  /**
   * 从平台内部文件地址中提取 fileId，非内部地址返回 undefined。
   * 前缀取自配置（FILE_PUBLIC_BASE_URL），避免写死 /api/files；
   * 同时兼容绝对 URL（如部署后带域名）与相对路径。
   */
  private extractInternalFileId(value: string): string | undefined {
    if (!value) return undefined;
    const baseUrl =
      this.configService.get<string>('file.publicBaseUrl')?.trim() ?? '/api/files';
    let pathname: string;
    try {
      pathname = new URL(value, 'http://internal.local').pathname;
    } catch {
      return undefined;
    }
    const basePath = new URL(baseUrl, 'http://internal.local').pathname.replace(
      /\/$/,
      '',
    );
    const prefix = `${basePath}/`;
    if (!pathname.startsWith(prefix)) return undefined;
    // 剩余形如 <fileId>/content，允许结尾斜杠。
    const match = pathname.slice(prefix.length).match(/^([^/]+)\/content\/?$/);
    return match?.[1];
  }

  /**
   * 规范化模型传入的 imageFileId：模型偶尔会把知识注入列表里的整段 token
   * 复制过来（如 "imageFileId=cmx..."），这里剥掉前缀/引号并只取第一个 token。
   */
  private normalizeImageFileId(requested: string | undefined): string | undefined {
    if (typeof requested !== 'string') return undefined;
    let value = requested.trim().replace(/^["'`]+|["'`]+$/g, '').trim();
    value = value.replace(/^imageFileId\s*[=:]\s*/i, '').trim();
    value = value.split(/\s+/)[0] ?? '';
    return value || undefined;
  }

  /**
   * 读取本地 FileAsset 图片并转 base64 data URL。
   * 校验：状态 READY、MIME 为 image/*、归属当前 workspace 或当前用户，防越权。
   */
  private async readLocalImageAsDataUrl(
    fileId: string,
    context?: RuntimeContext,
  ): Promise<string> {
    const file = await this.prisma.fileAsset.findFirst({
      where: { id: fileId, status: FileStatus.READY },
    });
    if (!file) {
      throw new BusinessException(
        '参考图文件不存在或无权访问',
        ErrorCode.BadRequest,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!file.mimeType.startsWith('image/')) {
      throw new BusinessException(
        '参考图文件不是图片类型',
        ErrorCode.BadRequest,
        HttpStatus.BAD_REQUEST,
      );
    }
    const currentWorkspaceId = context?.agentConfig?.workspaceId;
    const currentUserId = context?.userId;
    const ownedByWorkspace =
      currentWorkspaceId && file.workspaceId === currentWorkspaceId;
    const ownedByUser = currentUserId && file.ownerId === currentUserId;
    if (!ownedByWorkspace && !ownedByUser) {
      throw new BusinessException(
        '参考图文件不存在或无权访问',
        ErrorCode.BadRequest,
        HttpStatus.BAD_REQUEST,
      );
    }

    const buffer = await this.fileService.getFileBufferForInternal(fileId);
    return `data:${file.mimeType};base64,${buffer.toString('base64')}`;
  }

  /** 外部 URL 命中 ImageReferenceCache 时转 base64，否则返回 undefined。 */
  private async readCachedImageAsDataUrl(
    url: string,
  ): Promise<string | undefined> {
    try {
      const cached = await this.prisma.imageReferenceCache.findUnique({
        where: { url },
      });
      if (cached && cached.data && cached.data.length > 0) {
        const base64 = Buffer.from(cached.data).toString('base64');
        return `data:${cached.mimeType || 'image/png'};base64,${base64}`;
      }
    } catch {
      // 缓存表不可用时回退透传原始 URL，不阻塞生图。
    }
    return undefined;
  }

  private async resolveImageBytes(
    url: string | undefined,
    b64Json: string | undefined,
    config: ImageGenerationRuntimeConfig,
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    if (b64Json) {
      const buffer = Buffer.from(b64Json, 'base64');
      return { buffer, mimeType: this.detectMimeType(buffer) ?? 'image/png' };
    }

    if (!url) {
      throw new BusinessException(
        '生图服务未返回可用图片地址',
        ErrorCode.BusinessError,
        HttpStatus.BAD_GATEWAY,
      );
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        throw new Error('仅支持 http/https 协议');
      }
    } catch (error) {
      throw new BusinessException(
        `生图结果地址不合法: ${error instanceof Error ? error.message : '无法解析 URL'}`,
        ErrorCode.BusinessError,
        HttpStatus.BAD_GATEWAY,
      );
    }

    const response = await this.fetchWithTimeout(
      parsedUrl.toString(),
      {
        method: 'GET',
        headers: {
          Accept: 'image/*',
          'User-Agent': 'MiniCozeBot/1.0 (+https://localhost)',
        },
      },
      config.timeoutMs,
    );

    if (!response.ok) {
      throw new BusinessException(
        `生成图片下载失败，状态码 ${response.status}`,
        ErrorCode.BusinessError,
        HttpStatus.BAD_GATEWAY,
      );
    }

    const headerMime = response.headers.get('content-type') ?? '';
    const buffer = Buffer.from(await response.arrayBuffer());
    const mimeType = headerMime.startsWith('image/')
      ? headerMime.split(';')[0]
      : this.detectMimeType(buffer) ?? 'image/png';

    return { buffer, mimeType };
  }

  private async persistImage(input: {
    buffer: Buffer;
    mimeType: string;
    prompt: string;
    model: string;
    context?: RuntimeContext;
  }): Promise<{ id: string; url: string }> {
    const { buffer, mimeType, context } = input;
    const extension = this.extensionFromMime(mimeType);
    const now = new Date();
    const storageKey = `generated-image/${now.getFullYear()}/${String(
      now.getMonth() + 1,
    ).padStart(2, '0')}/${randomUUID()}${extension}`;
    const checksum = createHash('sha256').update(buffer).digest('hex');

    const created = await this.prisma.fileAsset.create({
      data: {
        ownerId: context?.userId ?? 'runtime-system',
        workspaceId: context?.agentConfig?.workspaceId ?? null,
        purpose: FilePurpose.TEMP_UPLOAD,
        // <img> 标签无法携带 JWT，故生成的图片设为 PUBLIC，保证工具卡片能直接显示。
        visibility: FileVisibility.PUBLIC,
        status: FileStatus.READY,
        originalName: `generated-${randomUUID().slice(0, 8)}${extension}`,
        storageKey,
        mimeType,
        extension,
        size: buffer.length,
        checksum,
        url: null,
      },
    });

    const publicBaseUrl =
      this.configService.get<string>('file.publicBaseUrl') ?? '/api/files';
    const url = `${publicBaseUrl.replace(/\/$/, '')}/${created.id}/content`;

    try {
      await this.storageService.save({ buffer, storageKey });
      const updated = await this.prisma.fileAsset.update({
        where: { id: created.id },
        data: { url },
      });
      return { id: updated.id, url: updated.url ?? url };
    } catch (error) {
      await this.storageService.remove(storageKey).catch(() => undefined);
      await this.prisma.fileAsset
        .update({
          where: { id: created.id },
          data: { status: FileStatus.DELETED, deletedAt: new Date() },
        })
        .catch(() => undefined);
      const message = error instanceof Error ? error.message : '未知错误';
      throw new BusinessException(
        `生图结果保存失败: ${message}`,
        ErrorCode.BusinessError,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  private describeApiError(
    data: SiliconFlowImageResponse,
    status: number,
  ): string {
    const raw = data.message ?? data.error?.message ?? '';
    const code = data.code ?? data.error?.code;
    const detail = [code ? `code=${code}` : '', raw].filter(Boolean).join(' - ');
    const prefix =
      status === 402 || /insufficient|balance|余额|欠费/i.test(raw)
        ? '生图失败：SiliconFlow 账户余额不足或未实名，请先到 siliconflow.cn 控制台实名并充值。'
        : '生图失败：';
    return detail ? `${prefix}${detail}` : `${prefix}HTTP ${status}`;
  }

  private detectMimeType(buffer: Buffer): string | null {
    if (buffer.length < 4) return null;
    if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    ) {
      return 'image/png';
    }
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return 'image/jpeg';
    }
    if (
      buffer[0] === 0x52 &&
      buffer[1] === 0x49 &&
      buffer[2] === 0x46 &&
      buffer[3] === 0x46 &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    ) {
      return 'image/webp';
    }
    return null;
  }

  private extensionFromMime(mimeType: string): string {
    const map: Record<string, string> = {
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'image/webp': '.webp',
      'image/gif': '.gif',
    };
    return map[mimeType] ?? '.png';
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number,
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } catch (error) {
      const message = error instanceof Error ? error.message : '未知网络错误';
      const aborted = error instanceof Error && error.name === 'AbortError';
      throw new BusinessException(
        aborted
          ? `生图请求超时（${Math.round(timeoutMs / 1000)}s），请稍后重试`
          : `生图网络请求失败: ${message}`,
        ErrorCode.BusinessError,
        HttpStatus.BAD_GATEWAY,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
