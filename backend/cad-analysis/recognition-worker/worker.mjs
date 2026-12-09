import { validateRecognitionSource } from './source-validation.mjs';

const cpuUsage = process.threadCpuUsage ?? process.cpuUsage;
let parserModule;
let quickJsModule;

// This function runs wholly inside QuickJS. The guest receives only JSON and guest-native functions.
async function recognizeInSandbox(text, recognize) {
  'use strict';
  const input = JSON.parse(text);
  const stringify = JSON.stringify;
  const keys = Object.keys;
  const freeze = Object.freeze;
  const isFrozen = Object.isFrozen;
  const define = Object.defineProperty;
  const descriptor = Object.getOwnPropertyDescriptor;
  const getPrototype = Object.getPrototypeOf;
  const create = Object.create;
  const isArray = Array.isArray;
  const hasOwn = Object.hasOwn;
  const asString = String;
  const isFiniteNumber = Number.isFinite;
  const objectPrototype = Object.prototype;
  const arrayPrototype = Array.prototype;
  const functionPrototypes = [Function.prototype, getPrototype(async function () {}),
    getPrototype(function* () {}), getPrototype(async function* () {})];
  for (const proto of functionPrototypes) {
    define(proto, 'constructor', { value: undefined, writable: false, configurable: false });
  }
  for (const name of ['eval', 'Function', 'Date', 'Temporal', 'performance', 'Intl', 'WebAssembly',
    'Proxy', 'WeakRef', 'FinalizationRegistry', 'SharedArrayBuffer', 'Atomics']) {
    define(globalThis, name, { value: undefined, writable: false, configurable: false });
  }
  define(Math, 'random', { value: undefined, writable: false, configurable: false });
  freeze(objectPrototype);
  freeze(arrayPrototype);
  const deepFreeze = value => {
    if (value && typeof value === 'object' && !isFrozen(value)) {
      for (const key of keys(value)) deepFreeze(value[key]);
      freeze(value);
    }
    return value;
  };
  const { geometry, config, upstream, measurements } = input;
  const faces = new Map(geometry.faces.map(row => [row.id, row]));
  const edges = new Map(geometry.edges.map(row => [row.id, row]));
  const noRows = freeze([]);
  const known = value => freeze({ status: 'KNOWN', value });
  const unknown = freeze({ status: 'UNKNOWN' });
  const invalidArgument = freeze({ status: 'INVALID_ARGUMENT' });
  const measured = new Map(measurements.map(([query, answer]) => [stringify(query), answer]));
  const pending = new Map();
  let limit = false;
  const ctx = freeze({
    faces: kind => deepFreeze(kind === undefined ? geometry.faces : geometry.faces.filter(row => row.kind === kind)),
    face: id => deepFreeze(faces.get(id) ?? null),
    edges: id => deepFreeze(id === undefined ? geometry.edges : (faces.get(id)?.edgeIds ?? noRows).map(key => edges.get(key))),
    adjacentFaces: id => deepFreeze(faces.get(id)?.adjacentFaceIds ?? noRows),
    sharedEdges: (a, b) => deepFreeze((faces.get(a)?.edgeIds ?? noRows).map(id => edges.get(id))
      .filter(edge => a !== b && edge.kind === 'shared' && edge.faceIds.includes(b))),
    mainAxis: () => deepFreeze(geometry.axis),
    axisOf: id => {
      const parameters = faces.get(id)?.parameters;
      return parameters?.axis ? known(deepFreeze({ direction: parameters.axis, centerMm: parameters.centerMm })) : unknown;
    },
    radius: id => {
      const diameter = faces.get(id)?.parameters?.diameterMm;
      return typeof diameter === 'number' ? known(diameter / 2) : unknown;
    },
    area: id => faces.has(id) ? known(faces.get(id).areaMm2) : unknown,
    materialSide: id => deepFreeze(faces.get(id)?.materialSide ?? unknown),
    originalFaceIds: id => deepFreeze(faces.get(id)?.originalFaceIds ?? noRows),
    profileSegments: () => deepFreeze(geometry.profile?.segments ?? noRows),
    grooveOwnership: () => deepFreeze(geometry.grooveOwnership ?? { floors: noRows, walls: noRows }),
    primitives: kind => deepFreeze(kind === undefined ? geometry.primitives : geometry.primitives.filter(row => row.kind === kind)),
    roundTransitions: () => deepFreeze(geometry.roundTransitions),
    cavityConnectivity: () => deepFreeze(geometry.cavityConnectivity),
    relatedPmi: ids => deepFreeze(geometry.pmiReferences.filter(row => row.faceIds.some(id => ids.includes(id)))),
    // Second-engine evidence: CATIA native design hints carried through the unified package.
    // Absent when no hint bundle was staged, so existing algorithms see no behaviour change.
    nativeHints: () => deepFreeze(geometry.nativeDesignHints ?? {hints: noRows, policy: {}, source: {}, summary: {}}),
    features: code => deepFreeze(upstream[code] ?? noRows),
    compute: (operation, ids) => {
      if (operation !== 'faceAreaMm2' || !isArray(ids) || !ids.length || ids.length > 32
          || !ids.every(id => typeof id === 'string' && faces.has(id)) || new Set(ids).size !== ids.length) {
        return invalidArgument;
      }
      const query = [operation, [...ids].sort()];
      const key = stringify(query);
      if (measured.has(key)) return deepFreeze(measured.get(key));
      if (pending.size >= 32 && !pending.has(key)) limit = true;
      if (!limit) pending.set(key, query);
      return unknown;
    },
  });
  const requestOutput = () => limit ? '{"status":"RESOURCE_LIMIT"}'
    : stringify({status: 'GEOMETRY_REQUEST', output: [...pending.values()]});
  let result;
  try {
    result = await recognize(ctx, deepFreeze(config));
  } catch (error) {
    if (!pending.size) throw error;
  }
  if (pending.size) return requestOutput();
  let count = 0;
  let chars = 0;
  function copyJson(value, depth) {
    if (++count > 20000 || depth > 20) throw 'INVALID_OUTPUT';
    if (typeof value === 'string') {
      chars += value.length;
      if (chars > 128 * 1024) throw 'INVALID_OUTPUT';
      return value;
    }
    if (value === null || typeof value === 'boolean' || isFiniteNumber(value)) return value;
    if (typeof value !== 'object') throw 'INVALID_OUTPUT';
    const proto = getPrototype(value);
    const array = isArray(value);
    if (array ? proto !== arrayPrototype : proto !== objectPrototype && proto !== null) throw 'INVALID_OUTPUT';
    const out = array ? [] : create(null);
    if (array && value.length > 20000) throw 'INVALID_OUTPUT';
    const fields = keys(value);
    if (array && fields.length !== value.length) throw 'INVALID_OUTPUT';
    for (let i = 0; i < fields.length; i++) {
      const key = fields[i];
      if (array && key !== asString(i)) throw 'INVALID_OUTPUT';
      if (['__proto__', 'constructor', 'prototype', 'toJSON'].includes(key)) throw 'INVALID_OUTPUT';
      chars += key.length;
      if (chars > 128 * 1024) throw 'INVALID_OUTPUT';
      const item = descriptor(value, key);
      if (!item || !hasOwn(item, 'value')) throw 'INVALID_OUTPUT';
      out[key] = copyJson(item.value, depth + 1);
    }
    return out;
  }
  try {
    return stringify({ status: 'OK', output: copyJson(result, 0) });
  } catch {
    return '{"status":"INVALID_OUTPUT"}';
  }
}

