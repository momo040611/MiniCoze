import {
  buildUpstreamMessage,
  deriveIsolatedConversationId,
  detectDependencyCycle,
  extractSubAgentIds,
  parseLongMemoryEnabled,
  parseMultiOrchestration,
  truncateUpstream,
} from './multi-agent.util';

describe('multi-agent.util', () => {
  describe('parseMultiOrchestration', () => {
    it('脏数据/null 安全回落到默认编排', () => {
      expect(parseMultiOrchestration(null).subAgents).toEqual([]);
      expect(parseMultiOrchestration('not-json').sessionScope).toBe('isolated');
      expect(parseMultiOrchestration('[]').onEmptyOutput).toBe('skip');
    });

    it('从 multi 内解析子 Agent、去重、order 连续', () => {
      const raw = JSON.stringify({
        multi: {
          subAgents: [
            { agentId: 'a' },
            { agentId: 'a' }, // 重复
            { agentId: 'b', alias: '研究员' },
            { agentId: '  ' }, // 空白
          ],
          sessionScope: 'shared',
          onEmptyOutput: 'fail',
          maxUpstreamChars: 500,
        },
      });
      const parsed = parseMultiOrchestration(raw);
      expect(parsed.subAgents).toEqual([
        { agentId: 'a', order: 0, alias: undefined },
        { agentId: 'b', order: 1, alias: '研究员' },
      ]);
      expect(parsed.sessionScope).toBe('shared');
      expect(parsed.onEmptyOutput).toBe('fail');
      expect(parsed.maxUpstreamChars).toBe(500);
    });

    it('兼容顶层字段并夹紧 maxUpstreamChars 上限', () => {
      const parsed = parseMultiOrchestration(
        JSON.stringify({ sessionScope: 'shared', maxUpstreamChars: 999999 }),
      );
      expect(parsed.sessionScope).toBe('shared');
      expect(parsed.maxUpstreamChars).toBe(20000);
    });
  });

  describe('extractSubAgentIds', () => {
    it('提取有序 agentId 列表', () => {
      expect(
        extractSubAgentIds(
          JSON.stringify({ multi: { subAgents: [{ agentId: 'x' }, { agentId: 'y' }] } }),
        ),
      ).toEqual(['x', 'y']);
    });
  });

  describe('detectDependencyCycle', () => {
    it('无环返回 null', () => {
      const graph = new Map([['A', ['B']], ['B', ['C']], ['C', []]]);
      expect(detectDependencyCycle('A', graph)).toBeNull();
    });

    it('检测多节点环并返回路径', () => {
      const graph = new Map([['A', ['B']], ['B', ['C']], ['C', ['A']]]);
      const cycle = detectDependencyCycle('A', graph);
      expect(cycle).toEqual(['A', 'B', 'C', 'A']);
    });

    it('检测自引用', () => {
      const graph = new Map([['A', ['A']]]);
      expect(detectDependencyCycle('A', graph)).toEqual(['A', 'A']);
    });
  });

  describe('truncateUpstream', () => {
    it('未超限原样返回', () => {
      expect(truncateUpstream('hello', 10)).toEqual({ content: 'hello', truncated: false });
    });
    it('超限时截断并标记', () => {
      const r = truncateUpstream('abcdefghij', 5);
      expect(r.truncated).toBe(true);
      expect(r.content).toContain('abcde');
      expect(r.content).toContain('内容已截断');
    });
  });

  describe('buildUpstreamMessage', () => {
    it('无上游时只有原始问题', () => {
      const messages = buildUpstreamMessage('Q', []);
      expect(messages).toEqual([{ role: 'user', content: 'Q' }]);
    });

    it('多上游按 order 升序拼接，格式统一', () => {
      const messages = buildUpstreamMessage('原始问题', [
        { agentId: 'b', order: 1, content: '来自B', truncated: false },
        { agentId: 'a', alias: '第一步', order: 0, content: '来自A', truncated: true },
      ]);
      expect(messages[0].role).toBe('system');
      expect(messages[1].role).toBe('user');
      const content = messages[1].content as string;
      expect(content.indexOf('第一步')).toBeLessThan(content.indexOf('来自B'));
      expect(content).toContain('内容已截断');
      expect(content).toContain('【用户原始问题】\n原始问题');
    });
  });

  describe('deriveIsolatedConversationId', () => {
    it('派生稳定隔离 id', () => {
      expect(deriveIsolatedConversationId('conv-1', 'agent-2')).toBe('conv-1::sub::agent-2');
    });
  });

  describe('parseLongMemoryEnabled', () => {
    it('未配置时默认 false', () => {
      expect(parseLongMemoryEnabled(null)).toBe(false);
      expect(parseLongMemoryEnabled('')).toBe(false);
      expect(parseLongMemoryEnabled('not-json', 'single')).toBe(false);
      expect(parseLongMemoryEnabled(JSON.stringify({ planner: {} }), 'single')).toBe(false);
    });

    it('multi 模式优先读取 multi.longMemoryEnabled', () => {
      const raw = JSON.stringify({
        multi: { longMemoryEnabled: false },
        planner: { longMemoryEnabled: true },
      });
      expect(parseLongMemoryEnabled(raw, 'multi')).toBe(false);
      expect(parseLongMemoryEnabled(raw, 'single')).toBe(true);
    });

    it('planner 缺省时回落到 multi 与顶层字段', () => {
      expect(
        parseLongMemoryEnabled(JSON.stringify({ multi: { longMemoryEnabled: true } }), 'single'),
      ).toBe(true);
      expect(parseLongMemoryEnabled(JSON.stringify({ longMemoryEnabled: true }), 'chat')).toBe(true);
      expect(parseLongMemoryEnabled(JSON.stringify({ longMemoryEnabled: 'yes' }), 'chat')).toBe(false);
    });
  });
});
