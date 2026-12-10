// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { cadArtifactHashes, createLocalCadAnalysis } from './localCadAnalysis.js';
import { catpartResultFixture, nativeModelFixture } from '../../../tests/fixtures/nativeModel.js';
import { sha256, writeFusionFixture } from '../../../tests/fixtures/cadFusion.js';

async function seedJob({ fused = false } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'cad-reparse-fusion-'));
  const owner = join(directory, createHash('sha256').update('U-01').digest('hex'));
  const jobId = 'a5555555-5555-4555-8555-555555555555';
  const previous = join(owner, jobId);
  await mkdir(previous, { recursive: true });
  const fixture = catpartResultFixture();
  const originalReview = JSON.stringify({ revision: 3, features: fixture.features, ignored: [] });
  const files = {
    'source.CATPart': 'catpart-bytes',
    'input.step': 'step-bytes',
    'model.glb': 'glb-bytes',
    'result.json': JSON.stringify(fixture),
    'native-model.json': JSON.stringify(fused ? { ...nativeModelFixture(), schemaVersion: 'langworld.catia-native-model/v1',
      source: { sha256: sha256('catpart-bytes') } } : nativeModelFixture()),
    'review.json': originalReview,
  };
  await Promise.all(Object.entries(files).map(([name, bytes]) => writeFile(join(previous, name), bytes)));
  const job = { jobId, fileName: 'example.CATPart', fileSize: 13, inputKind: 'CATPART', status: 'SUCCEEDED',
    fusionStatus: fused ? 'VERIFIED' : 'UNAVAILABLE', nativeEvidence: { stepSource: 'CATIA_EXPORT' } };
  let graph;
  if (fused) {
    graph = await writeFusionFixture(previous, jobId);
    await writeFile(join(previous, 'result.json'), JSON.stringify({ ...fixture, nativeFusion: graph.metadata }));
  }
  job.artifactHashes = await cadArtifactHashes(previous, job, { registerNewResult: true });
  await writeFile(join(previous, 'job.json'), JSON.stringify(job));
  const db = { settings: {} };
  const analysis = createLocalCadAnalysis({ directory, store: { transaction: operation => operation(db) },
    python: join(directory, 'fake-python'), catiaEnabled: false });
  return { analysis, owner, previous, jobId, job, files, originalReview, graph };
}

test('reparses the verified STEP of a successful CATPart without a CATIA provider or old reviews', async () => {
  const { analysis, owner, previous, jobId, job, files, originalReview } = await seedJob();
  const queued = await analysis({ method: 'POST', jobId, action: 'retry', role: 'planner' });
  expect(queued).toMatchObject({ inputKind: 'CATPART', analysisLineageId: jobId,
    evidenceReplay: { fromJobId: jobId, stepSha256: job.artifactHashes.step } });
  expect(queued.jobId).not.toBe(jobId);
  expect(await readFile(join(owner, queued.jobId, 'input.step'), 'utf8')).toBe(files['input.step']);
  expect(await readFile(join(owner, queued.jobId, 'native-model.json'), 'utf8')).toBe(files['native-model.json']);
  await expect(readFile(join(owner, queued.jobId, 'review.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await readFile(join(previous, 'review.json'), 'utf8')).toBe(originalReview);
});

test('replays the verified native geometry and leaves fusion outputs to the new job', async () => {
  const { analysis, owner, previous, jobId, graph } = await seedJob({ fused: true });
  const queued = await analysis({ method: 'POST', jobId, action: 'retry', role: 'planner' });
  expect(queued.evidenceReplay).toMatchObject({ fromJobId: jobId, fusionManifestSha256: graph.metadata.manifestSha256 });
  const target = join(owner, queued.jobId);
  expect(await readFile(join(target, 'native-geometry.json'))).toEqual(await readFile(join(previous, 'native-geometry.json')));
  await expect(readFile(join(target, 'fusion-inputs.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(readFile(join(target, 'geometry-context.json'))).rejects.toMatchObject({ code: 'ENOENT' });
});

test('does not create a reparse job from modified native geometry', async () => {
  const { analysis, previous, jobId } = await seedJob({ fused: true });
  await writeFile(join(previous, 'native-geometry.json'), '{}');
  await expect(analysis({ method: 'POST', jobId, action: 'retry', role: 'planner' }))
    .rejects.toMatchObject({ code: 'CAD_ASSET_HASH_MISMATCH' });
});
