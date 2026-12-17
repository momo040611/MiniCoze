import { applyAgentVariables, parseOrchestrationVariables } from './agent-variables.util';

describe('agent-variables.util', () => {
  describe('applyAgentVariables', () => {
    it('替换 {{变量名}} 占位符为默认值', () => {
      const vars = [
        { name: 'name', type: 'text', defaultValue: '小明' },
        { name: 'lang', type: 'text', defaultValue: '中文' },
      ];
      expect(applyAgentVariables('你好 {{name}}，请用{{ lang }}回答', vars)).toBe(
        '你好 小明，请用中文回答',
      );
    });

    it('未引用的非空变量追加到【变量】附录', () => {
      const vars = [
        { name: 'city', type: 'text', defaultValue: '上海' },
        { name: 'empty', type: 'text', defaultValue: '' },
      ];
      const out = applyAgentVariables('你是助手', vars);
      expect(out).toContain('你是助手');
      expect(out).toContain('【变量】');
      expect(out).toContain('city: 上海');
      expect(out).not.toContain('empty');
    });

    it('没有变量或非法输入时原样返回', () => {
      expect(applyAgentVariables('原提示词', undefined)).toBe('原提示词');
      expect(applyAgentVariables('原提示词', [])).toBe('原提示词');
    });

    it('未定义变量对应的占位符保留原样', () => {
      const vars = [{ name: 'name', type: 'text', defaultValue: '小明' }];
      expect(applyAgentVariables('{{name}} / {{unknown}}', vars)).toBe('小明 / {{unknown}}');
    });

    it('空默认值变量替换为空串且不进入附录', () => {
      const vars = [{ name: 'name', type: 'text', defaultValue: '' }];
      const out = applyAgentVariables('你好 {{name}}', vars);
      expect(out).toBe('你好 ');
    });
  });

  describe('parseOrchestrationVariables', () => {
    it('兼容旧版 string[] 变量列表', () => {
      const raw = JSON.stringify({ planner: { variables: ['a', 'b'] } });
      expect(parseOrchestrationVariables(raw, 'single')).toEqual([
        { name: 'a', type: 'text', defaultValue: '' },
        { name: 'b', type: 'text', defaultValue: '' },
      ]);
    });

    it('解析对象数组并去重', () => {
      const raw = JSON.stringify({
        planner: {
          variables: [
            { name: 'age', type: 'number', defaultValue: 18 },
            { name: 'age', type: 'text', defaultValue: 'x' },
            { name: 'flag', type: 'boolean', defaultValue: false },
            { name: '' },
            'legacy',
          ],
        },
      });
      const vars = parseOrchestrationVariables(raw, 'chat');
      expect(vars.map((v) => v.name)).toEqual(['age', 'flag', 'legacy']);
      expect(vars[0]).toMatchObject({ type: 'number', defaultValue: '18' });
      expect(vars[1]).toMatchObject({ type: 'boolean', defaultValue: 'false' });
    });

    it('按模式读取不同编排段，脏数据安全返回空数组', () => {
      const raw = JSON.stringify({
        multi: { variables: [{ name: 'm', defaultValue: '1' }] },
        flow: { variables: [{ name: 'f', defaultValue: '2' }] },
      });
      expect(parseOrchestrationVariables(raw, 'multi').map((v) => v.name)).toEqual(['m', 'f']);
      expect(parseOrchestrationVariables(raw, 'single').map((v) => v.name)).toEqual(['f', 'm']);
      expect(parseOrchestrationVariables('not-json', 'single')).toEqual([]);
      expect(parseOrchestrationVariables(null, 'multi')).toEqual([]);
    });
  });
});
