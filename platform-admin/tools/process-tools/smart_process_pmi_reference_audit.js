function main(params) {
  const { jobId, revision, annotations, availableFaceIds, offset = 0, limit = 20 } = params || {};
  const id = value => typeof value === 'string' && /^[a-z0-9][a-z0-9:#_-]{0,127}$/i.test(value);
  const ids = (value, max) => Array.isArray(value) && value.length <= max && value.every(id);
  if (!id(jobId) || !Number.isSafeInteger(revision) || revision < 0
    || !Array.isArray(annotations) || annotations.length > 200
    || !annotations.every(row => row && id(row.annotationId) && (row.references === undefined
      || Array.isArray(row.references) && row.references.length <= 30 && row.references.every(ref =>
        ref && typeof ref.mappingStatus === 'string' && (ref.faceIds === undefined || ids(ref.faceIds, 30)))))
    || (availableFaceIds !== undefined && !ids(availableFaceIds, 2000))
    || !Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 30) {
    return { success: false, error: 'INVALID_INPUT' };
  }
  const index = availableFaceIds === undefined ? null : new Set(availableFaceIds);
  const items = annotations.map(({ annotationId, references = [] }) => {
    const exact = new Set(), candidates = new Set(), missing = new Set(), issues = new Set();
    if (!references.length) issues.add('REFERENCES_MISSING');
    for (const reference of references) {
      const faceIds = reference.faceIds ?? [];
      if (reference.mappingStatus !== 'exact') issues.add('REFERENCE_UNRESOLVED');
      if (reference.geometryType === 'edge') issues.add('EDGE_REFERENCE_REVIEW');
      if (reference.geometryType == null) issues.add('GEOMETRY_TYPE_MISSING');
      if (reference.geometryType === 'face' && reference.mappingStatus === 'exact' && !faceIds.length) {
        issues.add('FACE_IDS_MISSING');
      }
      for (const faceId of faceIds) {
        if (index && !index.has(faceId)) missing.add(faceId);
        else if (reference.mappingStatus === 'exact' && reference.geometryType === 'face') exact.add(faceId);
        else candidates.add(faceId);
      }
    }
    if (missing.size) issues.add('FACE_NOT_IN_PROVIDED_INDEX');
    if (references.length && !exact.size) issues.add('NO_EXACT_FACE_REFERENCE');
    const candidateFaceIds = [...candidates].filter(id => !exact.has(id));
    if (exact.size > 30 || candidateFaceIds.length > 30 || missing.size > 30) issues.add('FACE_OUTPUT_TRUNCATED');
    return { annotationId, exactFaceIds: [...exact].slice(0, 30), candidateFaceIds: candidateFaceIds.slice(0, 30),
      missingFaceIds: [...missing].slice(0, 30), issues: [...issues] };
  });
  return { success: true, scope: 'provided_pmi_references', jobId, revision, faceIndexProvided: Boolean(index),
    checkedCount: items.length, reviewCount: items.filter(row => row.issues.length).length,
    items: items.slice(offset, offset + limit), nextOffset: offset + limit < items.length ? offset + limit : null };
}
