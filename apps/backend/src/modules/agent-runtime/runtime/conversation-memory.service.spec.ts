import { ConversationMemoryService } from './conversation-memory.service';

function buildMessages(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    role: i % 2 === 0 ? 'USER' : 'ASSISTANT',
    content: `消息${i + 1}`,
  }));
}

describe('ConversationMemoryService', () => {
  let prisma: {
    message: { findMany: jest.Mock };
    conversation: { findUnique: jest.Mock; update: jest.Mock };
  };
  let aiGateway: { generate: jest.Mock };
  let service: ConversationMemoryService;

  beforeEach(() => {
    prisma = {
      message: { findMany: jest.fn() },
      conversation: {
        findUnique: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue(undefined),
      },
    };
    aiGateway = {
      generate: jest.fn().mockResolvedValue({ content: '历史摘要内容' }),
    };
    service = new ConversationMemoryService(
      prisma as never,
      aiGateway as never,
    );
  });

  it('longMemoryEnabled=false 时只按 contextLimit 截断最近消息，不读写摘要也不调 LLM', async () => {
    prisma.message.findMany.mockResolvedValue(buildMessages(5));

    const out = await service.buildMemory(
      { conversationId: 'conv1' } as never,
      2,
      false,
    );

    expect(out.recentMessages.map((m) => m.content)).toEqual(['消息4', '消息5']);
    expect(out.memoryMessage).toBeNull();
    expect(prisma.conversation.findUnique).not.toHaveBeenCalled();
    expect(prisma.conversation.update).not.toHaveBeenCalled();
    expect(aiGateway.generate).not.toHaveBeenCalled();
  });

  it('longMemoryEnabled=true 时生成增量摘要并注入 system 记忆消息', async () => {
    prisma.message.findMany.mockResolvedValue(buildMessages(4));

    const out = await service.buildMemory(
      { conversationId: 'conv1' } as never,
      2,
      true,
    );

    expect(out.recentMessages.map((m) => m.content)).toEqual(['消息3', '消息4']);
    expect(aiGateway.generate).toHaveBeenCalledTimes(1);
    expect(prisma.conversation.update).toHaveBeenCalledWith({
      where: { id: 'conv1' },
      data: { memorySummary: '历史摘要内容', memorySummaryCount: 2 },
    });
    expect(out.memoryMessage).not.toBeNull();
    expect(out.memoryMessage?.role).toBe('system');
    expect(out.memoryMessage?.content).toContain('历史摘要内容');
  });

  it('消息数未超过 contextLimit 时直接全量返回，不触发摘要', async () => {
    prisma.message.findMany.mockResolvedValue(buildMessages(2));

    const out = await service.buildMemory(
      { conversationId: 'conv1' } as never,
      5,
      true,
    );

    expect(out.recentMessages).toHaveLength(2);
    expect(out.memoryMessage).toBeNull();
    expect(aiGateway.generate).not.toHaveBeenCalled();
  });
});
