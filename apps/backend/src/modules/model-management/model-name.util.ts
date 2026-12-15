// 前端「模型下拉」用 __xxx__ 形式的内部占位值表示特殊选项
// （如 __system_default__ = 系统默认、__manage_models__ = 管理模型入口）。
// 它们只是 UI 状态，不是真实模型名；一旦被当成模型名发给上游 API，
// 会直接返回 400（如 DeepSeek: "The supported API model names are ..."）。
const INTERNAL_PLACEHOLDER_PATTERN = /^__[a-z0-9_]+__$/i;

export function isInternalModelPlaceholder(value: unknown): boolean {
  return (
    typeof value === 'string' && INTERNAL_PLACEHOLDER_PATTERN.test(value.trim())
  );
}

/**
 * 过滤掉空值与内部占位值，返回可安全用于调用的模型名。
 * 返回 undefined 表示「没有有效模型名」，调用方应回落到下一优先级。
 */
export function sanitizeModelName(value?: string | null): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed || isInternalModelPlaceholder(trimmed)) {
    return undefined;
  }
  return trimmed;
}
