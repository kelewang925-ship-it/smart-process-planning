import { issueText } from './issueText.js';

export async function request(path, { role, stream = false, binary = false, ...options } = {}) {
  let response;
  try { response = await fetch('/api/v1' + path, { ...options, headers: { ...(typeof options.body === 'string' ? {'Content-Type':'application/json'} : {}), ...(role ? {'X-Demo-Role':role} : {}), ...(stream ? { Accept: 'text/event-stream' } : {}), ...options.headers } }); }
  catch { throw new Error('无法连接服务，请检查后端是否启动'); }
  if (binary && response.ok) {
    if (response.headers.get('content-type')?.includes('model/gltf-binary')) return response.arrayBuffer();
    throw new Error('CAD 服务未返回三维模型');
  }
  if (stream && response.ok) {
    if (response.body && response.headers.get('content-type')?.includes('text/event-stream')) return response.body;
    if (stream !== 'optional') throw new Error('智能体接口未返回流式响应');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const fallback = response.status >= 500 ? '服务暂不可用，请检查后端是否启动。' : '请求未完成，请核对当前信息后重试。';
    throw Object.assign(
      new Error(`${issueText(body.error, fallback)}${body.requestId ? `（请求号 ${body.requestId}）` : ''}`),
      { code: body.error?.code, status: response.status, requestId: body.requestId },
    );
  }
  return body;
}
