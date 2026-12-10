import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Test-only CAD graph. The source, STEP, native model, and result are supplied by the caller.
export async function writeFusionFixture(directory, jobId, { transformAssociation, transformIdentity, legacy = false } = {}) {
  const inputPaths = {
    'source.CATPart': [],
    'input.step': ['source.CATPart'],
    'native-model.json': ['source.CATPart'],
    'native-geometry.json': ['source.CATPart'],
    'geometry-context.json': ['input.step'],
  };
  const sha = {};
  const encode = async (file, body) => {
    const raw = Buffer.from(JSON.stringify(body));
    await writeFile(join(directory, file), raw);
    return sha256(raw);
  };
  const parents = names => Object.fromEntries(names.map(name => [name, sha[name]]));
  for (const name of ['source.CATPart', 'input.step', 'native-model.json']) {
    sha[name] = sha256(await readFile(join(directory, name)));
  }
  const scope = { jobId, attemptId: 'parse-fixture:1/geometry-fixture:2', sourceSha256: sha['source.CATPart'] };
  sha['geometry-context.json'] = await encode('geometry-context.json', {
    schemaVersion: 'langworld.geometry-context/v1', source: { job: jobId, stepSha256: sha['input.step'] }, faces: [],
  });
  sha['native-geometry.json'] = await encode('native-geometry.json', {
    schemaVersion: 'langworld.native-geometry/v1', source: { sha256: scope.sourceSha256 }, faces: [],
  });
  const entries = Object.fromEntries(Object.entries(inputPaths).map(([name, dependencies]) =>
    [name, { sha256: sha[name], parents: parents(dependencies) }]));
  const receipt = (name, attemptId, files) => ({
    schemaVersion: 'langworld.catia-acquisition/v1', jobId: name, attemptId, sourceSha256: scope.sourceSha256,
    artifacts: Object.fromEntries(files.map(file => [file, entries[file]])),
  });
  const acquisition = { jobId, parse: receipt('parse-fixture', 1, ['input.step', 'native-model.json']),
    geometry: receipt('geometry-fixture', 2, ['native-geometry.json']) };
  const inputManifestSha256 = await encode('fusion-inputs.json', {
    ...scope, schemaVersion: 'langworld.fusion-inputs/v1', artifacts: entries, acquisitions: acquisition,
  });
  await mkdir(join(directory, 'fusion'));
  const outputs = {};
  const writeOutput = async (name, schemaVersion, dependencies, fields, transform) => {
    const provenance = { ...scope, inputManifestSha256, parents: parents(dependencies) };
    const body = { schemaVersion, provenance, ...fields };
    sha[name] = await encode('fusion/' + name, transform ? transform(body) : body);
    outputs[name] = { sha256: sha[name], parents: provenance.parents };
  };
  await writeOutput('geometry-mappings.json', 'langworld.geometry-mapping/v1',
    ['native-geometry.json', 'geometry-context.json'], { summary: {} });
  await writeOutput('pmi-associations.json', 'langworld.pmi-association/v1',
    ['native-model.json', 'native-geometry.json', 'geometry-mappings.json'],
    { rows: [{ nativeId: 'N-001', confirmedGeometryIds: [], candidateGeometryIds: ['S001-F000001'] }] }, transformAssociation);
  await writeOutput('semantic-model.json', 'langworld.pmi-semantics/v2.1',
    ['native-model.json', 'pmi-associations.json'], { entities: [{ nativeId: 'N-001' }] });
  const manifestSha256 = await encode('fusion/fusion-manifest.json', {
    ...scope, schemaVersion: 'langworld.fusion-bundle/v1', inputManifestSha256, artifacts: outputs,
  });
  const nativeHintsSha256 = await encode('fusion/native-design-hints.json', {
    schemaVersion: '1.0', source: { fusionManifestSha256: manifestSha256 },
  });
  const identityParents = ['native-model.json', 'geometry-mappings.json', 'semantic-model.json', 'fusion-manifest.json'];
  sha['fusion-manifest.json'] = manifestSha256;
  const identity = { schemaVersion: 'langworld.evidence-identity/v1',
    provenance: { ...scope, inputManifestSha256, parents: parents(identityParents) },
    scope: { partSha256: scope.sourceSha256, scopeKey: 'd'.repeat(64) },
    integrity: { combined: 'b'.repeat(64) }, semantic: { digest: 'c'.repeat(64), rulesVersion: 's4.0-r1' } };
  const identityPin = legacy ? {} : { evidenceIdentitySha256: await encode('fusion/evidence-identity.json',
    transformIdentity ? transformIdentity(identity) : identity) };
  return { metadata: { status: 'VERIFIED', inputManifestSha256, manifestSha256, nativeHintsSha256, ...identityPin },
    acquisition, sha };
}
