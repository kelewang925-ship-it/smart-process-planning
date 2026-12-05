const geometryModesByPolicy = {
  OPTIONAL: ['STRUCTURED', 'L2'],
  REQUIRED: ['L2'],
  STRUCTURED_ONLY: ['STRUCTURED'],
};

export function inferenceConfig(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('无效的 CAD 工艺执行配置。');
  const geometryPolicy = value.geometryPolicy ?? 'OPTIONAL';
  if (!Object.hasOwn(geometryModesByPolicy, geometryPolicy)) {
    throw new Error('无效的 CAD 工艺执行配置。');
  }
  return { geometryPolicy, geometryModes: [...geometryModesByPolicy[geometryPolicy]] };
}
