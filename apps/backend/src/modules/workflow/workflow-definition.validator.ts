export interface WorkflowNode {
  id: string;
  type: string;
  data?: Record<string, unknown>;
  // 容器节点（如 loop）的内部子节点与子图连线。
  blocks?: WorkflowNode[];
  edges?: WorkflowEdge[];
}

export interface WorkflowEdge {
  source: string;
  target: string;
  // 出口端口：分支节点（selector）靠它区分不同分支走向。
  sourcePort?: string;
}

export interface WorkflowDefinition {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

export interface WorkflowDefinitionValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  nodeCount: number;
  edgeCount: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toStringSet(values: string[]): Set<string> {
  const result = new Set<string>();
  for (const value of values) {
    result.add(value);
  }
  return result;
}

// 画布节点类型 → 运行时执行器注册类型。
// 画布自动保存的 draftDefinition / 已发布的历史版本存的都是画布原始形态，
// 若不在解析阶段统一改名，执行器会抛「暂不支持的节点类型: condition/input/output」。
const CANVAS_TYPE_MAP: Record<string, string> = {
  condition: 'selector',
  input: 'start',
  output: 'end',
};

function mapNodeType(type: string): string {
  return CANVAS_TYPE_MAP[type] ?? type;
}

function parseJsonObject(value: unknown): Record<string, unknown> | null {
  if (isRecord(value)) {
    return value;
  }
  if (typeof value !== 'string' || !value.trim()) {
    return null;
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    return isRecord(parsed) ? parsed : null;
  } catch {
    // 非法 JSON 在前端校验阶段已拦截，这里保守跳过，避免整图解析失败。
    return null;
  }
}

function toSelectorOperator(operator: unknown): string {
  switch (operator) {
    case 'equals':
      return 'equals';
    case 'notEquals':
      return 'notEquals';
    case 'contains':
      return 'contains';
    case 'greaterThan':
      return 'gt';
    case 'lessThan':
      return 'lt';
    case 'expression':
      return 'notEmpty';
    default:
      return 'equals';
  }
}

/**
 * 把画布形态的 data.config 提升为执行器读取的 data.inputs 对象。
 * 与前端 toRunnableWorkflowDefinition 的转换保持一致：
 * 只要 data.inputs 已是对象形（可运行定义），就原样保留，保证幂等。
 */
function buildRuntimeInputs(
  nodeType: string,
  config: Record<string, unknown>,
): Record<string, unknown> {
  switch (nodeType) {
    case 'llm': {
      const prompt =
        typeof config.prompt === 'string' &&
        config.prompt.trim() &&
        config.prompt.trim() !== '请根据输入生成回答。'
          ? config.prompt
          : '请回答用户问题：{{input.query}}';
      return {
        systemPrompt: config.systemPrompt,
        model: config.model,
        prompt,
        temperature: config.temperature,
        maxTokens: config.maxTokens,
      };
    }
    case 'selector': {
      const leftValue =
        typeof config.leftValue === 'string' && config.leftValue.trim()
          ? config.leftValue.trim()
          : '{{input.query}}';
      const rawCompare = config.compareValue;
      let right: unknown = rawCompare ?? '';
      if (typeof rawCompare === 'string') {
        const trimmed = rawCompare.trim();
        if (/^\{\{[\s\S]*\}\}$/.test(trimmed)) {
          right = trimmed;
        } else if (trimmed !== '' && !Number.isNaN(Number(trimmed))) {
          right = Number(trimmed);
        } else {
          right = rawCompare;
        }
      }
      return {
        branches: [
          {
            port: 'true',
            logic: 'and',
            conditions: [
              {
                left: leftValue,
                op: toSelectorOperator(config.operator),
                right,
              },
            ],
          },
        ],
        defaultPort: 'false',
      };
    }
    case 'plugin':
      return {
        pluginId: config.pluginId ?? '',
        toolId: config.toolId ?? '',
        args:
          parseJsonObject(config.argsJson) ??
          parseJsonObject(config.args) ??
          {},
      };
    case 'knowledge':
      return {
        knowledgeBaseIds: Array.isArray(config.knowledgeBaseIds)
          ? config.knowledgeBaseIds
          : [],
        query: config.query ?? '',
        topK: config.topK ?? 5,
      };
    case 'code':
      return {
        code: config.code ?? '',
        params:
          parseJsonObject(config.paramsJson) ??
          parseJsonObject(config.params) ??
          {},
      };
    case 'http':
      return {
        url: config.url ?? '',
        method: config.method ?? 'GET',
        headers:
          parseJsonObject(config.headersJson) ??
          parseJsonObject(config.headers) ??
          {},
        body: config.body ?? '',
        timeout: config.timeout ?? 30000,
      };
    case 'variable':
      return {
        operation: config.operation === 'get' ? 'get' : 'set',
        scope: config.scope === 'global' ? 'global' : 'session',
        name: config.name ?? '',
        value: config.value ?? '',
      };
    case 'end': {
      const outputs = parseJsonObject(config.outputFieldsJson);
      if (outputs) {
        return { outputs };
      }
      if (
        typeof config.resultExpression === 'string' &&
        config.resultExpression.trim()
      ) {
        return { result: config.resultExpression.trim() };
      }
      return {};
    }
    default:
      return {};
  }
}

export function parseWorkflowDefinition(
  input: unknown,
): WorkflowDefinition | null {
  if (!isRecord(input)) {
    return null;
  }

  const nodesRaw = input.nodes;
  const edgesRaw = input.edges;
  if (!Array.isArray(nodesRaw) || !Array.isArray(edgesRaw)) {
    return null;
  }

  // 画布里的 condition 没有显式端口，selector 执行器依赖 sourcePort 路由分支。
  // 前两条出边依次标记 true / false；已有端口（可运行定义）保持不变，保证幂等。
  const branchNodeIds = new Set(
    nodesRaw
      .filter(
        (raw): raw is Record<string, unknown> =>
          isRecord(raw) &&
          (raw.type === 'condition' || raw.type === 'selector'),
      )
      .map((raw) => String(raw.id ?? '')),
  );
  const portCursor = new Map<string, number>();
  const edges: WorkflowEdge[] = edgesRaw.map((raw) => {
    const edge = normalizeEdge(raw);
    if (!branchNodeIds.has(edge.source) || edge.sourcePort) {
      return edge;
    }
    const index = portCursor.get(edge.source) ?? 0;
    portCursor.set(edge.source, index + 1);
    return { ...edge, sourcePort: index === 0 ? 'true' : 'false' };
  });

  return {
    nodes: nodesRaw.map(normalizeNode),
    edges,
  };
}

function normalizeNode(raw: unknown): WorkflowNode {
  if (!isRecord(raw)) {
    return {
      id: '',
      type: '',
    };
  }

  const nodeType = mapNodeType(
    typeof raw.type === 'string' ? raw.type : '',
  );
  const node: WorkflowNode = {
    id: typeof raw.id === 'string' ? raw.id : '',
    type: nodeType,
    data: normalizeNodeData(raw.data, nodeType),
  };

  // 容器节点（loop/batch 等）保留其内部子图，供 runner 递归执行。
  if (Array.isArray(raw.blocks)) {
    node.blocks = raw.blocks.map(normalizeNode);
  }
  if (Array.isArray(raw.edges)) {
    node.edges = raw.edges.map(normalizeEdge);
  }

  return node;
}

function normalizeNodeData(
  raw: unknown,
  nodeType: string,
): Record<string, unknown> | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }

  const normalized: Record<string, unknown> = { ...raw };
  // 可运行定义：data.inputs 已是对象形（prompt / branches / pluginId …），原样保留。
  // 画布定义：data.inputs 是描述符数组，运行参数都在 data.config，这里做提升。
  const existingInputs = isRecord(raw.inputs) ? raw.inputs : undefined;
  const config = isRecord(raw.config) ? raw.config : {};
  const inputs = existingInputs ?? buildRuntimeInputs(nodeType, config);
  normalized.inputs = inputs;

  // 兼容 Coze Canvas 数据：
  // data.inputs 里通常承载节点运行参数，这里做一层字段提升，
  // 让当前基础执行器无需感知两种不同协议。
  const maybeLiftKeys = [
    'prompt',
    'systemPrompt',
    'model',
    'temperature',
    'maxTokens',
  ];
  for (const key of maybeLiftKeys) {
    if (normalized[key] === undefined && inputs[key] !== undefined) {
      normalized[key] = inputs[key];
    }
  }

  return normalized;
}

