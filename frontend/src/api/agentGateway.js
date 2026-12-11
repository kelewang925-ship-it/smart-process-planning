import { LocalApiError } from './demoTransport.js';
import { readSseJson } from './sse.js';

const executionPath = '/api/agent/executions';

function cleanHttpUrl(value) {
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash) {
      return url;
    }
  } catch { /* Missing or invalid development configuration. */ }
  return null;
}

const withoutTrailingSlash = url => url.href.replace(/\/$/, '');

export function createPmiAgentGateway(options = {}) {
  const target = cleanHttpUrl(options.proxyTarget);
  const approved = cleanHttpUrl(options.pmiApprovedTarget);
  if (!target || target.href !== approved?.href) return { ready: false, unavailableReason: 'target_not_approved' };
  return createAgentGateway(options);
}

function upstreamFailure(status, contentType, host) {
  const target = host || '智能体服务';
  if (status === 401 || status === 403) {
    return `智能体平台拒绝了本次调用（HTTP ${status}），请检查 .env.local 中的智能体令牌是否有效或已过期。`;
  }
  if (status === 404) {
    return `智能体执行接口不存在（HTTP 404），请确认 ${target} 暴露了 /api/agent/executions。`;
  }
  if (status >= 500) {
    return `智能体服务不可用（HTTP ${status}）：${target} 没有返回流式响应。常见原因是上游服务未启动、`
      + '网络或代理无法访问该地址，或本地代理转发失败。请先确认该地址可访问，再点「重试」。';
  }
  if (contentType && !contentType.includes('text/event-stream')) {
    return `智能体服务返回了非流式内容（HTTP ${status}，${contentType}），请确认 ${target} 指向的是智能体网关而不是普通网页服务。`;
  }
  return `智能体服务未返回有效流式响应（HTTP ${status}）。`;
}

export function createAgentGateway({ baseUrl, token, proxyTarget } = {}) {
  let trusted;
  let lastFailure = null;
  const local = cleanHttpUrl(baseUrl);
  if (local && ['127.0.0.1', 'localhost', '[::1]'].includes(local.hostname)) trusted = local;
  const upstream = cleanHttpUrl(proxyTarget);
  const localOnly = Boolean(trusted && (!proxyTarget || (upstream && ['127.0.0.1', 'localhost', '[::1]'].includes(upstream.hostname))));
  const allowedEndpoints = new Set([trusted, upstream].filter(Boolean).flatMap(url => {
    const base = withoutTrailingSlash(url);
    return [base, base + executionPath];
  }));

  async function* execute({ connection, definitionId, sessionId, prompt, signal }) {
    if (!trusted || !token) throw new LocalApiError(503, 'AGENT_GATEWAY_NOT_CONFIGURED', '本地智能体网关未配置');
    const configured = connection?.endpoint?.trim();
    if (configured) {
      const target = cleanHttpUrl(configured);
      if (!target || !allowedEndpoints.has(withoutTrailingSlash(target))) {
        throw new LocalApiError(422, 'AGENT_ORIGIN_MISMATCH', '智能体连接地址与服务端允许的开发地址不一致');
      }
    }
    const limit = AbortSignal.timeout(90000);
    const requestSignal = signal ? AbortSignal.any([signal, limit]) : limit;
    try {
      const route = withoutTrailingSlash(trusted) + executionPath;
      const response = await fetch(route, {
        method: 'POST', redirect: 'error', signal: requestSignal,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({ agentId: definitionId, sessionId, prompt }),
      });
      if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
        const contentType = response.headers.get('content-type');
        await response.body?.cancel();
        const message = upstreamFailure(response.status, contentType, upstream?.host);
        lastFailure = { message, at: new Date().toISOString() };
        throw new LocalApiError(502, 'AGENT_UPSTREAM_ERROR', message);
      }
      let answer = '';
      let final = '';
      let ended = false;
      let processLength = 0;
      for await (const event of readSseJson(response.body)) {
        if (/^(?:AGENT_|RUN_)?ERROR$/.test(event.type ?? '')) {
          throw new LocalApiError(502, 'AGENT_EXECUTION_FAILED', '智能体执行失败，请稍后重试');
        }
        if (event.type === 'TEXT_BLOCK_DELTA' && typeof event.delta === 'string') {
          answer += event.delta;
          yield { type: 'delta', text: event.delta };
        }
        if (event.type === 'THINKING_BLOCK_START' || event.type === 'THINKING_BLOCK_DELTA') {
          const text = typeof event.delta === 'string' ? event.delta.slice(0, Math.max(0, 32000 - processLength)) : '';
          processLength += text.length;
          if (text || event.type === 'THINKING_BLOCK_START') {
            yield { type: 'process', phase: 'thinking', text };
          }
        } else if (event.type === 'TOOL_CALL_START') {
          yield { type: 'process', phase: 'tool' };
        }
        if (event.type === 'AGENT_RESULT' && Array.isArray(event.result?.content)) {
          final = event.result.content.filter(block => block.type === 'text' && typeof block.text === 'string')
            .map(block => block.text).join('\n');
        }
        if (event.type === 'AGENT_END') ended = true;
        if (answer.length > 120000 || final.length > 120000) {
          throw new LocalApiError(502, 'AGENT_RESPONSE_TOO_LARGE', '智能体回复超过本地限制');
        }
      }
      if (final) yield { type: 'final', text: final };
      else if (!ended || !answer) throw new LocalApiError(502, 'AGENT_INCOMPLETE_RESPONSE',
        answer ? '智能体响应未正常结束' : '智能体未返回可显示的文本');
      lastFailure = null;
    } catch (error) {
      if (signal?.aborted || error instanceof LocalApiError) throw error;
      if (limit.aborted) {
        lastFailure = { message: '智能体响应超时，请确认上游服务健康后重试。', at: new Date().toISOString() };
        throw new LocalApiError(504, 'AGENT_TIMEOUT', '智能体响应超时');
      }
      lastFailure = { message: `无法连接 ${upstream?.host ?? trusted?.host ?? '智能体服务'}，请检查该地址是否可访问。`,
        at: new Date().toISOString() };
      throw new LocalApiError(502, 'AGENT_UNREACHABLE', '无法读取智能体响应，请检查参考服务是否运行');
    }
  }

  return { baseUrl: trusted?.href, ready: Boolean(trusted && token), localOnly, execute,
    takeFailure: () => { const failure = lastFailure; lastFailure = null; return failure; } };
}

