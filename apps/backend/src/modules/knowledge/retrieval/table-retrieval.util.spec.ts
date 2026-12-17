import {
  buildTableRowContent,
  matchTableRows,
  tokenizeTableQuery,
} from './table-retrieval.util';

describe('table-retrieval.util', () => {
  describe('tokenizeTableQuery', () => {
    it('中文问题切分为双字词并去掉停用词', () => {
      const tokens = tokenizeTableQuery('请问苹果的价格是多少');
      expect(tokens).not.toContain('请问');
      expect(tokens).not.toContain('多少');
      expect(tokens).toContain('苹果');
      expect(tokens).toContain('价格');
    });

    it('英文与数字保留为字母数字词', () => {
      const tokens = tokenizeTableQuery('Apple 的价格是 10.5 吗');
      expect(tokens).toContain('apple');
      expect(tokens).toContain('10.5');
    });

    it('空字符串返回空数组', () => {
      expect(tokenizeTableQuery('   ')).toEqual([]);
    });
  });

  describe('buildTableRowContent', () => {
    it('生成包含表格名、行号与列值的文本并截断超长内容', () => {
      const content = buildTableRowContent(
        'Sheet1',
        ['product', 'price'],
        ['Apple', '10'],
        0,
      );
      expect(content).toContain('【表格：Sheet1】第 1 行');
      expect(content).toContain('product：Apple');
      expect(content).toContain('price：10');

      const long = buildTableRowContent(
        'Sheet1',
        ['text'],
        ['x'.repeat(3000)],
        1,
      );
      expect(long.endsWith('…')).toBe(true);
      expect(long.length).toBeLessThanOrEqual(1501);
    });
  });

  describe('matchTableRows', () => {
    const tables = [
      {
        id: 't1',
        knowledgeBaseId: 'kb1',
        documentId: 'd1',
        worksheet: 'Sheet1',
        headers: ['product', 'price'],
        rows: [
          ['Apple', '10'],
          ['Banana', '20'],
        ],
        document: { name: 'sales.xlsx' },
      },
    ];

    it('按列命中返回行匹配并映射到检索 chunk 结构', () => {
      const out = matchTableRows('Apple 价格是多少', tables, {
        knowledgeBaseId: 'kb1',
        minScore: 0.3,
      });
      expect(out).toHaveLength(1);
      expect(out[0].chunkId).toBe('table-row:t1:0');
      expect(out[0].documentId).toBe('d1');
      expect(out[0].documentName).toBe('sales.xlsx');
      expect(out[0].content).toContain('product：Apple');
      expect(out[0].content).toContain('price：10');
      expect(out[0].score).toBeGreaterThan(0);
    });

    it('无命中词时不返回结果', () => {
      expect(
        matchTableRows('完全无关的问题', tables, {
          knowledgeBaseId: 'kb1',
          minScore: 0.3,
        }),
      ).toEqual([]);
    });

    it('低于 minScore 的匹配被过滤', () => {
      expect(
        matchTableRows('Apple 价格是多少', tables, {
          knowledgeBaseId: 'kb1',
          minScore: 0.99,
        }),
      ).toEqual([]);
    });
  });
});
