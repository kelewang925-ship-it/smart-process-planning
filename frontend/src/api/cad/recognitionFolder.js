import { createHash } from 'node:crypto';
import { LocalApiError } from '../demoTransport.js';
import { maxCadBytes } from './localCadPreview.js';
import { recognitionFileName, recognitionFolderFiles, recognitionStepFile, recognitionChecksumFile } from './recognitionFolderFiles.js';

const invalid = (code, message) => new LocalApiError(422, code, message);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export async function readRecognitionFolder(form) {
  const name = form.get('folderName');
  const files = form.getAll('folderFiles');
  if (typeof name !== 'string' || !name.trim() || name.length > 180 || name === '.' || name === '..' || /[/\\\x00-\x1f]/.test(name) || form.has('file')) {
    throw invalid('CAD_FOLDER_INVALID', '请选择一个完整的 CATIA 识别文件夹。');
  }
  const byName = new Map();
  for (const file of files) {
    if (typeof file?.name !== 'string') continue;
    const path = file.name.replaceAll('\\', '/');
    const leaf = path.startsWith(`${name}/`) ? path.slice(name.length + 1) : path;
    const key = recognitionFileName(leaf);
    if (!key) continue;
    if (byName.has(key)) throw invalid('CAD_FOLDER_DUPLICATE_FILE', `检测到重复的配套文件：${key}。`);
    byName.set(key, file);
  }
  const missing = recognitionFolderFiles.filter(file => !byName.get(file)?.size);
  if (missing.length) throw invalid('CAD_FOLDER_MISSING_FILES', `文件夹缺少文件或文件为空：${missing.join('、')}`);
  const size = [...byName.values()].reduce((sum, file) => sum + file.size, 0);
  if (size > maxCadBytes) throw invalid('CAD_FOLDER_TOO_LARGE', '配套文件总大小不能超过 24 MB。');
  const contents = new Map(await Promise.all([...byName].map(async ([key, file]) => [key, new Uint8Array(await file.arrayBuffer())])));
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const decode = file => {
    try { return decoder.decode(contents.get(file)); }
    catch { throw invalid('CAD_FOLDER_INVALID_TEXT', `无法按 UTF-8 读取 ${file}。`); }
  };
  const entries = new Map();
  for (const line of decode(recognitionChecksumFile).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^([a-f0-9]{64})\s+\*?([a-z0-9._-]+)$/i.exec(line.trim());
    const key = recognitionFileName(match?.[2]);
    if (!key || key === recognitionChecksumFile || entries.has(key)) {
      throw invalid('CAD_FOLDER_CHECKSUM', 'checksums.sha256 含无效或重复的文件记录。');
    }
    entries.set(key, match[1].toLowerCase());
  }
  for (const [file, bytes] of contents) {
    if (file !== recognitionChecksumFile && entries.get(file) !== createHash('sha256').update(bytes).digest('hex')) {
      throw invalid('CAD_FOLDER_CHECKSUM', `文件校验不通过：${file}。请选择从同一次导出解包得到的目录。`);
    }
  }
  const read = file => {
    try { return JSON.parse(decode(file)); }
    catch { throw invalid('CAD_FOLDER_JSON', `无法读取 ${file}。`); }
  };
  const manifest = read('manifest.json');
  const recognition = read('recognition.json');
  const profile = read('main_profile.json');
  const pmi = read('pmi.json');
  const requirements = read('requirements.json');
  if (manifest?.schema_version !== 'langworld.catia-recognition/v1' ||
      typeof manifest.part?.part_number !== 'string' ||
      !Array.isArray(recognition?.features) || !recognition.features.every(isRecord) ||
      !Array.isArray(pmi?.items) || !pmi.items.every(isRecord) ||
      !Array.isArray(profile?.segments) || !profile.segments.every(isRecord) ||
      !isRecord(profile.summary) || !isRecord(requirements?.requirements)) {
    throw invalid('CAD_FOLDER_UNSUPPORTED', 'CATIA 文件夹的版本或数据结构不受支持。');
  }
  const diagnostics = decode('diagnostics.txt').split(/\r?\n/).map(line => line.trim())
    .filter(line => line.startsWith('- ')).map(line => line.slice(2));
  return {
    name, size, step: contents.get(recognitionStepFile), files: [...contents],
    summary: {
      manifest, checksums: Object.fromEntries(entries),
      partNumber: manifest.part.part_number,
      partName: manifest.part.name,
      schemaVersion: manifest.schema_version,
      pluginVersion: manifest.client?.plugin_version,
      features: recognition.features,
      pmi: pmi.items,
      profile,
      requirements: requirements.requirements,
      diagnostics,
    },
  };
}
