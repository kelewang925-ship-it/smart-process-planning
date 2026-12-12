// Trials are appended in launch order. A smaller batch cannot resolve an omitted sample.
export function pendingConflictSamples(tests, draft) {
  const pending = new Set();
  const current = tests.findLast(test => test.draftId === draft.id && test.revision === draft.revision
    && test.kind !== 'SELECTION' && test.kind !== 'MIGRATION');
  for (const test of tests) {
    if (test.draftId !== draft.id || test.kind === 'SELECTION' || test.kind === 'MIGRATION') continue;
    for (const row of test.results ?? []) {
      if (row.conflictCount > 0 || row.execution?.status === 'REQUIRE_REVIEW') {
        pending.add(row.sampleId);
      } else if (row.passed && test.revision === draft.revision && test.snapshotHash === draft.validationHash
          && test.runtimeId === current.runtimeId && test.dependenciesHash === current.dependenciesHash
          && test.candidateVersion === current.candidateVersion) {
        pending.delete(row.sampleId);
      }
    }
  }
  return pending;
}
