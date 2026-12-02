import { useState } from 'react';
import { Alert, Button, Form, Input, Select, Space } from 'antd';
import { endpoints } from '../../api/endpoints';
import { resourceTemplate } from '../../api/catalogSchema';
import { parseCSV, rowsFromTable } from '../../api/tabularImport';
import { DataTable, fields, useCommand } from '../shared/business';

const example = [{ id: 'EQ-EXAMPLE-001', name: '数控车床示例', categoryCode: 'EQ', typeCode: 'EQ-CNC-LATHE',
  recordLevel: 'asset', availabilityStatus: 'unknown', reviewStatus: 'draft', attributes: {} }];
const jsonColumns = new Set(['attributes', 'sourceRefs', 'attachments', 'compatibilityRefs', 'verifiedCapabilities', 'units', 'capabilities']);
const csvText = value => `"${String(value ?? '').replaceAll('"', '""')}"`;

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportResources(rows, categories) {
  const records = rows.map(row => ({ ...row, units: Object.fromEntries(resourceTemplate(categories, row.categoryCode, row.typeCode, row.schemaVersion)
    .filter(field => field.unit).map(field => [field.key, field.unit])) }));
  download('资源台账.json', JSON.stringify(records, null, 2), 'application/json');
}

function downloadTemplate(type, categories) {
  const template = resourceTemplate(categories, type.parentCode, type.code);
  const units = Object.fromEntries(template.filter(field => field.unit).map(field => [field.key, field.unit]));
  const header = ['id', 'resourceCode', 'name', 'categoryCode', 'typeCode', 'model', 'recordLevel', 'availabilityStatus', 'reviewStatus', 'spec',
    'manufacturer', 'department', 'workshop', 'location', 'notes', 'sourceRefs', 'attachments', 'compatibilityRefs', 'verifiedCapabilities',
    'units', ...template.map(field => `attributes.${field.key}`)];
  const defaults = { categoryCode: type.parentCode, typeCode: type.code, recordLevel: 'model', availabilityStatus: 'unknown', reviewStatus: 'draft', units: JSON.stringify(units) };
  const csv = `${header.join(',')}\r\n${header.map(key => csvText(defaults[key])).join(',')}\r\n`;
  download(`资源台账导入模板-${type.code}.csv`, `\uFEFF${csv}`, 'text/csv;charset=utf-8');
}

function decodeTable(rows, categories) {
  return rows.map(row => {
    const parentCode = row.categoryCode || categories.find(item => item.code === row.typeCode)?.parentCode;
    const definitions = resourceTemplate(categories, parentCode, row.typeCode);
    const result = {};
    const attributes = {};
    for (const [key, value] of Object.entries(row)) {
      if (value == null || value === '') continue;
      if (key.startsWith('attributes.')) {
        const name = key.slice('attributes.'.length);
        const { type } = definitions.find(field => field.key === name) ?? {};
        try {
          attributes[name] = ['codes', 'range', 'object', 'number'].includes(type) ? JSON.parse(value)
            : type === 'date' && value instanceof Date ? value.toISOString().slice(0, 10) : String(value);
        } catch { attributes[name] = value; }
      } else if (jsonColumns.has(key)) {
        try { result[key] = JSON.parse(value); } catch { result[key] = value; }
      } else result[key] = String(value);
    }
    if (Object.keys(attributes).length && (result.attributes === undefined || (result.attributes !== null && typeof result.attributes === 'object'
      && !Array.isArray(result.attributes)))) result.attributes = { ...result.attributes, ...attributes };
    return result;
  });
}

async function importRows(file, text, categories) {
  const filename = file?.name.toLowerCase();
  if (file?.size > 8 * 1024 * 1024) throw new Error('文件大小须小于 8 MB');
  if (filename?.endsWith('.xlsx')) {
    const { default: readWorkbook } = await import('read-excel-file');
    const rows = await readWorkbook(file);
    return decodeTable(rowsFromTable(rows), categories);
  }
  const input = (file ? await file.text() : text)?.replace(/^\uFEFF/, '') ?? '';
  if (filename?.endsWith('.csv')) return decodeTable(parseCSV(input), categories);
  try { return JSON.parse(input); } catch { throw new Error('请选择有效的 Excel、CSV 或 JSON 文件，或粘贴 JSON 数组'); }
}

export default function ResourceImport({ api, onSaved, categories, initialType }) {
  const [batch, setBatch] = useState(null);
  const [file, setFile] = useState(null);
  const types = categories.filter(item => item.parentCode && item.enabled);
  const [typeCode, setTypeCode] = useState(initialType ?? 'EQ-CNC-LATHE');
  const type = types.find(item => item.code === typeCode);
  const { run, busy } = useCommand();
  return batch ? <>
    <DataTable rows={batch.rows ?? []} rowKey="index" columns={fields(['行号', 'index'], ['编号', 'id'], ['名称', 'name'],
      ['预检结果', 'error', value => value || '可导入'], ['待核项', 'warnings', value => value?.join('；') || '—'])} />
    <Space className="business-form">
      <Button onClick={() => setBatch(null)} disabled={busy}>重新选择</Button>
      <Button type="primary" loading={busy} disabled={!batch.rows?.some(row => !row.error)} onClick={() => run(async () => {
        await api(endpoints.commitImport(batch.id ?? batch.importId), { data: {} });
        onSaved();
      }, '预检通过的资源已导入')}>确认导入有效记录</Button>
    </Space>
  </> : <Form layout="vertical" initialValues={{ content: JSON.stringify(example, null, 2) }} onFinish={values => run(async () => {
    const rows = await importRows(file, values.content, categories);
    setBatch(await api(endpoints.previewImport, { data: { rows } }));
  })}>
    <Form.Item label="分类导入模板">
      <Space wrap><Select aria-label="模板资源类型" style={{ minWidth: 180 }} value={type?.code} onChange={setTypeCode}
        options={types.map(item => ({ label: `${item.code} ${item.name}`, value: item.code }))} />
        <Button disabled={!type} onClick={() => downloadTemplate(type, categories)}>下载 CSV 模板</Button></Space>
    </Form.Item>
    <Alert className="business-form" type="info" showIcon message="Excel 读取第一个工作表。范围、编码列表和引用列可填写 JSON。保留模板中提供的单位。" />
    <Form.Item label="选择 Excel、CSV 或 JSON 台账文件"><Input type="file" aria-label="选择台账文件" accept=".xlsx,.csv,.json"
      onChange={event => setFile(event.target.files[0] ?? null)} /></Form.Item>
    {!file && <Form.Item name="content" label="或粘贴 JSON 数组"><Input.TextArea rows={8} /></Form.Item>}
    <Button type="primary" htmlType="submit" loading={busy}>预览并校验</Button>
  </Form>;
}
