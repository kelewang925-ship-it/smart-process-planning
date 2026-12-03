import { useState } from 'react';
import { Alert, Button, Descriptions, Form, Input, InputNumber, Select, Space } from 'antd';
import { endpoints } from '../../api/endpoints';
import { availabilityLabels, incompatibleResourceFields, recordLevelLabels, resourceTemplate, reviewLabels } from '../../api/catalogSchema';
import { Resource, useCommand, useResource } from '../shared/business';

const options = labels => Object.entries(labels).map(([value, label]) => ({ value, label }));
const publicFields = [['resourceCode', '厂内编号'], ['model', '型号'], ['manufacturer', '厂家'], ['department', '部门'],
  ['workshop', '车间'], ['location', '存放位置'], ['spec', '原始规格'], ['capability', '原始能力描述'],
  ['compatibility', '原始配套描述'], ['notes', '使用说明']];
const evidenceFields = [['sourceRefs', '来源依据', '["台账编号或验证报告编号"]'], ['attachments', '附件引用', '[{"id":"证书编号"}]'],
  ['compatibilityRefs', '配套资源引用', '[{"resourceId":"资源 ID","sourceRef":"验证依据"}]'],
  ['verifiedCapabilities', '已验证能力', '[{"methodCodes":["加工方法编码"],"specification":{},"result":"matched","sourceRef":"验证依据"}]']];

export function parseJsonField(value, label, fallback) {
  if (!value?.trim()) return fallback;
  try { return JSON.parse(value); } catch { throw new Error(`${label}须使用有效的 JSON`); }
}

function AttributeInput({ field }) {
  const name = ['attributes', field.key];
  const label = field.unit ? `${field.label}（${field.unit}）` : field.label;
  const rules = field.required ? [{ required: true }] : [];
  const number = <InputNumber min={field.min} max={field.max} precision={field.integer ? 0 : undefined} style={{ width: '100%' }} />;
  if (field.type === 'range') return <Form.Item label={label}>
    <Space.Compact block>
      <Form.Item name={[...name, 'min']} noStyle rules={rules} preserve={false}><InputNumber min={field.min} max={field.max} placeholder="下限" aria-label={`${label}下限`} /></Form.Item>
      <Form.Item name={[...name, 'max']} noStyle rules={rules} preserve={false}><InputNumber min={field.min} max={field.max} placeholder="上限" aria-label={`${label}上限`} /></Form.Item>
    </Space.Compact>
  </Form.Item>;
  const control = field.type === 'number' ? number : field.type === 'codes' ? <Select mode="tags" tokenSeparators={[',', '，']} />
    : field.type === 'enum' ? <Select allowClear options={field.options.map(value => ({ value, label: ({ valid: '有效', expired: '过期', unknown: '待核' })[value] ?? value }))} />
      : field.type === 'object' ? <Input.TextArea rows={2} placeholder="JSON 对象" /> : <Input type={field.type === 'date' ? 'date' : 'text'} />;
  return <Form.Item name={name} label={label} rules={rules} preserve={false}>{control}</Form.Item>;
}

