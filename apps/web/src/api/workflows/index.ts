
import { API_BASE_URL, getAuthToken, http, type ApiEnvelope } from '../http';

export interface WorkflowCanvasData {
  nodes: unknown[];
  edges: unknown[];
  viewport?: {
    x: number;
    y: number;
    zoom: number;
  };
}
export type WorkflowDefinition = WorkflowCanvasData;
export interface Workflow {
  id: string;
  workspaceId?: string;
  name: string;
  description?: string | null;
  status?: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  canvasData?: WorkflowCanvasData;
  createdAt: string;
  updatedAt: string;
}
export interface WorkflowResponseLike extends Workflow {
  draftDefinition?: WorkflowDefinition | null;
}

export interface CreateWorkflowParams {
  workspaceId?: string;
  name: string;
  description?: string | null;
  canvasData?: WorkflowCanvasData;
}

export interface UpdateWorkflowRequest {
  name?: string;
  description?: string | null;
}

export interface RunWorkflowRequest {
  input?: Record<string, unknown>;
  version?: number;
  // 画布试运行：让后端执行刚保存的草稿，而不是已发布的旧版本。
  useDraft?: boolean;
}

export type WorkflowRunStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELED';

export type WorkflowRunNodeStatus = 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'SKIPPED';

export interface WorkflowRunNode {
  id: string;
  runId: string;
  nodeId: string;
  nodeType: string;
  status: WorkflowRunNodeStatus;
  input: Record<string, unknown> | null;
  output: Record<string, unknown> | null;
  errorMessage: string | null;
  durationMs: number | null;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowRunResult {
  id: string;
  workflowId: string;
  workflowVersionId: string | null;
  workspaceId: string;
  startedBy: string;
  status: WorkflowRunStatus;
  input: Record<string, unknown> | null;
  output: Record<string, unknown> | null;
  errorMessage: string | null;
  startedAt: string;
  endedAt: string | null;
  createdAt: string;
  updatedAt: string;
  nodes?: WorkflowRunNode[];
}

export type WorkflowStreamEvent =
  | {
      type: 'run.created';
      runId: string;
    }
  | {
      type: 'node.started';
      runId?: string;
      nodeId: string;
      nodeType: string;
      input?: Record<string, unknown>;
    }
  | {
      type: 'node.completed';
      runId?: string;
      nodeId: string;
      nodeType: string;
      input?: Record<string, unknown>;
      output?: Record<string, unknown>;
      durationMs?: number;
    }
  | {
      type: 'node.failed';
      runId?: string;
      nodeId: string;
      nodeType: string;
      input?: Record<string, unknown>;
      errorMessage?: string;
      durationMs?: number;
    }
  | {
      type: 'run.completed';
      runId: string;
      output?: Record<string, unknown>;
    }
  | {
      type: 'run.failed';
      runId: string;
      errorMessage?: string;
      error?: string;
    }
  | {
      type: 'stream.done';
      runId: string;
    };

export interface PaginatedWorkflowResponse {
  list: WorkflowResponseLike[];
  total: number;
  page: number;
  pageSize: number;
}

const STORAGE_KEY = 'miniCoze_workflows';

export const DEFAULT_WORKFLOW_CANVAS_DATA: WorkflowCanvasData = {
  nodes: [
    {
      id: 'start_1',
      type: 'start',
      meta: {
        position: { x: 120, y: 230 },
      },
      data: {
        nodeMeta: {
          title: '开始节点',
        },
        outputs: [
          {
            label: '输出',
            type: 'string',
            name: 'query',
          },
        ],
      },
    },
    {
      id: 'end_1',
      type: 'end',
      meta: {
        position: { x: 500, y: 230 },
      },
      data: {
        nodeMeta: {
          title: '结束节点',
        },
        inputs: [
          {
            label: '输入',
            type: 'string',
            name: 'query',
          },
        ],
      },
    },
  ],
  edges: [
    {
      sourceNodeID: 'start_1',
      targetNodeID: 'end_1',
    },
  ],
  viewport: {
    x: 0,
    y: 0,
    zoom: 1,
  },
};
/**
 * 字段映射关系：
 *
 * 前端 CreateWorkflowParams -> 后端 POST /api/workflows body
 * - workspaceId -> workspaceId
 * - name -> name
 * - description -> description
 * - canvasData -> definition
 *
 * 后端 WorkflowResponse -> 前端 Workflow
 * - draftDefinition -> canvasData
 * - description -> description
 * - status -> status
 * - createdAt -> createdAt
 * - updatedAt -> updatedAt
 */
export function toWorkflowDefinition(
  canvasData?: WorkflowCanvasData,
): WorkflowDefinition {
  return normalizeWorkflowCanvasData(canvasData);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toRecordOrEmpty(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function normalizeWorkflowEdge(edge: unknown) {
  const record = toRecordOrEmpty(edge);
  const sourceNodeID = record.sourceNodeID ?? record.source;
  const targetNodeID = record.targetNodeID ?? record.target;

  return {
    ...record,
    sourceNodeID,
    targetNodeID,
    source: record.source ?? sourceNodeID,
    target: record.target ?? targetNodeID,
  };
}

function getDefaultNodeData(type: string, index: number) {
  if (type === 'start') {
    return {
      nodeMeta: { title: '开始节点' },
      outputs: [{ label: '输出', type: 'string', name: 'query' }],
    };
  }

  if (type === 'end') {
    return {
      nodeMeta: { title: '结束节点' },
      inputs: [{ label: '输入', type: 'string', name: 'content' }],
      config: { outputMode: '返回变量' },
    };
  }

  if (type === 'llm') {
    return {
      nodeMeta: { title: '大模型节点' },
      inputs: [{ label: '输入', type: 'string', name: 'query' }],
      outputs: [{ label: '输出', type: 'string', name: 'content' }],
      config: {
        model: 'deepseek-chat',
        temperature: 0.7,
        systemPrompt: '你是一个简洁、可靠的助手。',
        prompt: '请回答用户问题：{{input.query}}',
      },
    };
  }

  return {
    nodeMeta: { title: `${type || '节点'}_${index + 1}` },
  };
}

function normalizeWorkflowNode(node: unknown, index: number) {
  const record = toRecordOrEmpty(node);
  const type = typeof record.type === 'string' && record.type ? record.type : 'llm';
  const id = typeof record.id === 'string' && record.id ? record.id : `${type}_${index + 1}`;
  const meta = toRecordOrEmpty(record.meta);
  const data = toRecordOrEmpty(record.data);
  const defaultData = getDefaultNodeData(type, index);
  const dataInputs = Array.isArray(data.inputs) ? data.inputs : undefined;
  const dataOutputs = Array.isArray(data.outputs) ? data.outputs : undefined;
  const runnableInputs = Array.isArray(data.inputs) ? {} : toRecordOrEmpty(data.inputs);

  return {
    ...record,
    id,
    type,
    meta: {
      ...meta,
      position: isRecord(meta.position)
        ? meta.position
        : { x: 120 + index * 360, y: 230 },
    },
    data: {
      ...defaultData,
      ...data,
      inputs: dataInputs ?? defaultData.inputs ?? [],
      outputs: dataOutputs ?? defaultData.outputs ?? [],
      nodeMeta: {
        ...toRecordOrEmpty(defaultData.nodeMeta),
        ...toRecordOrEmpty(data.nodeMeta),
      },
      config: {
        ...toRecordOrEmpty(defaultData.config),
        ...runnableInputs,
        ...toRecordOrEmpty(data.config),
      },
    },
  };
}

export function normalizeWorkflowCanvasData(
  canvasData?: WorkflowCanvasData | null,
): WorkflowCanvasData {
  if (!canvasData || !Array.isArray(canvasData.nodes)) {
    return structuredClone(DEFAULT_WORKFLOW_CANVAS_DATA);
  }

  return {
    ...canvasData,
    nodes: canvasData.nodes.length
      ? canvasData.nodes.map(normalizeWorkflowNode)
      : structuredClone(DEFAULT_WORKFLOW_CANVAS_DATA.nodes),
    edges: Array.isArray(canvasData.edges)
      ? canvasData.edges.map(normalizeWorkflowEdge)
      : [],
    viewport: canvasData.viewport,
  };
}

function normalizeLlmPrompt(prompt: unknown) {
  if (typeof prompt !== 'string' || prompt.trim().length === 0) {
    return '请回答用户问题：{{input.query}}';
  }

  if (prompt.trim() === '请根据输入生成回答。') {
    return '请回答用户问题：{{input.query}}';
  }

  return prompt;
}

/**
 * 条件节点 operator → 后端 selector 的 op 映射。
 * 自定义表达式（expression）后端不支持任意 JS 求值，退化为「取值为非空」判断。
 */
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

export function toRunnableWorkflowDefinition(
  canvasData?: WorkflowCanvasData,
): WorkflowDefinition {
  const definition = toWorkflowDefinition(canvasData);

  // 条件节点的分支端口注入：前两条出边依次标记 true / false。
  // 后端 selector 依据 sourcePort 路由，未标注端口时所有出边等价，分支会失效。
  const conditionNodeIds = new Set(
    definition.nodes
      .filter((node) => isRecord(node) && node.type === 'condition')
      .map((node) => String((node as Record<string, unknown>).id ?? '')),
  );
  const portCursor = new Map<string, number>();
  const edges = definition.edges.map((edge) => {
    const record = toRecordOrEmpty(edge);
    const source = String(record.sourceNodeID ?? record.source ?? '');

    if (!conditionNodeIds.has(source)) {
      return edge;
    }
    if (record.sourcePort || record.sourcePortID) {
      return edge;
    }

    const index = portCursor.get(source) ?? 0;
    portCursor.set(source, index + 1);
    const port = index === 0 ? 'true' : 'false';

    return { ...record, sourcePort: port, sourcePortID: port };
  });

  return {
    ...definition,
    edges,
    nodes: definition.nodes.map((node) => {
      if (!isRecord(node)) {
        return node;
      }

      const data = toRecordOrEmpty(node.data);
      const config = toRecordOrEmpty(data.config);

      if (node.type === 'llm') {
        return {
          ...node,
          data: {
            ...data,
            inputs: {
              ...toRecordOrEmpty(data.inputs),
              systemPrompt: config.systemPrompt,
              model: config.model,
              prompt: normalizeLlmPrompt(config.prompt),
              temperature: config.temperature,
              maxTokens: config.maxTokens,
            },
          },
        };
      }

      // 条件节点：canvas config → 后端 selector 的 branches 结构。
      // 左值默认取 {{input.query}}，可用 config.leftValue 指定其它引用（如 {{llm_1.content}}）。
      if (node.type === 'condition') {
        const leftValue =
          typeof config.leftValue === 'string' && config.leftValue.trim()
            ? config.leftValue.trim()
            : '{{input.query}}';
        const rawCompare = config.compareValue;
        let right: unknown = rawCompare ?? '';
        if (typeof rawCompare === 'string') {
          const trimmedCompare = rawCompare.trim();
          if (/^\{\{[\s\S]*\}\}$/.test(trimmedCompare)) {
            right = trimmedCompare;
          } else if (trimmedCompare !== '' && !Number.isNaN(Number(trimmedCompare))) {
            // 数字字符串按数字比较，保证 equals / gt / lt 语义正确。
            right = Number(trimmedCompare);
          } else {
            right = rawCompare;
          }
        }

        return {
          ...node,
          // 后端执行器注册的类型是 selector，画布里的 condition 必须改名，否则运行时报“暂不支持将节点类型 condition”。
          type: 'selector',
          data: {
            ...data,
            inputs: {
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
            },
          },
        };
      }

      // 插件节点：canvas config → 后端 inputs（argsJson 反序列化）。
      if (node.type === 'plugin') {
        let args: Record<string, unknown> = toRecordOrEmpty(config.args);
        const argsJson = config.argsJson;
        if (typeof argsJson === 'string' && argsJson.trim()) {
          try {
            const parsed = JSON.parse(argsJson) as unknown;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              args = parsed as Record<string, unknown>;
            }
          } catch {
            // 校验阶段已拦截非法 JSON，这里保守跳过
          }
        }
        return {
          ...node,
          data: {
            ...data,
            inputs: {
              pluginId: config.pluginId ?? '',
              toolId: config.toolId ?? '',
              args,
            },
          },
        };
      }

      // 知识检索节点：canvas config → 后端 inputs。
      if (node.type === 'knowledge') {
        return {
          ...node,
          data: {
            ...data,
            inputs: {
              knowledgeBaseIds: Array.isArray(config.knowledgeBaseIds)
                ? config.knowledgeBaseIds
                : [],
              query: config.query ?? '',
              topK: config.topK ?? 5,
            },
          },
        };
      }

      // 代码执行节点：code + params（paramsJson 反序列化，值支持 {{}}）。
      if (node.type === 'code') {        let params: Record<string, unknown> = toRecordOrEmpty(config.params);
        const paramsJson = config.paramsJson;
        if (typeof paramsJson === 'string' && paramsJson.trim()) {
          try {
            const parsed = JSON.parse(paramsJson) as unknown;
            if (isRecord(parsed)) {
              params = parsed;
            }
          } catch {
            // 校验阶段已拦截非法 JSON，这里保守跳过
          }
        }
        return {
          ...node,
          data: {
            ...data,
            inputs: {
              code: config.code ?? '',
              params,
            },
          },
        };
      }

      // HTTP 请求节点：url/method/headers/body/timeout。
      if (node.type === 'http') {
        let headers: Record<string, unknown> = toRecordOrEmpty(config.headers);
        const headersJson = config.headersJson;
        if (typeof headersJson === 'string' && headersJson.trim()) {
          try {
            const parsed = JSON.parse(headersJson) as unknown;
            if (isRecord(parsed)) {
              headers = parsed;
            }
          } catch {
            // 校验阶段已拦截非法 JSON，这里保守跳过
          }
        }
        return {
          ...node,
          data: {
            ...data,
            inputs: {
              url: config.url ?? '',
              method: config.method ?? 'GET',
              headers,
              body: config.body ?? '',
              timeout: config.timeout ?? 30000,
            },
          },
        };
      }

      // 变量读写节点：operation/scope/name/value。
      if (node.type === 'variable') {
        return {
          ...node,
          data: {
            ...data,
            inputs: {
              operation: config.operation === 'get' ? 'get' : 'set',
              scope: config.scope === 'global' ? 'global' : 'session',
              name: config.name ?? '',
              value: config.value ?? '',
            },
          },
        };
      }

      // 结束节点：把输出映射配置翻译成后端认识的 inputs.outputs / inputs.result。
      if (node.type === 'end') {
        const baseInputs = Array.isArray(data.inputs) ? {} : toRecordOrEmpty(data.inputs);
        let mappedInputs: Record<string, unknown> = baseInputs;

        const outputFieldsJson = config.outputFieldsJson;
        if (typeof outputFieldsJson === 'string' && outputFieldsJson.trim()) {
          try {
            const parsed = JSON.parse(outputFieldsJson) as unknown;
            if (isRecord(parsed)) {
              mappedInputs = { ...mappedInputs, outputs: parsed };
            }
          } catch {
            // 校验阶段已拦截非法 JSON，这里保守跳过
          }
        }

        const resultExpression = config.resultExpression;
        if (
          mappedInputs.outputs === undefined &&
          typeof resultExpression === 'string' &&
          resultExpression.trim()
        ) {
          mappedInputs = { ...mappedInputs, result: resultExpression.trim() };
        }

        return {
          ...node,
          data: {
            ...data,
            inputs: mappedInputs,
          },
        };
      }

      return node;
    }),
  };
}

export function fromWorkflowResponse(response: WorkflowResponseLike): Workflow {
  return {
    ...response,
    canvasData: normalizeWorkflowCanvasData(
      response.canvasData ?? response.draftDefinition,
    ),
  };
}
export interface CreateWorkflowRequest {
  workspaceId: string;
  name: string;
  description?: string | null;
  definition?: WorkflowDefinition;
}
export function toCreateWorkflowRequest(
  params: CreateWorkflowParams & { workspaceId: string },
): CreateWorkflowRequest {
  return {
    workspaceId: params.workspaceId,
    name: params.name,
    description: params.description,
    definition: toWorkflowDefinition(params.canvasData),
  };
}
function readWorkflows(): Workflow[] {
  const raw = localStorage.getItem(STORAGE_KEY);

  if (!raw) {
    return [];
  }

  try {
    return JSON.parse(raw) as Workflow[];
  } catch {
    return [];
  }
}

function writeWorkflows(workflows: Workflow[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(workflows));
}

function createId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export async function getWorkflowList(): Promise<Workflow[]> {
  return readWorkflows().map(fromWorkflowResponse);
}

export async function getWorkflowListRemote(
  workspaceId: string,
): Promise<Workflow[]> {
  const res = await http.get<ApiEnvelope<PaginatedWorkflowResponse>>(
    'workflows',
    {
      query: {
        workspaceId,
        page: 1,
        pageSize: 100,
      },
    },
  );

  return res.data.list.map(fromWorkflowResponse);
}

export async function createWorkflow(params: CreateWorkflowParams): Promise<Workflow> {
  const now = new Date().toISOString();
  const workflow: Workflow = {
    id: createId(),
    workspaceId: params.workspaceId,
    name: params.name,
    description: params.description ?? null,
    status: 'DRAFT',
    canvasData: toWorkflowDefinition(params.canvasData),
    createdAt: now,
    updatedAt: now,
  };

  writeWorkflows([workflow, ...readWorkflows()]);

  return workflow;
}

export async function createWorkflowRemote(
  params: CreateWorkflowParams,
): Promise<Workflow> {
  if (!params.workspaceId) {
    throw new Error('workspaceId is required to create workflow remotely');
  }

  const res = await http.post<
    ApiEnvelope<WorkflowResponseLike>,
    CreateWorkflowRequest
  >('workflows', toCreateWorkflowRequest({
    ...params,
    workspaceId: params.workspaceId,
  }));

  return fromWorkflowResponse(res.data);
}

export async function getWorkflowById(id: string): Promise<Workflow | null> {
  const workflow = readWorkflows().find((item) => item.id === id);
  return workflow ? fromWorkflowResponse(workflow) : null;
}

export const getWorkflowDetail = getWorkflowById;

export async function getWorkflowByIdRemote(id: string): Promise<Workflow> {
  const res = await http.get<ApiEnvelope<WorkflowResponseLike>>(
    `workflows/${id}`,
  );

  return fromWorkflowResponse(res.data);
}

export async function updateWorkflow(
  id: string,
  patch: Partial<Workflow>,
): Promise<Workflow | null> {
  let updatedWorkflow: Workflow | null = null;
  const nextWorkflows = readWorkflows().map((item) => {
    if (item.id !== id) {
      return item;
    }

    updatedWorkflow = {
      ...item,
      ...patch,
      updatedAt: new Date().toISOString(),
    };

    return updatedWorkflow;
  });

  writeWorkflows(nextWorkflows);

  return updatedWorkflow;
}

export async function updateWorkflowRemote(
  id: string,
  patch: UpdateWorkflowRequest,
): Promise<Workflow> {
  const res = await http.patch<
    ApiEnvelope<WorkflowResponseLike>,
    UpdateWorkflowRequest
  >(`workflows/${id}`, patch);

  return fromWorkflowResponse(res.data);
}

export async function deleteWorkflowRemote(id: string): Promise<Workflow> {
  const res = await http.delete<ApiEnvelope<WorkflowResponseLike>>(
    `workflows/${id}`,
  );

  return fromWorkflowResponse(res.data);
}

export async function saveWorkflowDraft(
  id: string,
  canvasData: WorkflowCanvasData,
): Promise<Workflow | null> {
  return updateWorkflow(id, {
    canvasData: toWorkflowDefinition(canvasData),
  });
}

export async function saveWorkflowDraftRemote(
  id: string,
  canvasData: WorkflowCanvasData,
): Promise<Workflow> {
  const res = await http.put<
    ApiEnvelope<WorkflowResponseLike>,
    { definition: WorkflowDefinition }
  >(`workflows/${id}/draft`, {
    definition: toWorkflowDefinition(canvasData),
  });

  return fromWorkflowResponse(res.data);
}

/**
 * 原样保存工作流定义，不做画布归一化。
 *
 * 试运行链路专用：RunTestPanel 会先用 toRunnableWorkflowDefinition 把画布
 * 转成「data.inputs 为对象」的可运行定义（prompt / branches / pluginId / url …
 * 都挂在 inputs 上）。若再走 saveWorkflowDraftRemote 的
 * normalizeWorkflowCanvasData，对象形 inputs 会被替换成描述符数组、参数被
 * 塞回 data.config，后端执行器只读 data.inputs 对象，导致所有节点参数丢失。
 *
 * 自动保存 / 恢复草稿仍使用 saveWorkflowDraftRemote（画布形态），两者互不干扰。
 */
export async function saveWorkflowDraftDefinitionRemote(
  id: string,
  definition: WorkflowDefinition,
): Promise<Workflow> {
  const res = await http.put<
    ApiEnvelope<WorkflowResponseLike>,
    { definition: WorkflowDefinition }
  >(`workflows/${id}/draft`, { definition });

  return fromWorkflowResponse(res.data);
}

export async function runWorkflowRemote(
  workflowId: string,
  params: RunWorkflowRequest,
): Promise<WorkflowRunResult> {
  const res = await http.post<
    ApiEnvelope<WorkflowRunResult>,
    RunWorkflowRequest
  >(`workflows/${workflowId}/run`, params);

  return res.data;
}

function buildApiUrl(path: string) {
  return `${API_BASE_URL.replace(/\/$/, '')}/${path.replace(/^\//, '')}`;
}

function parseWorkflowStreamChunk(chunk: string): WorkflowStreamEvent | null {
  const dataLines = chunk
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart());

  if (dataLines.length === 0) {
    return null;
  }

  const parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;

  if (typeof parsed.type === 'string') {
    return parsed as unknown as WorkflowStreamEvent;
  }

  // 兜底：后端「运行前错误」曾以 event: error + data: {"message": ...} 推送，
  // 不带 type。旧实现会直接丢弃这类事件，导致流正常结束后误报「试运行成功」。
  if (typeof parsed.message === 'string') {
    const failedEvent: WorkflowStreamEvent = {
      type: 'run.failed',
      runId: '',
      errorMessage: parsed.message,
    };
    return failedEvent;
  }

  return null;
}

export async function runWorkflowStreamRemote(
  workflowId: string,
  params: RunWorkflowRequest,
  onEvent: (event: WorkflowStreamEvent) => void,
): Promise<void> {
  const token = getAuthToken();
  const headers = new Headers({
    'Content-Type': 'application/json',
  });

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(buildApiUrl(`workflows/${workflowId}/run/stream`), {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });

  if (!response.ok || !response.body) {
    const errorText = await response.text().catch(() => '');
    throw new Error(errorText || response.statusText || '流式试运行请求失败');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });

    const chunks = buffer.split(/\r?\n\r?\n/);
    buffer = chunks.pop() ?? '';

    chunks.forEach((chunk) => {
      const event = parseWorkflowStreamChunk(chunk);

      if (event) {
        onEvent(event);
      }
    });
  }

  if (buffer.trim()) {
    const event = parseWorkflowStreamChunk(buffer);

    if (event) {
      onEvent(event);
    }
  }
}

export async function deleteWorkflow(id: string): Promise<void> {
  writeWorkflows(readWorkflows().filter((item) => item.id !== id));
}

export async function replaceAgentWorkflowBindings(
  agentId: string,
  bindings: Array<{
    workflowId: string;
    workflowVersionId?: string;
    enabled?: boolean;
  }>,
) {
  const response = await http.put<ApiEnvelope<unknown[]>>(
    `agents/${agentId}/workflows`,
    { bindings },
  );
  return response.data;
}
