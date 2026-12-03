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

export function groupStepPmi(rows) {
  const groups = { tolerance: [], roughness: [], dimension: [], datum: [], other: [] };
  for (const row of rows) groups[stepPmiKind(row)].push(row);
  return groups;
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
