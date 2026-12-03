function main(params) {
  const { jobId, revision, requirements, offset = 0, limit = 20 } = params || {};
  const id = value => typeof value === 'string' && /^[a-z0-9][a-z0-9:#_-]{0,127}$/i.test(value);
  const ids = values => Array.isArray(values) ? values.filter(id).slice(0, 30) : [];
  if (!id(jobId) || !Number.isSafeInteger(revision) || revision < 0
    || !Array.isArray(requirements) || requirements.length > 200
    || !requirements.every(row => row && id(row.id) && typeof row.status === 'string' && row.status.trim())
    || !Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 30) {
    return { success: false, error: 'INVALID_INPUT' };
  }
  const items = requirements.map(row => {
    const faceIds = ids(row.faceIds);
    const featureIds = ids(row.featureIds);
    const hasValue = row.normalizedValue != null && typeof row.normalizedValue === 'object'
      && !Array.isArray(row.normalizedValue) && Object.values(row.normalizedValue)
        .some(value => (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.trim()));
    const issues = [];
    if (!['not_applicable', 'rejected'].includes(row.status)) {
      if (row.conflict === true) issues.push('CONFLICT');
      if (row.status !== 'confirmed') issues.push('NEEDS_CONFIRMATION');
      if (row.scopeType !== 'part' && !(row.scopeType === 'face' && faceIds.length)
        && !(row.scopeType === 'feature' && featureIds.length)) issues.push('UNRESOLVED_SCOPE');
      if (!hasValue) issues.push('VALUE_MISSING');
    }
    return { id: row.id, status: row.status.slice(0, 40), faceIds, featureIds, issues };
  });
  return { success: true, scope: 'provided_requirements', jobId, revision, checkedCount: items.length,
    reviewCount: items.filter(row => row.issues.length).length, items: items.slice(offset, offset + limit),
    nextOffset: offset + limit < items.length ? offset + limit : null };
}
