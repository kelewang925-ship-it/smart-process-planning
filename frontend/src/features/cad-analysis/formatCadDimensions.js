const dimensionNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });

export function formatCadDimensions(sizeMm) {
  if (!Array.isArray(sizeMm) || sizeMm.length !== 3
    || !sizeMm.every(value => Number.isFinite(value) && value >= 0)) return null;
  return `${sizeMm.map(value => dimensionNumber.format(value)).join(' × ')} mm`;
}
