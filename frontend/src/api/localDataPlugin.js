import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { resolve } from 'node:path';
import { createLocalDataStore } from './localDataStore.js';
import { createPlanningSources } from './cad/planningSources.js';
import { demoRequest, LocalApiError } from './demoTransport.js';
import { createLocalAgentRoutes } from './localAgentRoutes.js';
import { createPmiAgentGateway } from './agentGateway.js';
import { createLocalCadPreview, maxCadBytes } from './cad/localCadPreview.js';
import { createCatpartConverter } from './cad/catpartConverter.js';
import { boundCadArchive, requireTaskOperation, taskRequest } from './localTasks.js';
import { createLocalCadAnalysis, createCadAssetVerifier } from './cad/localCadAnalysis.js';
import { createLocalWorkpieceGeometry } from './cad/localWorkpieceGeometry.js';
import { createReleasePublisher, finishReleaseDelivery, publicDelivery } from './cad/processRelease.js';
import { localIdentity } from './localAccounts.js';
import { getPmiSymbolLibrary, savePmiSymbol } from './cad/pmiSymbolLibrary.js';
import { createAgentGateway } from './agentGateway.js';
import { createFeatureGovernance } from './featureGovernance.js';
import { createLocalFeatureRuntime } from './cad/localFeatureRuntime.js';

const prefix = '/api/v1';
const maxBytes = 8 * 1024 * 1024;
const methods = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE']);

async function readBody(req, url, cadUpload) {
  const chunks = [];
  let bytes = 0;
  const limit = cadUpload ? maxCadBytes + 64 * 1024 : maxBytes;
  const limitMessage = cadUpload ? 'CAD 文件最大为 24 MB' : '请求内容最大为 8 MB';
  if (Number(req.headers['content-length']) > limit) {
    req.resume();
    throw new LocalApiError(413, 'BODY_TOO_LARGE', limitMessage);
  }
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes <= limit) chunks.push(chunk);
  }
  if (bytes > limit) throw new LocalApiError(413, 'BODY_TOO_LARGE', limitMessage);
  if (!bytes) return {};
  const contentType = req.headers['content-type'] ?? '';
  const body = Buffer.concat(chunks);
  if (cadUpload && !/^multipart\/form-data\b/i.test(contentType)) {
    throw new LocalApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'CAD 上传须使用 multipart/form-data');
  }
  if ((url.pathname === '/files' || cadUpload) && /^multipart\/form-data\b/i.test(contentType)) {
    try {
      return await new Request(url, { method: 'POST', headers: { 'content-type': contentType }, body }).formData();
    } catch {
      throw new LocalApiError(400, 'INVALID_MULTIPART', '无法读取上传文件');
    }
  }
  if (!/^application\/json\b/i.test(contentType)) {
    throw new LocalApiError(415, 'UNSUPPORTED_MEDIA_TYPE', '请使用 JSON 请求体');
  }
  try {
    const data = JSON.parse(body.toString('utf8'));
    if (!data || Array.isArray(data) || typeof data !== 'object') throw new SyntaxError();
    return data;
  } catch {
    throw new LocalApiError(400, 'INVALID_JSON', '请求体须为有效 JSON 对象');
  }
}

function json(res, status, value) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(value));
}

