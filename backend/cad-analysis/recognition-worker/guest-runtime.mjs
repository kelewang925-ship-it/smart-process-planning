// This function runs wholly inside QuickJS. The guest receives only JSON and guest-native functions.
export async function recognizeInSandbox(text, recognize) {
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
