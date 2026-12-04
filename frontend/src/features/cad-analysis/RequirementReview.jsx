import { Button, Checkbox, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from 'antd';
import { pmiCandidateDisplay, requirementLabels } from '../../api/cad/cadRequirements';
import { canonicalJson, MANUFACTURING_KINDS, MANUFACTURING_KIND_LABELS, reviewedTextValue, validManufacturingValue } from '../../api/cad/manufacturingValues';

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
  STEP_NATIVE: 'STEP 读数', CATIA_FOLDER: 'CATIA 读数', OCR: 'OCR 候选', VECTOR_MATCH: '矢量候选',
  GPMI_RULE: '规则候选', AI_ASSISTED_RULE: 'AI 辅助候选',
};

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
  if (!readings.size) return <span className="muted">暂无可用读数</span>;
  const lines = Array.from(readings, ([value, labels]) => <div className="cad-requirement-reading" key={value}>
    <strong>{value}</strong><small>{[...labels].join(' · ')}</small>
  </div>);
  return <div className="cad-requirement-cell">
    {lines.slice(0, 2)}
    {lines.length > 2 && <details className="cad-requirement-disclosure"><summary>另有 {lines.length - 2} 条读数</summary>{lines.slice(2)}</details>}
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
  const { faceIds = [], featureIds = [], scopeType } = row;
  const unresolved = scopeType === 'unresolved';
  if (!faceIds.length && !featureIds.length) return <span className="muted">{scopeType === 'part' ? '整个零件' : '待关联'}</span>;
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
  && validManufacturingValue(kind, candidate.normalizedValue));

