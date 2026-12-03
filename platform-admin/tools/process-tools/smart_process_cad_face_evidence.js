function main(params) {
  const { jobId, revision, faceIds, faces, features, pmi } = params || {};
  const id = value => typeof value === 'string' && /^[a-z0-9][a-z0-9:#_-]{0,127}$/i.test(value);
  const list = (value, max) => Array.isArray(value) && value.length <= max;
  const rows = value => list(value, 200) && value.every(row => row && id(row.id));
  if (!id(jobId) || !Number.isSafeInteger(revision) || revision < 0
    || !list(faceIds, 30) || !faceIds.length || !faceIds.every(id) || !rows(faces)
    || (features !== undefined && !rows(features)) || (pmi !== undefined && !rows(pmi))) {
    return { success: false, error: 'INVALID_INPUT' };
  }
  const requested = new Set(faceIds);
  const selected = new Set(faces.filter(row => requested.has(row.id)).map(row => row.id));
  const overlap = values => Array.isArray(values) ? values.filter(value => selected.has(value)).slice(0, 30) : [];
  const text = value => typeof value === 'string' ? value.slice(0, 240) : null;
  const faceEvidence = faces.filter(row => selected.has(row.id)).slice(0, 30)
    .map(row => ({ id: row.id, kind: text(row.kind), areaMm2: Number.isFinite(row.areaMm2) ? row.areaMm2 : null,
      pairedFaceId: id(row.pairedFaceId) ? row.pairedFaceId : null }));
  const featureEvidence = features?.filter(row => overlap(row.faceIds).length).slice(0, 30).map(row => {
    const faceRoles = Object.entries(row.faceRoles || {}).slice(0, 20)
      .map(([role, values]) => [role.slice(0, 80), overlap(values)]).filter(([, values]) => values.length);
    return { id: row.id, name: text(row.name), type: text(row.type), status: text(row.status),
      faceIds: overlap(row.faceIds), faceRoles: Object.fromEntries(faceRoles) };
  });
  const pmiEvidence = pmi?.flatMap(row => {
    const faceIds = new Set();
    for (const ref of Array.isArray(row.references) ? row.references.slice(0, 30) : []) {
      if (ref?.mappingStatus === 'exact') for (const match of overlap(ref.faceIds)) faceIds.add(match);
    }
    return faceIds.size ? [{ id: row.id, label: text(row.label), status: text(row.status), value: text(row.value),
      faceIds: [...faceIds] }] : [];
  }).slice(0, 30);
  return { success: true, scope: 'provided_evidence', jobId, revision,
    faces: faceEvidence, missingFaceIds: [...requested].filter(value => !selected.has(value)),
    features: featureEvidence ?? null, pmi: pmiEvidence ?? null };
}
