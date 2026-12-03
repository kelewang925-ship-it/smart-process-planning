const string = (maxLength = 240) => ({ type: 'string', maxLength });
const id = { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9:#_-]{0,127}$' };
const array = (items, maxItems = 200) => ({ type: 'array', items, maxItems });
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const faceIds = array(id, 30);

export const definitions = [
  {
    name: 'smart_process_catalog_duplicate_search',
    description: '在应用本轮提供的当前库授权候选条目中，按编号、名称、型号和文本核对潜在重复。返回候选范围与命中依据。',
    parameters: object({
      area: { type: 'string', enum: ['knowledge', 'rules', 'resources'] },
      query: string(), identifier: string(128),
      candidates: array(object({
        id, name: string(), title: string(), model: string(), resourceCode: string(128), source: string(), excerpt: string(1000),
      }, ['id'])),
    }, ['area', 'candidates']),
  },
  {
    name: 'smart_process_cad_face_evidence',
    description: '整理应用本轮提供的当前 CAD 作业选面、特征角色及精确关联 PMI，并区分缺失面和未提供的证据。',
    parameters: object({
      jobId: id, revision: { type: 'integer', minimum: 0 }, faceIds: { ...faceIds, minItems: 1 },
      faces: array(object({ id, kind: string(), areaMm2: { type: 'number' }, pairedFaceId: id }, ['id'])),
      features: array(object({ id, name: string(), type: string(), status: string(), faceIds,
        faceRoles: { type: 'object', additionalProperties: faceIds, maxProperties: 20 } }, ['id', 'faceIds'])),
      pmi: array(object({ id, label: string(), status: string(), value: string(),
        references: array(object({ mappingStatus: string(), faceIds }, ['mappingStatus', 'faceIds']), 30) }, ['id', 'references'])),
    }, ['jobId', 'revision', 'faceIds', 'faces']),
  },
];
