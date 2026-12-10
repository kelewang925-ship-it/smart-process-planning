// 单一 CAD 证据入口。
// 查询、审核、快照、归档、重解析都必须走这里，禁止各分支自行判断"证据在哪"：
// - CATPart：作业目录下的 native-model.json（CATIA COM 原始采集）；
// - 既有 CATIA 识别文件夹：recognition-folder.json；
// - STEP：没有额外证据包。
import { createHash } from 'node:crypto';
import { copyFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LocalApiError } from '../demoTransport.js';
import { nativeRecognition } from './nativeRecognition.js';

export const fusionAssetFiles = Object.freeze({
  nativeGeometry: 'native-geometry.json',
  fusionInputs: 'fusion-inputs.json',
  geometryMappings: 'fusion/geometry-mappings.json',
  pmiAssociations: 'fusion/pmi-associations.json',
  semanticModel: 'fusion/semantic-model.json',
  fusionManifest: 'fusion/fusion-manifest.json',
  nativeDesignHints: 'fusion/native-design-hints.json',
  evidenceIdentity: 'fusion/evidence-identity.json',
});

const inputGraph = {
  'source.CATPart': [],
  'input.step': ['source.CATPart'],
  'native-model.json': ['source.CATPart'],
  'native-geometry.json': ['source.CATPart'],
  'geometry-context.json': ['input.step'],
};
const outputGraph = {
  'geometry-mappings.json': ['native-geometry.json', 'geometry-context.json'],
  'pmi-associations.json': ['native-model.json', 'native-geometry.json', 'geometry-mappings.json'],
  'semantic-model.json': ['native-model.json', 'pmi-associations.json'],
};
const schemas = {
  'native-model.json': 'langworld.catia-native-model/v1',
  'native-geometry.json': 'langworld.native-geometry/v1',
  'geometry-context.json': 'langworld.geometry-context/v1',
  'geometry-mappings.json': 'langworld.geometry-mapping/v1',
  'pmi-associations.json': 'langworld.pmi-association/v1',
  'semantic-model.json': 'langworld.pmi-semantics/v2.1',
};
const hashPattern = /^[a-f0-9]{64}$/;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (record, names) => object(record) && Object.keys(record).length === names.length
  && names.every(name => Object.hasOwn(record, name));
const present = value => typeof value === 'string' && value.trim().length > 0;
const conflict = (code, name) => new LocalApiError(409, code, `CAD 证据 ${name} 无法通过校验，请重新解析并核对。`);

function checked(condition, name) {
  if (!condition) throw conflict('CAD_EVIDENCE_INVALID', name);
}

async function pinnedJsonOrBytes(directory, file, expected, schema) {
  checked(hashPattern.test(expected), file);
  const bytes = await readFile(join(directory, file)).catch(error => {
    if (error.code === 'ENOENT') throw conflict('CAD_ASSET_MISSING', file);
    throw error;
  });
  if (sha256(bytes) !== expected) throw conflict('CAD_ASSET_HASH_MISMATCH', file);
  if (!schema) return null;
  let data;
  try { data = JSON.parse(bytes.toString('utf8')); }
  catch { throw conflict('CAD_EVIDENCE_INVALID', file); }
  checked(object(data) && data.schemaVersion === schema, file);
  return data;
}

function matchesScope(record, scope) {
  return object(record) && Object.entries(scope).every(([name, value]) => record[name] === value);
}

function matchesParents(record, names, hashes) {
  return exactKeys(record, names) && names.every(name => record[name] === hashes[name]);
}

async function verifyGraph(directory, entries, graph, hashes, prefix = '') {
  checked(exactKeys(entries, Object.keys(graph)), prefix + 'manifest');
  const values = {};
  for (const [name, parents] of Object.entries(graph)) {
    const entry = entries[name];
    const file = prefix + name;
    checked(object(entry) && matchesParents(entry.parents, parents, hashes), file);
    values[name] = await pinnedJsonOrBytes(directory, file, entry.sha256, schemas[name]);
    hashes[name] = entry.sha256;
  }
  return values;
}

