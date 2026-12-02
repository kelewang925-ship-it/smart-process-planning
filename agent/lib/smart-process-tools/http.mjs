import { stdin } from 'node:process';

export const isId = value => typeof value === 'string' && /^[a-z\d][a-z\d:_-]{0,127}$/i.test(value);

export async function readBusiness(path) {
  const base = new URL(process.env.PROCESS_TOOLS_API_BASE || 'http://127.0.0.1:5174');
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error('工艺系统地址配置无效。');
  }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname);
  const token = process.env.PROCESS_TOOLS_ACCESS_TOKEN;
  const role = process.env.PROCESS_TOOLS_DEMO_ROLE;
  if (token && base.protocol !== 'https:') throw new Error('使用访问令牌时须配置 HTTPS 接口。');
  if (!token && (!local || !role)) throw new Error('请配置业务访问令牌，或为本机开发服务配置演示账号。');
  const headers = token ? { Authorization: `Bearer ${token}` } : { 'X-Demo-Role': role };
  const url = new URL(`${base.pathname.replace(/\/$/, '')}/api/v1${path}`, base.origin);
  const response = await fetch(url, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new Error(failure?.error?.message || `工艺系统接口返回 HTTP ${response.status}。`);
  }
  return response.json();
}

export async function runTool(handler) {
  try {
    let raw = process.argv[2];
    if (raw == null) {
      raw = '';
      stdin.setEncoding('utf8');
      for await (const chunk of stdin) {
        raw += chunk;
        if (raw.length > 16000) throw new Error('工具参数过长。');
      }
    }
    const input = JSON.parse(raw);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('工具参数须为 JSON 对象。');
    process.stdout.write(JSON.stringify({ ok: true, data: await handler(input) }) + '\n');
  } catch (error) {
    process.stdout.write(JSON.stringify({ ok: false, error: error.message }) + '\n');
    process.exitCode = 1;
  }
}
