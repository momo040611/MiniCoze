import { KnowledgeBaseType } from '@prisma/client';
import { KnowledgeSearchToolService } from './knowledge-search-tool.service';
import { KNOWLEDGE_SEARCH_TOOL_NAME } from '../../knowledge/retrieval/knowledge-search-tool.util';
import type { RuntimeContext } from '../../../shared/types/runtime';

/**
 * 聚焦 runtime 原生知识库检索工具的通用性：
 * - 只认保留工具名，不误吞插件/工作流工具
 * - 查询必须非空、显式 KB 必须已绑定（越权拒绝）
 * - 检索结果跨 KB 去重、图片 fileId 回写 context 供生图兜底
 */
describe('KnowledgeSearchToolService', () => {
  const retrieval = { search: jest.fn() };
  let service: KnowledgeSearchToolService;

  const bindings = [
    {
      bindingId: 'b1',
      knowledgeBaseId: 'kb-text',
      knowledgeBaseName: '图鉴',
      enabled: true,
      config: null,
    },
    {
      bindingId: 'b2',
      knowledgeBaseId: 'kb-photo',
      knowledgeBaseName: '头像库',
      enabled: true,
      config: null,
    },
    {
      bindingId: 'b3',
      knowledgeBaseId: 'kb-disabled',
      knowledgeBaseName: '停用库',
      enabled: false,
      config: null,
    },
  ];

  function makeContext(): RuntimeContext {
    return {
      runId: 'run-1',
      conversationId: 'conv-1',
      agentId: 'agent-1',
      userId: 'user-1',
      status: 'in_progress',
      input: { role: 'user', content: '奶妈' },
      history: [],
      agentConfig: {
        id: 'agent-1',
        workspaceId: 'ws-1',
        name: 'test',
        systemPrompt: '',
        model: 'm',
        temperature: 0,
        maxTokens: 100,
        contextLimit: 10,
        tools: [],
        knowledgeBindings: bindings,
      },
    };
  }

  function makeToolCall(name: string, args: Record<string, unknown>) {
    return {
      id: 'call-1',
      type: 'function' as const,
      function: { name, arguments: JSON.stringify(args) },
    };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    service = new KnowledgeSearchToolService(retrieval as never);
  });

  it('只识别保留工具名，不误吞插件与工作流工具', () => {
    expect(service.supports(KNOWLEDGE_SEARCH_TOOL_NAME)).toBe(true);
    expect(service.supports('knowledge_search_extra')).toBe(false);
    expect(service.supports('image_generation__text_to_image')).toBe(false);
    expect(service.supports('__workflow__v1')).toBe(false);
  });

  it('query 为空时拒绝检索', async () => {
    await expect(
      service.execute({
        toolCall: makeToolCall(KNOWLEDGE_SEARCH_TOOL_NAME, { query: '   ' }),
        context: makeContext(),
      }),
    ).rejects.toThrow('缺少 query');
    expect(retrieval.search).not.toHaveBeenCalled();
  });

  it('显式指定未绑定的知识库时拒绝（越权校验）', async () => {
    await expect(
      service.execute({
        toolCall: makeToolCall(KNOWLEDGE_SEARCH_TOOL_NAME, {
          query: '贤者',
          knowledgeBaseId: 'kb-disabled',
        }),
        context: makeContext(),
      }),
    ).rejects.toThrow('未绑定或未启用');
    expect(retrieval.search).not.toHaveBeenCalled();
  });

  it('显式指定知识库时同时接受 ID 与名称（LLM 常照描述填名称）', async () => {
    retrieval.search.mockResolvedValue([]);
    await service.execute({
      toolCall: makeToolCall(KNOWLEDGE_SEARCH_TOOL_NAME, {
        query: '贤者',
        knowledgeBaseId: '头像库',
      }),
      context: makeContext(),
    });
    expect(retrieval.search).toHaveBeenCalledTimes(1);
    expect(retrieval.search).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ knowledgeBaseIds: ['kb-photo'] }),
    );
  });

  it('按名称指定已停用的知识库同样拒绝', async () => {
    await expect(
      service.execute({
        toolCall: makeToolCall(KNOWLEDGE_SEARCH_TOOL_NAME, {
          query: '贤者',
          knowledgeBaseId: '停用库',
        }),
        context: makeContext(),
      }),
    ).rejects.toThrow('未绑定或未启用');
    expect(retrieval.search).not.toHaveBeenCalled();
  });

  it('检索多个已启用知识库，跨库去重并把图片 fileId 回写 context', async () => {
    retrieval.search.mockImplementation(
      (_userId: string, input: { knowledgeBaseIds: string[] }) => {
        if (input.knowledgeBaseIds[0] === 'kb-text') {
          return Promise.resolve([
            {
              chunkId: 'c1',
              knowledgeBaseId: 'kb-text',
              documentId: 'd1',
              documentName: '图鉴.md',
              index: 0,
              content: '贤者：治疗定位',
              score: 0.9,
              kbType: KnowledgeBaseType.TEXT,
            },
          ]);
        }
        return Promise.resolve([
          {
            chunkId: 'c2',
            knowledgeBaseId: 'kb-photo',
            documentId: 'd2',
            documentName: '贤者_Thorne.png',
            index: 0,
            content: '【图片文件】贤者_Thorne.png',
            score: 0.82,
            fileId: 'file-sage',
            kbType: KnowledgeBaseType.IMAGE,
          },
        ]);
      },
    );

    const context = makeContext();
    const result = await service.execute({
      toolCall: makeToolCall(KNOWLEDGE_SEARCH_TOOL_NAME, {
        query: '贤者 Sage',
      }),
      context,
    });

    // 只对两个 enabled 绑定检索，停用库不参与。
    expect(retrieval.search).toHaveBeenCalledTimes(2);
    const output = JSON.parse(result.output) as {
      retrievedCount: number;
      results: Array<{ imageFileId?: string }>;
    };
    expect(output.retrievedCount).toBe(2);
    expect(output.results.some((r) => r.imageFileId === 'file-sage')).toBe(true);
    // 图片引用回写，供生图工具兜底取用。
    expect(context.knowledgeImageRefs?.[0]).toMatchObject({
      fileId: 'file-sage',
      score: 0.82,
    });
  });

  it('检索失败的知识库不阻断其它知识库结果', async () => {
    retrieval.search.mockImplementation(
      (_userId: string, input: { knowledgeBaseIds: string[] }) =>
        input.knowledgeBaseIds[0] === 'kb-text'
          ? Promise.reject(new Error('embedding down'))
          : Promise.resolve([]),
    );
    const result = await service.execute({
      toolCall: makeToolCall(KNOWLEDGE_SEARCH_TOOL_NAME, { query: '任意' }),
      context: makeContext(),
    });
    expect(JSON.parse(result.output).retrievedCount).toBe(0);
  });
});
