const string = (maxLength = 240) => ({ type: 'string', maxLength });
const id = { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9:#_-]{0,127}$' };
const array = (items, maxItems = 200) => ({ type: 'array', items, maxItems });
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const faceIds = array(id, 30);
const catalogArea = { type: 'string', enum: ['knowledge', 'rules', 'resources'] };
const pagination = {
  offset: { type: 'integer', minimum: 0, maximum: 200 },
  limit: { type: 'integer', minimum: 1, maximum: 30 },
};
const jobRevision = { jobId: id, revision: { type: 'integer', minimum: 0 } };

export const definitions = [
  {
    name: 'smart_process_catalog_duplicate_search',
    description: '在应用本轮提供的当前库授权候选条目中，按编号、名称、型号和文本核对潜在重复。返回候选范围与命中依据。',
    parameters: object({
      area: catalogArea,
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
      ...jobRevision, faceIds: { ...faceIds, minItems: 1 },
      faces: array(object({ id, kind: string(), areaMm2: { type: 'number' }, pairedFaceId: id }, ['id'])),
      features: array(object({ id, name: string(), type: string(), status: string(), faceIds,
        faceRoles: { type: 'object', additionalProperties: faceIds, maxProperties: 20 } }, ['id', 'faceIds'])),
      pmi: array(object({ id, label: string(), status: string(), value: string(),
        references: array(object({ mappingStatus: string(), faceIds }, ['mappingStatus', 'faceIds']), 30) }, ['id', 'references'])),
    }, ['jobId', 'revision', 'faceIds', 'faces']),
  },
  {
    name: 'smart_process_catalog_candidate_overview',
    description: '对应用已提供的候选条目按分类、状态或编号筛选、汇总和分页，统计范围限于输入。',
    parameters: object({
      area: catalogArea, categoryCode: id, typeCode: id, status: string(40), recordId: id, ...pagination,
      candidates: array(object({
        id, name: string(), title: string(), model: string(), categoryCode: id, typeCode: id, status: string(40), source: string(),
      }, ['id'])),
    }, ['area', 'candidates']),
  },
  {
    name: 'smart_process_catalog_draft_validate',
    description: '按工艺系统提供的有版本字段模板检查草稿必填、类型、枚举和范围，返回字段级问题。',
    parameters: object({
      area: catalogArea, schemaVersion: { type: 'integer', minimum: 1 },
      values: { type: 'object', maxProperties: 60, additionalProperties: {} },
      template: { ...array(object({
        key: { type: 'string', pattern: '^[a-zA-Z][a-zA-Z0-9_]{0,63}$' },
        type: { type: 'string', enum: ['text', 'number', 'range', 'enum', 'date', 'codes', 'object'] },
        required: { type: 'boolean' }, integer: { type: 'boolean' },
        min: { type: 'number' }, max: { type: 'number' }, options: array(string(), 60),
        requiredWhen: object({ key: string(64), equals: { type: ['string', 'number', 'boolean', 'null'] } }, ['key', 'equals']),
      }, ['key', 'type']), 60), minItems: 1 },
    }, ['area', 'schemaVersion', 'template', 'values']),
  },
  {
    name: 'smart_process_cad_face_adjacency',
    description: '从应用已提供的当前作业拓扑边提取选面共享边和邻接面，标明输入中缺少边证据的面。',
    parameters: object({
      ...jobRevision, faceIds: { ...faceIds, minItems: 1 },
      edges: array(object({ id, faceIds: { ...faceIds, minItems: 1 } }, ['id', 'faceIds']), 500),
    }, ['jobId', 'revision', 'faceIds', 'edges']),
  },
  {
    name: 'smart_process_cad_pmi_review',
    description: '检查应用已提供的制造要求，列出冲突、待确认、无适用范围和缺少标准化值的 PMI 项。',
    parameters: object({
      ...jobRevision, ...pagination,
      requirements: array(object({
        id, status: string(40), conflict: { type: 'boolean' }, scopeType: string(40), faceIds, featureIds: faceIds,
        normalizedValue: { type: ['object', 'null'], maxProperties: 40, additionalProperties: {} },
      }, ['id', 'status'])),
    }, ['jobId', 'revision', 'requirements']),
  },
];
