import { ConfigService } from '@nestjs/config';
import { BusinessException } from '../../../common/exceptions/business.exception';
import { ErrorCode } from '../../../common/constants/error-code';
import { ImageDescriberService } from './image-describer.service';

function makeConfig(values: Record<string, unknown>): ConfigService {
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}

describe('ImageDescriberService', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('未配置视觉模型 key 时抛出 AiConfigError', async () => {
    const service = new ImageDescriberService(makeConfig({}));
    try {
      await service.describeImage(Buffer.from('x'), 'png');
      fail('should throw');
    } catch (e) {
      expect((e as BusinessException).getErrorCode()).toBe(ErrorCode.AiConfigError);
      expect((e as Error).message).toContain('未配置视觉模型');
    }
  });

  it('不支持的图片扩展名抛出 KnowledgeFileTypeUnsupported', async () => {
    const service = new ImageDescriberService(
      makeConfig({ 'imageUnderstanding.apiKey': 'k' }),
    );
    try {
      await service.describeImage(Buffer.from('x'), 'bmp');
      fail('should throw');
    } catch (e) {
      expect((e as BusinessException).getErrorCode()).toBe(
        ErrorCode.KnowledgeFileTypeUnsupported,
      );
    }
  });

  it('调用视觉模型并返回描述文本', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: '一只橘猫趴在沙发上' } }],
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    const service = new ImageDescriberService(
      makeConfig({
        'imageUnderstanding.apiKey': 'k',
        'imageUnderstanding.baseUrl': 'https://example.com/v1/',
        'imageUnderstanding.model': 'vision-model',
      }),
    );

    const text = await service.describeImage(Buffer.from('img'), 'png');
    expect(text).toBe('一只橘猫趴在沙发上');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://example.com/v1/chat/completions');
    const body = JSON.parse((init as { body: string }).body);
    expect(body.model).toBe('vision-model');
    expect(JSON.stringify(body.messages)).toContain('data:image/png;base64,');
  });

  it('模型返回非 200 时抛出 BusinessError', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ message: 'server error' }),
    }) as unknown as typeof fetch;
    const service = new ImageDescriberService(
      makeConfig({ 'imageUnderstanding.apiKey': 'k' }),
    );
    try {
      await service.describeImage(Buffer.from('img'), 'jpg');
      fail('should throw');
    } catch (e) {
      expect((e as BusinessException).getErrorCode()).toBe(ErrorCode.BusinessError);
      expect((e as Error).message).toContain('server error');
    }
  });

  it('兼容数组形式的 message.content', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: [{ type: 'text', text: '第一段' }, { type: 'text', text: '第二段' }],
            },
          },
        ],
      }),
    }) as unknown as typeof fetch;
    const service = new ImageDescriberService(
      makeConfig({ 'imageUnderstanding.apiKey': 'k' }),
    );
    const text = await service.describeImage(Buffer.from('img'), 'png');
    expect(text).toBe('第一段\n第二段');
  });
});
