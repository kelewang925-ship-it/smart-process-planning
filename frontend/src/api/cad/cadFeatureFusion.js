const conflictCategories = new Set(['PARAMETER_CONFLICT', 'OWNERSHIP_CONFLICT', 'TYPE_CONFLICT']);

export const isFeatureFusionConflictCategory = category => conflictCategories.has(category);
export const isFeatureFusionConflict = row => isFeatureFusionConflictCategory(row?.category) && Boolean(row.existingIds?.length);

export function scopedFeatureFusion(job, result) {
  const fusion = result?.featureFusion;
  const stepHash = job?.artifactHashes?.step ?? result?.pmi?.stepSha256;
  return fusion?.schemaVersion === 1 && fusion.mode === 'shadow' && job?.jobId &&
    fusion.jobId === job.jobId && /^[a-f\d]{64}$/.test(stepHash ?? '') &&
    fusion.stepSha256 === stepHash ? fusion : null;
}