export function localDataPlugin({ dataDir, agentOptions, cadOptions, cadAnalysisOptions, releaseOptions } = {}) {
  function configure(server, options, development = false) {
    const planningSources = development && ['development', 'test'].includes(server.config.mode)
      ? createPlanningSources(resolve(server.config.root, '..')) : null;
    const store = createLocalDataStore(dataDir ?? resolve(server.config.root, 'src/api/data'));
    const convertCatpart = createCatpartConverter(cadOptions ?? {});
    const cad = createLocalCadPreview({ directory: resolve(server.config.root, '../backend/target/cad-preview'), store, convertCatpart,
      nativeCatiaUrl: cadOptions?.nativeCatiaUrl });
    const directory = resolve(server.config.root, '../backend/target/cad-analysis');
    const governance = createFeatureGovernance({ store, ...createLocalFeatureRuntime(directory, cadAnalysisOptions) });
    const analysis = createLocalCadAnalysis({ directory, store, ...cadAnalysisOptions,
      pmiGateway: createPmiAgentGateway(options),
      pmiAgentGateway: cadAnalysisOptions?.pmiAgentDefinitionId ? createAgentGateway(options) : undefined });
    const verifyCadAssets = createCadAssetVerifier(directory);
    const workpiece = createLocalWorkpieceGeometry({ analysisDirectory: directory, directory: resolve(directory, '../workpiece'),
      python: cadAnalysisOptions?.python, verifyCadAssets });
    const publisher = createReleasePublisher(releaseOptions, releaseOptions?.send);
    const formalArtifacts = async (ownerId, run) => Promise.all(run.checkpoints.map(async checkpoint => {
      const [step, drawing] = await Promise.all(['step', 'drawing'].map(type => workpiece.file(ownerId, checkpoint.geometry, type)));
      return { operationId: checkpoint.operationId, checkpointId: checkpoint.id,
        stepBase64: step.toString('base64'), drawingSvg: drawing.toString('utf8') };
    }));
    const agents = createLocalAgentRoutes(store, { ...options, verifyCadAssets }, analysis, governance);
    server.middlewares.use(async (req, res, next) => {
      const path = req.url ?? '';
      if (path !== prefix && !path.startsWith(`${prefix}/`)) return next();

      try {
        const method = req.method;
        if (!methods.has(method)) throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '该接口不支持此请求方法');
        const writable = method !== 'GET';
        const origin = req.headers.origin;
        if (writable && origin && (origin === 'null' || new URL(origin).host !== req.headers.host)) {
          throw new LocalApiError(403, 'CROSS_ORIGIN', '本地数据写入须来自当前应用');
        }
        const url = new URL(`http://local.invalid${path.slice(prefix.length)}`);
        const cadPath = /^\/tasks\/([^/]+)\/cad-preview(?:\/([\da-f-]{36})\/model)?$/.exec(url.pathname);
        const analysisPath = /^\/cad-analysis\/jobs(?:\/([^/]+)(?:\/(model|pmi-previews|start|retry|review|snapshot|save-result))?)?$/.exec(url.pathname);
        const intake = method === 'POST' && url.pathname === '/cad-analysis/intakes';
        const data = writable ? await readBody(req, url, method === 'POST' && (intake || (cadPath && !cadPath[2]) || (analysisPath && !analysisPath[1]))) : undefined;
        const governancePath = url.pathname === '/feature-governance' || url.pathname.startsWith('/feature-governance/');
        if (governancePath) {
          if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
            throw new LocalApiError(403, 'LOCAL_FEATURE_ONLY', '本地样例治理接口只接收本机请求。');
          }
          const payload = await governance({ method, path: url.pathname, data, role: req.headers['x-demo-role'] });
          json(res, method === 'POST' && /\/(?:tests|selection-test)$/.test(url.pathname) ? 202 : 200, payload);
          return;
        }
        const deliveryPath = method === 'POST' && publisher ? /^\/tasks\/([^/]+)\/deliveries$/.exec(url.pathname) : null;
        if (deliveryPath) {
          const taskId = decodeURIComponent(deliveryPath[1]);
          const delivery = await store.transaction(db => {
            const user = localIdentity(db, req.headers['x-demo-role']);
            const task = taskRequest(db, ['tasks', taskId], 'GET', undefined, user);
            if (task.taskMode !== 'CAD') return null;
            const result = taskRequest(db, ['tasks', taskId, 'deliveries'], 'POST', data, user,
              undefined, undefined, undefined, undefined, publisher.policy, true);
            return { ...result, archive: boundCadArchive(db, task) };
          }, true);
          if (delivery) {
            if (!delivery.run) { json(res, 200, publicDelivery(delivery.attempt)); return; }
            const { attempt, run, archive } = delivery;
            let outcome;
            try {
              await verifyCadAssets(archive);
              const artifacts = await formalArtifacts(archive.ownerId, run);
              const receipt = await publisher.send({ snapshot: run.snapshot, route: run.route, report: run.report,
                checkpoints: run.checkpoints, artifacts }, attempt.idempotencyKey);
              outcome = { receipt };
            } catch (failure) {
              outcome = { error: failure instanceof LocalApiError ? failure.message : '正式下发目标未返回有效回执，可以使用原请求重试。' };
            }
            const result = await store.transaction(db => {
              const details = db['task-details'].find(row => row.taskId === taskId);
              return publicDelivery(finishReleaseDelivery(details, attempt.snapshotId, attempt.lease, outcome));
            }, true);
            json(res, 200, result);
            return;
          }
        }
        const workpiecePath = /^\/tasks\/([^/]+)\/inference\/(?:geometry|assets\/([a-f0-9-]{36})\/(before|after|removed|drawing|step))$/.exec(url.pathname);
        if (workpiecePath) {
          const [, rawTask, artifactId, type] = workpiecePath;
          const taskId = decodeURIComponent(rawTask);
          if (artifactId ? method !== 'GET' : method !== 'POST') throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '工序产物接口不支持此请求方法。');
          const prepared = await store.transaction(db => {
            const user = localIdentity(db, req.headers['x-demo-role']);
            const { run, revision } = taskRequest(db, ['tasks', taskId, 'inference'], 'GET', undefined, user);
            const task = db.tasks.find(row => row.id === taskId);
            const details = db['task-details'].find(row => row.taskId === taskId);
            if (artifactId) {
              const history = [details?.inference, ...(details?.inferenceHistory ?? [])].filter(Boolean);
              const artifact = history.flatMap(entry => [...entry.checkpoints, ...entry.checkpointHistory])
                .find(checkpoint => checkpoint.geometry.id === artifactId)?.geometry;
              return { task, artifact };
            }
            requireTaskOperation(user, task);
            if (user.person.id !== task.ownerId) throw new LocalApiError(403, 'FORBIDDEN', '只有任务创建人可以计算工序产物。');
            const checkpoint = run?.checkpoints.find(row => row.geometry.status === 'PENDING');
            if (data.expectedRevision !== revision || !checkpoint || run.route.id !== data.routeRevisionId
              || checkpoint.id !== data.checkpointId) {
              throw new LocalApiError(409, 'STALE_GEOMETRY', '当前待计算的工序版本已变化。');
            }
            return { user, run, checkpoint, entry: boundCadArchive(db, task) };
          });
          if (artifactId) {
            const bytes = await workpiece.file(prepared.task.ownerId, prepared.artifact, type);
            if (type === 'drawing') json(res, 200, { svg: bytes.toString('utf8') });
            else {
              res.setHeader('Cache-Control', 'private, no-store');
              res.setHeader('Content-Type', type === 'step' ? 'application/step' : 'model/gltf-binary');
              if (type === 'step') res.setHeader('Content-Disposition', 'attachment; filename="workpiece.step"');
              res.end(bytes);
            }
            return;
          }
          let artifact;
          try { artifact = await workpiece.generate(prepared.entry, prepared.run, prepared.checkpoint); }
          catch (failure) {
            if (!(failure instanceof LocalApiError)) throw failure;
            artifact = { status: 'PENDING', lastError: { code: failure.code, message: failure.message } };
          }
          try {
            const result = await store.transaction(db => taskRequest(db, ['tasks', taskId, 'inference', 'attach-geometry'],
              'POST', data, prepared.user, undefined, undefined, undefined, artifact, publisher?.policy), true);
            json(res, 200, result);
          } catch (failure) {
            if (artifact.id) await workpiece.discard(prepared.entry.ownerId, artifact);
            throw failure;
          }
          return;
        }
        if (intake || method === 'GET' && url.pathname === '/cad-results') {
          const payload = await analysis({ action: intake ? 'intake' : 'archive-list', role: req.headers['x-demo-role'], method, data,
            includeVersions: url.searchParams.get('versions') === 'all' });
          json(res, intake ? 201 : 200, payload);
          return;
        }
        const symbolPath = /^\/admin\/pmi-symbols(?:\/([A-Z_0-9]+))?$/.exec(url.pathname);
        if (symbolPath) {
          const id = symbolPath[1];
          if (!(method === 'GET' && !id || method === 'POST' && !id || method === 'PUT' && id)) {
            throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '该符号接口不支持此请求方法。');
          }
          const payload = await store.transaction(db => {
            const user = localIdentity(db, req.headers['x-demo-role']);
            return method === 'GET' ? getPmiSymbolLibrary(db.settings, user) : savePmiSymbol(db.settings, user, id, data);
          }, method !== 'GET');
          json(res, 200, payload);
          return;
        }
        if (cadPath || analysisPath) {
          const payload = cadPath
            ? await cad({ taskId: decodeURIComponent(cadPath[1]), jobId: cadPath[2], role: req.headers['x-demo-role'], method, data })
            : await analysis({ jobId: analysisPath[1], action: analysisPath[2], role: req.headers['x-demo-role'], method, data });
          if (Buffer.isBuffer(payload)) {
            res.setHeader('Content-Type', 'model/gltf-binary');
            res.setHeader('Cache-Control', 'private, no-store');
            res.end(payload);
          } else json(res, method === 'POST' && !['review', 'snapshot', 'save-result'].includes(analysisPath?.[2]) ? 202 : 200, payload);
          return;
        }
        const handleAgent = agents.match(url.pathname, method);
        if (handleAgent) {
          if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
            throw new LocalApiError(403, 'LOCAL_AGENT_ONLY', '智能体开发接口仅供本机使用');
          }
          const payload = await handleAgent({
            url, method, data, role: req.headers['x-demo-role'],
            stream: req.headers.accept?.includes('text/event-stream'),
          }, res);
          if (!res.headersSent && !res.destroyed) json(res, 200, payload);
          return;
        }
        const payload = await store.transaction(async db => {
          try {
            const result = demoRequest(db, url, {
              method, role: req.headers['x-demo-role'], data, idempotencyKey: req.headers['idempotency-key'],
              agentConnection: agents.connection, releasePolicy: publisher?.policy,
              planningSources: ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ? planningSources : null,
            });
            const segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
            if (segments[0] === 'cad-results' && segments[1]) {
              if (method === 'GET' && !segments[2]) await verifyCadAssets(result);
              if (method === 'POST' && ['publish', 'upgrade'].includes(segments[2])) {
                const archiveId = segments[2] === 'publish' ? result.analysisResultId : result.id;
                await verifyCadAssets(db['cad-results'].find(row => row.id === archiveId));
              }
            } else if (segments[0] === 'tasks' && (segments[2] === 'planning-input' || method === 'POST' && ['nodes', 'inference'].includes(segments[2]))) {
              const task = db.tasks.find(row => row.id === segments[1]);
              if (task?.analysisResultId) {
                const archive = boundCadArchive(db, task);
                await verifyCadAssets(archive);
                if (segments[3] === 'finalize' && result.snapshot?.purpose === 'FORMAL') {
                  await formalArtifacts(archive.ownerId, result);
                }
              }
            }
            return result;
          } catch (error) {
            if (error instanceof LocalApiError) throw error;
            throw new LocalApiError(422, 'LOCAL_DATA_VALIDATION', error.message);
          }
        }, writable);
        if (Buffer.isBuffer(payload)) {
          res.setHeader('Content-Type', 'model/gltf-binary');
          res.setHeader('Cache-Control', 'no-store');
          res.end(payload);
        } else json(res, 200, payload);
      } catch (error) {
        if (error instanceof LocalApiError) {
          json(res, error.status, { error: { code: error.code, message: error.message } });
          return;
        }
        const requestId = randomUUID();
        server.config.logger.error(`[local-data:${requestId}] ${error.message}`);
        json(res, 500, { error: { code: 'LOCAL_DATA_ERROR', message: '无法访问本地数据文件，请检查文件格式或写入权限' }, requestId });
      }
    });
  }

  return { name: 'smart-process-local-data', configureServer: server => configure(server, agentOptions, true),
    configurePreviewServer: server => configure(server) };
}
