import { http, type ApiEnvelope } from '../http';
import { uploadAgentAvatar } from '../files';
import { getCurrentWorkspaceId } from '../workspace';
import { DEFAULT_AGENT_MODEL } from './model-options';

/**
 * 头像入库前归一化：把组件用 FileReader 读出的 base64 data URL 走文件接口上传，
 * 换成后端可接受的短 URL。后端 avatarUrl 有 @MaxLength(500)，base64 图片动辄几万字符会校验失败。
 * 已经是 http(s) 链接或空值时原样返回；上传失败则抛出，让调用方提示用户。
 */
async function normalizeAvatarForSave(avatar: string | undefined): Promise<string | undefined> {
  if (!avatar) return avatar;
  const match = /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(avatar);
  if (!match) return avatar;

  const mime = match[1];
  const ext = mime.split('/')[1]?.replace('jpeg', 'jpg') ?? 'png';
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const file = new File([bytes], `avatar.${ext}`, { type: mime });
  const workspaceId = await getCurrentWorkspaceId();

  const url = await uploadAgentAvatar(file, workspaceId);
  if (!url) throw new Error('头像上传失败，请重试');
  return url;
}

interface BackendAgent {
  id: string;
  name: string;
  description: string | null;
  avatarUrl: string | null;
  systemPrompt: string;
  model: string;
  // 新模型管理链路的引用；为空表示使用系统默认（内置 DeepSeek / 工作区默认）。
  workspaceModelId: string | null;
  temperature: number;
  openingMessage: string | null;
  mode?: string | null;
  orchestration: string | null;
  contextLimit: number;
  status: string;
  workspaceId: string;
  createdAt: string;
  updatedAt: string;
}

