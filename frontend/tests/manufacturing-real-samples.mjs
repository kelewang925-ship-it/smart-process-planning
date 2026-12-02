import assert from 'node:assert/strict';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import { createHash, randomUUID } from 'node:crypto';
import { createLocalDataStore } from '../src/api/localDataStore.js';
import { createLocalCadAnalysis, createCadAssetVerifier } from '../src/api/cad/localCadAnalysis.js';
import { recognitionFolderFiles } from '../src/api/cad/recognitionFolderFiles.js';
import { assemblePlanningInput, preparePlanningConditions } from '../src/api/cad/processPlanningInput.js';
import { localIdentity } from '../src/api/localAccounts.js';
import { cadResultsRequest } from '../src/api/cad/localCadResults.js';
import { versionId } from '../src/api/localWorkflows.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = join(root, 'backend', 'target', 'manufacturing-model-samples', randomUUID());
const dataDir = join(output, 'data');
const directory = join(output, 'jobs');
await mkdir(output, { recursive: true });
await cp(join(root, 'frontend', 'src', 'api', 'data'), dataDir, { recursive: true });
const store = createLocalDataStore(dataDir);
const analysis = createLocalCadAnalysis({ directory, store, python: process.argv[2] ?? 'python', catiaEnabled: process.argv.includes('--catpart') });
const verifyAssets = createCadAssetVerifier(directory);
const role = 'planner';
const jobs = [];

async function fromStep(part, file, suffix) {
  const form = new FormData();
  const folder = join(root, '零件解析文件', part + '.catia-recognition');
  form.append('file', new File([await readFile(join(folder, file))], file));
  return runPart(form, suffix);
}

async function fromFolder(part, suffix) {
  const form = new FormData();
  const name = part + '.catia-recognition';
  form.append('folderName', name);
  for (const file of recognitionFolderFiles) {
    const bytes = await readFile(join(root, '零件解析文件', name, file));
    form.append('folderFiles', new File([bytes], file));
  }
  return runPart(form, suffix);
}

async function runPart(form, suffix) {
  const { jobId } = await analysis({ role, method: 'POST', data: form });
  let parsed;
  const until = Date.now() + 190000;
  while (Date.now() < until) {
    parsed = await analysis({ role, method: 'GET', jobId });
    if (parsed.status === 'SUCCEEDED' || parsed.status === 'FAILED') break;
    await setTimeout(500);
  }
  assert.equal(parsed?.status, 'SUCCEEDED', JSON.stringify(parsed?.error));
  const saved = await analysis({ role, method: 'POST', jobId, action: 'save-result', data: { expectedRevision: 0, draft: true } });
  const { entry, input } = await store.transaction(db => {
    const user = localIdentity(db, role);
    const entry = cadResultsRequest(db, user, 'GET', saved.id);
    const workflow = db['workflow-versions'].find(row => row.status === 'PUBLISHED');
    const workflowDefinition = db.workflows.find(row => row.id === workflow.workflowId);
    const task = { id: 'PREVIEW-' + suffix, partTypeId: db['part-types'].find(row => row.name === workflowDefinition.partType).id,
      sceneId: db.scenes.find(row => row.status !== '停用').id, workflowVersionId: versionId(workflow) };
    // Build a preview for inspection without simulating an operator's review or publishing a task.
    const input = assemblePlanningInput({ task, entry, conditions: preparePlanningConditions() });
    return { entry, input };
  });
  await verifyAssets(entry);
  const model = entry.payload.manufacturingModel;
  assert.equal(model.source.stepSha256, parsed.result.pmi.stepSha256);
  assert.equal(model.coverage.faceCount, parsed.result.geometry.length);
  assert.ok(model.features.length > 0);
  assert.ok(model.features.every(row => row.status !== 'confirmed'));
  assert.ok(model.requirements.every(row => row.confirmationStatus === 'pending'));
  if (parsed.inputKind === 'CATIA_FOLDER') {
    assert.equal(model.coverage.sourceCompleteness, 'verified_package');
    assert.equal(entry.payload.catia.features.length, parsed.recognitionFolder.features.length);
    assert.ok(model.requirements.some(row => row.mappingStatus === 'unlinked'));
    const owner = createHash('sha256').update(entry.ownerId).digest('hex');
    const original = join(directory, owner, jobId, 'recognition-original', 'pmi.json');
    const bytes = await readFile(original);
    try {
      await writeFile(original, Buffer.concat([bytes, Buffer.from(' ')]));
      await assert.rejects(verifyAssets(entry), { code: 'CAD_ASSET_HASH_MISMATCH' });
    } finally {
      await writeFile(original, bytes);
    }
    await verifyAssets(entry);
  }
  assert.equal(input.validation.readiness, 'draft');
  assert.deepEqual(input.facts.features, []);
  assert.deepEqual(input.facts.requirements, []);
  for (const [key, value] of Object.entries({ archive: entry, model, input })) {
    await writeFile(join(output, suffix + '.' + key + '.json'), JSON.stringify(value, null, 2) + '\n');
  }
  const summary = { sample: suffix, jobId, archiveId: saved.id, format: model.source.format, faces: model.coverage.faceCount,
    features: model.features.length, stepPmi: parsed.result.pmi.annotations.length, requirements: model.requirements.length,
    pmiState: model.coverage.pmiStatus, readiness: model.validation.readiness, sha256: model.source.stepSha256 };
  jobs.push(summary);
  process.stdout.write(JSON.stringify(summary) + '\n');
  return model;
}

const step = await fromStep('A092-0003', 'A092-0003huosaigan.stp', 'a092-step');
await fromFolder('A092-0003', 'a092-folder');
const different = await fromStep('A095-0007', 'A095-0007huosaigan.stp', 'a095-step');
assert.notEqual(step.source.stepSha256, different.source.stepSha256);
assert.notDeepEqual(step.geometrySummary.sizeMm, different.geometrySummary.sizeMm);
if (process.argv.includes('--catpart')) {
  const file = 'A092-0003huosaigan.CATPart';
  const form = new FormData();
  form.append('file', new File([await readFile(join(root, 'CATPart', file))], file));
  await runPart(form, 'a092-catpart');
}
await writeFile(join(output, 'run.json'), JSON.stringify({ jobs }, null, 2) + '\n');
process.stdout.write(output + '\n');

