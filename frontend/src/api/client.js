export async function request(path, { role, ...options } = {}) {
  let response;
  try { response = await fetch('/api/v1' + path, { ...options, headers: { 'Content-Type':'application/json', ...(role ? {'X-Demo-Role':role} : {}), ...options.headers } }); }
  catch { throw new Error('无法连接服务，请检查后端是否启动'); }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${body.error?.message || (response.status >= 500 ? '服务暂不可用，请检查后端是否启动' : '请求失败')}${body.requestId ? `（请求号 ${body.requestId}）` : ''}`);
  return body;
}
