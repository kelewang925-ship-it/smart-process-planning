import { requireAction, requiredRow, LocalApiError } from './demoTransport.js';
import { catalogReadActions, filterCatalogRows, knowledgeValidity, searchCatalog } from './catalogSearch.js';
import { agentCatalogRows, intakeFields, requireIntakeCapability, validateIntakePreview } from './localCatalog.js';
import { catalogCategories } from './localCatalogSchema.js';
import { resourceTemplate } from './catalogSchema.js';
import { activeCadFeatures, isManufacturingFeature, jobFeatureDefinitions } from './cad/manufacturingFeatures.js';
import { featureDefinitions, featureSchema, referenceFeatureDefinitions } from './cad/featureDefinitions.js';
import { manufacturingRequirements } from './cad/cadRequirements.js';
import { assembleManufacturingModel } from './cad/manufacturingModel.js';

const tool = (skill, description, fields, execute) => ({ skill, description, fields, execute });
const page = (rows, offset = 0, size = 8) => ({
  total: rows.length, items: rows.slice(offset, offset + size),
  nextOffset: offset + size < rows.length ? offset + size : null,
});

export function catalogToolEvidence(items) {
  return items.map(item => ({
    id: item.id, name: item.title ?? item.name, status: item.status, categoryCode: item.categoryCode,
    scope: item.scope, scene: item.scene, partType: item.partType ?? item.parts,
    source: item.source ?? item.sourceClause, model: item.model, resourceCode: item.resourceCode,
    detail: [item.content, item.excerpt, item.condition, item.spec, item.capability, item.compatibility]
      .filter(Boolean).join('\n').slice(0, 2000),
  }));
}

export function catalogTools({ area, read, filters, onSearch }) {
  const navigation = (description, fields, query) => tool('library-navigation', description, fields,
    args => read((db, user) => {
      requireAction(user, catalogReadActions[area]);
      return query(db, user, args);
    }));
  const categories = db => catalogCategories(db, area).filter(row => row.enabled && row.reviewStatus === 'approved');
  return {
    get_library_categories: navigation('列出当前库已启用的分类', { offset: 'offset?' }, (db, _user, { offset }) =>
      page(categories(db).map(({ code, name, parentCode, schemaVersion }) => ({ code, name, parentCode, schemaVersion })), offset, 25)),
    get_category_schema: navigation('读取指定分类的字段、参数与模板版本', { categoryCode: 'text' }, (db, _user, { categoryCode }) => {
      const { code, name, parentCode, schemaVersion, fieldDefinitions } = requiredRow(categories(db), 'code', categoryCode);
      const fields = area === 'resources' ? resourceTemplate(categories(db), parentCode ?? code, parentCode ? code : null, schemaVersion) : fieldDefinitions;
      return { code, name, schemaVersion, fields };
    }),
    search_library_records: navigation('用关键词检索当前库，返回最多五个有据条目', { query: 'text', categoryCode: 'text?' },
      (db, user, { query, categoryCode }) => {
        requireIntakeCapability(db, area, 'search');
        const params = new URLSearchParams(filters);
        params.set('q', query);
        if (categoryCode && !params.has('categoryCode')) params.set('categoryCode', categoryCode);
        const result = searchCatalog(area, agentCatalogRows(db, area, user), params);
        onSearch?.(result);
        return { ...result, items: catalogToolEvidence(result.items) };
      }),
    count_library_records: navigation('统计当前筛选范围内可用于助手的记录', { categoryCode: 'text?' },
      (db, user, { categoryCode }) => {
        requireIntakeCapability(db, area, 'count');
        const applied = Object.fromEntries(filters);
        if (categoryCode && !applied.categoryCode) applied.categoryCode = categoryCode;
        return { total: filterCatalogRows(area, agentCatalogRows(db, area, user), applied).length };
      }),
    get_library_record_detail: navigation('按编号核对可用于助手的记录详情', { recordId: 'text' }, (db, user, { recordId }) => {
      requireIntakeCapability(db, area, 'search');
      const rows = filterCatalogRows(area, agentCatalogRows(db, area, user), Object.fromEntries(filters))
        .filter(row => area !== 'knowledge' || !['已失效', '未生效'].includes(knowledgeValidity(row)));
      return catalogToolEvidence([requiredRow(rows, 'id', recordId)])[0];
    }),
    check_operation_permission: navigation('检查当前用户是否具备新增草稿或修改预览的基础权限', { operation: 'text' },
      (db, user, { operation }) => {
        if (!['create', 'update'].includes(operation)) return { allowed: false };
        requireIntakeCapability(db, area, operation);
        return { allowed: true, fields: intakeFields(area, user) };
      }),
  };
}

