import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer as createHttpServer } from 'node:http';

let frontend;
const backend = createHttpServer((request, response) => {
  response.setHeader('content-type', 'application/json');
  if (request.url === '/api/v1/proxy-check') {
    response.end(JSON.stringify({ via: 'test-backend' }));
  } else {
    response.statusCode = 503;
    response.end(JSON.stringify({ error: { code: 'UNAVAILABLE', message: '服务暂不可用' } }));
  }
});
try {
  process.env.VITE_DATA_SOURCE = 'api';
  await new Promise((resolve, reject) => {
    backend.once('error', reject);
    backend.listen(0, '127.0.0.1', resolve);
  });
  frontend = await createServer({
    mode: 'development',
    server: {
      host: '127.0.0.1',
      proxy: { '/api/v1': { target: `http://127.0.0.1:${backend.address().port}`, changeOrigin: true } },
    },
  });
  await frontend.listen();
  const cli = fileURLToPath(new URL('../node_modules/@playwright/test/cli.js', import.meta.url));
  const child = spawn(process.execPath, [cli, 'test'], {
    stdio: 'inherit',
    env: { ...process.env, PLAYWRIGHT_BASE_URL: `http://127.0.0.1:${frontend.httpServer.address().port}` },
  });
  process.exitCode = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', value => resolve(value ?? 1));
  });
} finally {
  if (frontend) await frontend.close();
  if (backend.listening) await new Promise(resolve => backend.close(resolve));
}