export function ResourceRecordForm({ row, initialCategory, initialType, categories, canReview, api, onSaved }) {
  const [form] = Form.useForm();
  const categoryCode = Form.useWatch('categoryCode', form) ?? row?.categoryCode ?? initialCategory;
  const selectedType = Form.useWatch('typeCode', form);
  const [upgrade, setUpgrade] = useState(false);
  const templates = categories.filter(item => item.parentCode === categoryCode && (item.enabled || item.code === row?.typeCode));
  const type = templates.find(item => item.code === (selectedType === undefined ? row?.typeCode ?? initialType : selectedType));
  const historical = row?.typeCode && type?.code === row.typeCode && type.schemaVersion > row.schemaVersion;
  const template = resourceTemplate(categories, categoryCode, type?.code, historical && !upgrade ? row.schemaVersion : undefined);
  const { run, busy } = useCommand();
  const initial = { categoryCode: initialCategory, typeCode: initialType, recordLevel: 'model', availabilityStatus: 'unknown',
    reviewStatus: 'draft', ...row, attributes: Object.fromEntries(Object.entries(row?.attributes ?? {}).map(([key, value]) =>
      [key, template.find(field => field.key === key)?.type === 'object' && value != null ? JSON.stringify(value) : value])),
    ...Object.fromEntries(evidenceFields.map(([key]) => [key, row?.[key]?.length ? JSON.stringify(row[key], null, 2) : ''])) };

  function submit(values) {
    return run(async () => {
      const attributes = Object.fromEntries(template.map(field => {
        const value = values.attributes?.[field.key];
        return [field.key, field.type === 'object' ? parseJsonField(value, field.label, null) : value === '' ? null : value ?? null];
      }).filter(([key, value]) => value != null || row?.attributes?.[key] != null));
      const changes = { ...values, typeCode: values.typeCode ?? null, attributes, upgradeTemplate: upgrade, expectedVersion: row?.version };
      for (const [key, label] of evidenceFields) changes[key] = parseJsonField(values[key], label, []);
      if (row && changes.reviewStatus === row.reviewStatus && row.reviewStatus === 'approved') delete changes.reviewStatus;
      await api(endpoints.saveRecord('resources', row?.id), { data: changes });
      onSaved();
    }, '资源已保存');
  }

  function changeType() {
    form.setFieldValue('attributes', {});
    form.setFieldValue('verifiedCapabilities', '');
    setUpgrade(false);
  }

  function upgradeTemplate() {
    const incompatible = incompatibleResourceFields(template, resourceTemplate(categories, categoryCode, type.code));
    if (incompatible.length) {
      for (const key of incompatible) form.setFieldValue(['attributes', key], null);
      form.setFieldValue('verifiedCapabilities', '');
    }
    setUpgrade(true);
  }

  return <Form form={form} layout="vertical" initialValues={initial} onFinish={submit}>
    <h3>基本信息</h3>
    <div className="catalog-edit-grid">
      {!row && <Form.Item name="id" label="资源编号" rules={[{ required: true, whitespace: true }]}><Input /></Form.Item>}
      <Form.Item name="name" label="名称" rules={[{ required: true, whitespace: true }]}><Input /></Form.Item>
      <Form.Item name="categoryCode" label="一级分类" rules={[{ required: !row }]}>
        <Select options={categories.filter(item => !item.parentCode).map(item => ({ value: item.code, label: item.name }))}
          onChange={() => { form.setFieldValue('typeCode', null); changeType(); }} />
      </Form.Item>
      <Form.Item name="typeCode" label="二级类型" rules={[{ required: !row || categoryCode !== row.categoryCode }]}>
        <Select options={templates.map(item => ({ value: item.code, label: `${item.name}${item.enabled ? '' : '（停用）'}`, disabled: !item.enabled }))}
          onChange={changeType} />
      </Form.Item>
      <Form.Item name="recordLevel" label="记录粒度"><Select options={options(recordLevelLabels)} /></Form.Item>
      <Form.Item name="availabilityStatus" label="可用状态"><Select options={options(availabilityLabels)} /></Form.Item>
      {publicFields.map(([key, label]) => <Form.Item key={key} name={key} label={label}><Input /></Form.Item>)}
    </div>
    <h3>能力参数（参与校核）</h3>
    {historical && <Alert type="info" showIcon message={`当前记录使用模板 v${row.schemaVersion}，最新模板 v${type.schemaVersion}`}
      description={upgrade ? '请核对新版字段及验证依据。类型或单位变化的字段需要重新录入。' : undefined}
      action={!upgrade && <Button size="small" onClick={upgradeTemplate}>升级模板</Button>} />}
    <div className="catalog-edit-grid">
      {template.map(field => <AttributeInput key={`${categoryCode}:${type?.code}:${field.key}`} field={field} />)}
    </div>
    <h3>配套资源与数据依据</h3>
    <Form.Item name="reviewStatus" label="审核状态"><Select options={options(reviewLabels)
      .filter(option => option.value !== 'approved' || canReview || row?.reviewStatus === 'approved')
      .map(option => ({ ...option, disabled: option.value === 'approved' && !canReview }))} /></Form.Item>
    {evidenceFields.map(([key, label, placeholder]) => <Form.Item key={key} name={key} label={label}>
      <Input.TextArea rows={2} placeholder={placeholder} />
    </Form.Item>)}
    <Button type="primary" htmlType="submit" loading={busy}>保存</Button>
  </Form>;
}

