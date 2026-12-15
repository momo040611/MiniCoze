// 模型管理 API — 对接后端 ModelProviderController / WorkspaceModelController。
// 工作区用户在这里自行配置「模型服务 + 具体模型」；内置 DeepSeek 属于系统默认，
// 不在本模块管理，由 Agent 下拉的「系统默认」选项代表（清空 workspaceModelId）。
//
// 后端响应统一经 ResponseInterceptor 包装为 ApiEnvelope<T>，真实数据在 res.data。
// 列表接口直接返回数组（不是分页对象）。
import { http, type ApiEnvelope } from '../http';
import { getCurrentWorkspaceId } from '../workspace';

export type ModelProviderType =
  | 'OPENAI'
  | 'DEEPSEEK'
  | 'OPENAI_COMPATIBLE'
  | 'ANTHROPIC'
  | 'GEMINI';

export type ModelConnectionStatus = 'UNTESTED' | 'AVAILABLE' | 'UNAVAILABLE';

/** 与后端 ModelProviderResponse 对齐：只含凭证 ID，不含任何密钥内容。 */
export interface ModelProvider {
  id: string;
  workspaceId: string;
  credentialId: string;
  createdBy: string;
  name: string;
  providerType: ModelProviderType;
  baseUrl: string;
  enabled: boolean;
  connectionStatus: ModelConnectionStatus;
  lastTestMessage: string | null;
  lastTestedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 与后端 WorkspaceModelResponse 对齐；isDefault 表示是否为工作区默认模型。 */
export interface WorkspaceModelInfo {
  id: string;
  workspaceId: string;
  providerId: string;
  modelId: string;
  displayName: string;
  enabled: boolean;
  capabilities: unknown;
  contextWindow: number | null;
  maxOutputTokens: number | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

/** 删除模型前的引用查询，用于给出清晰的「无法删除」提示。 */
export interface ModelReferences {
  agents: Array<{ id: string; name: string; status: string }>;
  isDefault: boolean;
  workflowNodes: Array<{ workflowId: string; workflowName: string }>;
}

export interface CreateModelProviderInput {
  name: string;
  providerType: ModelProviderType;
  baseUrl: string;
  credentialId: string;
  enabled?: boolean;
}

export type UpdateModelProviderInput = Partial<CreateModelProviderInput>;

export interface CreateWorkspaceModelInput {
  providerId: string;
  modelId: string;
  displayName: string;
  enabled?: boolean;
  capabilities?: Record<string, unknown>;
  contextWindow?: number;
  maxOutputTokens?: number;
}

export type UpdateWorkspaceModelInput = Partial<CreateWorkspaceModelInput>;

async function basePath(): Promise<string> {
  const workspaceId = await getCurrentWorkspaceId();
  return `workspaces/${workspaceId}`;
}

// ── 模型服务 Provider ──

export async function listModelProviders(): Promise<ModelProvider[]> {
  const res = await http.get<ApiEnvelope<ModelProvider[]>>(
    `${await basePath()}/model-providers`,
  );
  return res.data ?? [];
}

export async function createModelProvider(
  input: CreateModelProviderInput,
): Promise<ModelProvider> {
  const res = await http.post<ApiEnvelope<ModelProvider>>(
    `${await basePath()}/model-providers`,
    input,
  );
  return res.data;
}

export async function updateModelProvider(
  providerId: string,
  patch: UpdateModelProviderInput,
): Promise<ModelProvider> {
  const res = await http.patch<ApiEnvelope<ModelProvider>>(
    `${await basePath()}/model-providers/${providerId}`,
    patch,
  );
  return res.data;
}

export async function deleteModelProvider(providerId: string): Promise<void> {
  await http.delete(`${await basePath()}/model-providers/${providerId}`);
}

/** 测试连通性：后端会把结果写回 connectionStatus / lastTestMessage 并返回最新 Provider。 */
export async function testModelProvider(providerId: string): Promise<ModelProvider> {
  const res = await http.post<ApiEnvelope<ModelProvider>>(
    `${await basePath()}/model-providers/${providerId}/test`,
    {},
  );
  return res.data;
}

/** 从 Provider 的 /models 端点同步可用模型（当前仅 OpenAI Compatible 协议）。 */
export async function syncProviderModels(
  providerId: string,
): Promise<WorkspaceModelInfo[]> {
  const res = await http.post<ApiEnvelope<WorkspaceModelInfo[]>>(
    `${await basePath()}/model-providers/${providerId}/sync-models`,
    {},
  );
  return res.data ?? [];
}

// ── 工作区模型 ──

export async function listWorkspaceModels(): Promise<WorkspaceModelInfo[]> {
  const res = await http.get<ApiEnvelope<WorkspaceModelInfo[]>>(
    `${await basePath()}/models`,
  );
  return res.data ?? [];
}

export async function createWorkspaceModel(
  input: CreateWorkspaceModelInput,
): Promise<WorkspaceModelInfo> {
  const res = await http.post<ApiEnvelope<WorkspaceModelInfo>>(
    `${await basePath()}/models`,
    input,
  );
  return res.data;
}

export async function updateWorkspaceModel(
  modelId: string,
  patch: UpdateWorkspaceModelInput,
): Promise<WorkspaceModelInfo> {
  const res = await http.patch<ApiEnvelope<WorkspaceModelInfo>>(
    `${await basePath()}/models/${modelId}`,
    patch,
  );
  return res.data;
}

export async function deleteWorkspaceModel(modelId: string): Promise<void> {
  await http.delete(`${await basePath()}/models/${modelId}`);
}

export async function setDefaultWorkspaceModel(
  modelId: string,
): Promise<WorkspaceModelInfo> {
  const res = await http.post<ApiEnvelope<WorkspaceModelInfo>>(
    `${await basePath()}/models/${modelId}/set-default`,
    {},
  );
  return res.data;
}

export async function getModelReferences(
  modelId: string,
): Promise<ModelReferences> {
  const res = await http.get<ApiEnvelope<ModelReferences>>(
    `${await basePath()}/models/${modelId}/references`,
  );
  return res.data;
}