const lookupText = value => typeof value === 'string' ? value.trim().toUpperCase() : '';

export function intakeValidationTools({ area, read }) {
  const validation = (description, fields, query) => tool('data-validation', description, fields,
    args => read((db, user, current) => query(db, user, current, args)));
  return {
    check_duplicate_records: validation('按编号或名称核对当前库可提供给智能体的候选，同名仅供核对',
      { identifier: 'text?', name: 'text?', model: 'text?', offset: 'offset?' },
      (db, user, current, { identifier, name, model, offset }) => {
        requireIntakeCapability(db, area, 'search');
        if (!identifier && !name) throw new LocalApiError(422, 'IDENTIFIER_OR_NAME_REQUIRED', '请提供记录编号或名称');
        const matches = [];
        for (const row of agentCatalogRows(db, area, user)) {
          if (row.id === current.record?.id) continue;
          const label = row.title ?? row.name;
          const exact = identifier && [row.id, row.resourceCode].some(code => lookupText(code) === lookupText(identifier));
          const sameName = name && lookupText(label) === lookupText(name);
          if (exact || sameName) {
            const match = exact ? 'IDENTIFIER' : model && lookupText(row.model) === lookupText(model) ? 'NAME_AND_MODEL' : 'NAME';
            matches.push({ id: row.id, name: label, model: row.model, match });
          }
        }
        const order = { IDENTIFIER: 0, NAME_AND_MODEL: 1, NAME: 2 };
        return page(matches.sort((a, b) => order[a.match] - order[b.match]), offset);
      }),
    validate_record_data: validation('使用页面实际业务规则预校验 values 对象，值为文本，不保存记录',
      { values: 'textFields' }, (db, user, current, { values }) => {
        const draft = { target: area, recordId: current.record?.id, before: current.before, recordVersion: current.version,
          approvalRequired: true };
        try {
          validateIntakePreview(db, draft, current.record, { ...current.before, ...values }, user);
          return { valid: true };
        } catch (error) {
          if (!(error instanceof LocalApiError) || error.status !== 422) throw error;
          return { valid: false, code: error.code, message: error.message };
        }
      }),
  };
}