function verifyAcquisition(acquisition, scope, hashes) {
  const { parse, geometry } = acquisition ?? {};
  checked(acquisition?.jobId === scope.jobId && parse?.jobId !== geometry?.jobId, 'fusion-inputs.json');
  for (const [receipt, files] of [[parse, ['input.step', 'native-model.json']], [geometry, ['native-geometry.json']]]) {
    checked(receipt?.schemaVersion === 'langworld.catia-acquisition/v1' && present(receipt.jobId)
      && Number.isSafeInteger(receipt.attemptId) && receipt.attemptId > 0
      && receipt.sourceSha256 === scope.sourceSha256 && exactKeys(receipt.artifacts, files), 'fusion-inputs.json');
    for (const file of files) {
      const entry = receipt.artifacts[file];
      checked(entry?.sha256 === hashes[file] && matchesParents(entry.parents, ['source.CATPart'], hashes), file);
    }
  }
  checked(scope.attemptId === `${parse.jobId}:${parse.attemptId}/${geometry.jobId}:${geometry.attemptId}`, 'fusion-inputs.json');
}

// Open only fixed artifact paths. The caller obtains the pins from the verified result.json.
// Every exposed payload is parsed from the bytes checked against its expected hash.
export async function loadVerifiedCadFusion(directory, job, result, { registerNewResult = false } = {}) {
  const metadata = result?.nativeFusion;
  if (metadata?.status !== 'VERIFIED') {
    checked(job.fusionStatus !== 'VERIFIED', 'result.json');
    return null;
  }
  checked(registerNewResult || hashPattern.test(job.artifactHashes?.result), 'result.json');
  checked(job.inputKind === 'CATPART', 'fusion-inputs.json');
  const input = await pinnedJsonOrBytes(directory, fusionAssetFiles.fusionInputs, metadata.inputManifestSha256, 'langworld.fusion-inputs/v1');
  const scope = { jobId: job.jobId, attemptId: input.attemptId, sourceSha256: input.sourceSha256 };
  checked(present(scope.jobId) && present(scope.attemptId) && hashPattern.test(scope.sourceSha256)
    && matchesScope(input, scope), fusionAssetFiles.fusionInputs);
  const hashes = {};
  const inputs = await verifyGraph(directory, input.artifacts, inputGraph, hashes);
  checked(hashes['source.CATPart'] === scope.sourceSha256, 'source.CATPart');
  for (const name of ['native-model.json', 'native-geometry.json']) {
    const source = inputs[name].source;
    checked((source?.sha256 ?? source?.partSha256) === scope.sourceSha256
      && (source.partSha256 ?? scope.sourceSha256) === scope.sourceSha256, name);
  }
  const geometrySource = inputs['geometry-context.json'].source;
  checked(geometrySource?.job === scope.jobId && geometrySource.stepSha256 === hashes['input.step'], 'geometry-context.json');
  verifyAcquisition(input.acquisitions, scope, hashes);
  const output = await pinnedJsonOrBytes(directory, fusionAssetFiles.fusionManifest, metadata.manifestSha256, 'langworld.fusion-bundle/v1');
  const sameInput = record => matchesScope(record, scope) && record.inputManifestSha256 === metadata.inputManifestSha256;
  checked(sameInput(output), fusionAssetFiles.fusionManifest);
  const outputs = await verifyGraph(directory, output.artifacts, outputGraph, hashes, 'fusion/');
  for (const [name, parents] of Object.entries(outputGraph)) {
    const { provenance } = outputs[name];
    checked(sameInput(provenance) && matchesParents(provenance.parents, parents, hashes), name);
  }
  const associations = outputs['pmi-associations.json'];
  const semantic = outputs['semantic-model.json'];
  checked(Array.isArray(associations.rows), fusionAssetFiles.pmiAssociations);
  checked(Array.isArray(semantic.entities), fusionAssetFiles.semanticModel);
  const hints = await pinnedJsonOrBytes(directory, fusionAssetFiles.nativeDesignHints, metadata.nativeHintsSha256, '1.0');
  checked(hints.source?.fusionManifestSha256 === metadata.manifestSha256, fusionAssetFiles.nativeDesignHints);
  let identity = null;
  if (Object.hasOwn(metadata, 'evidenceIdentitySha256')) {
    identity = await pinnedJsonOrBytes(directory, fusionAssetFiles.evidenceIdentity, metadata.evidenceIdentitySha256,
      'langworld.evidence-identity/v1');
    hashes['fusion-manifest.json'] = metadata.manifestSha256;
    checked(sameInput(identity.provenance) && matchesParents(identity.provenance.parents,
      ['native-model.json', 'geometry-mappings.json', 'semantic-model.json', 'fusion-manifest.json'], hashes)
      && identity.scope?.partSha256 === scope.sourceSha256 && hashPattern.test(identity.scope.scopeKey)
      && hashPattern.test(identity.integrity?.combined) && hashPattern.test(identity.semantic?.digest)
      && present(identity.semantic.rulesVersion), fusionAssetFiles.evidenceIdentity);
  }
  const actual = {
    original: hashes['source.CATPart'], step: hashes['input.step'], native: hashes['native-model.json'],
    nativeGeometry: hashes['native-geometry.json'], geometryContext: hashes['geometry-context.json'],
    fusionInputs: metadata.inputManifestSha256, geometryMappings: hashes['geometry-mappings.json'],
    pmiAssociations: hashes['pmi-associations.json'], semanticModel: hashes['semantic-model.json'],
    fusionManifest: metadata.manifestSha256, nativeDesignHints: metadata.nativeHintsSha256,
    ...(identity && { evidenceIdentity: metadata.evidenceIdentitySha256 }),
  };
  for (const key of [...Object.keys(actual), 'evidenceIdentity']) {
    const registered = job.artifactHashes?.[key];
    if (registered != null && registered !== actual[key]) throw conflict('CAD_ASSET_HASH_MISMATCH', key);
  }
  return { scope, hashes: actual, acquisition: input.acquisitions, nativeModel: inputs['native-model.json'],
    associations, semantic, identity, manifestSha256: metadata.manifestSha256 };
}

