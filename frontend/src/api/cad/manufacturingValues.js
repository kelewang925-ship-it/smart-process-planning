export const MANUFACTURING_KIND_LABELS = {
  dimensional_size: '尺寸', geometric_tolerance: '形位公差', surface_roughness: '表面粗糙度', datum: '基准',
  thread: '螺纹', material: '材料', heat_treatment: '热处理', surface_treatment: '表面处理',
  general_tolerance: '一般公差', general_roughness: '一般粗糙度', technical_note: '技术说明', other: '其他',
};
export const MANUFACTURING_KINDS = Object.keys(MANUFACTURING_KIND_LABELS);

const number = Number.isFinite;
const text = value => typeof value === 'string' && Boolean(value.trim());
const ordered = (value, lower, upper) =>
  [value[lower], value[upper]].every(item => item == null || number(item))
  && (value[lower] == null || value[upper] == null || value[lower] <= value[upper]);
const dimensionalUnit = unit => ['mm', 'deg'].includes(unit);
const refs = value => Array.isArray(value) && value.every(ref => text(ref?.datumAnnotationId ?? ref?.id ?? ref?.label));

const validators = {
  dimensional_size: v => text(v.dimensionType) && dimensionalUnit(v.unit) && (v.nominalValue == null || number(v.nominalValue))
    && (number(v.nominalValue) || (number(v.lowerLimit) && number(v.upperLimit)))
    && ordered(v, 'lowerDeviation', 'upperDeviation') && ordered(v, 'lowerLimit', 'upperLimit')
    && (v.quantity == null || Number.isSafeInteger(v.quantity) && v.quantity > 0)
    && (v.fitDesignation == null ? !v.hasFitDesignation : text(v.fitDesignation)),
  geometric_tolerance: v => text(v.toleranceType) && v.toleranceType !== 'None' && number(v.value) && v.value >= 0
    && dimensionalUnit(v.unit) && refs(v.datumReferences)
    && (v.frames == null || Array.isArray(v.frames) && v.frames.length > 0
      && v.frames.every(frame => frame && number(frame.value) && frame.value >= 0
        && dimensionalUnit(frame.unit ?? v.unit) && refs(frame.datumReferences ?? []))),
  surface_roughness: v => ['Ra', 'Rz', 'Rq', 'Rt', 'Rmax'].includes(v.parameter) && number(v.value) && v.value >= 0 && v.unit === 'um',
  datum: v => text(v.label) && text(v.datumType) && Array.isArray(v.targets),
  thread: v => text(v.designation) && v.unit === 'mm'
    && ['diameter', 'pitch', 'length'].every(key => v[key] == null || number(v[key]) && v[key] > 0),
  material: v => text(v.grade),
  heat_treatment: v => text(v.method) && (v.hardnessRange == null || text(v.hardnessScale)
    && Array.isArray(v.hardnessRange) && v.hardnessRange.length === 2
    && v.hardnessRange.every(number) && v.hardnessRange[0] <= v.hardnessRange[1]),
  surface_treatment: v => text(v.method) && (v.coatingThickness == null
    || number(v.coatingThickness) && v.coatingThickness >= 0 && v.unit === 'mm'),
  general_tolerance: v => text(v.standardRef) && text(v.class),
  general_roughness: v => validators.surface_roughness(v) || validators.general_tolerance(v),
  technical_note: v => text(v.text),
  other: v => text(v.text),
};

export function validManufacturingValue(kind, value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && Object.hasOwn(validators, kind) && validators[kind](value));
}

const planningValueFields = {
  dimensional_size: ['dimensionType', 'nominalValue', 'unit', 'quantity', 'lowerDeviation', 'upperDeviation', 'lowerLimit',
    'upperLimit', 'fitDesignation', 'modifiers', 'qualifier', 'angularQualifier'],
  geometric_tolerance: ['toleranceType', 'value', 'unit', 'zoneShape', 'zoneModifier', 'zoneModifierValue', 'zoneModifierUnit',
    'datumReferences', 'materialRequirement', 'modifiers', 'frames'],
  surface_roughness: ['parameter', 'value', 'unit', 'materialRemovalRequirement', 'conditions'],
  datum: ['label', 'datumType', 'targets', 'modifiers', 'order'],
  thread: ['designation', 'diameter', 'pitch', 'hand', 'toleranceClass', 'length', 'unit'],
  material: ['grade', 'standard', 'condition'],
  heat_treatment: ['method', 'hardnessScale', 'hardnessRange', 'depth', 'unit'],
  surface_treatment: ['method', 'coatingThickness', 'unit', 'conditions'],
  general_tolerance: ['standardRef', 'class', 'exceptions'],
  general_roughness: ['parameter', 'value', 'unit', 'standardRef', 'class', 'exceptions'],
  technical_note: ['text', 'standardRef'],
  other: ['text'],
};

export function planningManufacturingValue(kind, value) {
  return Object.fromEntries(planningValueFields[kind].filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]));
}

export function stepManufacturingValue(annotation) {
  const { dimension, geometricTolerance, datum, surfaceTexture } = annotation;
  if (dimension) return ['dimensional_size', { ...dimension, dimensionType: dimension.type }];
  if (geometricTolerance) return ['geometric_tolerance', { ...geometricTolerance,
    toleranceType: geometricTolerance.type, datumReferences: geometricTolerance.datumSystem ?? [] }];
  if (datum) return ['datum', { ...datum, datumType: datum.target ? 'target' : 'feature', targets: datum.target ? [datum.target] : [] }];
  if (surfaceTexture) return ['surface_roughness', { ...surfaceTexture, unit: surfaceTexture.unit?.replace(/[μµ]/g, 'u') }];
  return [null, null];
}

export function needsGraphicRecognition(annotation) {
  if (!annotation?.representationTypes?.includes('graphic')) return false;
  const [kind, value] = stepManufacturingValue(annotation);
  return annotation.parseStatus !== 'parsed' || !validManufacturingValue(kind, value);
}

export function reviewedTextValue(kind, rawText) {
  if (['technical_note', 'other'].includes(kind) && text(rawText)) return { text: rawText.trim() };
  if (kind === 'surface_roughness' || kind === 'general_roughness') {
    const match = /^(Ra|Rz|Rq|Rt|Rmax)\s*(\d+(?:\.\d+)?|\.\d+)\s*(?:μm|µm|um)$/.exec(rawText);
    if (match) return { parameter: match[1], value: Number(match[2]), unit: 'um' };
  }
  if (kind === 'dimensional_size') {
    const match = /^(⌀|Ø|Φ|R)?\s*(-?(?:\d+(?:\.\d+)?|\.\d+))\s*(?:([A-Za-z]{1,2}\d{1,2})\s*)?(?:±\s*(\d+(?:\.\d+)?|\.\d+)\s*)?(mm|deg|°)$/.exec(rawText);
    if (match) {
      const [, symbol, nominal, fitDesignation, symmetricDeviation, unit] = match;
      const deviation = Number(symmetricDeviation);
      return { dimensionType: symbol === 'R' ? 'radius' : symbol ? 'diameter' : ['deg', '°'].includes(unit) ? 'angle' : 'linear',
        nominalValue: Number(nominal), unit: unit === '°' ? 'deg' : unit, ...(fitDesignation && { fitDesignation }),
        ...(symmetricDeviation != null && { lowerDeviation: 0 - deviation, upperDeviation: deviation }) };
    }
  }
  return null;
}

export function canonicalJson(value) {
  return JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}