export function RequirementEditor({ row, busy, onClose, onSave, inline = false }) {
  const [form] = Form.useForm();
  const { pmiReviewAction } = row;
  const initialStatus = pmiReviewAction ? 'confirmed' : row.status;
  const initialValue = row.value ?? row.enteredValue;
  const readyCandidates = adoptableCandidates(row, row.canonicalKind);
  const suggested = pmiReviewAction === 'confirm' && !row.conflict
    ? readyCandidates.find(candidate => candidate.recognitionMethod === 'STEP_NATIVE') ?? (readyCandidates.length === 1 ? readyCandidates[0] : null)
    : null;
  const candidateText = suggested && (suggested.rawText || initialValue);
  const canEditAsText = pmiReviewAction === 'edit' && initialValue && row.normalizedValue
    && canonicalJson(reviewedTextValue(row.canonicalKind, initialValue)) === canonicalJson(row.normalizedValue);
  const initialMode = candidateText ? 'candidate' : row.normalizedValue && !canEditAsText ? 'structured' : 'text';
  const status = Form.useWatch('status', form) ?? initialStatus;
  const kind = Form.useWatch('canonicalKind', form) ?? row.canonicalKind;
  const mode = Form.useWatch('valueMode', form) ?? initialMode;
  const scope = Form.useWatch('scopeType', form);
  const candidates = adoptableCandidates(row, kind);
  const roughness = kind === 'surface_roughness';
  const formatRoughness = pmiReviewAction && mode === 'structured' && roughness;
  const textExample = roughness ? '例如 Ra 0.8 μm' : kind === 'dimensional_size' ? '例如 15 ±0.1 mm' : '填写核对后的数值或原文';
  const reasonField = <Form.Item name="reason" label="核对依据" rules={[{ required: status !== 'pending', whitespace: true }]}>
    <Input.TextArea rows={inline ? 2 : 3} maxLength={400} placeholder="例如 CATIA 原始标注或图纸条款" />
  </Form.Item>;
  function submit(values) {
    const { valueMode, structured, parameter, magnitude, scopeType, faceIds, featureIds, candidateId, ...audit } = values;
    const normalizedValue = audit.status === 'confirmed' && valueMode === 'structured'
      ? roughness ? { parameter, value: magnitude, unit: 'um' } : JSON.parse(structured) : undefined;
    onSave({ requirementId: row.id, ...audit, normalizedValue,
      ...(audit.status === 'confirmed' && formatRoughness && { value: `${parameter} ${magnitude} μm` }),
      ...(audit.status === 'confirmed' && valueMode === 'candidate' && { candidateId }),
      ...(scopeType && { target: { scopeType, faceIds: scopeType === 'part' ? [] : idList(faceIds),
        featureIds: scopeType === 'part' ? [] : idList(featureIds) } }) });
  }
  const title = pmiReviewAction ? `${pmiReviewAction === 'confirm' ? '确认' : '修改'} PMI · ${row.id}` : `${requirementLabels[row.kind]}核对`;
  const saveLabel = pmiReviewAction === 'edit' ? '保存修改' : pmiReviewAction === 'confirm' && status === 'confirmed' ? '确认并保存' : '保存核对';
  const fields = <>
    <p>{row.name} · {row.source}</p>
    {row.rawText && <p>来源原文 {row.rawText}</p>}
    {status === 'confirmed' && (row.candidates ?? []).filter(candidate => candidate.rawText && candidate.kind === kind && !candidate.normalizedValue
      && candidate.evidenceStatus !== 'source_mismatch').map(candidate => <Button key={candidate.candidateId} size="small" type="link"
      onClick={() => form.setFieldsValue({ value: candidate.rawText, valueMode: 'structured',
        structured: JSON.stringify(candidate.recognizedFields, null, 2), parameter: candidate.recognizedFields?.parameter,
        magnitude: candidate.recognizedFields?.value })}>补全候选 {candidate.rawText}</Button>)}
    {row.recognition?.texts?.length > 0 && <details><summary>查看识别文字证据</summary><ul>
      {row.recognition.texts.map(({ text, source }) => <li key={`${source}:${text}`}>{text} · {source === 'ocr' ? '本地 OCR' : '源标注'}</li>)}
    </ul></details>}
    {row.sourceFeatureIds?.length > 0 && <p>源特征编号 {row.sourceFeatureIds.join('、')}</p>}
    {(row.candidates ?? []).filter(candidate => candidate.layout && candidate.evidenceStatus === 'linked_to_job').map(candidate =>
      <p key={candidate.candidateId}>矢量框格候选，待核字段见 STEP PMI 的标注详情。请核对原图后录入确认值。</p>)}
    <Form form={form} layout="vertical" disabled={busy} scrollToFirstError={inline} initialValues={{ status: initialStatus, required: row.userRequired ?? false,
      value: candidateText || initialValue, reason: pmiReviewAction && row.status !== 'confirmed' ? undefined : row.reason,
      canonicalKind: row.canonicalKind, valueMode: initialMode, candidateId: candidateText ? suggested.candidateId : undefined,
      resolveConflict: !row.evidenceChanged && row.review?.resolveConflict,
      structured: row.normalizedValue && JSON.stringify(row.normalizedValue, null, 2),
      parameter: row.normalizedValue?.parameter, magnitude: row.normalizedValue?.value,
      scopeType: row.review?.target && !row.evidenceChanged ? row.scopeType : undefined,
      faceIds: row.faceIds?.join(', '), featureIds: row.featureIds?.join(', ') }} onFinish={submit}>
      <Form.Item name="status" label="核对结果" rules={[{ required: true }]}>
        <Select options={Object.entries(states).map(([value, [label]]) => ({ value, label }))} />
      </Form.Item>
      {status === 'confirmed' && <>
        {!formatRoughness && <Form.Item name="value" label="确认值或原文" rules={[{ required: true, whitespace: true }]}>
          <Input maxLength={120} placeholder={textExample} />
        </Form.Item>}
        {inline && reasonField}
        <Form.Item name="canonicalKind" label="制造要求类型" rules={[{ required: true }]}>
          <Select options={MANUFACTURING_KINDS.map(value => ({ value, label: MANUFACTURING_KIND_LABELS[value] }))}
            onChange={() => form.setFieldsValue({ valueMode: 'text', candidateId: undefined, structured: undefined })} />
        </Form.Item>
        <Form.Item name="valueMode" label="结构化确认方式">
          <Select options={[{ value: 'text', label: '按原文填写' }, { value: 'structured', label: '录入结构化值' },
            ...(candidates.length ? [{ value: 'candidate', label: '核对后采用来源候选' }] : [])]} />
        </Form.Item>
        {mode === 'candidate' && <Form.Item name="candidateId" label="待核候选" rules={[{ required: true }]}>
          <Select options={candidates.map(candidate => ({ value: candidate.candidateId,
            label: [candidate.rawText, candidate.recognitionMethod, JSON.stringify(candidate.normalizedValue)].filter(Boolean).join(' · ') }))}
            onChange={id => { const candidate = candidates.find(item => item.candidateId === id); if (candidate?.rawText) form.setFieldValue('value', candidate.rawText); }} />
        </Form.Item>}
        {mode === 'structured' && (roughness ? <Space wrap>
          <Form.Item name="parameter" label="粗糙度参数" rules={[{ required: true }]}>
            <Select style={{ minWidth: 100 }} options={['Ra', 'Rz', 'Rq', 'Rt', 'Rmax'].map(value => ({ value, label: value }))} />
          </Form.Item>
          <Form.Item name="magnitude" label="数值（μm）" rules={[{ required: true }]}><InputNumber min={0} /></Form.Item>
        </Space> : <Form.Item name="structured" label="结构化值（JSON）" rules={[{ validator: async (_, value) => {
          try { if (validManufacturingValue(kind, JSON.parse(value))) return; } catch { /* Report invalid JSON below. */ }
          throw new Error('请填写符合该制造要求类型的结构化值。');
        } }]}><Input.TextArea rows={4} maxLength={12000} /></Form.Item>)}
        <Form.Item name="scopeType" label="人工指定作用范围" extra={'当前范围 ' + (scopes[row.scopeType] ?? '待关联')}>
          <Select allowClear options={Object.entries(scopes).filter(([value]) => value !== 'unresolved')
            .map(([value, label]) => ({ value, label }))} />
        </Form.Item>
        {scope && scope !== 'part' && <>
          <Form.Item name="faceIds" label="几何面编号" rules={[{ required: scope === 'face' }]}><Input placeholder="以逗号分隔" /></Form.Item>
          <Form.Item name="featureIds" label="加工特征编号" rules={[{ required: scope !== 'face' }]}><Input placeholder="以逗号分隔" /></Form.Item>
        </>}
      </>}
      {row.hadConflict && status !== 'pending' && <Form.Item name="resolveConflict" valuePropName="checked">
        <Checkbox>已核对并解决来源冲突</Checkbox>
      </Form.Item>}
      {row.systemRequired && <p>此项由来源制造标注触发必核。</p>}
      {status !== 'not_applicable' && <Form.Item name="required" valuePropName="checked"><Checkbox>手动标记为必核</Checkbox></Form.Item>}
      {(!inline || status !== 'confirmed') && reasonField}
    </Form>
  </>;
  return inline ? <section className="cad-pmi-inline-editor" aria-label={title}>
    <h4>{title}</h4>
    <div className="cad-pmi-inline-fields">{fields}</div>
    <Space className="cad-pmi-inline-actions" size={8}>
      <Button type="primary" onClick={form.submit} loading={busy}>{saveLabel}</Button>
      <Button onClick={onClose} disabled={busy}>取消修改</Button>
    </Space>
  </section> : <Modal title={title} open onCancel={busy ? undefined : onClose} onOk={form.submit}
    okText={saveLabel} confirmLoading={busy}>
    {fields}
  </Modal>;
}