export function cadTools({ read, selection, selectionMatch, algorithmSchema }) {
  const cad = (skill, description, fields, query) => tool(skill, description, fields,
    args => read(job => query(job, args)));
  const model = (...args) => cad('model-analysis', ...args);
  const geometry = (...args) => cad('geometry-analysis', ...args);
  const features = (...args) => cad('feature-recognition', ...args);
  const pmi = (...args) => cad('pmi-analysis', ...args);
  const rows = job => activeCadFeatures(job.result, job.review).filter(isManufacturingFeature);
  const face = (job, id) => requiredRow(job.result.geometry, 'id', id);
  const requirementRows = job => manufacturingRequirements(job.result, job.review, job.recognitionFolder, job.jobId);
  const semanticRow = ({ id, source, canonicalKind, rawText, status, conflict, scopeType, faceIds, featureIds, normalizedValue, candidates }) =>
    ({ id, source, kind: canonicalKind, rawText, status, conflict, scopeType, faceIds, featureIds, normalizedValue,
      candidates: candidates?.slice(0, 4).map(({ id, source, normalizedValue, evidenceStatus }) => ({ id, source, normalizedValue, evidenceStatus })) });
  const metadata = job => ({ jobId: job.jobId, fileName: job.fileName, status: job.status,
    reviewRevision: job.review?.revision ?? 0, inputKind: job.inputKind, modelHash: job.artifactHashes?.original ?? null });
  return {
    ...(selectionMatch && {
      match_feature_definition: cad('unknown-feature-discovery', '核对当前选面的已识别实例、交叠候选和几何证据', {}, selectionMatch),
    }),
    ...(algorithmSchema && {
      get_algorithm_api_schema: cad('machining-feature-algorithm-generation', '读取受控几何计算 API 契约', {}, algorithmSchema),
    }),
    get_current_parse_task: model('获取当前作业及版本', {}, metadata),
    get_model_metadata: model('读取模型文件属性及解析引擎', {}, job =>
      ({ ...metadata(job), fileSize: job.fileSize, engine: job.result.engine, unit: job.result.unit })),
    get_model_geometry_summary: geometry('读取几何尺寸、体积及数量', {}, ({ result }) =>
      ({ unit: result.unit, sizeMm: result.sizeMm, volumeMm3: result.volumeMm3, faceCount: result.geometry.length,
        edgeCount: result.topology?.edges?.length ?? null })),
    get_selected_geometry: geometry('读取请求时在查看器选中的面与特征', {}, job => ({
      faceIds: selection.faceIds.filter(id => job.result.geometry.some(row => row.id === id)),
      featureId: activeCadFeatures(job.result, job.review).some(row => row.id === selection.featureId) ? selection.featureId : null,
    })),
    get_face_detail: geometry('按面号读取解析几何属性', { faceId: 'text' }, (job, { faceId }) => face(job, faceId)),
    get_face_adjacency: geometry('按面号分页读取实际拓扑边和相邻面', { faceId: 'text', offset: 'offset?' }, (job, { faceId, offset }) => {
      face(job, faceId);
      const edges = job.result.topology?.edges;
      if (!Array.isArray(edges)) throw new LocalApiError(422, 'CAD_TOPOLOGY_UNAVAILABLE', '当前结果没有拓扑边数据');
      return page(edges.filter(edge => edge.faceIds.includes(faceId)), offset, 30);
    }),
    get_recognized_features: features('分页列出识别特征和待确认实例', { faceId: 'text?', offset: 'offset?' }, (job, { faceId, offset }) => {
      if (faceId) face(job, faceId);
      return page(rows(job).filter(row => !faceId || row.faceIds.includes(faceId)).map(({ id, name, type, status, source, faceIds }) =>
        ({ id, name, type, status, source, faceIds: faceIds.slice(0, 30), faceCount: faceIds.length })), offset);
    }),
    get_feature_detail: features('读取特征参数、面角色和版本内识别依据', { featureId: 'text' }, (job, { featureId }) => {
      const feature = requiredRow(rows(job), 'id', featureId);
      const { id, name, type, parameters, faceIds, faceRoles, source, status } = feature;
      const original = job.result.features?.find(row => row.id === id);
      return { id, name, type, status, source, parameters, faceIds, faceRoles, definition: featureSchema(feature),
        evidence: original && { sourceFeatureId: original.id, faceIds: original.faceIds, faceRoles: original.faceRoles,
          parameters: original.parameters } };
    }),
    get_feature_definitions: features('列出当前实现的定义，提供编码时读取完整定义', { code: 'text?', offset: 'offset?' }, (job, { code, offset }) => {
      const definitions = [...featureDefinitions, ...referenceFeatureDefinitions];
      const settings = jobFeatureDefinitions(job.result);
      if (code) return { definition: requiredRow(definitions, 'code', code), configuration: settings?.[code] ?? null };
      return page(definitions.map(({ code, name, type }) => ({ code, name, type, configuration: settings?.[code] ?? null })), offset);
    }),
    get_raw_pmi_data: pmi('分页读取原始 STEP PMI 索引和来源引用', { offset: 'offset?' }, ({ result }, { offset }) =>
      ({ status: result.pmi?.status ?? 'unknown', ...page((result.pmi?.annotations ?? []).map(
        ({ annotationId, annotationType, parseStatus, presentation, native, references }) =>
          ({ annotationId, annotationType, parseStatus, name: presentation?.name, native, references: references?.slice(0, 10) })), offset) })),
    get_semantic_pmi_data: pmi('分页读取制造语义、几何关联、候选与人工确认状态', { faceId: 'text?', offset: 'offset?' }, (job, { faceId, offset }) => {
      if (faceId) face(job, faceId);
      return page(requirementRows(job).filter(row => !faceId || row.faceIds.includes(faceId)).map(semanticRow), offset);
    }),
    get_unresolved_pmi: pmi('分页读取待确认、冲突或未关联的制造要求', { offset: 'offset?' }, (job, { offset }) =>
      page(requirementRows(job).filter(row => row.status === 'pending' || row.conflict || row.scopeType === 'unresolved').map(semanticRow), offset)),
    validate_manufacturing_data_package: cad('parse-quality-check', '计算当前制造数据包的真实校验结果', { offset: 'offset?' }, (job, { offset }) => {
      const review = job.review ?? { revision: 0 };
      const { validation } = assembleManufacturingModel(job, job.result, review, rows(job), requirementRows(job), job.recognitionFolder);
      return { blockingCount: validation.blockingIssues.length, ...page(validation.issues, offset, 20) };
    }),
    get_parse_errors: cad('parse-diagnosis', '核对当前作业的结构化解析错误', {}, job => ({ status: job.status, error: job.error ?? null })),
  };
}
