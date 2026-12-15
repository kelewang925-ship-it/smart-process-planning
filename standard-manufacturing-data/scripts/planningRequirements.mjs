// Offline, for pinned development samples only. Never modify a V2 draft or confer review status.
import assert from 'node:assert/strict';
import { validManufacturingValue } from '../../frontend/src/api/cad/manufacturingValues.js';

const near = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-5;
const dot = (a, b) => a.reduce((sum, n, i) => sum + n * b[i], 0);
const delta = (a, b) => a.map((n, i) => n - b[i]);
const sameSet = (a, b) => new Set(a).size === a.length && a.length === b.length && a.every(id => b.includes(id));
const mark = faces => faces.map(face => 'F' + Number(face.id.split('-F')[1])).join('/');

// A datum, a form tolerance or a repeated dimension cannot be associated by proximity.
// Only test the nominated surfaces, never search the model for a convenient matching value.
function dimensionWitnesses(faces, nominal, owner) {
  const planes = [], cylinders = [];
  for (const face of faces) {
    if (face.kind === 'plane') {
      // End faces split by slots form one support plane only within the same root.
      const group = planes.find(([first]) => owner.get(first.id) === owner.get(face.id)
        && near(dot(first.surface.normal, face.surface.normal), 1)
        && near(dot(first.surface.normal, delta(face.centerMm, first.centerMm)), 0));
      if (group) group.push(face);
      else planes.push([face]);
    } else if (face.kind === 'cylinder' && near(2 * face.surface.radiusMm, nominal)) {
      const { axisDir, axisPoint } = face.surface;
      const group = cylinders.find(([first]) => {
        const offset = delta(first.surface.axisPoint, axisPoint);
        return first.surface.side === face.surface.side && owner.get(first.id) === owner.get(face.id)
          && face.adjacentFaceIds.includes(first.id) && first.adjacentFaceIds.includes(face.id)
          && near(Math.abs(dot(axisDir, first.surface.axisDir)), 1)
          && near(Math.hypot(...delta(offset, axisDir.map(n => n * dot(offset, axisDir)))), 0);
      });
      if (group) group.push(face);
      else cylinders.push([face]);
    }
  }
  const witnesses = cylinders.map(group => ({ type: 'DIAMETER', faces: group }));
  for (const [i, a] of planes.entries()) for (const b of planes.slice(i + 1)) {
    const normal = a[0].surface.normal;
    if (near(Math.abs(dot(normal, b[0].surface.normal)), 1)
      && near(Math.abs(dot(normal, delta(a[0].centerMm, b[0].centerMm))), nominal)) {
      witnesses.push({ type: 'LENGTH', faces: [...a, ...b] });
    }
  }
  return witnesses;
}

