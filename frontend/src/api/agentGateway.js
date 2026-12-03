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

export function createAgentGateway({ baseUrl, token, proxyTarget } = {}) {
  let trusted;
  const local = cleanHttpUrl(baseUrl);
  if (local && ['127.0.0.1', 'localhost', '[::1]'].includes(local.hostname)) trusted = local;
  const upstream = cleanHttpUrl(proxyTarget);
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
        await response.body?.cancel();
        throw new LocalApiError(502, 'AGENT_UPSTREAM_ERROR', `智能体服务未返回有效流式响应（HTTP ${response.status}）`);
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
    } catch (error) {
      if (signal?.aborted || error instanceof LocalApiError) throw error;
      if (limit.aborted) throw new LocalApiError(504, 'AGENT_TIMEOUT', '智能体响应超时');
      throw new LocalApiError(502, 'AGENT_UNREACHABLE', '无法读取智能体响应，请检查参考服务是否运行');
    }
  }

  return { baseUrl: trusted?.href, ready: Boolean(trusted && token), execute };
}

