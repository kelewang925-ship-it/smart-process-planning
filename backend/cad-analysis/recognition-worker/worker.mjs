import { recognizeInSandbox } from './guest-runtime.mjs';
import { validateRecognitionSource } from './source-validation.mjs';

const cpuUsage = process.threadCpuUsage ?? process.cpuUsage;
const traceEnabled = process.env.CAD_WORKER_TRACE === '1';
let previousTrace;

function trace(stage) {
  if (!traceEnabled) return;
  const processCpu = process.cpuUsage();
  const threadCpu = process.threadCpuUsage?.();
  const sample = {
    processCpuUs: processCpu.user + processCpu.system,
    threadCpuUs: threadCpu ? threadCpu.user + threadCpu.system : null,
    wallMs: process.uptime() * 1000,
    rssBytes: process.memoryUsage.rss(),
  };
  const delta = Object.fromEntries(Object.entries(sample).map(([key, value]) =>
    [key, previousTrace && value !== null ? value - previousTrace[key] : null]));
  previousTrace = sample;
  process.stderr.write(JSON.stringify({stage, timestamp: new Date().toISOString(), ...sample, delta}) + '\n');
}

if (traceEnabled) process.on('exit', () => trace('worker_exit'));
trace('worker_boot');
let parserModule;
let quickJsModule;

async function execute(request, geometryText) {
  trace('request_received');
  const { parse } = await (parserModule ??= import('acorn'));
  trace('acorn_ready');
  try {
    if (!validateRecognitionSource(parse, request.source)) return { status: 'INVALID_SOURCE' };
  } catch {
    return { status: 'INVALID_SOURCE' };
  }
  const { getQuickJS } = await (quickJsModule ??= import('quickjs-emscripten'));
  trace('quickjs_module_loaded');
  const engine = await getQuickJS();
  trace('wasm_ready');
  const runtime = engine.newRuntime();
  let interrupted = false;
  runtime.setMemoryLimit(24 * 1024 * 1024);
  runtime.setMaxStackSize(256 * 1024);
  const vm = runtime.newContext();
  trace('guest_runtime_ready');
  try {
    const errorStatus = error => error.consume(handle => {
      if (interrupted) return { status: 'TIMEOUT' };
      if (vm.typeof(handle) === 'object') {
        const message = vm.getProp(handle, 'message').consume(value => vm.getString(value));
        if (message === 'out of memory' || message === 'stack overflow') return { status: 'RESOURCE_LIMIT' };
      }
      return { status: 'ENGINE_ERROR' };
    });
    const input = '{"geometry":' + (geometryText ?? JSON.stringify(request.geometry))
      + ',"config":' + JSON.stringify(request.config)
      + ',"upstream":' + JSON.stringify(request.upstream)
      + ',"measurements":' + JSON.stringify(request.measurements) + '}';
    // Compile only code. Inject the bounded snapshot through a VM string handle so large
    // geometry frames never become JavaScript source literals or enter the guest's lexical scope.
    const script = '[(' + recognizeInSandbox.toString() + '),\n(' + request.source + '\n)]';
    // The Python transport enforces the wall deadline. Charge this budget for
    // CPU used by the QuickJS execution thread, excluding Node's background workers.
    const startedCpu = cpuUsage();
    const cpuBudgetMicros = request.cpuMilliseconds * 1000;
    runtime.setInterruptHandler(() => {
      const { user, system } = cpuUsage(startedCpu);
      interrupted ||= user + system >= cpuBudgetMicros;
      return interrupted;
    });
    const compiled = vm.evalCode(script, 'recognition.js', { type: 'global', strict: true });
    trace('source_compiled');
    if (compiled.error) return errorStatus(compiled.error);
    const result = compiled.value.consume(functions =>
      vm.getProp(functions, 0).consume(wrapper =>
        vm.getProp(functions, 1).consume(recognize =>
          vm.newString(input).consume(text => vm.callFunction(wrapper, vm.undefined, text, recognize)))));
    trace('guest_evaluated');
    if (result.error) return errorStatus(result.error);
    return result.value.consume(promise => {
      const jobs = runtime.executePendingJobs(128);
      trace('pending_jobs_executed');
      if (jobs.error) return errorStatus(jobs.error);
      const state = vm.getPromiseState(promise);
      if (state.type === 'rejected') return errorStatus(state.error);
      if (state.type === 'pending') return { status: interrupted ? 'TIMEOUT' : 'RESOURCE_LIMIT' };
      const serialized = state.value.consume(handle => vm.getString(handle));
      trace('guest_output_read');
      if (interrupted) return { status: 'TIMEOUT' };
      if (Buffer.byteLength(serialized) > 256 * 1024) return { status: 'INVALID_OUTPUT' };
      return JSON.parse(serialized);
    });
  } finally {
    vm.dispose();
    runtime.dispose();
  }
}

async function* readFrames(input) {
  const limit = 4 * 1024 * 1024;
  let chunks = [];
  let size = 0;
  for await (const chunk of input) {
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(10, start);
      const end = newline === -1 ? chunk.length : newline;
      size += end - start;
      if (size > limit) return;
      chunks.push(chunk.subarray(start, end));
      if (newline === -1) break;
      const frame = Buffer.concat(chunks, size);
      chunks = [];
      size = 0;
      start = end + 1;
      yield frame;
    }
  }
}

function respond(payload) {
  const frame = JSON.stringify(payload) + '\n';
  if (payload.status !== 'READY') trace('response_serialized');
  return new Promise((resolve, reject) => {
    process.stdout.write(frame, error => error ? reject(error) : resolve());
  });
}

async function serve() {
  let geometryText = null;
  for await (const line of readFrames(process.stdin)) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      await respond({ status: 'ENGINE_ERROR' });
      return;
    }
    if (message?.op === 'init') {
      // Geometry is identical for every algorithm of one plan, so it is parsed and stored once.
      try {
        geometryText = JSON.stringify(message.geometry);
      } catch {
        await respond({ status: 'INVALID_INPUT' });
        return;
      }
      trace('snapshot_ready');
      await respond({ status: 'READY' });
      continue;
    }
    if (message?.op === 'run') {
      const result = await execute(message, geometryText);
      await respond({ ...result, id: message.id });
      continue;
    }
    await respond(await execute(message));
  }
}

try {
  await serve();
} catch {
  await respond({ status: 'ENGINE_ERROR' });
}