async function execute(request, geometryText) {
  const { parse } = await (parserModule ??= import('acorn'));
  try {
    if (!validateRecognitionSource(parse, request.source)) return { status: 'INVALID_SOURCE' };
  } catch {
    return { status: 'INVALID_SOURCE' };
  }
  const { getQuickJS } = await (quickJsModule ??= import('quickjs-emscripten'));
  const engine = await getQuickJS();
  const runtime = engine.newRuntime();
  let interrupted = false;
  runtime.setMemoryLimit(24 * 1024 * 1024);
  runtime.setMaxStackSize(256 * 1024);
  const vm = runtime.newContext();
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
    if (compiled.error) return errorStatus(compiled.error);
    const result = compiled.value.consume(functions =>
      vm.getProp(functions, 0).consume(wrapper =>
        vm.getProp(functions, 1).consume(recognize =>
          vm.newString(input).consume(text => vm.callFunction(wrapper, vm.undefined, text, recognize)))));
    if (result.error) return errorStatus(result.error);
    return result.value.consume(promise => {
      const jobs = runtime.executePendingJobs(128);
      if (jobs.error) return errorStatus(jobs.error);
      const state = vm.getPromiseState(promise);
      if (state.type === 'rejected') return errorStatus(state.error);
      if (state.type === 'pending') return { status: interrupted ? 'TIMEOUT' : 'RESOURCE_LIMIT' };
      const serialized = state.value.consume(handle => vm.getString(handle));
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
  return new Promise((resolve, reject) => {
    process.stdout.write(JSON.stringify(payload) + '\n', error => error ? reject(error) : resolve());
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
