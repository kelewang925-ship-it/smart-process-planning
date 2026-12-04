import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { resolve } from 'node:path';
import { createLocalDataStore } from './localDataStore.js';
import { demoRequest, LocalApiError } from './demoTransport.js';
import { createLocalAgentRoutes } from './localAgentRoutes.js';
import { createPmiAgentGateway } from './agentGateway.js';
import { createLocalCadPreview, maxCadBytes } from './cad/localCadPreview.js';
import { createCatpartConverter } from './cad/catpartConverter.js';
import { boundCadArchive } from './localTasks.js';
import { createLocalCadAnalysis, createCadAssetVerifier } from './cad/localCadAnalysis.js';
import { localIdentity } from './localAccounts.js';
import { getPmiSymbolLibrary, savePmiSymbol } from './cad/pmiSymbolLibrary.js';
import { createAgentGateway } from './agentGateway.js';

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

export function localDataPlugin({ dataDir, agentOptions, cadOptions, cadAnalysisOptions } = {}) {
  function configure(server, options) {
    const store = createLocalDataStore(dataDir ?? resolve(server.config.root, 'src/api/data'));
    const convertCatpart = createCatpartConverter(cadOptions ?? {});
    const cad = createLocalCadPreview({ directory: resolve(server.config.root, '../backend/target/cad-preview'), store, convertCatpart });
    const directory = resolve(server.config.root, '../backend/target/cad-analysis');
    const analysis = createLocalCadAnalysis({ directory, store, ...cadAnalysisOptions,
      pmiGateway: createPmiAgentGateway(options),
      pmiAgentGateway: cadAnalysisOptions?.pmiAgentDefinitionId ? createAgentGateway(options) : undefined });
    const verifyCadAssets = createCadAssetVerifier(directory);
    const agents = createLocalAgentRoutes(store, { ...options, verifyCadAssets }, analysis);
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
              agentConnection: agents.connection,
            });
            const segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
            if (method === 'POST' && segments[0] === 'cad-results' && segments[2] === 'publish') {
              await verifyCadAssets(db['cad-results'].find(row => row.id === result.analysisResultId));
            } else if (segments[0] === 'tasks' && (segments[2] === 'planning-input' || method === 'POST' && segments[2] === 'nodes')) {
              const task = db.tasks.find(row => row.id === segments[1]);
              if (task?.analysisResultId) await verifyCadAssets(boundCadArchive(db, task));
            }
            return result;
          } catch (error) {
            if (error instanceof LocalApiError) throw error;
            throw new LocalApiError(422, 'LOCAL_DATA_VALIDATION', error.message);
          }
        }, writable);
        json(res, 200, payload);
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

  return { name: 'smart-process-local-data', configureServer: server => configure(server, agentOptions),
    configurePreviewServer: server => configure(server) };
}
