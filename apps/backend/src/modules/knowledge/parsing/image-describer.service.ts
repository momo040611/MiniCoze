import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ErrorCode } from '../../../common/constants/error-code';
import { BusinessException } from '../../../common/exceptions/business.exception';

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

interface VisionRuntimeConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
}

interface VisionCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
  error?: { message?: string };
  message?: string;
}

const DESCRIPTION_PROMPT = [
  '你是知识库图片描述助手。',
  '请用中文详细描述这张图片，生成的描述会用于后续语义检索与问答，请尽量具体、可检索：',
  '1. 完整提取图片中出现的所有文字（OCR），保持原有顺序与层级；',
  '2. 若图片包含图表或表格，请写出标题、坐标轴、系列名称与关键数值；',
  '3. 描述图片主体、场景、布局、颜色等视觉信息；',
  '4. 最后补充 5-10 个便于检索的关键词。',
  '只输出描述正文，不要输出多余解释。',
].join('\n');

/**
 * 照片知识库的图片描述生成器：调用 OpenAI 兼容视觉接口把图片转为中文描述文本，
 * 后续复用文本切分 / embedding / 向量检索链路。
 */
@Injectable()
export class ImageDescriberService {
  private readonly logger = new Logger(ImageDescriberService.name);

  constructor(private readonly configService: ConfigService) {}

  async describeImage(buffer: Buffer, extension: string): Promise<string> {
    const ext = extension.toLowerCase();
    const mime = IMAGE_MIME_BY_EXT[ext];
    if (!mime) {
      throw new BusinessException(
        `照片知识库不支持 .${ext} 图片格式`,
        ErrorCode.KnowledgeFileTypeUnsupported,
        HttpStatus.BAD_REQUEST,
      );
    }

    const config = this.getRuntimeConfig();
    const endpoint = `${config.baseUrl.replace(/\/$/, '')}/chat/completions`;
    const dataUrl = `data:${mime};base64,${buffer.toString('base64')}`;

    let response: Response;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.model,
          temperature: 0.2,
          max_tokens: 1200,
          messages: [
            {
              role: 'system',
              content: '你是严谨的图片描述助手，输出需忠实于图片内容。',
            },
            {
              role: 'user',
              content: [
                { type: 'text', text: DESCRIPTION_PROMPT },
                { type: 'image_url', image_url: { url: dataUrl, detail: 'auto' } },
              ],
            },
          ],
        }),
        signal: controller.signal,
      });
    } catch (error) {
      const reason =
        error instanceof Error && error.name === 'AbortError'
          ? `请求超时（${config.timeoutMs}ms）`
          : error instanceof Error
            ? error.message
            : String(error);
      this.logger.warn(`图片描述请求失败: ${reason}`);
      throw new BusinessException(
        `图片描述生成失败：${reason}`,
        ErrorCode.BusinessError,
        HttpStatus.BAD_GATEWAY,
      );
    } finally {
      clearTimeout(timer);
    }

    let data: VisionCompletionResponse;
    try {
      data = (await response.json()) as VisionCompletionResponse;
    } catch {
      throw new BusinessException(
        `图片描述服务返回非 JSON 响应（状态码 ${response.status}）`,
        ErrorCode.BusinessError,
        HttpStatus.BAD_GATEWAY,
      );
    }

    if (!response.ok) {
      throw new BusinessException(
        data.error?.message ??
          data.message ??
          `图片描述请求失败，状态码 ${response.status}`,
        ErrorCode.BusinessError,
        HttpStatus.BAD_GATEWAY,
      );
    }

    const content = this.getMessageContent(data);
    if (!content.trim()) {
      throw new BusinessException(
        '图片描述结果为空',
        ErrorCode.BusinessError,
        HttpStatus.BAD_GATEWAY,
      );
    }
    return content.trim();
  }

  private getRuntimeConfig(): VisionRuntimeConfig {
    const imageKey =
      this.configService.get<string>('imageUnderstanding.apiKey') ??
      this.configService.get<string>('ai.openai.apiKey');
    const apiKey = (imageKey ?? '').trim();
    if (!apiKey) {
      throw new BusinessException(
        '未配置视觉模型（IMAGE_UNDERSTANDING_API_KEY 或 OPENAI_API_KEY），无法为照片知识库生成图片描述',
        ErrorCode.AiConfigError,
        HttpStatus.BAD_REQUEST,
      );
    }

    const baseUrl =
      this.configService.get<string>('imageUnderstanding.baseUrl') ??
      this.configService.get<string>('ai.openai.baseUrl') ??
      'https://api.openai.com/v1';
    const model =
      this.configService.get<string>('imageUnderstanding.model') ??
      'gpt-4o-mini';
    const timeoutMs =
      this.configService.get<number>('imageUnderstanding.timeoutMs') ?? 30000;
    return { apiKey, baseUrl, model, timeoutMs };
  }

  private getMessageContent(data: VisionCompletionResponse): string {
    const content = data.choices?.[0]?.message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .map((part) => (typeof part?.text === 'string' ? part.text : ''))
        .filter(Boolean)
        .join('\n');
    }
    return '';
  }
}
