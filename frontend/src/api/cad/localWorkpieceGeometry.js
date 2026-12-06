import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { LocalApiError } from '../demoTransport.js';

const worker = fileURLToPath(new URL('../../../../backend/cad-analysis/workpiece.py', import.meta.url));
const execute = promisify(execFile);
const assetNames = { before: 'before.glb', after: 'after.glb', removed: 'removed.glb', drawing: 'drawing.svg', step: 'after.step' };
const hash = data => createHash('sha256').update(data).digest('hex');
const error = (code, message) => new LocalApiError(409, code, message);

export function createLocalWorkpieceGeometry({ analysisDirectory, directory, python = 'python', verifyCadAssets }) {
  const folderFor = (ownerId, artifactId) => join(directory, hash(ownerId), artifactId);
  const discard = (ownerId, artifact) => rm(folderFor(ownerId, artifact.id), { recursive: true, force: true });

  async function file(ownerId, artifact, type) {
    if (!artifact?.id || !/^[a-f0-9-]{36}$/.test(artifact.id) || !Object.hasOwn(assetNames, type) || !artifact.hashes?.[type]) {
      throw new LocalApiError(404, 'WORKPIECE_ASSET_NOT_FOUND', '此工序没有所需的几何产物。');
    }
    let bytes;
    try { bytes = await readFile(join(folderFor(ownerId, artifact.id), assetNames[type])); }
    catch { throw error('WORKPIECE_ASSET_MISSING', '工序产物文件已缺失。'); }
    if (hash(bytes) !== artifact.hashes[type]) throw error('WORKPIECE_ASSET_INTEGRITY', '工序产物校验失败。');
    return bytes;
  }

  async function generate(entry, run, checkpoint) {
    await verifyCadAssets(entry);
    const sourceDirectory = join(analysisDirectory, hash(entry.ownerId), entry.jobId);
    const resultFile = JSON.parse(await readFile(join(sourceDirectory, 'result.json'), 'utf8'));
    const operation = run.route.operations.find(row => row.id === checkpoint.operationId);
    const index = run.checkpoints.findIndex(row => row.id === checkpoint.id);
    const previous = index > 0 ? run.checkpoints[index - 1].geometry : null;
    if (previous) await file(entry.ownerId, previous, 'step');
    const artifact = { id: randomUUID() };
    const outputDirectory = folderFor(entry.ownerId, artifact.id);
    await mkdir(outputDirectory, { recursive: true });
    try {
      const planPath = join(outputDirectory, 'plan.json');
      const features = operation.featureIds.map(id => {
        const feature = run.context.features.find(row => row.id === id);
        return { id, code: feature.code, faceIds: feature.faceIds, faceRoles: feature.faceRoles, parameters: feature.parameters,
          target: checkpoint.steps.find(step => step.featureId === id)?.target ?? {} };
      });
      await writeFile(planPath, JSON.stringify({ profile: resultFile.shaftProfile, blank: run.blank,
        operation: `${operation.number} · ${operation.name}`, method: operation.method, features,
        requirements: run.context.requirements.filter(row => operation.requirementIds.includes(row.id)) }), { flag: 'wx' });
      const { stdout } = await execute(python, ['-B', worker, join(sourceDirectory, 'input.step'), planPath,
        previous ? join(folderFor(entry.ownerId, previous.id), assetNames.step) : ''], {
        windowsHide: true, timeout: 90000, maxBuffer: 2 * 1024 * 1024,
      });
      const result = JSON.parse(stdout.trim().split('\n').at(-1));
      const types = Object.keys(assetNames).filter(type => type !== 'removed' || result.models.removed);
      const hashes = Object.fromEntries(await Promise.all(types.map(async type => [type, hash(await readFile(join(outputDirectory, assetNames[type])))])));
      return { ...result, ...artifact, hashes };
    } catch (failure) {
      await discard(entry.ownerId, artifact);
      let diagnostic;
      try { diagnostic = JSON.parse(failure.stdout?.trim().split('\n').at(-1) ?? '').error; }
      catch { /* Worker could not emit a structured diagnostic. */ }
      throw error('WORKPIECE_CALCULATION_FAILED', diagnostic || '几何引擎未完成加工状态计算，请检查 CAD 分析环境后重试。');
    }
  }

  return { generate, file, discard };
}
