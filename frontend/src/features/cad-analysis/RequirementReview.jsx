import { Button, Checkbox, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from 'antd';
import { requirementLabels } from '../../api/cad/cadRequirements';
import { MANUFACTURING_KINDS, validManufacturingValue } from '../../api/cad/manufacturingValues';

const scopes = { part: '零件级', face: '几何面', feature: '单特征', multi_feature: '跨特征', unresolved: '待关联' };
const idList = value => (value ?? '').split(/[,，\s]+/).filter(Boolean);
const states = { pending: ['待核对', 'orange'], confirmed: ['已确认', 'green'], not_applicable: ['不适用', 'default'] };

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
            label: candidate.candidateId + ' · ' + JSON.stringify(candidate.normalizedValue) }))} />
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
