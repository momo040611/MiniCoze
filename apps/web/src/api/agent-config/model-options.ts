// 智能体可选模型列表
//
// 设计要点：
// - 第一项恒为「系统默认」：选择后清空 workspaceModelId，由后端回落到
//   工作区默认模型 → 内置 DeepSeek（环境变量配置），即系统自带的默认模型。
// - 其余项来自「设置 → 模型管理」里用户自行添加的工作区模型，value 是
//   WorkspaceModel.id，保存时写入 Agent.workspaceModelId。
// - 末项提供跳到模型管理的快捷入口，方便在配置 Agent 时直接新增模型。
import { listWorkspaceModels } from '../model-management';

export interface ModelOption {
  label: string
  value: string
}

/**
 * 内置 DeepSeek 的 legacy 模型名：用于创建 Agent 时初始化 model 字段，
 * 同时也是后端运行时解析链最后一层的兜底。不要改成下拉里的哨兵值。
 */
export const DEFAULT_AGENT_MODEL = 'deepseek-v4-flash'

/** 「系统默认」在下拉中的哨兵值；保存时映射为 workspaceModelId = null。 */
export const SYSTEM_DEFAULT_MODEL_VALUE = '__system_default__'

export const SYSTEM_DEFAULT_MODEL_OPTION: ModelOption = {
  label: '系统默认（DeepSeek）',
  value: SYSTEM_DEFAULT_MODEL_VALUE,
}

/** 「管理模型」快捷入口的哨兵值；不会写入任何保存状态。 */
export const MANAGE_MODELS_VALUE = '__manage_models__'

export const MANAGE_MODELS_OPTION: ModelOption = {
  label: '管理模型…',
  value: MANAGE_MODELS_VALUE,
}

/** 接口不可用时的静态兜底，保证下拉至少有一项可用，页面不会白屏。 */
export const MODEL_OPTIONS: ModelOption[] = [SYSTEM_DEFAULT_MODEL_OPTION]

/**
 * 把下拉选中值转换成后端需要的 workspaceModelId。
 * 「系统默认」→ null（清空引用，走后端默认解析链）。
 */
export function toWorkspaceModelId(selection: string): string | null {
  if (
    !selection ||
    selection === SYSTEM_DEFAULT_MODEL_VALUE ||
    selection === MANAGE_MODELS_VALUE
  ) return null
  return selection
}

/**
 * 把下拉选中值转换成可以传给后端的**真实模型名**。
 * 内部占位值（__system_default__ / __manage_models__）返回 undefined，
 * 表示「不覆盖模型」，由后端按已保存配置解析。
 */
export function toRuntimeModelName(selection?: string): string | undefined {
  if (!selection) return undefined
  const trimmed = selection.trim()
  if (!trimmed || trimmed.startsWith('__')) return undefined
  return trimmed
}

/**
 * 拉取 Agent 配置页的模型下拉选项。
 * 只展示启用中的工作区模型；工作区默认模型额外标注，便于区分「系统默认」与「工作区默认」。
 * 任一接口异常都降级为仅「系统默认」，不阻塞 Agent 配置页。
 */
function unavailableOption(selection: string): ModelOption {
  return { label: '当前模型已停用或删除，请重新选择', value: selection }
}

/**
 * @param currentSelection Agent 当前保存的 workspaceModelId。若它已停用/被删除，
 *   额外插入一个占位项，避免下拉把原始 ID 当作模型名显示出来。
 */
export async function getAgentModelOptions(
  currentSelection?: string,
): Promise<ModelOption[]> {
  const validSelection =
    currentSelection &&
    currentSelection !== SYSTEM_DEFAULT_MODEL_VALUE &&
    currentSelection !== MANAGE_MODELS_VALUE
      ? currentSelection
      : undefined
  try {
    const models = await listWorkspaceModels()
    const available = models
      .filter((m) => m.enabled !== false)
      .map<ModelOption>((m) => ({
        label: m.isDefault ? `${m.displayName}（工作区默认）` : m.displayName,
        value: m.id,
      }))
    const options: ModelOption[] = [SYSTEM_DEFAULT_MODEL_OPTION, ...available]
    if (validSelection && !available.some((o) => o.value === validSelection)) {
      options.push(unavailableOption(validSelection))
    }
    options.push(MANAGE_MODELS_OPTION)
    return options
  } catch {
    const options: ModelOption[] = [SYSTEM_DEFAULT_MODEL_OPTION]
    if (validSelection) options.push(unavailableOption(validSelection))
    options.push(MANAGE_MODELS_OPTION)
    return options
  }
}
