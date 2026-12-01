import { Alert, Button, Descriptions, Tag } from 'antd';
import { knowledgeValidity } from '../../api/catalogSearch';
import { fieldDef } from '../shared/RecordForm';

const conditionFields = [['grade', '材料'], ['operation', '工序'], ['sizeBand', '尺寸档']];
const capabilityFields = [['maxPower', '最大功率'], ['spindle', '主轴转速范围'], ['tableSize', '工作台尺寸'],
  ['positionAccuracy', '定位精度'], ['roughness', '可达粗糙度']];

export function catalogFormFields(area) {
  if (area === 'knowledge') return [...conditionFields.map(([key, label]) => fieldDef(label, ['conditions', key], { required: false })),
    fieldDef('生效日期', 'effectiveFrom', { required: false, placeholder: 'YYYY-MM-DD' }),
    fieldDef('失效日期', 'effectiveTo', { required: false, placeholder: 'YYYY-MM-DD' }),
    fieldDef('反例', 'counterExample', { required: false, multiline: true })];
  if (area === 'rules') return [fieldDef('规则类型', 'ruleType', { required: false, options: [
    { value: 'standard', label: '通用规则' }, { value: 'order', label: '顺序约束' },
  ] }), fieldDef('前置工序（顺序约束）', ['order', 'before'], { required: false }),
  fieldDef('后置工序（顺序约束）', ['order', 'after'], { required: false })];
  return capabilityFields.map(([key, label]) => fieldDef(label, ['capabilities', key], { required: false }));
}

function Details({ fields, record }) {
  return <Descriptions bordered size="small" column={1} items={fields.map(([key, label]) => ({
    key, label, children: record?.[key] || '—',
  }))} />;
}

export default function CatalogDetails({ area, row, onOpen }) {
  if (area === 'knowledge') {
    const state = knowledgeValidity(row);
    return <section className="business-form">
      <h3>适用条件与有效期</h3>
      <Details fields={conditionFields} record={row.conditions} />
      <p>有效期 {row.effectiveFrom || '不限'} 至 {row.effectiveTo || '长期'} <Tag color={state === '生效' ? 'green' : undefined}>{state}</Tag></p>
      {state === '已失效' && <Alert type="warning" showIcon message="条目已失效，智能检索已排除"
        description={row.replacedBy && <>替代条目 <Button type="link" size="small"
          onClick={() => onOpen(row.replacedBy)}>{row.replacedBy}</Button></>} />}
      {row.counterExample && <Alert className="business-form" type="error" showIcon message="含反例" description={row.counterExample} />}
    </section>;
  }
  if (area === 'rules' && row.ruleType === 'order') return <section className="business-form">
    <Alert type="info" showIcon message={`顺序约束 ${row.order?.before ?? '—'} → ${row.order?.after ?? '—'}`}
      description="F19 在工艺路线校核时检查两道工序的先后顺序。" />
  </section>;
  if (area === 'resources' && row.kind === '设备') return <section className="business-form">
    <h3>能力参数（参与校核）</h3>
    <Details fields={capabilityFields} record={row.capabilities} />
    <p className="muted">供 B5 参数能力校核与 D14 刀具可达性校核参考。</p>
  </section>;
  return null;
}
