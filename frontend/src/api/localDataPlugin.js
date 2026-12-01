import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { resolve } from 'node:path';
import { createLocalDataStore } from './localDataStore.js';
import { demoRequest, LocalApiError } from './demoTransport.js';
import { createLocalAgentRoutes } from './localAgentRoutes.js';

const prefix = '/api/v1';
const maxBytes = 8 * 1024 * 1024;
const methods = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE']);

async function readBody(req, url) {
  const chunks = [];
  let bytes = 0;
  if (Number(req.headers['content-length']) > maxBytes) {
    req.resume();
    throw new LocalApiError(413, 'BODY_TOO_LARGE', '请求内容最大为 8 MB');
  }
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes <= maxBytes) chunks.push(chunk);
  }
  if (bytes > maxBytes) throw new LocalApiError(413, 'BODY_TOO_LARGE', '请求内容最大为 8 MB');
  if (!bytes) return {};
  const contentType = req.headers['content-type'] ?? '';
  const body = Buffer.concat(chunks);
  if (url.pathname === '/files' && /^multipart\/form-data\b/i.test(contentType)) {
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

export function localDataPlugin({ dataDir, agentOptions } = {}) {
  function configure(server, options) {
    const store = createLocalDataStore(dataDir ?? resolve(server.config.root, 'src/api/data'));
    const agents = createLocalAgentRoutes(store, options);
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
        const data = writable ? await readBody(req, url) : undefined;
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
        const payload = await store.transaction(db => {
          try {
            return demoRequest(db, url, {
              method, role: req.headers['x-demo-role'], data, idempotencyKey: req.headers['idempotency-key'],
              agentConnection: agents.connection,
            });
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
