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
  return [...new Set(row.references.filter(ref => ref.mappingStatus === 'exact').flatMap(ref => ref.faceIds))];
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
