import { Alert, Button, Checkbox, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from 'antd';
import { useId } from 'react';
import { isCatiaSource, pmiCandidateDisplay, pmiConfirmationCandidate, requirementLabels, stepPmiSuggestion } from '../../api/cad/cadRequirements';
import { canonicalJson, GEOMETRIC_TOLERANCE_LABELS, MANUFACTURING_KINDS, MANUFACTURING_KIND_LABELS, recoverFrameMagnitude, reviewedTextValue, validManufacturingValue } from '../../api/cad/manufacturingValues';

const scopes = { part: '零件级', face: '几何面', feature: '单特征', multi_feature: '跨特征', unresolved: '待关联' };
const idList = value => (value ?? '').split(/[,，\s]+/).filter(Boolean);
const states = { pending: ['待核对', 'orange'], confirmed: ['已确认', 'green'], not_applicable: ['不适用', 'default'] };
const recognitionLabels = { validated: 'AI 已按证据校验', uncertain: 'AI 未确定', evidence_mismatch: 'AI 回复与证据不一致',
  invalid_response: 'AI 回复格式无效', unavailable: 'AI 服务不可用', failed: 'AI 调用失败', timeout: 'AI 调用超时',
  no_text_evidence: '无可用文字证据', target_not_approved: 'PMI 证据转发目标待配置' };

export function FeatureRequirementList({ rows, crossingPmiIds, canRecognize, onRecognize, onReview, onView, busy }) {
  return <Space direction="vertical" size={12}>
    {!rows.length && <span className="muted">当前加工特征没有关联的制造要求或标注。</span>}
    {canRecognize && <Button size="small" loading={busy} onClick={() => onRecognize()}>识别关联标注</Button>}
    {rows.map(row => <div key={row.id} className="cad-pmi-requirement">
      <Space wrap size={4}>
        <strong>{requirementLabels[row.kind]}</strong>
        <span>{row.id}</span>
        <Tag color={states[row.status][1]}>{states[row.status][0]}</Tag>
        {crossingPmiIds?.has(row.id) && <Tag>跨当前选区</Tag>}
        {row.conflict && <Tag color="red">来源冲突</Tag>}
      </Space>
      {row.status === 'confirmed' ? <span>{row.value}</span> : row.status === 'pending' && <>
        {row.enteredValue && <span>{row.enteredValue} · 来源值</span>}
        {row.candidates.filter(candidate => candidate.rawText && candidate.evidenceStatus !== 'source_mismatch').map(candidate =>
          <span key={candidate.candidateId}>{candidate.rawText} · {candidate.recognitionMethod === 'AI_ASSISTED_RULE' ? 'AI 辅助候选' : '规则候选'}
            {!candidate.normalizedValue && ' · 待补字段'}</span>)}
        {row.recognition?.selectedText && <span>{row.recognition.selectedText} · AI 辅助转写</span>}
        {row.recognition?.aiStatus && recognitionLabels[row.recognition.aiStatus] && <small className="muted">
          {recognitionLabels[row.recognition.aiStatus]}
        </small>}
        {row.recognition?.ocrStatus === 'not_configured' && <small className="muted">本地 OCR 未配置</small>}
        {row.recognition?.ocrStatus === 'unavailable' && <small className="muted">本地 OCR 暂未完成</small>}
      </>}
      <Space wrap size={4}>
        {row.preview && <Button size="small" type="link" onClick={() => onView(row.id)}>查看原始标注</Button>}
        {onReview && <Button size="small" type="link" onClick={() => onReview(row)} disabled={busy}>核对</Button>}
        {canRecognize && row.canRecognize && <Button size="small" type="link" onClick={() => onRecognize(row.id)} disabled={busy}>识别此标注</Button>}
      </Space>
    </div>)}
  </Space>;
}

const readingSources = {
  STEP_NATIVE: 'STEP 读数', CATIA_NATIVE: 'CATIA COM 读数', CATIA_FOLDER_PMI: 'CATIA 识别包读数',
  CATIA_FOLDER: 'CATIA 识别包读数', CATIA_PARAMETER: 'CATIA 参数读数', CATIA_FOLDER_PARAMETER: 'CATIA 识别包参数',
  OCR: 'OCR 候选', VECTOR_MATCH: '矢量候选', GPMI_RULE: '规则候选', AI_ASSISTED_RULE: 'AI 辅助候选',
};

const nativeToleranceStatuses = { UNREADABLE: '公差不可读', NOT_SPECIFIED: '未注公差',
  REPRESENTATION_UNKNOWN: '公差表达待核', CONFLICT: '公差来源冲突' };
const dimensionTypeNames = { DIAMETER: '直径', RADIUS: '半径', LENGTH: '线性尺寸', ANGLE: '角度' };

function NativePmiEvidence({ row, detail = false }) {
  const semantic = row.nativeSemanticEvidence;
  if (!semantic) return null;
  const toleranceStatus = row.kind === 'dimension' && Object.hasOwn(nativeToleranceStatuses, semantic.tolerance?.status)
    ? nativeToleranceStatuses[semantic.tolerance.status] : null;
  const dimensionType = dimensionTypeNames[semantic.dimensionType];
  return <div className="cad-requirement-cell">
    {semantic.dimensionTypeStatus && (semantic.dimensionTypeStatus === 'CONFIRMED_BY_GEOMETRY'
      ? dimensionType && <small>来源尺寸类型 {dimensionType}</small>
      : <small title={dimensionType}>尺寸类型待核</small>)}
    {semantic.unitStatus && (semantic.unitStatus === 'CONFIRMED_BY_SOURCE'
      ? semantic.unit && <small>来源单位 {semantic.unit}</small>
      : <small title={semantic.unit ?? undefined}>单位待核</small>)}
    {toleranceStatus && <small>{toleranceStatus}</small>}
    {semantic.tolerance?.representationStatus === 'HYPOTHESIS' && <small>偏差或极限尺寸待核</small>}
    {semantic.issues?.includes('TOLERANCE_VALUE_UNREADABLE') && <small>公差带数值不可读</small>}
    {semantic.type === 'SURFACE_ROUGHNESS' && [undefined, null, 'UNKNOWN'].includes(semantic.roughness?.parameter) &&
      <small>粗糙度参数待核</small>}
    {['UNREADABLE', 'UNVERIFIED'].includes(semantic.tolerance?.datum?.status) && <small>基准引用待读</small>}
    {semantic.issues?.includes('DATUM_LABEL_UNREADABLE') && <small>基准代号不可读</small>}
    {semantic.datums?.length > 0 && <small>基准顺序 {semantic.datums.join(' → ')}</small>}
    {detail && <details className="cad-requirement-disclosure"><summary>查看原生融合证据</summary>
      <div>{row.fusionAssociationStatus}</div>
      {semantic.tolerance?.zoneForm && <div>原始公差带形态 {semantic.tolerance.zoneForm}</div>}
      {semantic.tolerance?.materialConditionNative && <div>原始材料条件 {semantic.tolerance.materialConditionNative}</div>}
      {row.associationReasons?.map((reason, index) => <div key={index}>{reason}</div>)}
      {semantic.issues?.map(issue => <div key={issue}>{issue}</div>)}
      {semantic.tolerance?.raw && <code>{JSON.stringify(semantic.tolerance.raw)}</code>}
    </details>}
  </div>;
}

function RequirementReadings({ row }) {
  const readings = new Map();
  function add(text, source) {
    const value = typeof text === 'string' ? text.trim() : '';
    if (!value) return;
    const labels = readings.get(value) ?? new Set();
    labels.add(source);
    readings.set(value, labels);
  }
  if (row.enteredValue) {
    const source = row.enteredValueSource ?? row.source;
    add(row.enteredValue, { manual: '人工录入', STEP: 'STEP 读数', CATIA: 'CATIA 读数' }[source] ?? '来源读数');
  }
  if (isCatiaSource(row.source)) add(row.rawText, row.source === 'CATIA_FOLDER' ? 'CATIA 识别包读数' : 'CATIA COM 读数');
  for (const candidate of row.candidates ?? []) {
    if (candidate.evidenceStatus === 'source_mismatch' || candidate.recognitionMethod === 'STEP_NATIVE' && row.enteredValue) continue;
    const fields = candidate.normalizedValue ?? candidate.recognizedFields;
    const structured = fields && (fields.text || fields.designation || ([fields.value, fields.nominalValue, fields.lowerLimit, fields.upperLimit, fields.label]
      .some(field => field != null) && pmiCandidateDisplay(candidate.kind, fields)));
    const value = candidate.rawText || structured
      || (candidate.symbols?.length ? '已匹配工程符号' : null);
    add(value, readingSources[candidate.recognitionMethod] ?? '识别候选');
  }
  for (const { text, source } of row.recognition?.texts ?? []) {
    add(text, source?.toLowerCase() === 'ocr' ? 'OCR 候选' : '源标注文字');
  }
  if (row.recognition?.selectedText) add(row.recognition.selectedText, 'AI 辅助转写');
  const lines = Array.from(readings, ([value, labels]) => <div className="cad-requirement-reading" key={value}>
    <strong>{value}</strong><small>{[...labels].join(' · ')}</small>
  </div>);
  return <div className="cad-requirement-cell">
    {!readings.size && <span className="muted">暂无可用读数</span>}
    {lines.slice(0, 2)}
    {lines.length > 2 && <details className="cad-requirement-disclosure"><summary>另有 {lines.length - 2} 条读数</summary>{lines.slice(2)}</details>}
    <NativePmiEvidence row={row} />
  </div>;
}

function RequirementReferences({ ids, names }) {
  const references = ids.map(id => <div key={id}><code>{id}</code>{names?.get(id) && <span> {names.get(id)}</span>}</div>);
  return <div className="cad-requirement-cell">
    <div className="cad-requirement-references">{references.slice(0, 2)}</div>
    {references.length > 2 && <details className="cad-requirement-disclosure">
      <summary>另有 {references.length - 2} 项</summary><div className="cad-requirement-references">{references.slice(2)}</div>
    </details>}
  </div>;
}

function RequirementScope({ row, featureNames, onLocate }) {
  const { faceIds = [], featureIds = [], candidateGeometryIds = [], scopeType } = row;
  const unresolved = scopeType === 'unresolved';
  if (!faceIds.length && !featureIds.length && !candidateGeometryIds.length) {
    return <span className="muted">{scopeType === 'part' ? '整个零件' : '待关联'}</span>;
  }
  return <div className="cad-requirement-scope">
    {unresolved && <span className="muted">适用范围待核实</span>}
    {!!featureIds.length && <div className="cad-requirement-cell">
      <small className="muted">{unresolved ? '参考加工特征' : '加工特征'}</small><RequirementReferences ids={featureIds} names={featureNames} />
    </div>}
    {!!faceIds.length && <div className="cad-requirement-cell">
      <div className="cad-requirement-scope-heading"><small className="muted">{unresolved ? '参考几何面' : '几何面'}</small>
        {onLocate && <Button size="small" type="link" onClick={() => onLocate(faceIds)}>定位 {faceIds.length} 个面</Button>}</div>
      <RequirementReferences ids={faceIds} />
    </div>}
    {!!candidateGeometryIds.length && <div className="cad-requirement-cell">
      <div className="cad-requirement-scope-heading"><small className="muted">候选几何面（待核）</small>
        {onLocate && <Button size="small" type="link" onClick={() => onLocate(candidateGeometryIds)}>
          查看 {candidateGeometryIds.length} 个候选面
        </Button>}</div>
      <RequirementReferences ids={candidateGeometryIds} />
    </div>}
  </div>;
}

export function RequirementTable({ rows, features = [], canReview, onReview, onView, onLocate }) {
  const featureNames = new Map(features.map(feature => [feature.id, feature.name]));
  return <Table className="cad-requirement-table" size="small" rowKey="id" dataSource={rows} pagination={{ pageSize: 10 }} scroll={{ x: 960 }}
    locale={{ emptyText: '未读取到制造要求。可以在加工特征详情中补录。' }} columns={[
      { title: '制造要求', width: 158, render: (_, row) => <div className="cad-requirement-cell">
        <strong>{row.name}</strong><small className="muted">{MANUFACTURING_KIND_LABELS[row.canonicalKind] ?? requirementLabels[row.kind]} · {row.source === 'manual' ? '人工' : row.source}</small>
      </div> },
      { title: '读数与识别', width: 215, render: (_, row) => <RequirementReadings row={row} /> },
      { title: '适用范围', width: 240, render: (_, row) => <RequirementScope row={row} featureNames={featureNames} onLocate={onLocate} /> },
      { title: '核对结果', width: 212, render: (_, row) => <div className="cad-requirement-cell">
        <Space wrap size={[4, 4]}><Tag color={states[row.status][1]}>{states[row.status][0]}</Tag>
          {row.required && <Tag color="orange">发布前必核</Tag>}
          {row.conflict && <Tag color="red">来源冲突</Tag>}</Space>
        {row.value && <div className="cad-requirement-reading"><strong>{row.value}</strong><small>确认值</small></div>}
      </div> },
      { title: '操作', width: 138, render: (_, row) => <Space direction="vertical" size={0}>
        {canReview && <Button size="small" type="link" onClick={() => onReview(row)}>{row.status === 'confirmed' ? '修改' : '核对'}</Button>}
        {row.preview && <Button size="small" type="link" onClick={() => onView(row.id)}>在三维中查看</Button>}
      </Space> },
    ]} />;
}

const adoptableCandidates = (row, kind) => (row.candidates ?? []).filter(candidate => candidate.kind === kind
  && candidate.evidenceStatus !== 'source_mismatch' && candidate.adoptable !== false
  && (validManufacturingValue(kind, candidate.normalizedValue) || pmiConfirmationCandidate(row, candidate)?.structured));

const lengthUnits = { mm: '毫米（mm）', deg: '度（°）' };
const requirementFields = {
  dimensional_size: [
    ['dimensionType', '尺寸类型', { linear: '线性尺寸', diameter: '直径', radius: '半径', angle: '角度',
      Size_Diameter: '直径', Size_Radius: '半径' }],
    ['unit', '单位', lengthUnits], ['nominalValue', '公称尺寸', 'number'], ['quantity', '数量', 'number'],
    ['upperDeviation', '上偏差', 'number'], ['lowerDeviation', '下偏差', 'number'],
    ['lowerLimit', '最小极限尺寸', 'number'], ['upperLimit', '最大极限尺寸', 'number'], ['fitDesignation', '配合代号'],
  ],
  geometric_tolerance: [
    ['toleranceType', '公差类型', GEOMETRIC_TOLERANCE_LABELS], ['value', '公差值', 'number'], ['unit', '单位', lengthUnits],
    ['zoneShape', '公差带', { diametrical: '直径（⌀）', radius: '半径（R）' }], ['datumLabels', '基准代号'],
  ],
  surface_roughness: [
    ['parameter', '粗糙度参数', { Ra: 'Ra', Rz: 'Rz', Rq: 'Rq', Rt: 'Rt', Rmax: 'Rmax' }],
    ['value', '数值（μm）', 'number'],
  ],
  datum: [['label', '基准代号']],
  thread: [
    ['designation', '螺纹代号'], ['toleranceClass', '公差带代号'], ['diameter', '公称直径（mm）', 'number'],
    ['pitch', '螺距（mm）', 'number'], ['length', '有效长度（mm）', 'number'],
  ],
  // 材料牌号是 CATIA 原生可直接读到的全局要求，必须能在审核界面确认，否则永远到不了工艺推理。
  material: [['grade', '牌号'], ['standard', '标准'], ['condition', '状态']],
};
const fieldDefaults = {
  dimensional_size: { dimensionType: 'linear', unit: 'mm' },
  geometric_tolerance: { unit: 'mm', datumReferences: [] },
  surface_roughness: { unit: 'um' },
  datum: { datumType: 'feature', targets: [] },
  thread: { unit: 'mm' },
};

const datumKey = ref => ref?.label ?? ref?.datumAnnotationId ?? ref?.id;
const datumKeys = refs => Array.isArray(refs) ? refs.map(datumKey).filter(Boolean) : [];

function fieldValues(kind, value, nativeSource) {
  const defaults = { ...fieldDefaults[kind] };
  if (nativeSource) {
    delete defaults.dimensionType;
    delete defaults.unit;
  }
  const fields = { ...defaults, ...value };
  if (kind === 'geometric_tolerance') fields.datumLabels = datumKeys(fields.datumReferences).join(', ');
  return fields;
}

function recognizedFieldsForReview(row) {
  if (row.conflict || row.evidenceChanged) return undefined;
  const native = isCatiaSource(row.source);
  if (!native && row.source !== 'STEP') return undefined;
  const keys = (requirementFields[row.canonicalKind] ?? []).map(([key]) => key === 'datumLabels' ? 'datumReferences' : key);
  const candidates = (row.candidates ?? []).filter(candidate =>
    candidate.kind === row.canonicalKind
    && (native ? Boolean(candidate.recognizedFields ?? candidate.normalizedValue) : candidate.evidenceStatus === 'linked_to_job'))
    .map(candidate => {
      const fields = candidate.normalizedValue ?? candidate.recognizedFields ?? {};
      return { ...fields, value: fields.value ?? recoverFrameMagnitude(candidate) };
    });
  return Object.fromEntries(keys.flatMap(key => {
    const values = candidates.map(candidate => candidate[key]).filter(value => value != null);
    return new Set(values.map(canonicalJson)).size === 1 ? [[key, values[0]]] : [];
  }));
}

function normalizedFields(kind, fields) {
  const { datumLabels, ...values } = fields ?? {};
  const normalized = { ...values };
  for (const [key] of requirementFields[kind]) {
    const value = values[key];
    const cleaned = typeof value === 'string' ? value.trim() : value;
    if (cleaned == null || cleaned === '') delete normalized[key];
    else normalized[key] = cleaned;
  }
  if (kind === 'geometric_tolerance') {
    const labels = (datumLabels ?? '').split(/[,，\s]+/).filter(Boolean).map(label => label.toUpperCase());
    const refs = Array.isArray(values.datumReferences) ? values.datumReferences : [];
    normalized.datumReferences = labels.map((label, index) => {
      const previous = refs.find(ref => datumKey(ref)?.toUpperCase() === label);
      if (!previous) return { label, order: index + 1 };
      return previous.order == null || previous.order === index + 1 ? previous : { ...previous, order: index + 1 };
    });
  }
  return normalized;
}

function fieldDisplay(kind, value) {
  if (kind === 'material') return [value.grade, value.standard, value.condition].filter(Boolean).join(' ');
  if (kind === 'thread') return [value.designation, value.length != null && `有效长度 ${value.length} mm`].filter(Boolean).join(' · ');
  if (kind === 'geometric_tolerance') {
    const { toleranceType, zoneShape, value: amount, unit, datumReferences } = value;
    const symbol = { diametrical: '⌀', radius: 'R' }[zoneShape] ?? '';
    const datums = datumKeys(datumReferences).join(', ');
    return [GEOMETRIC_TOLERANCE_LABELS[toleranceType] ?? toleranceType, `${symbol}${amount}${unit === 'deg' ? '°' : ' mm'}`,
      datums && `基准 ${datums}`].filter(Boolean).join(' ');
  }
  if (kind === 'dimensional_size') {
    const { lowerDeviation, upperDeviation, quantity, unit } = value;
    const size = pmiCandidateDisplay(kind, { ...value, unit: undefined, upperDeviation: undefined, lowerDeviation: undefined });
    const signed = number => number == null ? '—' : number > 0 ? `+${number}` : String(number);
    const deviations = upperDeviation != null || lowerDeviation != null ? `(${signed(upperDeviation)} / ${signed(lowerDeviation)})` : '';
    return [quantity && `${quantity} 处`, size, deviations, unit === 'deg' ? '°' : unit].filter(Boolean).join(' ');
  }
  return pmiCandidateDisplay(kind, value);
}

function RequirementValueFields({ kind, value = {}, onChange, nativeSource, ...groupProps }) {
  const prefix = useId();
  const fields = nativeSource && kind === 'surface_roughness' ? [
    requirementFields.surface_roughness[0], ['value', '粗糙度数值', 'number'], ['unit', '单位', { um: '微米（μm）' }],
  ] : requirementFields[kind];
  return <div {...groupProps} className="cad-requirement-value-fields" role="group" aria-label="制造要求字段">
    {fields.map(([key, label, type]) => {
      const id = `${prefix}-${key}`;
      const current = value[key];
      function update(next) {
        const nextValue = { ...value, [key]: next };
        if (key === 'dimensionType' && !nativeSource) nextValue.unit = next === 'angle' ? 'deg' : 'mm';
        onChange(nextValue);
      }
      const options = type && type !== 'number' ? Object.entries(type).map(([value, label]) => ({ value, label })) : [];
      if (options.length && current && !Object.hasOwn(type, current)) options.push({ value: current, label: current });
      return <div key={key}>
        <label htmlFor={id}>{label}</label>
        {type === 'number' ? <InputNumber id={id} value={current} onChange={update} />
          : options.length ? <Select id={id} value={current} onChange={update} options={options} allowClear={key === 'zoneShape'} />
            : <Input id={id} value={current ?? ''} onChange={event => update(event.target.value)}
              placeholder={key === 'datumLabels' ? '如 A, B' : undefined} />}
      </div>;
    })}
  </div>;
}

export function RequirementEditor({ row, busy, onClose, onSave, inline = false, hasOriginalGraphic = false, saveError, onClearSaveError }) {
  const [form] = Form.useForm();
  const { pmiReviewAction } = row;
  const nativeSource = isCatiaSource(row.source);
  const initialStatus = pmiReviewAction ? 'confirmed' : row.status;
  const initialValue = row.value ?? row.enteredValue;
  const suggestion = stepPmiSuggestion(row);
  const canCompleteConfirmedUnit = pmiReviewAction === 'edit' && row.status === 'confirmed' && !row.normalizedValue
    && suggestion?.defaultMillimetres && suggestion.candidateId === row.review?.candidateId;
  const fieldReviewFirst = Boolean(pmiReviewAction && row.source === 'STEP' && !row.normalizedValue
    && (!row.conflict || row.canonicalKind === 'datum')
    && ['geometric_tolerance', 'surface_roughness', 'datum'].includes(row.canonicalKind)
    && (!suggestion || hasOriginalGraphic));
  const suggested = (pmiReviewAction === 'confirm' || canCompleteConfirmedUnit) && !(fieldReviewFirst && !suggestion?.structured)
    ? suggestion : null;
  const canEditAsText = pmiReviewAction === 'edit' && initialValue && row.normalizedValue
    && canonicalJson(reviewedTextValue(row.canonicalKind, initialValue)) === canonicalJson(row.normalizedValue);
  const editableWithFields = Boolean(requirementFields[row.canonicalKind] && !row.normalizedValue?.frames?.length
    && row.normalizedValue?.datumType !== 'target');
  // 材料没有文本解析器，原生读到牌号时直接进字段模式，避免审核人只能看到原文无法保存。
  const nativeFieldsFirst = Boolean(isCatiaSource(row.source) && !row.normalizedValue
    && !row.conflict && ['material', 'datum'].includes(row.canonicalKind) && requirementFields[row.canonicalKind]);
  const initialMode = suggested ? 'candidate' : fieldReviewFirst || nativeFieldsFirst ? 'fields' : row.normalizedValue && !canEditAsText
    ? (editableWithFields ? 'fields' : 'structured') : 'text';
  const status = Form.useWatch('status', form) ?? initialStatus;
  const kind = Form.useWatch('canonicalKind', form) ?? row.canonicalKind;
  const mode = Form.useWatch('valueMode', form) ?? initialMode;
  const scope = Form.useWatch('scopeType', form);
  const candidates = adoptableCandidates(row, kind);
  const originalCandidate = suggestion?.structured === false && kind === row.canonicalKind ? suggestion : null;
  const selectedCandidateId = Form.useWatch('candidateId', form) ?? suggested?.candidateId;
  const usingOriginal = mode === 'candidate' && originalCandidate && originalCandidate.candidateId === selectedCandidateId;
  const selectedReading = mode === 'candidate' && pmiConfirmationCandidate(row,
    candidates.find(candidate => candidate.candidateId === selectedCandidateId));
  const roughness = kind === 'surface_roughness';
  const hasFieldEditor = Boolean(requirementFields[kind] && (kind !== row.canonicalKind || editableWithFields));
  const reviewToleranceText = pmiReviewAction && row.source === 'STEP' && kind === 'geometric_tolerance' && mode === 'text';
  const reviewDimensionText = pmiReviewAction && row.source === 'STEP' && kind === 'dimensional_size' && mode === 'text';
  const reviewDatumText = kind === 'datum' && mode === 'text';
  const toleranceTextExample = '例如 垂直度 0.03 mm，基准 B';
  const originalReason = '人工核对 STEP 原始标注';
  const textExample = roughness ? '例如 Ra 0.8 μm' : kind === 'dimensional_size' ? '例如 ⌀55 f7 mm 或 15 ±0.1 mm'
    : kind === 'thread' ? '例如 MJ40×2-4H5H' : reviewDatumText ? '例如 A' : reviewToleranceText ? toleranceTextExample : '填写核对后的数值或原文';
  const canFillOriginalReason = Boolean(pmiReviewAction && row.source === 'STEP');
  function fillOriginalReason() {
    if (!busy && !form.getFieldValue('reason')?.trim()) {
      form.setFieldValue('reason', originalReason);
      onClearSaveError?.();
    }
  }
  function handleReasonShortcut(event) {
    if (busy || event.nativeEvent.isComposing || event.key !== 'Enter' || !event.altKey
      || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    fillOriginalReason();
  }
  const reasonField = <>
    <Form.Item name="reason" label="核对依据" rules={[{ required: status !== 'pending', whitespace: true, message: '请填写核对依据。' }]}
      style={canFillOriginalReason ? { marginBottom: 4 } : undefined}>
      <Input.TextArea rows={inline ? 2 : 3} maxLength={400} placeholder="例如 CATIA 原始标注或图纸条款" />
    </Form.Item>
    {canFillOriginalReason && <Button type="link" size="small" aria-keyshortcuts="Alt+Enter" onClick={fillOriginalReason}>
      按原图核对（Alt+Enter）
    </Button>}
  </>;
  const conflictField = row.hadConflict && status !== 'pending' && <Form.Item name="resolveConflict" valuePropName="checked"
    rules={[{ validator: (_, checked) => checked ? Promise.resolve() : Promise.reject(new Error('请核对原图后勾选此项，再保存。')) }]}>
    <Checkbox>已核对并解决来源冲突</Checkbox>
  </Form.Item>;
  function prefillCandidate(candidate) {
    const values = candidate.normalizedValue ?? candidate.recognizedFields;
    const reading = pmiConfirmationCandidate(row, candidate);
    const reason = form.getFieldValue('reason');
    form.setFieldsValue({
      value: candidate.rawText,
      valueMode: hasFieldEditor ? 'fields' : 'structured',
      candidateId: undefined,
      structured: JSON.stringify(values, null, 2),
      fieldValue: fieldValues(kind, values, nativeSource),
      ...(reading && (!reason || reason === suggested?.reason) && { reason: reading.reason }),
    });
    onClearSaveError?.();
  }
  function changeValueMode(next) {
    if (next === 'fields') {
      let value = form.getFieldValue('fieldValue');
      if (mode === 'structured') {
        try {
          const parsed = JSON.parse(form.getFieldValue('structured'));
          if (validManufacturingValue(kind, parsed)) value = parsed;
        } catch { /* Keep the field draft. */ }
      } else if (mode === 'candidate') {
        value = selectedReading?.normalizedValue ?? value;
      } else if (!form.isFieldTouched('fieldValue')) {
        value = reviewedTextValue(kind, form.getFieldValue('value')) ?? value;
      }
      form.setFieldValue('fieldValue', fieldValues(kind, value, nativeSource));
    } else if (next === 'structured' && mode === 'fields') {
      const value = normalizedFields(kind, form.getFieldValue('fieldValue'));
      form.setFieldValue('structured', JSON.stringify(value, null, 2));
    }
  }
  function submit(values) {
    const { valueMode, structured, fieldValue, scopeType, faceIds, featureIds, candidateId, ...audit } = values;
    const normalizedValue = audit.status === 'confirmed'
      ? valueMode === 'fields' ? normalizedFields(kind, fieldValue) : valueMode === 'structured' ? JSON.parse(structured) : undefined
      : undefined;
    onSave({ requirementId: row.id, ...audit, normalizedValue,
      ...(audit.status === 'confirmed' && valueMode === 'fields' && { value: fieldDisplay(kind, normalizedValue) }),
      ...(audit.status === 'confirmed' && valueMode === 'candidate' && { candidateId }),
      ...(scopeType && { target: { scopeType, faceIds: scopeType === 'part' ? [] : idList(faceIds),
        featureIds: scopeType === 'part' ? [] : idList(featureIds) } }) });
  }
  const title = pmiReviewAction ? `${pmiReviewAction === 'confirm' ? '确认' : '修改'} PMI · ${row.id}` : `${requirementLabels[row.kind]}核对`;
  const saveLabel = pmiReviewAction === 'edit' ? '保存修改' : pmiReviewAction === 'confirm' && status === 'confirmed' ? '确认并保存' : '保存核对';
  const errorNotice = saveError && <Alert type="error" showIcon message="核对结果未保存" description={saveError}
    closable={Boolean(onClearSaveError)} onClose={onClearSaveError} />;
  const fields = <>
    <p>{row.name} · {row.source}</p>
    {row.rawText && <p>来源原文 {row.rawText}</p>}
    <NativePmiEvidence row={row} detail />
    {row.candidateGeometryIds?.length > 0 && <p>候选几何面 {row.candidateGeometryIds.length} 个。请核对后填写作用范围。</p>}
    {status === 'confirmed' && (row.candidates ?? []).filter(candidate => candidate.rawText && candidate.kind === kind
      && !validManufacturingValue(kind, candidate.normalizedValue)
      && !pmiConfirmationCandidate(row, candidate)?.structured
      && candidate.evidenceStatus !== 'source_mismatch').map(candidate => <Button key={candidate.candidateId} size="small" type="link"
      disabled={busy} onClick={() => prefillCandidate(candidate)}>补全候选 {candidate.rawText}</Button>)}
    {row.recognition?.texts?.length > 0 && <details><summary>查看识别文字证据</summary><ul>
      {row.recognition.texts.map(({ text, source }) => <li key={`${source}:${text}`}>{text} · {source === 'ocr' ? '本地 OCR' : '源标注'}</li>)}
    </ul></details>}
    {row.sourceFeatureIds?.length > 0 && <p>源特征编号 {row.sourceFeatureIds.join('、')}</p>}
    {(row.candidates ?? []).filter(candidate => candidate.layout && candidate.evidenceStatus === 'linked_to_job').map(candidate =>
      <p key={candidate.candidateId}>矢量框格候选，待核字段见 STEP PMI 的标注详情。请核对原图后录入确认值。</p>)}
    <Form form={form} layout="vertical" disabled={busy} scrollToFirstError
      onValuesChange={onClearSaveError} onFinishFailed={onClearSaveError}
      onKeyDown={canFillOriginalReason ? handleReasonShortcut : undefined}
      initialValues={{ status: initialStatus, required: row.userRequired ?? false,
      value: suggested?.value ?? initialValue,
      reason: suggested?.reason ?? row.reason ?? (canFillOriginalReason && hasOriginalGraphic ? originalReason : undefined),
      canonicalKind: row.canonicalKind, valueMode: initialMode, candidateId: suggested?.candidateId,
      resolveConflict: !row.evidenceChanged && row.review?.resolveConflict,
      structured: row.normalizedValue && JSON.stringify(row.normalizedValue, null, 2),
      fieldValue: fieldValues(row.canonicalKind, row.normalizedValue ?? recognizedFieldsForReview(row), nativeSource),
      scopeType: !row.evidenceChanged && (row.review?.target || row.fusionAssociationStatus && row.confirmedGeometryIds?.length)
        ? row.scopeType : undefined,
      faceIds: row.faceIds?.join(', '), featureIds: row.featureIds?.join(', ') }} onFinish={submit}>
      <Form.Item name="status" label="核对结果" rules={[{ required: true }]}>
        <Select options={Object.entries(states).map(([value, [label]]) => ({ value, label }))} />
      </Form.Item>
      {status === 'confirmed' && <>
        <Form.Item name="canonicalKind" label="制造要求类型" rules={[{ required: true, message: '请选择制造要求类型。' }]}>
          <Select options={MANUFACTURING_KINDS.map(value => ({ value, label: MANUFACTURING_KIND_LABELS[value] }))}
            onChange={next => {
              form.setFieldsValue({ valueMode: 'text', candidateId: undefined, structured: undefined });
              form.setFieldValue('fieldValue', fieldValues(next, undefined, nativeSource));
            }} />
        </Form.Item>
        <Form.Item name="valueMode" label="结构化确认方式">
          <Select options={[{ value: 'text', label: '按原文填写' },
            ...(hasFieldEditor ? [{ value: 'fields', label: '按字段填写' }] : []),
            ...(candidates.length || originalCandidate ? [{ value: 'candidate', label: '核对后采用来源候选' }] : []),
            { value: 'structured', label: '高级录入（JSON）' }]} onChange={changeValueMode} />
        </Form.Item>
        {mode !== 'fields' && <Form.Item name="value" label="确认值或原文" rules={[
          { required: true, whitespace: true, message: '请填写确认值或原文。' },
          ...(reviewToleranceText || reviewDimensionText || reviewDatumText ? [{ validator: async (_, value) => {
            if (value?.trim() && !reviewedTextValue(kind, value)) {
              if (reviewDatumText) throw new Error('请填写基准代号，例如 A。');
              if (reviewDimensionText) throw new Error('请填写尺寸和单位，例如「⌀59 +0.3 / 0 mm」。有数量或其他字段时可选择「按字段填写」。');
              throw new Error('请填写公差类型、数值和单位，例如「垂直度 0.03 mm，基准 B」。同轴度和同心度请在数值前加 ⌀。也可选择「按字段填写」。');
            }
          } }] : []),
        ]}
          extra={usingOriginal ? '可保存识别原文。发布前须补齐结构化字段。'
            : selectedReading?.defaultMillimetres ? '尺寸单位默认 mm。'
              : kind === 'thread' && mode === 'text' ? '按原图填写螺纹代号，公称直径和螺距以 mm 记录。'
                : kind === 'dimensional_size' && mode === 'text' ? '填写单位。上下偏差用斜线分隔，如 ⌀59 +0.3 / 0 mm。' : undefined}>
          <Input maxLength={120} placeholder={textExample} onChange={event => {
            if (pmiReviewAction && row.source === 'STEP' && ['dimensional_size', 'other'].includes(kind)
              && reviewedTextValue('thread', event.target.value)) {
              form.setFieldsValue({ canonicalKind: 'thread', valueMode: 'text', candidateId: undefined, structured: undefined });
            } else if (mode === 'candidate') {
              form.setFieldsValue({ valueMode: 'text', candidateId: undefined });
            }
          }} />
        </Form.Item>}
        {mode === 'candidate' && <Form.Item name="candidateId" label="待核候选" rules={[{ required: true }]}>
          <Select options={[
            ...candidates.map(candidate => ({ value: candidate.candidateId,
              label: [candidate.rawText, candidate.recognitionMethod, JSON.stringify(candidate.normalizedValue)].filter(Boolean).join(' · ') })),
            ...(originalCandidate ? [{ value: originalCandidate.candidateId, label: originalCandidate.value }] : []),
          ]} onChange={id => {
            const candidate = candidates.find(item => item.candidateId === id);
            const reading = candidate ? pmiConfirmationCandidate(row, candidate) : originalCandidate;
            if (reading || candidate?.rawText) form.setFieldValue('value', reading?.value ?? candidate.rawText);
            const reason = form.getFieldValue('reason');
            if (reading && (!reason || reason === suggested?.reason)) form.setFieldValue('reason', reading.reason);
          }} />
        </Form.Item>}
        {mode === 'fields' && hasFieldEditor && <Form.Item name="fieldValue" rules={[{ validator: async (_, fields) => {
          const value = normalizedFields(kind, fields);
          if (validManufacturingValue(kind, value)) return;
          if (kind === 'dimensional_size') throw new Error('请填写公称尺寸或一对极限尺寸。上偏差须大于或等于下偏差，数量须为正整数。');
          throw new Error('请检查制造要求字段并补齐数值。');
        } }]}>
          <RequirementValueFields kind={kind} nativeSource={nativeSource} />
        </Form.Item>}
        {mode === 'structured' && <Form.Item name="structured" label="结构化值（JSON）" rules={[{ validator: async (_, value) => {
          try { if (validManufacturingValue(kind, JSON.parse(value))) return; } catch { /* Report invalid JSON below. */ }
          throw new Error('请填写符合该制造要求类型的结构化值。');
        } }]}><Input.TextArea rows={4} maxLength={12000} /></Form.Item>}
        {inline && reasonField}
        {inline && conflictField}
        <Form.Item name="scopeType" label="人工指定作用范围" extra={'当前范围 ' + (scopes[row.scopeType] ?? '待关联')}
          rules={[{ required: Boolean(row.fusionAssociationStatus), message: '请核对并选择适用范围。' }]}>
          <Select allowClear options={Object.entries(scopes).filter(([value]) => value !== 'unresolved')
            .map(([value, label]) => ({ value, label }))} />
        </Form.Item>
        {scope && scope !== 'part' && <>
          <Form.Item name="faceIds" label="几何面编号" rules={[{ required: scope === 'face' }]}><Input placeholder="以逗号分隔" /></Form.Item>
          <Form.Item name="featureIds" label="加工特征编号" rules={[{ required: scope !== 'face' }]}><Input placeholder="以逗号分隔" /></Form.Item>
        </>}
      </>}
      {row.systemRequired && <p>此项由来源制造标注触发必核。</p>}
      {status !== 'not_applicable' && <Form.Item name="required" valuePropName="checked"><Checkbox>手动标记为必核</Checkbox></Form.Item>}
      {(!inline || status !== 'confirmed') && reasonField}
      {(!inline || status !== 'confirmed') && conflictField}
    </Form>
  </>;
  return inline ? <section className="cad-pmi-inline-editor" aria-label={title}>
    <h4>{title}</h4>
    <div className="cad-pmi-inline-fields">{fields}</div>
    {errorNotice}
    <Space className="cad-pmi-inline-actions" size={8}>
      <Button type="primary" onClick={form.submit} loading={busy}>{saveLabel}</Button>
      <Button onClick={onClose} disabled={busy}>取消修改</Button>
    </Space>
  </section> : <Modal title={title} open onCancel={busy ? undefined : onClose} onOk={form.submit}
    okText={saveLabel} cancelText="取消" confirmLoading={busy}
    style={{ top: 24 }} styles={{ body: { maxHeight: 'calc(100dvh - 160px)', overflowY: 'auto' } }}>
    {errorNotice}{fields}
  </Modal>;
}
