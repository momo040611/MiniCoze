import { HttpStatus } from '@nestjs/common';
import { FileStatus } from '@prisma/client';
import { ImageGenerationClient } from './image-generation.client';

/**
 * 聚焦参考图解析的通用性测试：
 * - imageFileId / 内部文件 URL / context 兜底 均取本地 FileAsset 转 base64
 * - 外部 URL 命中缓存转 base64，未命中透传
 * - 越权 / 非图片文件被拒绝
 * 通过 spy 私有方法验证分支，避免对 SiliconFlow 发真实请求。
 */
describe('ImageGenerationClient - reference image resolution', () => {
  const configService = {
    get: jest.fn((key: string) =>
      key === 'imageGeneration.apiKey' ? 'test-key' : undefined,
    ),
  };
  const prisma = {
    imageReferenceCache: { findUnique: jest.fn() },
    fileAsset: { findFirst: jest.fn() },
  };
  const fileService = { getFileBufferForInternal: jest.fn() };
  const storageService = {};

  let client: ImageGenerationClient;

  beforeEach(() => {
    jest.clearAllMocks();
    client = new ImageGenerationClient(
      configService as never,
      prisma as never,
      fileService as never,
      storageService as never,
    );
  });

  const validContext: Record<string, unknown> = {
    agentConfig: { workspaceId: 'ws-1' },
    userId: 'user-1',
  };

  function mockLocalImage(overrides: Record<string, unknown> = {}) {
    prisma.fileAsset.findFirst.mockResolvedValue({
      id: 'file-1',
      workspaceId: 'ws-1',
      ownerId: 'user-1',
      mimeType: 'image/png',
      status: FileStatus.READY,
      ...overrides,
    });
    fileService.getFileBufferForInternal.mockResolvedValue(
      Buffer.from('fake-png'),
    );
  }

  it('imageFileId 优先：读取本地 FileAsset 转 base64，来源标记为 file:', async () => {
    mockLocalImage();
    const result = await (client as never as {
      resolveReferencePayload: (
        a: unknown,
        c: unknown,
      ) => Promise<{ payload?: string; source: string | null }>;
    }).resolveReferencePayload({ imageFileId: 'file-1' }, validContext);

    expect(result.payload).toBe(
      `data:image/png;base64,${Buffer.from('fake-png').toString('base64')}`,
    );
    expect(result.source).toBe('file:file-1');
    expect(fileService.getFileBufferForInternal).toHaveBeenCalledWith('file-1');
  });

  it('内部文件 URL 使用可配置的 publicBaseUrl 前缀提取 fileId', async () => {
    mockLocalImage();
    (configService.get as jest.Mock).mockImplementation((key: string) => {
      if (key === 'file.publicBaseUrl') return '/custom/files';
      if (key === 'imageGeneration.apiKey') return 'test-key';
      return undefined;
    });
    const result = await (client as never as {
      resolveReferencePayload: (
        a: unknown,
        c: unknown,
      ) => Promise<{ payload?: string; source: string | null }>;
    }).resolveReferencePayload(
      { image: '/custom/files/file-1/content' },
      validContext,
    );

    expect(result.source).toBe('file:file-1');
    expect(fileService.getFileBufferForInternal).toHaveBeenCalledWith('file-1');
  });

  it('context 兜底：未传参考图时取照片知识库最高分图片', async () => {
    mockLocalImage();
    const context = {
      ...validContext,
      knowledgeImageRefs: [
        { fileId: 'file-1', documentId: 'd1', documentName: 'x', score: 0.9 },
      ],
    } as never;
    const result = await (client as never as {
      resolveReferencePayload: (
        a: unknown,
        c: unknown,
      ) => Promise<{ payload?: string; source: string | null }>;
    }).resolveReferencePayload({}, context);

    expect(result.source).toBe('kb:file-1');
  });

  it('外部 URL 命中缓存转 base64，未命中透传原 URL', async () => {
    const url = 'https://example.com/avatar.png';
    prisma.imageReferenceCache.findUnique.mockResolvedValueOnce({
      data: Buffer.from('cached'),
      mimeType: 'image/png',
    });
    const hit = await (client as never as {
      resolveReferencePayload: (
        a: unknown,
        c: unknown,
      ) => Promise<{ payload?: string; source: string | null }>;
    }).resolveReferencePayload({ image: url }, validContext);
    expect(hit.payload).toBe(
      `data:image/png;base64,${Buffer.from('cached').toString('base64')}`,
    );

    prisma.imageReferenceCache.findUnique.mockResolvedValueOnce(null);
    const miss = await (client as never as {
      resolveReferencePayload: (
        a: unknown,
        c: unknown,
      ) => Promise<{ payload?: string; source: string | null }>;
    }).resolveReferencePayload({ image: url }, validContext);
    expect(miss.payload).toBe(url);
    expect(miss.source).toBe(`url:${url}`);
  });

  it('越权的 fileId（跨 workspace 且非本人）被拒绝', async () => {
    mockLocalImage({ workspaceId: 'other-ws', ownerId: 'other-user' });
    await expect(
      (client as never as {
        resolveReferencePayload: (a: unknown, c: unknown) => Promise<unknown>;
      }).resolveReferencePayload({ imageFileId: 'file-1' }, validContext),
    ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
  });

  it('非图片类型文件被拒绝', async () => {
    mockLocalImage({ mimeType: 'application/pdf' });
    await expect(
      (client as never as {
        resolveReferencePayload: (a: unknown, c: unknown) => Promise<unknown>;
      }).resolveReferencePayload({ imageFileId: 'file-1' }, validContext),
    ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
  });
});

/**
 * 生成成功后把图片回写 context.generatedImages，
 * 供最终 assistant 消息落库、返回查看历史时回显。
 */
describe('ImageGenerationClient - generatedImages 回写', () => {
  const configService = {
    get: jest.fn((key: string) =>
      key === 'imageGeneration.apiKey' ? 'test-key' : undefined,
    ),
  };
  const prisma = {
    imageReferenceCache: { findUnique: jest.fn() },
    fileAsset: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
  };
  const fileService = { getFileBufferForInternal: jest.fn() };
  const storageService = { save: jest.fn(), remove: jest.fn() };

  let client: ImageGenerationClient;

  beforeEach(() => {
    jest.clearAllMocks();
    client = new ImageGenerationClient(
      configService as never,
      prisma as never,
      fileService as never,
      storageService as never,
    );
  });

  it('生图成功后把 fileId/url 追加到 context.generatedImages', async () => {
    const priv = client as never as {
      resolveReferencePayload: () => Promise<{ payload?: string; source: null }>;
      fetchWithTimeout: () => Promise<Response>;
      resolveImageBytes: () => Promise<{ buffer: Buffer; mimeType: string }>;
      persistImage: () => Promise<{ id: string; url: string }>;
    };
    jest.spyOn(priv, 'resolveReferencePayload').mockResolvedValue({ source: null });
    jest.spyOn(priv, 'fetchWithTimeout').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ images: [{ url: 'https://sf.example/gen.png' }] }),
    } as Response);
    jest.spyOn(priv, 'resolveImageBytes').mockResolvedValue({
      buffer: Buffer.from('png'),
      mimeType: 'image/png',
    });
    jest.spyOn(priv, 'persistImage').mockResolvedValue({
      id: 'gen-file-1',
      url: '/api/files/gen-file-1/content',
    });

    const context = {
      userId: 'user-1',
      agentConfig: { workspaceId: 'ws-1' },
      generatedImages: [
        { fileId: 'prev', url: '/api/files/prev/content' },
      ],
    } as never;

    await client.generateTextToImage({ prompt: '一个像素小人' }, context);

    const captured = context as { generatedImages: Array<{ fileId: string; url: string; prompt?: string }> };

    expect(captured.generatedImages).toEqual([
      { fileId: 'prev', url: '/api/files/prev/content' },
      {
        fileId: 'gen-file-1',
        url: '/api/files/gen-file-1/content',
        prompt: '一个像素小人',
        model: expect.any(String),
      },
    ]);
  });
});