function dimension(row, audit, faces, owner, design) {
  const { recognizedFields: f, checks, issues } = audit;
  const dim = row.rawFields.dimension_limit;
  assert(near(dim.nominalValue, f.nominalValue) && f.nominalValue > 0, row.id);
  assert.deepEqual(f.rawLimits, { lower: dim.lower ?? null, upper: dim.upper ?? null });
  checks.push('原生公称读数 ' + f.nominalValue);
  if (dim.limitsSpecified) {
    assert(Number.isFinite(dim.lower) && Number.isFinite(dim.upper) && dim.lower <= dim.upper, row.id);
    checks.push('Limits 下/上读数 ' + dim.lower + '/' + dim.upper);
    issues.push('偏差或极限尺寸的表示方式待核，保留读数，未换算公差');
  } else issues.push('未读出公差，不能视为未注公差');
  if (f.parameterLimits) {
    const { LowerLimit, UpperLimit, TabulatedValue } = row.annotationParameters;
    assert.deepEqual(f.parameterLimits, { lower: LowerLimit, upper: UpperLimit });
    assert.equal(TabulatedValue, f.fitDesignation);
    checks.push('同名参数 ' + TabulatedValue + ' 下/上读数 ' + LowerLimit + '/' + UpperLimit);
    if (LowerLimit !== dim.lower || UpperLimit !== dim.upper) {
      assert(row.conflict && row.issues.includes('LIMIT_REPRESENTATION_CONFLICT'), row.id);
      issues.push('两个来源的上下读数不一致，保留双方证据，核对设计列表值、表示方式及有效图样');
      if (dim.symmetric && !near(dim.lower, -dim.upper)) issues.push('对称标志与原生读数不符');
    }
  }
  if (!f.unit || row.conflict) {
    if (!f.unit) issues.push('标注单位未明确');
    return;
  }
  assert(f.unit === 'mm' && design.dimensionUnits.unit === f.unit
    && f.unitStatus === design.dimensionUnits.status && f.unitStatus === 'INFERRED_BY_PART_PARAMETERS', row.id);
  checks.push(design.dimensionUnits.source);
  const witnesses = dimensionWitnesses(faces, f.nominalValue, owner);
  for (const hit of witnesses) checks.push(mark(hit.faces)
    + (hit.type === 'LENGTH' ? ' 平行面间距 ' : ' 圆柱直径 ') + f.nominalValue + ' mm');
  if (witnesses.length !== 1 || !sameSet(witnesses[0].faces.map(x => x.id), faces.map(x => x.id))) {
    issues.push('候选范围内的同值几何不能唯一定位，不分摊至多个特征');
    return;
  }
  const hit = witnesses[0];
  assert(f.dimensionHypotheses.length === 1 && f.dimensionHypotheses[0].type === hit.type, row.id);
  audit.normalizedValue = { dimensionType: hit.type === 'LENGTH' ? 'linear' : 'diameter',
    nominalValue: f.nominalValue, unit: f.unit, unitStatus: f.unitStatus, dimensionTypeStatus: 'GEOMETRY_SUPPORTED' };
  issues.push('仅采用公称值，尺寸类型和指引范围由候选几何支持，须复核原标注');
  const noMapping = faces.some(face => !['VERIFIED', 'HIGH_CONFIDENCE'].includes(face.nativeMapping?.status));
  if (noMapping && !verifiedPair(row, faces)) {
    issues.push('缺少可靠的原生面映射，保留结构值待核');
    return;
  }
  audit.scope = 'face';
  audit.faceIds = faces.map(face => face.id);
  audit.featureIds = [...new Set(faces.map(face => owner.get(face.id)))];
  assert(audit.featureIds.every(Boolean) && sameSet(audit.featureIds,
    row.featureIds.length ? row.featureIds : row.candidateFeatureIds), row.id);
  audit.accepted = true;
}

function verifiedPair(row, faces) {
  const t = row.targetCheck;
  return faces.length === 2 && faces[0].adjacentFaceIds.includes(faces[1].id)
    && faces[1].adjacentFaceIds.includes(faces[0].id)
    && t?.method === 'CATIA_BREP_FEATURE_AND_ADJACENT_SURFACES'
    && ['HIGH_CONFIDENCE', 'CANDIDATE'].includes(t.geometryMappingStatus)
    && Number.isFinite(t.areaRelativeError) && t.areaRelativeError >= 0 && t.areaRelativeError <= 1e-5
    && Number.isFinite(t.centroidDistanceMm) && t.centroidDistanceMm >= 0 && t.centroidDistanceMm <= 1e-4;
}

