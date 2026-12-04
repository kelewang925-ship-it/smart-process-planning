import { Button, Checkbox, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from 'antd';
import { requirementLabels } from '../../api/cad/cadRequirements';
import { MANUFACTURING_KINDS, validManufacturingValue } from '../../api/cad/manufacturingValues';

const scopes = { part: '零件级', face: '几何面', feature: '单特征', multi_feature: '跨特征', unresolved: '待关联' };
const idList = value => (value ?? '').split(/[,，\s]+/).filter(Boolean);
const states = { pending: ['待核对', 'orange'], confirmed: ['已确认', 'green'], not_applicable: ['不适用', 'default'] };
const recognitionLabels = { validated: 'AI 已按证据校验', uncertain: 'AI 未确定', evidence_mismatch: 'AI 回复与证据不一致',
  invalid_response: 'AI 回复格式无效', unavailable: 'AI 服务不可用', failed: 'AI 调用失败', timeout: 'AI 调用超时',
  no_text_evidence: '无可用文字证据', target_not_approved: 'PMI 证据转发目标待配置' };

export function FeatureRequirementList({ rows, canRecognize, onRecognize, onReview, onView, busy }) {
  return <Space direction="vertical" size={12}>
    {!rows.length && <span className="muted">当前加工特征没有关联的制造要求或标注。</span>}
    {canRecognize && <Button size="small" loading={busy} onClick={() => onRecognize()}>识别关联标注</Button>}
    {rows.map(row => <div key={row.id} className="cad-pmi-requirement">
      <Space wrap size={4}>
        <strong>{requirementLabels[row.kind]}</strong>
        <span>{row.id}</span>
        <Tag color={states[row.status][1]}>{states[row.status][0]}</Tag>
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

export function RequirementTable({ rows, canReview, onReview, onView }) {
  return <Table size="small" rowKey="id" dataSource={rows} pagination={{ pageSize: 10 }} scroll={{ x: 720 }}
    locale={{ emptyText: '未读取到制造要求。可以在加工特征详情中补录。' }} columns={[
      { title: '制造要求', render: (_, row) => <>{row.name}<br /><span className="muted">{requirementLabels[row.kind]} · {row.source}</span></> },
      { title: '关联加工特征', render: (_, row) => row.featureIds.join('、') || scopes[row.scopeType] || scopes.unresolved },
      { title: '状态', render: (_, row) => <Space wrap><Tag color={states[row.status][1]}>{states[row.status][0]}</Tag>
        {row.required && <Tag color="orange">发布前必核</Tag>}
        {row.conflict && <Tag color="red">来源冲突</Tag>}</Space> },
      { title: '已确认内容', render: (_, row) => row.value ?? '—' },
      { title: '操作', render: (_, row) => <Space wrap>
        {row.preview && <Button size="small" type="link" onClick={() => onView(row.id)}>查看原始图形</Button>}
        {canReview && <Button size="small" type="link" onClick={() => onReview(row)}>核对</Button>}
      </Space> },
    ]} />;
}

export function RequirementDialog({ row, busy, onClose, onSave }) {
  const [form] = Form.useForm();
  const status = Form.useWatch('status', form) ?? row.status;
  const kind = Form.useWatch('canonicalKind', form) ?? row.canonicalKind;
  const mode = Form.useWatch('valueMode', form) ?? 'text';
  const scope = Form.useWatch('scopeType', form);
  const candidates = (row.candidates ?? []).filter(candidate => candidate.kind === kind && candidate.evidenceStatus !== 'source_mismatch'
    && candidate.adoptable !== false
    && validManufacturingValue(kind, candidate.normalizedValue));
  const roughness = kind === 'surface_roughness';
  function submit(values) {
    const { valueMode, structured, parameter, magnitude, scopeType, faceIds, featureIds, candidateId, ...audit } = values;
    const normalizedValue = status === 'confirmed' && valueMode === 'structured'
      ? roughness ? { parameter, value: magnitude, unit: 'um' } : JSON.parse(structured) : undefined;
    onSave({ requirementId: row.id, ...audit, normalizedValue,
      ...(status === 'confirmed' && valueMode === 'candidate' && { candidateId }),
      ...(scopeType && { target: { scopeType, faceIds: scopeType === 'part' ? [] : idList(faceIds),
        featureIds: scopeType === 'part' ? [] : idList(featureIds) } }) });
  }
  return <Modal title={`${requirementLabels[row.kind]}核对`} open onCancel={onClose} onOk={form.submit}
    okText="保存核对" confirmLoading={busy}>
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
    <Form form={form} layout="vertical" initialValues={{ status: row.status, required: row.userRequired ?? false,
      value: row.value ?? row.enteredValue, reason: row.reason, canonicalKind: row.canonicalKind, valueMode: row.normalizedValue ? 'structured' : 'text',
      structured: row.normalizedValue && JSON.stringify(row.normalizedValue, null, 2),
      parameter: row.normalizedValue?.parameter, magnitude: row.normalizedValue?.value,
      scopeType: row.review?.target && !row.evidenceChanged ? row.scopeType : undefined,
      faceIds: row.faceIds?.join(', '), featureIds: row.featureIds?.join(', ') }} onFinish={submit}>
      <Form.Item name="status" label="核对结果" rules={[{ required: true }]}>
        <Select options={Object.entries(states).map(([value, [label]]) => ({ value, label }))} />
      </Form.Item>
      {status === 'confirmed' && <>
        <Form.Item name="value" label="确认值或原文" rules={[{ required: true, whitespace: true }]}>
          <Input maxLength={120} placeholder="例如 Ra 1.6 μm" />
        </Form.Item>
        <Form.Item name="canonicalKind" label="制造要求类型" rules={[{ required: true }]}>
          <Select options={MANUFACTURING_KINDS.map(value => ({ value, label: value }))}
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
      <Form.Item name="reason" label="核对依据" rules={[{ required: status !== 'pending', whitespace: true }]}>
        <Input.TextArea rows={3} maxLength={400} placeholder="例如 CATIA 原始标注或图纸条款" />
      </Form.Item>
    </Form>
  </Modal>;
}