function normalizeEdge(raw: unknown): WorkflowEdge {
  if (!isRecord(raw)) {
    return {
      source: '',
      target: '',
    };
  }

  // 兼容两种边定义：
  // 1) MiniCoze 当前定义: { source, target }
  // 2) Coze Canvas 定义: { sourceNodeID, targetNodeID }
  const source =
    typeof raw.source === 'string'
      ? raw.source
      : typeof raw.sourceNodeID === 'string'
        ? raw.sourceNodeID
        : '';
  const target =
    typeof raw.target === 'string'
      ? raw.target
      : typeof raw.targetNodeID === 'string'
        ? raw.targetNodeID
        : '';

  // 兼容端口字段：sourcePort（内部）/ sourcePortID（Coze Canvas）。
  const sourcePort =
    typeof raw.sourcePort === 'string'
      ? raw.sourcePort
      : typeof raw.sourcePortID === 'string'
        ? raw.sourcePortID
        : undefined;

  return {
    source,
    target,
    ...(sourcePort ? { sourcePort } : {}),
  };
}

export function validateWorkflowDefinition(
  input: unknown,
): WorkflowDefinitionValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const definition = parseWorkflowDefinition(input);

  if (!definition) {
    return {
      valid: false,
      errors: ['工作流定义无效：必须包含 nodes[] 和 edges[]'],
      warnings,
      nodeCount: 0,
      edgeCount: 0,
    };
  }

  const { nodes, edges } = definition;
  if (nodes.length === 0) {
    errors.push('工作流至少需要 1 个节点');
  }

  const nodeIdList: string[] = [];
  let startCount = 0;
  let endCount = 0;
  for (const node of nodes) {
    if (!isRecord(node)) {
      errors.push('节点格式错误：节点必须为对象');
      continue;
    }

    const nodeId = node.id;
    const nodeType = node.type;
    if (typeof nodeId !== 'string' || nodeId.length === 0) {
      errors.push('节点格式错误：node.id 必须是非空字符串');
      continue;
    }
    if (typeof nodeType !== 'string' || nodeType.length === 0) {
      errors.push(`节点 ${nodeId} 格式错误：node.type 必须是非空字符串`);
      continue;
    }

    nodeIdList.push(nodeId);
    if (nodeType === 'start') {
      startCount += 1;
    }
    if (nodeType === 'end') {
      endCount += 1;
    }
  }

  const nodeIdSet = toStringSet(nodeIdList);
  if (nodeIdSet.size !== nodeIdList.length) {
    errors.push('节点格式错误：存在重复的 node.id');
  }
  if (startCount === 0) {
    errors.push('工作流必须包含 1 个 start 节点');
  }
  if (startCount > 1) {
    errors.push('工作流只能包含 1 个 start 节点');
  }
  if (endCount === 0) {
    errors.push('工作流必须至少包含 1 个 end 节点');
  }

  for (const edge of edges) {
    if (!isRecord(edge)) {
      errors.push('连线格式错误：edge 必须是对象');
      continue;
    }
    const source = edge.source;
    const target = edge.target;
    if (typeof source !== 'string' || typeof target !== 'string') {
      errors.push('连线格式错误：edge.source 与 edge.target 必须是字符串');
      continue;
    }
    if (!nodeIdSet.has(source)) {
      errors.push(`连线格式错误：source 节点不存在 (${source})`);
    }
    if (!nodeIdSet.has(target)) {
      errors.push(`连线格式错误：target 节点不存在 (${target})`);
    }
  }

  if (edges.length === 0 && nodes.length > 1) {
    warnings.push('当前工作流没有连线，运行时将只执行简化逻辑');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    nodeCount: nodes.length,
    edgeCount: edges.length,
  };
}