const display = value => value == null || value === '' || Array.isArray(value) && !value.length ? '—'
  : typeof value === 'object' ? JSON.stringify(value) : String(value);
const legacyCapability = [['maxPower', '原最大功率'], ['spindle', '原主轴转速'], ['tableSize', '原工作台尺寸'],
  ['positionAccuracy', '原定位精度'], ['roughness', '原可达粗糙度']];

export function ResourceRecordDetails({ row, categories, api, onOpen }) {
  const [version, setVersion] = useState(null);
  const history = useResource(row.version > 1 ? endpoints.resourceVersions(row.id) : null, api);
  const entry = history.data?.find(item => item.version === version) ?? row;
  const template = resourceTemplate(categories, entry.categoryCode, entry.typeCode, entry.schemaVersion);
  const type = categories.find(item => item.code === entry.typeCode);
  const basic = [['id', '资源编号'], ['name', '名称'], ['kind', '一级分类'], ...publicFields, ['updatedAt', '更新时间'], ['createdAt', '创建时间']];
  const table = items => <Descriptions bordered size="small" column={1} items={items.map(([key, label, value]) => ({ key, label, children: value }))} />;
  return <>
    {row.version > 1 && <Resource resource={history}>{versions => <div className="business-form">
      <Select aria-label="查看资源版本" value={entry.version} style={{ minWidth: 140 }} onChange={setVersion}
        options={versions.map(item => ({ value: item.version, label: `版本 ${item.version}${item.version === row.version ? '（当前）' : ''}` }))} />
    </div>}</Resource>}
    {table([...basic.map(([key, label]) => [key, label, display(entry[key])]),
      ['typeCode', '二级类型', type ? `${type.code} ${type.name}${type.enabled ? '' : '（停用）'}` : '待分类'],
      ['recordLevel', '记录粒度', recordLevelLabels[entry.recordLevel]], ['availabilityStatus', '可用状态', availabilityLabels[entry.availabilityStatus] ?? entry.status]])}
    <section className="business-form">
      <h3>能力参数（参与校核）</h3>
      {entry.reviewStatus !== 'approved' && <Alert type="warning" showIcon message="能力数据待审核" />}
      {entry.attributes?.declaredMaxPowerKw != null && !entry.attributes.powerType && <p className="muted">标称功率类型待核。定位精度与粗糙度声明需要核对适用条件。</p>}
      {table([...template.map(field => [field.key, field.unit ? `${field.label}（${field.unit}）` : field.label, display(entry.attributes?.[field.key])]),
        ...legacyCapability.filter(([key]) => entry.capabilities?.[key] != null).map(([key, label]) => [key, label, display(entry.capabilities[key])])])}
    </section>
    <section className="business-form">
      <h3>配套资源与数据依据</h3>
      {table([['references', '配套资源', entry.compatibilityRefs?.length ? entry.compatibilityRefs.map(ref => <div key={ref.resourceId}>
        <Button type="link" onClick={() => onOpen(ref.resourceId)}>{ref.resourceId}</Button>{ref.sourceRef && display(ref.sourceRef)}</div>) : '待关联'],
      ...evidenceFields.filter(([key]) => key !== 'compatibilityRefs').map(([key, label]) => [key, label, display(entry[key])]),
      ['review', '审核', [reviewLabels[entry.reviewStatus], entry.reviewedBy, entry.reviewedAt].filter(Boolean).join(' · ') || '待核'],
      ['version', '数据与模板版本', `数据 v${entry.version ?? 1} · 模板 v${entry.schemaVersion ?? 1}`]])}
    </section>
  </>;
}
