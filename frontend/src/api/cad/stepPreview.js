import { Buffer } from 'node:buffer';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import occtImport from 'occt-import-js';

function packGlb(document, chunks) {
  const json = Buffer.from(JSON.stringify(document));
  const paddedJson = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20);
  json.copy(paddedJson);
  const data = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write('glTF');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(header.length + 16 + paddedJson.length + data.length, 8);
  const section = (content, type) => {
    const info = Buffer.alloc(8);
    info.writeUInt32LE(content.length);
    info.writeUInt32LE(type, 4);
    return [info, content];
  };
  return Buffer.concat([header, ...section(paddedJson, 0x4e4f534a), ...section(data, 0x004e4942)]);
}

function buildPreview(mesh) {
  const positions = mesh.attributes.position.array;
  const normals = mesh.attributes.normal?.array;
  const indices = mesh.index.array;
  const faces = mesh.brep_faces;
  if (!positions.length || positions.length % 3 || !indices.length || indices.length % 3 ||
      !faces?.length || faces.length > 1500 || indices.length > 1_500_000) {
    throw new Error('CAD_MESH_LIMIT');
  }
  const document = {
    asset: { version: '2.0', generator: 'Smart Process OCCT' }, scene: 0,
    scenes: [{ nodes: [] }], nodes: [], meshes: [], buffers: [], bufferViews: [], accessors: [],
    materials: [{ doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [0.54, 0.64, 0.75, 1], metallicFactor: 0.18, roughnessFactor: 0.46 } }],
  };
  const chunks = [];
  let byteOffset = 0;
  const accessor = (values, componentType, type, target, range = {}) => {
    const bytes = Buffer.alloc(values.length * 4);
    values.forEach((value, index) => {
      if (componentType === 5126) bytes.writeFloatLE(value, index * 4);
      else bytes.writeUInt32LE(value, index * 4);
    });
    const bufferView = document.bufferViews.length;
    document.bufferViews.push({ buffer: 0, byteOffset, byteLength: bytes.length, target });
    byteOffset += bytes.length;
    chunks.push(bytes);
    return document.accessors.push({ bufferView, componentType, type, count: values.length / (type === 'VEC3' ? 3 : 1), ...range }) - 1;
  };
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  // CAD is Z-up in millimetres. GLB is Y-up in metres.
  const transform = (values, scale) => values.map((_, index) => {
    const axis = index % 3;
    const base = index - axis;
    const value = values[base + [0, 2, 1][axis]] * (axis === 2 ? -scale : scale);
    if (!Number.isFinite(value)) throw new Error('CAD_INVALID_MESH');
    return value;
  });
  const glPositions = transform(positions, 0.001);
  glPositions.forEach((value, index) => {
    const axis = index % 3;
    min[axis] = Math.min(min[axis], value);
    max[axis] = Math.max(max[axis], value);
  });
  const attributes = { POSITION: accessor(glPositions, 5126, 'VEC3', 34962, { min, max }) };
  if (normals?.length === positions.length) attributes.NORMAL = accessor(transform(normals, 1), 5126, 'VEC3', 34962);
  let nextTriangle = 0;
  for (const { first, last } of faces) {
    if (!Number.isInteger(first) || !Number.isInteger(last) || first !== nextTriangle || last < first || (last + 1) * 3 > indices.length) {
      throw new Error('CAD_INVALID_FACE_MAP');
    }
    const faceIndices = indices.slice(first * 3, (last + 1) * 3);
    if (faceIndices.some(index => !Number.isInteger(index) || index < 0 || index >= positions.length / 3)) {
      throw new Error('CAD_INVALID_MESH');
    }
    nextTriangle = last + 1;
    const name = `F${String(document.meshes.length + 1).padStart(5, '0')}`;
    const meshIndex = document.meshes.push({
      name, primitives: [{ attributes, indices: accessor(faceIndices, 5125, 'SCALAR', 34963), material: 0 }],
    }) - 1;
    document.scenes[0].nodes.push(document.nodes.push({ mesh: meshIndex, name, extras: { faceId: name } }) - 1);
  }
  if (nextTriangle * 3 !== indices.length) throw new Error('CAD_INVALID_FACE_MAP');
  document.buffers.push({ byteLength: byteOffset });
  return {
    glb: packGlb(document, chunks),
    stats: { faces: faces.length, triangles: nextTriangle },
  };
}

async function main(directory) {
  const source = join(directory, 'input.step');
  if ((await stat(source)).size > 64 * 1024 * 1024) throw new Error('CAD_STEP_LIMIT');
  const bytes = await readFile(source);
  if (!/^\s*ISO-10303-21;/i.test(bytes.subarray(0, 256).toString('utf8'))) throw new Error('CAD_INVALID_STEP');
  const occt = await occtImport();
  const result = occt.ReadStepFile(bytes, { linearUnit: 'millimeter' });
  if (!result.success || !result.meshes.length) throw new Error('CAD_INVALID_STEP');
  if (result.meshes.length !== 1 || result.root.children.some(child => child.children.length)) {
    throw new Error('CAD_UNSUPPORTED_MODEL');
  }
  const { glb, stats } = buildPreview(result.meshes[0]);
  await writeFile(join(directory, 'model.glb'), glb, { flag: 'wx' });
  await writeFile(join(directory, 'result.json'), JSON.stringify(stats), { flag: 'wx' });
}

main(process.argv[2]).catch(error => {
  process.stderr.write(/^CAD_[A-Z_]+$/.test(error.message) ? error.message : 'CAD_PARSE_FAILED');
  process.exitCode = 1;
});
