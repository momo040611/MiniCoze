import type { ToolDefinition } from '../../../shared/types/agent';

/**
 * 知识库检索是 runtime 原生工具，不占用插件的 `pluginCode__toolCode` 命名空间。
 * 这个保留名不含 `__`，因此不可能与任何插件/工作流工具重名。
 */
export const KNOWLEDGE_SEARCH_TOOL_NAME = 'knowledge_search';

export function isKnowledgeSearchToolName(functionName: string): boolean {
  return functionName === KNOWLEDGE_SEARCH_TOOL_NAME;
}

/**
 * 按 Agent 实际绑定的知识库生成一个检索工具定义。
 * 只在 binding 存在时注入，没绑定知识库的 Agent 看不到该工具。
 */
export function buildKnowledgeSearchToolDefinition(input: {
  knowledgeBaseNames: string[];
}): ToolDefinition {
  const scope = input.knowledgeBaseNames.length
    ? `当前可检索的知识库：${input.knowledgeBaseNames.join('、')}。`
    : '';

  return {
    type: 'function',
    function: {
      name: KNOWLEDGE_SEARCH_TOOL_NAME,
      description:
        `检索当前 Agent 已绑定的知识库，返回最相关的知识片段。${scope}` +
        '当用户提到的人名、角色名、术语或别名可能来自知识库时，' +
        '请先按你自己的理解把说法规范化再检索（例如把玩家俗称换成角色的正式名称），' +
        '不要原样照抄用户用词。若检索结果包含 imageFileId，' +
        '需要生成图片时请把它传给 image_generation__text_to_image 的 imageFileId 参数，' +
        '即可用本地参考图生成。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description:
              '规范化后的检索关键词或自然语言问题。用户使用俗称/别名时，先改写成知识库里更可能命中的正式名称。',
          },
          knowledgeBaseId: {
            type: 'string',
            description:
              '可选：限定只检索某一个已绑定的知识库；不传则检索全部已绑定知识库。可填上面列出的知识库名称，或它的 ID。',
          },
          topK: {
            type: 'integer',
            minimum: 1,
            maximum: 20,
            description: '可选：每个知识库返回的片段数量，默认 5。',
          },
        },
        required: ['query'],
      },
    },
  };
}
