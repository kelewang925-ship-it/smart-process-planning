import { Alert, Collapse, Descriptions, Table } from 'antd';

export const display = value => ['string', 'number'].includes(typeof value) ? String(value) : '—';
const entries = value => Object.entries(value && typeof value === 'object' ? value : {});
const fields = values => values.map(([key, value]) => ({ key, label: key, children: display(value) }));
const featuresColumns = [
  { title: 'CATIA 特征', dataIndex: 'name', render: display },
  { title: '类型', dataIndex: 'kind', render: display },
  { title: '参数', dataIndex: 'dimensions_mm', render: value => entries(value).map(([key, field]) => `${key} ${display(field)}`).join(' · ') || '—' },
  { title: '来源', dataIndex: 'source', render: display },
];
export function formatTolerance(tolerance) {
  if (!tolerance || tolerance.unspecified) return '未标注';
  if (typeof tolerance.fit === 'string' && tolerance.fit) return tolerance.fit;
  if (tolerance.upper === 0 && tolerance.lower === 0) return '未提供偏差值';
  return tolerance.upper != null || tolerance.lower != null ? `${display(tolerance.lower)} ～ ${display(tolerance.upper)}` : '未标注';
}

const pmiColumns = [
  { title: '标注', dataIndex: 'text', render: display },
  { title: '类型', dataIndex: 'kind', render: display },
  { title: '数值', dataIndex: 'value', render: display },
  { title: '公差 / 配合', dataIndex: 'tolerance', render: formatTolerance },
  { title: '轮廓定位', dataIndex: 'profile_hit', render: display },
  { title: '来源关联', dataIndex: 'geometry_link', render: display },
];

export default function RecognitionFolderDetails({ data }) {
  const requirements = data.requirements;
  const notes = [
    ['热处理', requirements.heat_treatments],
    ['表面处理', requirements.surface_treatments],
    ['技术说明', requirements.technical_notes],
  ].flatMap(([label, rows]) => (Array.isArray(rows) ? rows : []).filter(row => typeof row?.text === 'string')
    .map((row, index) => ({ key: `${label}-${index}`, label, children: row.text })));
  return <div className="cad-analysis-recognition">
    <Descriptions size="small" items={fields([['零件号', data.partNumber], ['零件名称', data.partName], ['插件版本', data.pluginVersion]])} />
    <Alert type="info" showIcon message="以下内容来自 CATIA 导出文件。对应三维面需核对后建立关联。" />
    <Collapse size="small" defaultActiveKey={['requirements']} items={[
      { key: 'features', label: `CATIA 特征 · ${data.features.length}`,
        children: <Table size="small" rowKey={(row, index) => row.id ?? String(index)} columns={featuresColumns} dataSource={data.features}
          pagination={{ pageSize: 8 }} scroll={{ x: 600 }} /> },
      { key: 'profile', label: `主轮廓 · ${data.profile.segments.length} 段`,
        children: <Descriptions size="small" items={fields([
          ['总长 mm', data.profile.summary.total_length_mm],
          ['最大直径 mm', data.profile.summary.max_diameter_mm],
          ['外圆段', data.profile.summary.cylinders],
          ['端面', data.profile.summary.faces],
          ['锥面', data.profile.summary.cones],
          ['坐标说明', data.profile.axis],
        ])} /> },
      { key: 'pmi', label: `制造标注 PMI · ${data.pmi.length}`,
        children: <Table size="small" rowKey={(row, index) => row.id ?? String(index)} columns={pmiColumns} dataSource={data.pmi}
          pagination={{ pageSize: 8 }} scroll={{ x: 710 }} /> },
      { key: 'requirements', label: '材料与技术要求',
        children: <Descriptions size="small" column={1} items={[...fields([['材料字段', requirements.material?.name]]), ...notes]} /> },
    ]} />
  </div>;
}
