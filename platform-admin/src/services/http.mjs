export async function requestHub(config, { path, method = 'GET', body: requestBody, formData }) {
  if (formData !== undefined && (!(formData instanceof FormData) || requestBody !== undefined)) throw new Error('multipart请求须为FormData且不能同时传JSON请求体');
  const token = String(config.token ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token || /[\r\n]/.test(token)) throw new Error('未配置有效的管理 Token；请检查 .token.local 或 PLATFORM_ADMIN_TOKEN');
  if (!Number.isFinite(config.timeoutMs) || config.timeoutMs < 1 || config.timeoutMs > 30000) throw new Error('AI Hub超时须为1至30000毫秒');
  let base;
  try { base = new URL(config.baseUrl); }
  catch { throw new Error('AI Hub地址无效'); }
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash || !['', '/'].includes(base.pathname)) throw new Error('AI Hub地址须为不含凭据、路径和查询参数的HTTP/HTTPS源地址');
  const endpoint = new URL(path, base.origin);
  let response;
  try {
    response = await fetch(endpoint, {
      method, redirect: 'error', signal: AbortSignal.timeout(config.timeoutMs),
      ...(formData !== undefined ? { body: formData } : requestBody === undefined ? {} : { body: JSON.stringify(requestBody) }),
      headers: { accept: '*/*', 'accept-language': 'zh,zh-CN;q=0.9', authorization: `Bearer ${token}`, ...(formData === undefined ? { 'content-type': 'application/json' } : {}) }
    });
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') throw new Error('AI Hub查询超时');
    throw new Error('AI Hub连接失败；请检查网络、地址或重定向，未回退本地数据');
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`AI Hub查询失败：HTTP ${response.status}${[401, 403].includes(response.status) ? '，请检查鉴权有效期和权限' : ''}`);
  }
  let body;
  try { body = await response.json(); }
  catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') throw new Error('AI Hub查询超时');
    throw new Error('AI Hub响应不是有效JSON');
  }
  if (body?.code !== 200) {
    const code = Number.isSafeInteger(body?.code) ? body.code : '未知';
    throw new Error(`AI Hub查询失败：业务状态 ${code}；不把业务失败当作空列表`);
  }
  return { body, token, source: { endpoint: endpoint.href, method, httpStatus: response.status, businessCode: body.code, queriedAt: new Date().toISOString() } };
}