function thread(row, audit, faces) {
  const { recognizedFields: f, rawFields: raw, checks, issues } = audit;
  assert(f.designation === raw.外螺纹描述 && f.designation === row.rawText && raw.活动 === true
    && f.diameter === raw.内螺纹直径 && f.pitch === raw.螺距 && f.designDepth === raw.内螺纹深度
    && f.boreDiameter === raw.直径 && f.unit === 'mm' && f.length == null, row.id);
  const axis = faces[0].surface.axisDir.findIndex(n => near(Math.abs(n), 1));
  assert(axis >= 0 && faces.every(face => face.kind === 'cylinder' && face.surface.side === 'internal'
    && near(2 * face.surface.radiusMm, f.boreDiameter) && near(Math.abs(face.surface.axisDir[axis]), 1)), row.id);
  const span = Math.max(...faces.map(face => face.boundsMm[axis + 3])) - Math.min(...faces.map(face => face.boundsMm[axis]));
  assert(near(span, row.targetCheck.cylinderExtentMm), row.id);
  checks.push(f.designation + ' 螺距 ' + f.pitch + ' mm，设计深度 ' + f.designDepth + ' mm',
    mark(faces) + ' 底孔直径 ' + f.boreDiameter + ' mm，沿 ' + 'XYZ'[axis] + ' 包围跨度 ' + Number(span.toFixed(6)) + ' mm');
  issues.push('仅供识别设计参数，孔活动状态不等于螺纹功能启用，未给定有效牙长');
  if (span + 1e-5 < f.designDepth) {
    assert(row.conflict && row.issues.includes('THREAD_DEPTH_EXCEEDS_CYLINDER_EXTENT_CONFLICT'), row.id);
    issues.push('设计深度大于候选圆柱跨度，核实相交开口、孔段范围及功能状态，禁止截短或自动改值');
    return;
  }
  if (verifiedPair(row, faces)) {
    audit.normalizedValue = { designation: f.designation, diameter: f.diameter, pitch: f.pitch,
      unit: 'mm', length: null, activationStatus: 'UNRESOLVED' };
    audit.accepted = true;
  } else issues.push('底孔定位缺少可靠的同源几何支持');
}

function annotation(row, audit, faces, model) {
  const { recognizedFields: f, rawFields: raw, checks, issues } = audit;
  if (row.kind === 'surface_roughness') {
    assert(near(Number(row.rawText), f.value) && raw.roughness.fields[0] === row.rawText, row.id);
    checks.push('原始读数 ' + row.rawText);
    issues.push('局部粗糙度参数、单位和目标面未恢复，不套用未注条款');
  } else if (row.kind === 'datum') {
    if (f.label) {
      assert(raw.datum_simple.label === f.label && f.label === row.annotationParameters.Label
        && model.datums.some(d => d.requirementId === row.id && d.label === f.label), row.id);
      audit.normalizedValue = { label: f.label, datumType: f.datumType, targets: [] };
      checks.push('简单基准标识 ' + f.label);
      issues.push('基准目标未定位，不能根据轴线或邻近标注指定');
    } else if (f.datumReferences?.length) {
      for (const { label, order, datumAnnotationId } of f.datumReferences) {
        assert(label === raw.reference_frame.datums[order - 1] && label === row.annotationParameters['Box' + order]
          && model.datums.some(d => d.id === datumAnnotationId && d.label === label), row.id);
        checks.push('第 ' + order + ' 位引用 ' + label + '，对应 ' + datumAnnotationId);
      }
      issues.push('关联的形位公差框格未读出，不构造约束关系');
    } else issues.push('基准参考系不可读');
  } else if (row.kind === 'geometric_tolerance') {
    if (!raw.tolerance_zone) {
      issues.push('非语义形位框缺少符号、数值与基准信息');
      return;
    }
    const p = row.annotationParameters;
    assert(near(raw.tolerance_zone.value, f.value) && near(p.TolNumValue, f.value) && p.TolNumUnit === f.unit
      && row.nativeType.toLowerCase() === ('FTA_' + f.toleranceType).toLowerCase(), row.id);
    checks.push(f.toleranceType + ' ' + f.value + ' ' + f.unit + '，' + raw.tolerance_zone.form);
    if (f.datumStatus === 'NOT_APPLICABLE') audit.normalizedValue = f;
    else issues.push('未读出基准引用，不能假设为 A');
    if (p.ResNumValue != null) issues.push('辅助参数启用情况待核，不据此设定局部公差');
    issues.push('无法唯一定位被约束要素');
  } else if (row.kind === 'technical_note') {
    assert(raw.text.text === row.rawText && f.text === row.rawText, row.id);
    const radius = /^R([\d.]+)抛光$/.exec(row.rawText);
    if (radius && verifiedPair(row, faces) && faces.every(face => face.kind === 'torus'
      && near(face.surface.minorRadiusMm, Number(radius[1])) && face.nativeMapping?.nativeFaceId === row.targetCheck.nativeFaceId)) {
      checks.push(mark(faces) + ' 同源相邻过渡面，小半径与 ' + radius[0] + ' 一致');
      issues.push('仅取抛光原文，验收依据及作用边界待核，不推算粗糙度');
      audit.normalizedValue = { text: row.rawText };
      audit.accepted = true;
    } else issues.push('缺少可靠的作用面或区域');
  } else assert.fail('尚无校核规则 ' + row.id);
}

