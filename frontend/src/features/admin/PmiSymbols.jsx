import { useState } from 'react';
import { Button, Descriptions, Form, Input, Switch, Table, Tag } from 'antd';
import Modal from '../shared/ViewportModal';
import PmiSymbolShape from './PmiSymbolShape';
import { PageCard, Resource, useCommand, useResource } from '../shared/business';

const endpoint = '/admin/pmi-symbols';
const notes = { standardRefs: '适用标准与版本', confusableSymbols: '易混淆符号',
  positiveSampleRefs: '正样例依据', negativeSampleRefs: '负样例依据' };
const parameterLabels = {
  minInnerRadiusRatio: '内外圆半径比下限', maxInnerRadiusRatio: '内外圆半径比上限',
  maxCenterOffsetRatio: '圆心最大偏移／外圆半径', minShaftCellRatio: '箭杆最短长度／格高宽较小值',
  maxTipGapRatio: '短翼最大端点间距／箭杆长度', minWingShaftRatio: '短翼与箭杆长度比下限',
  maxWingShaftRatio: '短翼与箭杆长度比上限', minSlashRadiusRatio: '斜线长度／圆半径下限',
  maxSlashRadiusRatio: '斜线长度／圆半径上限', maxSlashCenterOffsetRatio: '斜线至圆心最大距离／圆半径',
};
const list = value => (value ?? '').split(/\r?\n/).map(item => item.trim()).filter(Boolean);
const statusTag = row => row.status === 'draft' ? <Tag>草稿</Tag>
  : <Tag color={row.enabled ? 'green' : undefined}>{row.enabled ? '样件标定 · 启用' : '样件标定 · 停用'}</Tag>;

export default function PmiSymbols({ api, editable }) {
  const resource = useResource(`GET ${endpoint}`, api);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const { run, busy } = useCommand();
  return <Resource resource={resource}>{library => {
    const visible = (library.symbols ?? []).filter(row => [row.name, row.symbolId, row.shapeDescription ?? '', ...row.standardRefs]
      .some(value => value.toLowerCase().includes(search.trim().toLowerCase())));
    const isNew = selected != null && !selected.symbolId;
    return <>
      <PageCard title="机械加工符号库" actions={editable && <Button type="primary" onClick={() => setSelected({})}>新增草稿</Button>}>
        <p className="muted">识别配置修订 {library.revision}。启停用于新解析作业，符号候选由现有制造要求流程核对。</p>
        <Input.Search allowClear aria-label="搜索机械加工符号" placeholder="输入名称、编码、字形或标准"
          value={search} onChange={event => setSearch(event.target.value)} style={{ maxWidth: 340, marginBottom: 12 }} />
        <Table size="small" rowKey="symbolId" dataSource={visible} pagination={{ pageSize: 10 }}
          columns={[
            { title: '形状示意', width: 92, align: 'center', render: (_, row) => <PmiSymbolShape symbol={row} /> },
            { title: '符号名称', dataIndex: 'name' },
            { title: '编码', dataIndex: 'symbolId' },
            { title: '状态', render: (_, row) => statusTag(row) },
            { title: '适用标准', render: (_, row) => row.standardRefs.join('、') || '待确认' },
            { title: '操作', render: (_, row) => <Button type="link" onClick={() => setSelected(row)}>{editable ? '维护' : '查看'}</Button> },
          ]} />
      </PageCard>
      <Modal open={selected != null} footer={null} destroyOnHidden width={620}
        title={isNew ? '新增符号草稿' : selected?.name} onCancel={() => setSelected(null)}>
        {selected && <>
          {!isNew && <Descriptions size="small" column={2} items={[
            { key: 'shape', label: '形状示意', children: <PmiSymbolShape symbol={selected} size={44} /> },
            { key: 'status', label: '状态', children: statusTag(selected) },
            { key: 'geometry', label: '几何规则', children: selected.geometry },
            { key: 'contexts', label: '识别上下文', children: selected.contexts.join('、') },
            { key: 'semantic', label: '语义候选', children: selected.semanticCandidates.join('、') || '待标定' },
            { key: 'shapeDescription', label: '库内字形特征', span: 2, children: selected.shapeDescription || '—' },
            ...(selected.recognitionParameters ? [{
              key: 'limits', label: '识别阈值', span: 2,
              children: Object.entries(selected.recognitionParameters).map(([key, value]) =>
                <div key={key}>{parameterLabels[key] ?? key} {value}</div>),
            }] : []),
          ]} />}
          {editable ? <Form layout="vertical" key={selected.symbolId ?? 'new'}
            initialValues={{ ...selected, enabled: selected.enabled ?? false,
              ...Object.fromEntries(Object.keys(notes).map(key => [key, selected[key]?.join('\n') ?? ''])) }}
            onFinish={values => run(async () => {
              const data = { ...values, expectedRevision: library.revision,
                ...Object.fromEntries(Object.keys(notes).map(key => [key, list(values[key])])) };
              await api(isNew ? `POST ${endpoint}` : `PUT ${endpoint}/${selected.symbolId}`, { data });
              setSelected(null);
              resource.refresh();
            }, '符号配置已保存')}>
            <Form.Item name="symbolId" label="唯一编码" rules={[{ required: true, pattern: /^[A-Z][A-Z_0-9]{1,63}$/ }]}>
              <Input disabled={!isNew} placeholder="例如 GDT_EXAMPLE" />
            </Form.Item>
            <Form.Item name="name" label="名称" rules={[{ required: true, whitespace: true }]}><Input maxLength={80} /></Form.Item>
            <Form.Item name="description" label="图形与匹配说明"><Input.TextArea rows={2} maxLength={600} /></Form.Item>
            {Object.entries(notes).map(([key, label]) => <Form.Item key={key} name={key} label={label}>
              <Input.TextArea rows={2} placeholder="每行一项" />
            </Form.Item>)}
            <Form.Item name="enabled" label="用于识别" valuePropName="checked"
              extra={selected.status !== 'sample_calibrated' ? '草稿完成字形和正负样例校准后才可启用。' : undefined}>
              <Switch disabled={selected.status !== 'sample_calibrated'} />
            </Form.Item>
            <Button type="primary" htmlType="submit" loading={busy}>保存</Button>
          </Form> : <Descriptions size="small" column={1} items={[
            { key: 'id', label: '编码', children: selected.symbolId },
            { key: 'description', label: '图形与匹配说明', children: selected.description || '—' },
            ...Object.entries(notes).map(([key, label]) => ({ key, label, children: selected[key]?.join('、') || '—' })),
          ]} />}
        </>}
      </Modal>
    </>;
  }}</Resource>;
}
