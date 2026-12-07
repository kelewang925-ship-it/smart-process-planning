import { Button, Space, Table, Tag } from 'antd';

// CATIA 原生标注（CATIA COM 直读）：V5R20 导出的 STEP 不含标注实体，
// 因此 CATPart 作业的 PMI 只能来自这里，界面如实标注来源，不做二次推断。
export const catiaKindLabels = { dimension: '尺寸', surface_roughness: '粗糙度', tolerance: '形位公差',
  datum: '基准', reference_frame: '基准系', text: '文本' };

export function catiaAnnotationText(row) {
  const tolerance = row.tolerance?.value;
  if (row.kind === 'dimension' && Number.isFinite(row.value)) {
    // 尺寸读到的上下限单独展示，不擅自解释成偏差或绝对极限。
    const limits = row.limits;
    const limitsText = limits?.specified
      ? ` · 上限 ${limits.upper ?? '—'} / 下限 ${limits.lower ?? '—'}`
      : row.tolerance?.unspecified === true ? ' · 未注公差' : '';
    return `${row.value}${row.unit ? ` ${row.unit}` : ''}${tolerance ? ` · ${tolerance}` : ''}${limitsText}`;
  }
  if (row.kind === 'surface_roughness') {
    const raw = row.prefix_suffix ?? (Number.isFinite(row.value) ? String(row.value) : null);
    return raw ? `${raw}（参数名未开放）` : '未读取到数值';
  }
  if (row.kind === 'tolerance') return tolerance ?? '未读取到公差带';
  if (row.kind === 'text') return row.text ?? row.name ?? row.id;
  return row.name ?? row.id;
}

const columns = [
  { title: '编号', dataIndex: 'id', width: 90 },
  { title: '类型', render: (_, row) => row.typeLabel ?? catiaKindLabels[row.kind] ?? row.type, width: 110 },
  { title: '名称', dataIndex: 'name', width: 150 },
  { title: '数值 / 公差', render: (_, row) => catiaAnnotationText(row), width: 210 },
  { title: '关联设计特征', render: (_, row) => row.associated_feature_ids?.length ? row.associated_feature_ids.join('、') : '—' },
  { title: '几何关联', dataIndex: 'geometry_link', width: 90 },
];

export function CatiaPmiTable({ annotations = [] }) {
  return <Table rowKey="id" size="small" dataSource={annotations} columns={columns}
    pagination={{ pageSize: 10 }} scroll={{ x: 780 }} />;
}

export default function CatiaAnnotations({ annotations = [], onInspect }) {
  if (!annotations.length) return null;
  return <>
    <Space wrap size={4}>
      <Tag color="blue">CATIA 原生标注 {annotations.length} 条</Tag>
      {Object.entries(catiaKindLabels).map(([kind, label]) => {
        const count = annotations.filter(row => row.kind === kind).length;
        return count ? <Tag key={kind}>{label} {count}</Tag> : null;
      })}
      <small className="muted">由 CATIA COM 直读，STEP 导出不含标注实体</small>
    </Space>
    <ul className="cad-analysis-diagnostics">
      {annotations.slice(0, 6).map(row => <li key={row.id}>
        {row.typeLabel ?? catiaKindLabels[row.kind] ?? row.type} · {row.name} · {catiaAnnotationText(row)}
      </li>)}
    </ul>
    {onInspect && <Button size="small" type="link" onClick={onInspect}>查看全部 {annotations.length} 条 CATIA 标注</Button>}
  </>;
}