function clause(row, audit, faces, model) {
  const { recognizedFields: f, checks, issues } = audit;
  const text = row.rawText.trim();
  assert(text && (!f.standardRef || text.includes(f.standardRef)) && (!f.text || text === f.text), row.id);
  checks.push('原文 ' + text);
  if (row.kind === 'material') {
    const m = model.design.material;
    assert(row.id === m.requirementId && f.grade === m.grade && f.standard === m.standard
      && text === m.grade + '/' + m.standard, row.id);
    audit.normalizedValue = { grade: m.grade, standard: m.standard, condition: null };
    issues.push('未核定材料状态及密度，不投影物性参数');
  } else if (row.kind === 'technical_note') {
    audit.normalizedValue = { text, ...(f.standardRef && { standardRef: f.standardRef }) };
    if (f.designStage) {
      assert(text.startsWith(f.designStage), row.id);
      audit.normalizedValue.designStage = f.designStage;
    }
    if (f.radiusRange) issues.push('尖边半径单位及适用范围待核，仅保留原文');
    if (f.applicability) issues.push('条件条款不证明存在 MJ 螺纹');
    if (f.angle != null) {
      assert(text.includes(f.angle + '°') && f.unit === 'deg', row.id);
      Object.assign(audit.normalizedValue, { angle: f.angle, unit: f.unit });
      issues.push('仅适用于原文规定的螺纹孔口，须核实具体位置');
    }
  } else if (row.kind === 'heat_treatment') {
    if (f.hardnessRange) {
      assert(text.replace(/\s/g, '').replace('-', '~') === f.hardnessScale + f.hardnessRange.join('~'), row.id);
      issues.push('硬度范围明确，不能据此推断热处理方法');
    } else if (f.inspectionClass) {
      assert(text.includes(f.inspectionClass), row.id);
      issues.push('检查标准与等级明确，未指定热处理方法');
    } else {
      assert(text.includes(f.afterDesignText + '后') && text.includes(f.temperature + f.unit + '±' + f.temperatureTolerance + f.unit)
        && text.includes(f.method) && f.unit === '°C', row.id);
      audit.normalizedValue = f;
      issues.push('时效保持时间待核');
    }
  } else if (row.kind === 'surface_treatment') {
    assert(text.includes(f.method), row.id);
    audit.normalizedValue = { method: f.method, conditions: text };
    if (f.coatingThicknessRange) {
      const [lo, hi] = f.coatingThicknessRange;
      assert(lo > 0 && hi >= lo && text.replace('～', '~').includes(lo + '~' + hi + (f.unit ?? ''))
        && text.includes('Φ' + f.diameter + f.fitDesignation) && text.includes('尺寸包括镀层')
        && faces.length && faces.every(face => face.kind === 'cylinder'
          && face.surface.side === 'external' && near(2 * face.surface.radiusMm, f.diameter)), row.id);
      checks.push(mark(faces) + ' 外圆与原文公称直径相符，仅作为覆盖范围候选');
      if (f.unit === 'mm') Object.assign(audit.normalizedValue, { coatingThicknessRange: [lo, hi], unit: f.unit });
      else issues.push('镀层厚度单位未明确，未写入数值约束');
      if (f.permittedRegion) issues.push('许可区域 ' + f.permittedRegion + ' 边界待核');
    }
    issues.push('镀层及其余表面的实际范围待核，不依据同径自动关联');
  } else if (row.kind === 'general_tolerance') {
    issues.push('标准等级和适用范围待核，不自动套用标准值');
  } else if (row.kind === 'general_roughness') {
    assert(text.includes(f.parameter + f.value), row.id);
    issues.push('未注粗糙度的单位与适用范围待核');
  } else assert.fail('尚无校核规则 ' + row.id);
  audit.accepted = row.scope === 'part' && !!audit.normalizedValue;
}

