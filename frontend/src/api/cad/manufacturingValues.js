export const MANUFACTURING_KIND_LABELS = {
  dimensional_size: '尺寸', geometric_tolerance: '形位公差', surface_roughness: '表面粗糙度', datum: '基准',
  thread: '螺纹', material: '材料', heat_treatment: '热处理', surface_treatment: '表面处理',
  general_tolerance: '一般公差', general_roughness: '一般粗糙度', technical_note: '技术说明', other: '其他',
};
export const MANUFACTURING_KINDS = Object.keys(MANUFACTURING_KIND_LABELS);
export const GEOMETRIC_TOLERANCE_LABELS = {
  Coaxiality: '同轴度', Concentricity: '同心度', Flatness: '平面度', Straightness: '直线度',
  Roundness: '圆度', Cylindricity: '圆柱度', Circularity: '圆度', Parallelism: '平行度',
  Perpendicularity: '垂直度', Angularity: '倾斜度', Position: '位置度', Symmetry: '对称度',
  CircularRunout: '圆跳动', TotalRunout: '全跳动', ProfileOfLine: '线轮廓度', ProfileOfSurface: '面轮廓度',
};
const toleranceTypesByLabel = Object.fromEntries(Object.entries(GEOMETRIC_TOLERANCE_LABELS)
  .map(([type, label]) => [label, type]));
const tolerancesWithDatum = new Set(['Coaxiality', 'Concentricity', 'Parallelism', 'Perpendicularity',
  'Angularity', 'Symmetry', 'CircularRunout', 'TotalRunout']);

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

export function recoverFrameMagnitude(candidate) {
  const rows = candidate.layout?.rows;
  if (candidate.kind !== 'geometric_tolerance' || rows?.length !== 1) return undefined;
  const readings = (rows[0].find(cell => cell.role === 'value')?.readings ?? [])
    .filter(reading => reading.score >= 0.8);
  if (readings.length < 2 || !readings.some(reading => /[，．０-９]/.test(reading.text))) return undefined;
  const values = readings.map(reading => {
    const text = reading.text?.trim().replace(/[０-９]/g, char => String(char.charCodeAt(0) - 0xff10))
      .replace(/[，,．]/g, '.');
    return /^\d+\.\d+$/.test(text) ? Number(text) : NaN;
  });
  return values.every(value => Number.isFinite(value) && value === values[0]) ? values[0] : undefined;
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
  if (kind === 'datum' && text(rawText)) {
    const label = rawText.trim().toUpperCase();
    if (/^[A-Z]{1,2}$/.test(label)) return { label, datumType: 'feature', targets: [] };
  }
  if (kind === 'geometric_tolerance' && text(rawText)) {
    const match = /^([\u4e00-\u9fff]+)[\s,，、:：]*([⌀ØøΦφ∅R])?\s*(\d+(?:[.,]\d+)?)\s*(mm|deg|°)(?:[\s,，、:：]*基准\s*([A-Z]{1,2}(?:[\s,，、]+[A-Z]{1,2})*))?$/i.exec(rawText.trim());
    if (match) {
      const [, name, symbol, amount, unit, datumText] = match;
      const toleranceType = toleranceTypesByLabel[name];
      const zoneShape = symbol ? symbol.toUpperCase() === 'R' ? 'radius' : 'diametrical' : null;
      if (!toleranceType || (tolerancesWithDatum.has(toleranceType) && !datumText)
        || (['Coaxiality', 'Concentricity'].includes(toleranceType) && zoneShape !== 'diametrical')) return null;
      const datumReferences = datumText ? datumText.toUpperCase().split(/[\s,，、]+/).map((label, index) => ({ label, order: index + 1 })) : [];
      const value = {
        toleranceType,
        value: Number(amount.replace(',', '.')),
        unit: unit === '°' ? 'deg' : unit.toLowerCase(),
        ...(zoneShape && { zoneShape }),
        datumReferences,
      };
      return validManufacturingValue(kind, value) ? value : null;
    }
  }
  if (kind === 'thread' && text(rawText)) {
    const match = /^(MJ?)\s*(\d+(?:\.\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)(?:\s*[-−–]\s*(\d{1,2}[a-z](?:\d{1,2}[a-z])?))?\s*(?:mm)?$/i.exec(rawText.trim());
    if (match) {
      const [, profile, diameterText, pitchText, toleranceClass] = match;
      const designation = `${profile.toUpperCase()}${diameterText}×${pitchText}${toleranceClass ? `-${toleranceClass}` : ''}`;
      const value = { designation, diameter: Number(diameterText), pitch: Number(pitchText), unit: 'mm',
        ...(toleranceClass && { toleranceClass }) };
      return validManufacturingValue(kind, value) ? value : null;
    }
  }
  if (kind === 'surface_roughness' || kind === 'general_roughness') {
    const match = /^(Ra|Rz|Rq|Rt|Rmax)\s*(\d+(?:\.\d+)?|\.\d+)\s*(?:μm|µm|um)$/.exec(rawText);
    if (match) return { parameter: match[1], value: Number(match[2]), unit: 'um' };
  }
  if (kind === 'dimensional_size') {
    const match = /^(⌀|Ø|ø|Φ|φ|R)?\s*(-?(?:\d+(?:\.\d+)?|\.\d+))\s*(?:([A-Za-z]{1,2}\d{1,2})\s*)?(.*?)\s*(mm|deg|°)$/.exec(rawText?.trim());
    if (match) {
      const [, symbol, nominal, fitDesignation, deviationText, unit] = match;
      const value = { dimensionType: symbol === 'R' ? 'radius' : symbol ? 'diameter' : ['deg', '°'].includes(unit) ? 'angle' : 'linear',
        nominalValue: Number(nominal), unit: unit === '°' ? 'deg' : unit, ...(fitDesignation && { fitDesignation }) };
      if (deviationText) {
        const symmetric = /^±\s*(\d+(?:\.\d+)?|\.\d+)$/.exec(deviationText);
        if (symmetric) {
          value.upperDeviation = Number(symmetric[1]);
          value.lowerDeviation = 0 - value.upperDeviation;
        } else {
          const pair = deviationText.replace(/^\((.*)\)$/, '$1').replace(/−/g, '-').trim();
          const deviations = /^([+-]?\s*(?:\d+(?:\.\d+)?|\.\d+))\s*\/\s*([+-]?\s*(?:\d+(?:\.\d+)?|\.\d+))$/.exec(pair);
          if (!deviations) return null;
          value.upperDeviation = Number(deviations[1].replace(/\s/g, '')) + 0;
          value.lowerDeviation = Number(deviations[2].replace(/\s/g, '')) + 0;
        }
      }
      return validManufacturingValue(kind, value) ? value : null;
    }
  }
  return null;
}

export function canonicalJson(value) {
  return JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}

