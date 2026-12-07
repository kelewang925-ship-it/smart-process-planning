import { Alert, Button, Descriptions, Tag } from 'antd';
import { catalogPartTypes, knowledgeValidity } from '../../api/catalogSearch';
import { reviewLabels } from '../../api/catalogSchema';
import { fieldDef } from '../shared/RecordForm';

const conditionFields = [['grade', '材料'], ['operation', '工序'], ['sizeBand', '尺寸档']];

export function catalogFormFields(area) {
  if (area === 'knowledge') return [...conditionFields.map(([key, label]) => fieldDef(label, ['conditions', key], { required: false })),
    fieldDef('生效日期', 'effectiveFrom', { required: false, placeholder: 'YYYY-MM-DD' }),
    fieldDef('失效日期', 'effectiveTo', { required: false, placeholder: 'YYYY-MM-DD' }),
    fieldDef('反例', 'counterExample', { required: false, multiline: true })];
  if (area === 'rules') return [fieldDef('规则类型', 'ruleType', { required: false, options: [
    { value: 'standard', label: '通用规则' }, { value: 'order', label: '顺序约束' },
  ] }), fieldDef('前置工序（顺序约束）', ['order', 'before'], { required: false }),
  fieldDef('后置工序（顺序约束）', ['order', 'after'], { required: false })];
  return [];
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
      <Details fields={[[ 'parts', '适用零件' ]]} record={{ parts: catalogPartTypes(row, 'parts').join('、') }} />
      {(row.applicableFeatureCodes?.length > 0 || row.candidateMethods?.length > 0) && <Details
        fields={[[ 'features', '适用特征编码'], ['methods', '候选加工方法']]}
        record={{ features: row.applicableFeatureCodes?.join('、'), methods: row.candidateMethods?.join('、') }} />}
      <p>有效期 {row.effectiveFrom || '不限'} 至 {row.effectiveTo || '长期'} <Tag color={state === '生效' ? 'green' : undefined}>{state}</Tag></p>
      {state === '已失效' && <Alert type="warning" showIcon message="条目已失效，智能检索已排除"
        description={row.replacedBy && <>替代条目 <Button type="link" size="small"
          onClick={() => onOpen(row.replacedBy)}>{row.replacedBy}</Button></>} />}
      {row.counterExample && <Alert className="business-form" type="error" showIcon message="含反例" description={row.counterExample} />}
    </section>;
  }
  if (area === 'rules') return <section className="business-form">
    {row.ruleType === 'order' && <Alert type="info" showIcon message={`顺序约束 ${row.order?.before ?? '—'} → ${row.order?.after ?? '—'}`} />}
    <h3>执行条件与行为</h3>
    <Details fields={[[ 'parts', '适用零件'], ['review', '审核状态'], ['enabled', '执行状态'], ['priority', '优先级'], ['conditions', '执行条件'], ['actions', '执行行为']]}
      record={{ parts: catalogPartTypes(row).join('、'), review: reviewLabels[row.reviewStatus], enabled: row.enabled ? '启用' : '停用', priority: row.priority?.toString(),
        conditions: row.conditions && <pre className="catalog-detail-text">{JSON.stringify(row.conditions, null, 2)}</pre>,
        actions: row.actions?.length > 0 && <pre className="catalog-detail-text">{JSON.stringify(row.actions, null, 2)}</pre> }} />
  </section>;
  return null;
}
