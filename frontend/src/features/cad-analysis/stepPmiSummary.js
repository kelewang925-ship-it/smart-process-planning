const graphicKinds = {
  'surface roughness': 'roughness', datum: 'datum', 'general dimension': 'dimension', 'linear dimension': 'dimension',
  'general tolerance': 'tolerance', flatness: 'tolerance', straightness: 'tolerance', circularity: 'tolerance',
  cylindricity: 'tolerance', circular_runout: 'tolerance', 'circular runout': 'tolerance', 'total runout': 'tolerance',
  concentricity: 'tolerance', coaxiality: 'tolerance', perpendicularity: 'tolerance', parallelism: 'tolerance',
  symmetry: 'tolerance', angularity: 'tolerance', position: 'tolerance', 'surface profile': 'tolerance', 'line profile': 'tolerance',
};

export function stepPmiKind(row) {
  if (row.geometricTolerance || row.annotationType === 'geometric_tolerance') return 'tolerance';
  if (row.surfaceTexture) return 'roughness';
  if (row.dimension) {
    const dimension = row.dimension;
    return [dimension.lowerDeviation, dimension.upperDeviation, dimension.lowerLimit, dimension.upperLimit].some(value => value != null)
      || dimension.hasFitDesignation ? 'tolerance' : 'dimension';
  }
  if (row.annotationType === 'datum') return 'datum';
  return graphicKinds[row.presentation?.sourceCategory?.trim().toLowerCase()] ?? 'other';
}

export function exactStepPmiFaceIds(row) {
  return [...new Set((row.references ?? []).filter(ref => ref.mappingStatus === 'exact').flatMap(ref => ref.faceIds ?? []))];
}

export function linkedStepPmi(rows, faceIds) {
  const selected = new Set(faceIds);
  return selected.size ? rows.filter(row => exactStepPmiFaceIds(row).some(id => selected.has(id))) : [];
}

export function stepPmiWithinSelection(rows, faceIds) {
  const selected = new Set(faceIds);
  if (!selected.size) return [];
  return rows.filter(row => row.references?.length && row.references.every(ref =>
    ref.mappingStatus === 'exact' && ref.faceIds?.length && ref.faceIds.every(id => selected.has(id))));
}

export function groupStepPmi(rows, kindFor = stepPmiKind) {
  const groups = { tolerance: [], roughness: [], dimension: [], datum: [], other: [] };
  for (const row of rows) groups[kindFor(row)].push(row);
  return groups;
}

export function graphicPmiValues(audit) {
  if (audit?.status !== 'pending') return [];
  return (audit.candidates ?? []).flatMap(candidate => {
    if (candidate.evidenceStatus !== 'linked_to_job') return [];
    const value = candidate.normalizedValue ?? {};
    const dimensionHasTolerance = value.fitDesignation || value.lowerDeviation != null || value.upperDeviation != null;
    const kind = {
      dimensional_size: dimensionHasTolerance ? 'tolerance' : 'dimension',
      geometric_tolerance: 'tolerance',
      surface_roughness: 'roughness',
      datum: 'datum',
    }[candidate.kind];
    const rawText = typeof candidate.rawText === 'string' ? candidate.rawText.trim() : '';
    const toleranceTypes = { CircularRunout: '圆跳动', Concentricity: '同心度', Coaxiality: '同轴度',
      Perpendicularity: '垂直度', Parallelism: '平行度', Symmetry: '对称度',
      Flatness: '平面度', Position: '位置度', ProfileOfSurface: '面轮廓度',
      Straightness: '直线度', Circularity: '圆度', Cylindricity: '圆柱度', ProfileOfLine: '线轮廓度',
      Angularity: '倾斜度', TotalRunout: '全跳动', Radius: '半径', MaterialModifier: '公差修饰符' };
    const typeLabel = value.toleranceType ? toleranceTypes[value.toleranceType] ?? value.toleranceType
      : value.toleranceTypeCandidates?.map(type => toleranceTypes[type] ?? type).join('／');
    const zonePrefix = { diametrical: '⌀', radius: 'R' }[value.zoneShape] ?? '';
    const text = rawText || (candidate.kind === 'geometric_tolerance' ? [
      typeLabel, Number.isFinite(value.value) ? `${zonePrefix}${value.value}` : null,
      value.unit, ...((value.datumReferences ?? []).map(datum => datum.label)),
    ].filter(item => item != null).join(' · ') : [
      value.parameter ?? value.toleranceType ?? value.label,
      value.nominalValue ?? value.value,
      value.fitDesignation, value.unit,
    ].filter(item => item != null).join(' '));
    return kind && text ? [{ id: candidate.candidateId, text,
      source: `${candidate.recognitionMethod || '图形 PMI'} · 待核对`, kind }] : [];
  });
}

export function hasStepPmiValue(row) {
  const dimension = row.dimension;
  return [dimension?.nominalValue, dimension?.lowerLimit, dimension?.upperLimit, row.geometricTolerance?.value,
    row.surfaceTexture?.value].some(Number.isFinite) || Boolean(row.datum?.label);
}

export function catiaPmiValue(row, kind, annotations = []) {
  // Compare names only within the CATIA package imported with this job.
  const name = row.presentation?.name ?? row.semanticName;
  if (!name || !exactStepPmiFaceIds(row).length) return null;
  const matches = annotations.filter(item => item.name === name);
  if (matches.length !== 1) return null;
  const [item] = matches;
  const sourceKind = item.kind?.trim().toLowerCase();
  const graphicCategory = row.presentation?.sourceCategory?.trim().toLowerCase();
  const matchingTolerance = graphicKinds[sourceKind] === 'tolerance'
    && sourceKind.replaceAll('_', ' ') === graphicCategory?.replaceAll('_', ' ');
  if (kind === 'tolerance' && (item.kind === 'annotation' || matchingTolerance)
    && /^\d+(?:\.\d+)?\s*(?:mm|°)$/i.test(item.tolerance?.value ?? '')) {
    return item.tolerance.value.trim();
  }
  if (kind === 'roughness' && item.kind === 'surface_roughness' && /^(?:Ra|Rz)\s*\d+(?:\.\d+)?$/i.test(item.prefix_suffix ?? '')) {
    return item.prefix_suffix;
  }
  if ((kind === 'dimension' || kind === 'tolerance') && item.kind === 'dimension' && Number.isFinite(item.value)) {
    const fit = item.tolerance?.fit;
    return `${item.is_diameter ? '⌀' : ''}${item.value}${fit ? ` ${fit}` : ''}${item.unit ? ` ${item.unit}` : ''}`;
  }
  return null;
}
