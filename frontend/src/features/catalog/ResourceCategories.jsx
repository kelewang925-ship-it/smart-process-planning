import { useState } from 'react';
import { Button, Form, Input, InputNumber, Select, Space, Switch } from 'antd';
import { endpoints } from '../../api/endpoints';
import { Resource, useCommand, useResource } from '../shared/business';
import { parseJsonField } from './ResourceRecord';

export default function ResourceCategories({ categories, api, onSaved }) {
  const [selected, setSelected] = useState(null);
  const entry = categories.find(item => item.code === selected);
  const references = useResource(entry ? endpoints.resourceCategoryReferences(entry.code) : null, api);
  const { run, busy } = useCommand();
  const parents = categories.filter(item => !item.parentCode);
  return <>
    <Space wrap className="business-form">
      <Select aria-label="选择维护类型" style={{ minWidth: 220 }} value={selected} onChange={setSelected} placeholder="选择二级类型"
        options={categories.filter(item => item.parentCode).map(item => ({ value: item.code, label: `${item.code} ${item.name}${item.enabled ? '' : '（停用）'}` }))} />
      <Button onClick={() => setSelected(null)}>新增二级类型</Button>
    </Space>
    <Form key={selected ?? 'new'} layout="vertical" initialValues={{ enabled: true, sortOrder: 100, ...entry,
      fieldDefinitions: JSON.stringify(entry?.fieldDefinitions ?? [], null, 2) }} onFinish={values => run(async () => {
      const fieldDefinitions = parseJsonField(values.fieldDefinitions, '专属字段模板', []);
      await api(endpoints.saveResourceCategory(entry?.code), { data: { ...values, fieldDefinitions } });
      onSaved();
    }, '分类定义已保存')}>
      <div className="catalog-edit-grid">
        <Form.Item name="parentCode" label="一级分类" rules={[{ required: true }]}><Select disabled={Boolean(entry)}
          options={parents.map(item => ({ value: item.code, label: `${item.code} ${item.name}` }))} /></Form.Item>
        <Form.Item name="code" label="稳定编码" rules={[{ required: true, whitespace: true }]}><Input disabled={Boolean(entry)} placeholder="例如 EQ-CUSTOM" /></Form.Item>
        <Form.Item name="name" label="分类名称" rules={[{ required: true, whitespace: true }]}><Input /></Form.Item>
        <Form.Item name="sortOrder" label="排序"><InputNumber min={0} precision={0} /></Form.Item>
        <Form.Item name="enabled" label="启用" valuePropName="checked"><Switch /></Form.Item>
      </div>
      <Form.Item name="description" label="说明"><Input.TextArea rows={2} /></Form.Item>
      <Form.Item name="fieldDefinitions" label="专属字段模板"
        extra={'JSON 字段包含 key、label 和 type。可选 unit、required、requiredWhen、min、max、integer 或 options。一级字段由系统继承。'}>
        <Input.TextArea rows={8} placeholder='[{"key":"capacity","label":"容量","type":"number","unit":"L","min":0}]' />
      </Form.Item>
      {entry && <Resource resource={references}>{data => <section className="business-form">
        <p>模板 v{entry.schemaVersion} · {data.records.length} 条当前引用 · {data.versions.length} 条历史引用</p>
        {data.records.length > 0 && <p className="muted">{data.records.map(row => row.id).join('、')}</p>}
        {entry.versions?.length > 0 && <details><summary>查看旧版模板</summary>
          {entry.versions.map(version => <div key={version.schemaVersion}><strong>v{version.schemaVersion} · {version.supersededAt}</strong>
            <pre className="catalog-detail-text">{JSON.stringify(version.fieldDefinitions, null, 2)}</pre></div>)}
        </details>}
      </section>}</Resource>}
      <Button type="primary" htmlType="submit" loading={busy}>保存分类</Button>
    </Form>
  </>;
}
