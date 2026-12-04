// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { createLocalCadAnalysis } from './localCadAnalysis.js';

test('stores a required source file and runs the same owned analysis only after start', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cad-intake-test-'));
  const db = { settings: {}, 'cad-results': [] };
  const analysis = createLocalCadAnalysis({ directory, store: { transaction: handler => handler(db) },
    python: join(directory, 'unavailable-worker') });
  const list = role => analysis({ method: 'GET', action: 'archive-list', role });
  const create = data => analysis({ method: 'POST', action: 'intake', data });
  const readJob = jobId => analysis({ method: 'GET', jobId });
  const start = (jobId, role) => analysis({ method: 'POST', action: 'start', jobId, role });

  try {
    await expect(create(new FormData())).rejects.toMatchObject({ code: 'CAD_INVALID_UPLOAD' });
    const data = new FormData();
    data.append('file', new Blob(['STEP example']), 'shaft.step');
    data.set('partNumber', 'X'.repeat(65));
    await expect(create(data)).rejects.toMatchObject({ code: 'CAD_INVALID_INTAKE_FIELD' });
    data.set('partNumber', ' A095-01 ');
    data.set('partName', ' 阶梯轴 ');
    const { jobId } = await create(data);
    await expect(readJob(jobId)).resolves.toMatchObject({ status: 'PENDING_ANALYSIS', result: null, fileName: 'shaft.step',
      partName: '阶梯轴', partNumber: 'A095-01' });
    await expect(readJob('current')).resolves.toBeNull();
    await expect(list()).resolves.toMatchObject([{ id: jobId, jobId, analysisTask: true, status: 'pending_analysis',
      partNumber: 'A095-01', preview: { partName: '阶梯轴' } }]);
    await expect(list('maintainer')).resolves.toEqual([]);
    await expect(start(jobId, 'maintainer')).rejects.toMatchObject({ status: 404 });

    const [started, duplicate] = await Promise.all([start(jobId), start(jobId)]);
    expect(started).toMatchObject({ jobId, status: 'QUEUED', partName: '阶梯轴', partNumber: 'A095-01' });
    expect(duplicate.jobId).toBe(jobId);
    await vi.waitFor(async () => {
      expect(await readJob(jobId)).toMatchObject({ status: 'FAILED', error: { code: 'ENGINE_UNAVAILABLE' } });
    });
    await expect(list()).resolves.toMatchObject([{ jobId, status: 'analysis_failed' }]);

    const retry = await analysis({ method: 'POST', action: 'retry', jobId });
    expect(retry).toMatchObject({ partName: '阶梯轴', partNumber: 'A095-01' });
    expect(retry.jobId).not.toBe(jobId);
    await vi.waitFor(async () => expect(await readJob(retry.jobId)).toMatchObject({ status: 'FAILED' }));
    await expect(list()).resolves.toMatchObject([{ id: jobId, jobId: retry.jobId, status: 'analysis_failed' }]);
    db['cad-results'].push({ id: 'ARCHIVE', ownerId: 'U-01', jobId: retry.jobId, lineageId: jobId, status: 'saved' });
    await expect(list()).resolves.toMatchObject([{ id: 'ARCHIVE', status: 'saved' }]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