export const cadEvidenceFiles = job => ({
  ...(job?.inputKind === 'CATPART' ? { native: 'native-model.json' } : {}),
  ...(job?.inputKind === 'CATIA_FOLDER' ? { recognitionFolder: 'recognition-folder.json' } : {}),
});

async function readJson(path, bytesByPath) {
  try {
    const bytes = bytesByPath?.has(path) ? bytesByPath.get(path) : await readFile(path);
    return bytes === null ? null : JSON.parse(bytes.toString('utf8'));
  }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    if (error instanceof SyntaxError) throw new LocalApiError(409, 'CAD_EVIDENCE_INVALID', 'CAD 证据文件无法解析，请重新解析该作业。');
    throw error;
  }
}

// 返回与"识别文件夹"同构的证据视图；没有证据返回 null，不伪造空包冒充完整。
export async function loadCadEvidence(directory, job, { bytesByPath, read = path => readJson(path, bytesByPath) } = {}) {
  if (job?.inputKind === 'CATIA_FOLDER') {
    const pack = await read(join(directory, 'recognition-folder.json')).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!pack) return null;
    // The job input kind, not optional fields in an imported summary, defines its provenance.
    const legacy = { ...pack };
    delete legacy.nativePmiFusion;
    if (legacy.source === 'CATIA_COM') legacy.source = 'CATIA_FOLDER';
    if (legacy.schemaVersion === 'CATIA_COM_NATIVE') delete legacy.schemaVersion;
    return legacy;
  }
  if (job?.inputKind !== 'CATPART') return null;
  const native = await read(join(directory, 'native-model.json'));
  return native ? nativeRecognition(native) : null;
}

// 重解析携带作业时，把整套原生证据一起搬过去；缺文件按 ENOENT 交给调用方决定。
export async function copyCadEvidence(source, destination, job) {
  const names = Object.values(cadEvidenceFiles(job));
  for (const name of names) await copyFile(join(source, name), join(destination, name));
  return names;
}
