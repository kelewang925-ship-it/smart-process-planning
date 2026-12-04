import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exporter = fileURLToPath(new URL('../../../../backend/cad-analysis/step_pmi_projection.py', import.meta.url));
const run = promisify(execFile);

export async function readPmiPreviews(python, folder, pmi) {
  const annotationIds = new Set((pmi?.annotations ?? []).filter(row => row.presentation?.polylines?.length)
    .map(row => row.annotationId));
  if (!pmi?.stepSha256 || !annotationIds.size) return { previews: [] };

  const output = await mkdtemp(join(tmpdir(), 'cad-pmi-preview-'));
  try {
    await run(python, ['-B', exporter, join(folder, 'input.step'), output], { timeout: 30_000, windowsHide: true });
    const summary = JSON.parse(await readFile(join(output, 'summary.json'), 'utf8'));
    if (summary.stepSha256 !== pmi.stepSha256) throw new Error('STEP preview source changed');

    const previews = [];
    let bytesRemaining = 8 * 1024 * 1024;
    for (const { annotationId, status, issue } of summary.annotations) {
      if (!annotationIds.has(annotationId) || !/^PMI:#\d+$/.test(annotationId)) continue;
      if (status !== 'available') {
        previews.push({ annotationId, status, issue });
        continue;
      }
      const path = join(output, annotationId.slice(5), 'presentation.svg');
      const { size } = await stat(path);
      if (size > bytesRemaining || size > 512 * 1024) {
        previews.push({ annotationId, status: 'unavailable', issue: 'PREVIEW_SIZE_LIMIT' });
        continue;
      }
      bytesRemaining -= size;
      // Keep source strokes readable when the SVG fits a small table cell.
      const svg = (await readFile(path, 'utf8')).replaceAll('<polyline ', '<polyline vector-effect="non-scaling-stroke" ');
      previews.push({ annotationId, status, svg });
    }
    return { previews };
  } finally {
    await rm(output, { recursive: true, force: true });
  }
}