interface PaginatedAgents {
  list: BackendAgent[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AgentConfig {
  id: string;
  name: string;
  avatar: string;
  description: string;
  mode: 'chat' | 'single' | 'multi';
  persona: string;
  orchestration: string;
  createdAt: string;
  model: string;
  // 用户在「设置 → 模型管理」里配置的模型引用；null 表示系统默认。
  workspaceModelId: string | null;
  temperature: number;
  openingMessage: string;
  contextLimit: number;
  status: string;
  workspaceId: string;
}

/**
 * 旧版本把 mode/orchestration 存在 localStorage，换设备/清缓存即丢失。
 * 现在两者已落库到 Agent 表，这里只保留「一次性读取」用于升级兜底：
 * 后端字段为空时回落到旧值，用户首次保存会把配置写回后端并清理残留。
 */
const LEGACY_EXTRAS_KEY = 'miniCoze_agent_extras';

interface LegacyAgentExtras {
  mode: 'chat' | 'single' | 'multi';
  orchestration: string;
}

function loadLegacyExtras(): Record<string, LegacyAgentExtras> {
  try {
    const raw = localStorage.getItem(LEGACY_EXTRAS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, LegacyAgentExtras>) : {};
  } catch {
    return {};
  }
}

function clearLegacyExtra(agentId: string): void {
  try {
    const extras = loadLegacyExtras();
    if (!(agentId in extras)) return;
    delete extras[agentId];
    localStorage.setItem(LEGACY_EXTRAS_KEY, JSON.stringify(extras));
  } catch {
    // localStorage 不可用时忽略；后端数据已是权威来源。
  }
}

function normalizeMode(value: unknown): AgentConfig['mode'] | undefined {
  return value === 'chat' || value === 'single' || value === 'multi'
    ? value
    : undefined;
}

function mergeBackendOpening(
  orchestration: string,
  openingMessage: string | null,
): string {
  if (!openingMessage) return orchestration;

  try {
    const parsed = orchestration ? JSON.parse(orchestration) : {};
    if (!parsed || typeof parsed !== 'object') {
      return JSON.stringify({ opening: { openingMessage } });
    }

    const config = parsed as Record<string, unknown>;
    const currentOpening =
      config.opening && typeof config.opening === 'object'
        ? (config.opening as Record<string, unknown>)
        : {};

    return JSON.stringify({
      ...config,
      opening: {
        ...currentOpening,
        openingMessage,
      },
    });
  } catch {
    return JSON.stringify({ opening: { openingMessage } });
  }
}

function toAgentConfig(backend: BackendAgent): AgentConfig {
  const legacy = loadLegacyExtras()[backend.id];

  // 后端已落库时直接采用；否则回落到旧 localStorage 配置（升级兼容）。
  const orchestration =
    backend.orchestration ||
    mergeBackendOpening(legacy?.orchestration ?? '', backend.openingMessage);
  const mode =
    normalizeMode(backend.mode) ?? normalizeMode(legacy?.mode) ?? 'chat';

  return {
    id: backend.id,
    name: backend.name,
    avatar: backend.avatarUrl ?? '',
    description: backend.description ?? '',
    persona: backend.systemPrompt ?? '',
    mode,
    orchestration,
    createdAt: backend.createdAt,
    model: backend.model,
    workspaceModelId: backend.workspaceModelId ?? null,
    temperature: backend.temperature,
    openingMessage: backend.openingMessage ?? '',
    contextLimit: backend.contextLimit,
    status: backend.status,
    workspaceId: backend.workspaceId,
  };
}

export async function createAgent(params: {
  name: string;
  avatar: string;
  description: string;
  model?: string;
  mode?: 'chat' | 'single' | 'multi';
  workspaceModelId?: string;
}): Promise<AgentConfig> {
  const workspaceId = await getCurrentWorkspaceId();

  const avatarUrl = await normalizeAvatarForSave(params.avatar);

  const res = await http.post<ApiEnvelope<BackendAgent>>('agents', {
    workspaceId,
    name: params.name,
    description: params.description || undefined,
    avatarUrl: avatarUrl || undefined,
    systemPrompt: '',
    model: params.model ?? DEFAULT_AGENT_MODEL,
    workspaceModelId: params.workspaceModelId,
    temperature: 0.7,
    contextLimit: 20,
    mode: params.mode ?? 'chat',
    orchestration: '',
  });

  return toAgentConfig(res.data);
}

export async function getAgentList(params?: {
  keyword?: string;
  status?: string;
}): Promise<AgentConfig[]> {
  let workspaceId: string;
  try {
    workspaceId = await getCurrentWorkspaceId();
  } catch {
    return [];
  }

  const res = await http.get<ApiEnvelope<PaginatedAgents>>('agents', {
    query: {
      workspaceId,
      page: 1,
      pageSize: 50,
      keyword: params?.keyword,
      status: params?.status,
    },
  });

  return res.data.list.map(toAgentConfig);
}

export async function getAgentDetail(id: string): Promise<AgentConfig | null> {
  try {
    const res = await http.get<ApiEnvelope<BackendAgent>>(`agents/${id}`);
    return toAgentConfig(res.data);
  } catch (err: unknown) {
    if (
      err &&
      typeof err === 'object' &&
      'status' in err &&
      (err as { status: number }).status === 404
    ) {
      return null;
    }
    throw err;
  }
}

export async function deleteAgent(id: string): Promise<void> {
  await http.delete(`agents/${id}`);
  clearLegacyExtra(id);
}

export interface AgentVariableDto {
  id?: string;
  name: string;
  type?: 'text' | 'number' | 'boolean' | string;
  defaultValue?: string | null;
  scope?: string | null;
  description?: string | null;
}

export async function getAgentVariables(
  agentId: string,
): Promise<AgentVariableDto[]> {
  const res = await http.get<ApiEnvelope<AgentVariableDto[]>>(
    `agents/${agentId}/variables`,
  );
  return Array.isArray(res.data) ? res.data : [];
}

export async function replaceAgentVariables(
  agentId: string,
  variables: AgentVariableDto[],
): Promise<AgentVariableDto[]> {
  const res = await http.put<ApiEnvelope<AgentVariableDto[]>>(
    `agents/${agentId}/variables`,
    { variables },
  );
  return Array.isArray(res.data) ? res.data : [];
}

export async function updateAgent(
  id: string,
  patch: Partial<
    Pick<
      AgentConfig,
      | 'name'
      | 'avatar'
      | 'description'
      | 'mode'
      | 'persona'
      | 'orchestration'
      | 'model'
      | 'workspaceModelId'
      | 'temperature'
      | 'openingMessage'
      | 'contextLimit'
    >
  >,
): Promise<AgentConfig | null> {
  const backendPatch: Record<string, unknown> = {};
  if (patch.name !== undefined) backendPatch.name = patch.name;
  if (patch.description !== undefined) backendPatch.description = patch.description;
  if (patch.avatar !== undefined) {
    backendPatch.avatarUrl = await normalizeAvatarForSave(patch.avatar);
  }
  if (patch.persona !== undefined) backendPatch.systemPrompt = patch.persona;
  if (patch.model !== undefined) backendPatch.model = patch.model;
  // null 表示回到「系统默认」：后端 @IsOptional 会跳过校验，Prisma 写入 null 清空引用。
  if (patch.workspaceModelId !== undefined) {
    backendPatch.workspaceModelId = patch.workspaceModelId;
  }
  if (patch.temperature !== undefined) backendPatch.temperature = patch.temperature;
  if (patch.openingMessage !== undefined) backendPatch.openingMessage = patch.openingMessage;
  if (patch.contextLimit !== undefined) backendPatch.contextLimit = patch.contextLimit;
  // 编排模式与配置直接落库，不再写入 localStorage。
  if (patch.mode !== undefined) backendPatch.mode = patch.mode;
  if (patch.orchestration !== undefined) backendPatch.orchestration = patch.orchestration;

  const res = await http.patch<ApiEnvelope<BackendAgent>>(`agents/${id}`, backendPatch);

  // 配置已写入后端，清理旧版本 localStorage 残留，避免旧值再次回落覆盖。
  if (patch.mode !== undefined || patch.orchestration !== undefined) {
    clearLegacyExtra(id);
  }

  return toAgentConfig(res.data);
}

export { setupAgentMocks } from './setup-mocks';