export function planningRequirements(model, features = model.features) {
  const geometry = new Map(model.geometry.faces.map(face => [face.id, face]));
  const owner = new Map();
  for (const feature of features) {
    if (feature.machiningRoot === false || feature.status === 'geometry_reference') continue;
    for (const id of feature.faceIds) {
      assert(!owner.has(id) && geometry.has(id), id);
      owner.set(id, feature.id);
    }
  }
  const review = model.requirements.map(row => {
    const { id, nativeId, kind, isPmi, rawText, rawFields, scope, candidateFaceIds, candidateFeatureIds, conflict } = row;
    assert(row.confirmationStatus === 'pending' && !row.review && row.normalizedValue == null
      && row.candidates.length === 1 && row.candidates[0].kind === kind, id);
    assert.equal(row.candidates[0].candidateId, id + ':source');
    assert(row.evidence.length && row.evidence.every((e, i) => e.id === id + ':evidence:' + i
      && e.ref && e.jobId === model.source.jobId), id);
    for (const [faceIds, featureIds] of [[row.faceIds, row.featureIds], [candidateFaceIds, candidateFeatureIds]]) {
      assert(new Set(faceIds).size === faceIds.length && faceIds.every(fid => geometry.has(fid)), id);
      assert(sameSet(featureIds, [...new Set(faceIds.map(fid => owner.get(fid)).filter(Boolean))]), id);
    }
    const audit = { id, nativeId: nativeId ?? null, isPmi, kind, scope, rawText, rawFields: rawFields ?? null,
      recognizedFields: row.candidates[0].recognizedFields, normalizedValue: null,
      candidateFaceIds, candidateFeatureIds, faceIds: row.faceIds, featureIds: row.featureIds,
      evidenceIds: row.evidence.map(e => e.id), sourceIssues: row.issues, conflict,
      trust: isPmi ? 'PMI_RECONSTRUCTED' : 'SOURCE_EXTRACTED', accepted: false, checks: [], issues: [] };
    const faces = (row.faceIds.length ? row.faceIds : candidateFaceIds).map(fid => geometry.get(fid));
    if (kind === 'dimensional_size') dimension(row, audit, faces, owner, model.design);
    else if (kind === 'thread') thread(row, audit, faces);
    else if (isPmi) annotation(row, audit, faces, model);
    else clause(row, audit, faces, model);
    if (row.issues.includes('NATIVE_TPS_FAILURE')) {
      audit.issues.push('原生状态为' + row.tpsStatus + '，需复核标注及关联');
      audit.accepted = false;
    }
    if (audit.normalizedValue) assert(validManufacturingValue(kind, audit.normalizedValue), id);
    if (audit.accepted) {
      assert(!conflict && audit.normalizedValue && ['part', 'face'].includes(audit.scope), id);
      if (audit.scope === 'face') {
        assert(audit.faceIds.length && sameSet(audit.featureIds,
          [...new Set(audit.faceIds.map(fid => owner.get(fid)).filter(Boolean))]), id);
      } else assert(model.globalRequirements.includes(id) && !audit.faceIds.length && !audit.featureIds.length, id);
    }
    return audit;
  });
  const requirements = review.filter(r => r.accepted).map(
    ({ id, kind, scope, faceIds, featureIds, normalizedValue, evidenceIds, rawText, trust, checks, issues }) =>
      ({ id, kind, scope, faceIds, featureIds, normalizedValue, evidenceIds, rawText, trust, checks, issues }));
  const globalRequirements = requirements.filter(r => r.scope === 'part').map(r => r.id);
  // Simple labels and ordered frame members are readable. Neither capture locates a datum target.
  const datumEvidence = review.filter(r => r.kind === 'datum').map(
    ({ id, recognizedFields, evidenceIds, checks, issues }) =>
      ({ id, ...recognizedFields, evidenceIds, checks, issues, trust: 'UNRESOLVED', usableForSetup: false }));
  return { requirements, globalRequirements, datums: [], datumEvidence, review };
}
