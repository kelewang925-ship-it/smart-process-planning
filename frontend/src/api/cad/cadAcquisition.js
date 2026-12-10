import { createHash } from 'node:crypto';
import { open, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';

export const acquisitionSchema = 'langworld.catia-acquisition/v1';
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Both providers verify the same bytes, parents and source before publishing anything to the job directory.
export async function materializeCadAcquisition(folder, kind, sourceSha256, artifactManifest, stepExported, readArtifact) {
  const modelName = kind === 'geometry' ? 'native-geometry.json' : 'native-model.json';
  const artifacts = stepExported && kind === 'parse' ? [modelName, 'input.step'] : [modelName];
  if (Object.keys(artifactManifest.artifacts ?? {}).length !== artifacts.length) {
    throw new Error('原生解析证据清单与已完成阶段不一致。');
  }
  const verified = new Map();
  for (const name of artifacts) {
    const entry = artifactManifest.artifacts[name];
    if (Object.keys(entry?.parents ?? {}).length !== 1 || entry.parents['source.CATPart'] !== sourceSha256) {
      throw new Error(`原生解析证据 ${name} 的字节或父摘要不匹配。`);
    }
    const bytes = await readArtifact(name, entry);
    if (entry.sha256 !== sha256(bytes)) throw new Error(`原生解析证据 ${name} 的字节或父摘要不匹配。`);
    verified.set(name, bytes);
  }
  const native = JSON.parse(verified.get(modelName).toString('utf8'));
  const schema = kind === 'geometry' ? 'langworld.native-geometry/v1' : 'langworld.catia-native-model/v1';
  const digest = native.source?.sha256 ?? (kind === 'geometry' ? native.source?.partSha256 : undefined);
  if (native.schemaVersion !== schema || digest !== sourceSha256
      || (kind === 'geometry' && native.source?.partSha256 !== undefined && native.source.partSha256 !== sourceSha256)
      || sha256(await readFile(join(folder, 'source.CATPart'))) !== sourceSha256) {
    throw new Error(`${modelName} 的版本或源文件摘要不匹配。`);
  }
  const created = [];
  try {
    for (const [name, bytes] of verified) {
      const path = join(folder, name);
      const file = await open(path, 'wx');
      created.push(path);
      try {
        await file.writeFile(bytes);
      } finally {
        await file.close();
      }
    }
  } catch (error) {
    try {
      await Promise.all(created.map(path => unlink(path)));
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], '原生采集证据写入失败，临时产物清理不完整。');
    }
    throw error;
  }
  return { native, stepExported, artifacts, artifactManifest };
}
