import { useState } from 'react';
import { Alert, Button, Drawer, Empty, Form, Input, Modal, Progress, Select, Space, Table, Tag } from 'antd';
import { Link } from 'react-router-dom';
import { featureDefinitions, featureSchema } from '../../api/cad/featureDefinitions';
import { isPartFeature } from '../../api/cad/manufacturingFeatures';

const statuses = { pending: ['待确认', 'orange'], confirmed: ['已确认', 'green'], rejected: ['已驳回', 'red'] };
const requiredRoles = row => featureSchema(row)?.roles.filter(role => !role.optional) ?? [];
const roleCoverage = row => {
  const required = requiredRoles(row);
  return `${required.filter(role => row.faceRoles?.[role.key]?.length).length}/${required.length}`;
};
const formatMm = (value, label) => value == null ? '—' : `${label} ${Number(value.toFixed(4))} mm`;
const diameterLabel = row => featureSchema(row)?.outputs.find(field => field.key === 'diameterMm')?.label ?? '直径';
const thresholdReasons = {
  width: parameters => `${formatMm(parameters.widthMm, '槽宽')}，未达下限`,
  depth: parameters => `${formatMm(Math.min(parameters.leftDepthMm, parameters.rightDepthMm), '较小槽深')}，未达下限`,
  bottomLength: parameters => `${formatMm(parameters.bottomLengthMm, '槽底长度')}，超过上限`,
  minimumDiameter: (parameters, row) => `${formatMm(parameters.diameterMm, diameterLabel(row))}，未达下限`,
  maximumDiameter: (parameters, row) => `${formatMm(parameters.diameterMm, diameterLabel(row))}，超过上限`,
  minimumLength: parameters => `${formatMm(parameters.lengthMm, '轴向长度')}，未达下限`,
  minimumRadialWidth: parameters => `${formatMm(parameters.radialWidthMm, '径向宽度')}，未达下限`,
  minimumHoleDepth: parameters => `${formatMm(parameters.depthMm, '孔深')}，未达下限`,
  maximumHoleDepth: parameters => `${formatMm(parameters.depthMm, '孔深')}，超过上限`,
  axisAngle: parameters => `孔轴与主轴夹角 ${parameters.axisAngleDeg.toFixed(2)}°，超出垂直容差`,
};
const name = row => row.customDefinition ? row.name : isPartFeature(row) && row.type === 'groove' ? '凹槽' : row.definition?.name ?? featureSchema(row)?.name ?? '加工特征';
const parameterSummary = row => row.parameters?.designation || featureSchema(row)?.outputs
  .filter(field => typeof row.parameters?.[field.key] === 'number').slice(0, 2)
  .map(field => [field.label, Number(row.parameters[field.key].toFixed(4)), field.unit].join(' ')).join(' · ') || '—';
const emptyPlan = {
  unknown: ['作业未记录加工特征识别条件', '重新解析将使用加工特征库里的当前设置。'],
  disabled: ['本次作业停用了加工特征识别', '可在加工特征库启用识别，再重新解析当前模型。'],
  enabled: ['本次解析没有匹配的加工特征', '可切回几何特征检查模型，或在特征库核对识别条件。'],
};

function commonColumns() {
  return [
    { title: '实例', key: 'instance', render: (_, row) => <><strong>{name(row)}</strong> <code>{row.id}</code></> },
    { title: '定义或来源', key: 'definition', render: (_, row) => isPartFeature(row)
      ? <Tag color="purple">{row.customDefinition ? '助手自定义 · 当前零件' : '解析助手添加 · 当前零件'}</Tag> : row.definition?.code ?? '人工录入' },
    { title: '角色覆盖', key: 'coverage', render: (_, row) => isPartFeature(row) ? '—' : roleCoverage(row) },
    { title: '主要参数', key: 'parameters', render: (_, row) => parameterSummary(row) },
  ];
}

export function ManufacturingTable({ features, selected, recognitionState, candidateCount, busy, canConfirmAll, onLocate, onReview, onPlan }) {
  const pending = features.some(row => row.status === 'pending');
  const columns = [...commonColumns(),
    { title: '状态', key: 'status', render: (_, row) => <Tag color={statuses[row.status]?.[1]}>{statuses[row.status]?.[0]}</Tag> },
    { title: '操作', key: 'actions', render: (_, row) => <Space size={4}>
      <Button size="small" type="link" onClick={() => onLocate(row.id, true)}>定位</Button>
      {row.status !== 'confirmed' && <Button size="small" type="link" disabled={busy}
        onClick={() => onReview(row.status === 'rejected' ? 'restore' : 'confirm', row.id)}>
        {row.status === 'rejected' ? '恢复' : '确认'}</Button>}
    </Space> },
  ];
  return <>
    <div className="cad-manufacturing-summary">
      <span>加工特征 <b>{features.length}</b></span>
      {Object.entries(statuses).map(([key, [label]]) => <span key={key}>{label} <b>{features.filter(row => row.status === key).length}</b></span>)}
      <Space wrap size={8} className="cad-manufacturing-actions">
        <Button size="small" disabled={busy} onClick={onPlan}>生成预览</Button>
        <span title={!canConfirmAll ? '当前账号没有批量确认权限' : !pending ? '当前没有待确认的加工特征' : undefined}>
          <Button size="small" type="primary" disabled={busy || !pending || !canConfirmAll}
            onClick={() => onReview('confirmAllManufacturing')}>全部确认</Button>
        </span>
      </Space>
    </div>
    {features.length ? <Table size="small" rowKey="id" columns={columns} dataSource={features} scroll={{ x: 720 }}
      pagination={{ pageSize: 10, hideOnSinglePage: true }} rowClassName={row => row.id === selected ? 'cad-manufacturing-selected' : ''} /> :
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={candidateCount ? '当前没有纳入核对的加工特征' : emptyPlan[recognitionState][0]}>
        {candidateCount ? <Button size="small" onClick={onPlan}>选择候选</Button> : <Link to="/feature-library">查看加工特征库</Link>}
      </Empty>}
  </>;
}

const roundKinds = { torus: '圆环过渡', cylinder: '圆柱圆角', sphere: '球面转角', bspline: '样条过渡' };

export function RoundTransitionsTable({ rounds, features, onLocate, onFeature }) {
  const byId = new Map(features.map(feature => [feature.id, feature]));
  const columns = [
    { title: '过渡圆角', key: 'kind', render: (_, row) => <>{roundKinds[row.kind]} <code>{row.id}</code></> },
    { title: '半径', key: 'radius', render: (_, row) => row.radiusMm == null ? '待核对' : `R${Number(row.radiusMm.toFixed(4))} mm` },
    { title: '加工归属', key: 'ownership', render: (_, row) => {
      const owners = row.ownerFeatureIds.map(id => byId.get(id))
        .filter(feature => feature?.status !== 'rejected' && feature?.faceIds.some(id => row.faceIds.includes(id)));
      if (!owners.length) return row.status === 'candidate' ? <Tag color="orange">过渡候选</Tag> : '待归属';
      return <Space wrap size={4}>{owners.map(feature => <Button key={feature.id} type="link" size="small"
        onClick={() => onFeature(feature.id, true)}>{name(feature)} · {feature.id}</Button>)}</Space>;
    } },
    { title: '原始几何面', key: 'faces', render: (_, row) => <Space wrap size={4}>
      {row.faceIds.length > 1 && <Button size="small" onClick={() => onLocate(row.faceIds)}>定位整组</Button>}
      {row.faceIds.map(id => <Button key={id} size="small" onClick={() => onLocate([id])}>{id}</Button>)}
    </Space> },
  ];
  return <Table dataSource={rounds} columns={columns} rowKey="id" size="small" scroll={{ x: 650 }}
    pagination={{ pageSize: 10 }} locale={{ emptyText: '本次解析没有匹配的过渡圆角' }} />;
}

export function GenerationPlan({ candidates, skipped, diagnosticsRecorded, currentIds, definitions, recognitionState, fileName, faceCount, geometryCount, busy,
  canReparse, onClose, onApply, onReparse, errorNotice }) {
  const [ids, setIds] = useState(currentIds);
  const hasCandidates = candidates.length > 0;
  const missing = skipped.filter(row => row.decision === 'missing_roles').length;
  const threshold = skipped.filter(row => row.decision === 'threshold').length;
  const rows = [...candidates, ...skipped.map((row, index) => ({ ...row, id: `skipped-${index}` }))];
  const columns = [
    { title: '几何来源', key: 'source', render: (_, row) => <>
      <strong>{name(row)}</strong><br /><code>{Object.values(row.faceRoles ?? {}).flat().join(' / ') || row.id}</code>
    </> },
    { title: '匹配定义', key: 'definition', render: (_, row) => row.definition?.code ?? '人工录入' },
    { title: '角色覆盖', key: 'coverage', render: (_, row) => {
      const required = requiredRoles(row);
      const count = required.filter(role => row.faceRoles?.[role.key]?.length).length;
      return <Progress size="small" percent={required.length ? count / required.length * 100 : 0} format={() => roleCoverage(row)} />;
    } },
    { title: '结论', key: 'decision', render: (_, row) => {
      if (row.decision === 'missing_roles') return <><Tag color="orange">缺角色</Tag><div>{requiredRoles(row)
        .filter(role => !row.faceRoles?.[role.key]?.length).map(role => role.label).join('、')}</div></>;
      if (row.decision === 'threshold') return <><Tag color="orange">尺寸不符</Tag>
        <div>{row.failed?.map(key => thresholdReasons[key]?.(row.parameters, row)).filter(Boolean).join(' · ')}</div></>;
      return <Tag color="green">已匹配</Tag>;
    } },
    { title: '本次处理', key: 'included', render: (_, row) => ids.includes(row.id) ? <Tag color="blue">纳入核对</Tag> : '跳过' },
  ];
  const [emptyTitle, emptyDetail] = emptyPlan[recognitionState];
  return <Drawer open title="加工特征生成预览" width={rows.length || recognitionState === 'enabled' ? 'min(900px, 100vw)' : 'min(460px, 100vw)'} onClose={onClose} footer={
    <Space wrap><Button onClick={onClose}>{hasCandidates ? '取消' : '关闭'}</Button>
      {hasCandidates && <Button type="primary" loading={busy} onClick={() => onApply(ids)}>应用生成范围 · {ids.length} 项</Button>}
    </Space>}>
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      {errorNotice}
      <Space wrap><strong>{fileName}</strong><Tag>{faceCount} 个几何面</Tag></Space>
      {recognitionState === 'enabled' && <Alert type="info" showIcon message="核对匹配结果后选择纳入范围"
        description={featureDefinitions.filter(schema => definitions?.[schema.code]).map(schema => {
          const settings = definitions[schema.code];
          const fields = settings.basicInfo ?? schema.basicInfo.map(field => ({ ...field, value: settings[field.key] }));
          return <div key={schema.code}>{settings.name} · {fields.filter(field => field.value != null)
            .map(field => [field.title, field.value, field.unit].join(' ')).join(' · ')}</div>;
        })} />}
      {(rows.length > 0 || recognitionState === 'enabled') && <dl className="cad-plan-stats">
        {[['几何特征', geometryCount], ['已匹配', candidates.length], ['缺角色', diagnosticsRecorded ? missing : '—'],
          ['尺寸不符', diagnosticsRecorded ? threshold : '—'], ['本次纳入', ids.length]].map(([label, count]) =>
          <div key={label}><dd>{count}</dd><dt>{label}</dt></div>)}
      </dl>}
      {recognitionState === 'enabled' && !diagnosticsRecorded && <div>当前作业未记录跳过原因，重新解析后可查看。</div>}
      {rows.length ? <>
        <strong>生成计划</strong>
        <Table size="small" rowKey="id" dataSource={rows} columns={columns} scroll={{ x: 700 }}
          rowSelection={hasCandidates ? { selectedRowKeys: ids, onChange: setIds, getCheckboxProps: row => ({ disabled: Boolean(row.decision) }) } : undefined}
          pagination={false} />
      </> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<><strong>{emptyTitle}</strong><p>{emptyDetail}</p></>}>
        <Space wrap>
          <Link to="/feature-library">查看加工特征库</Link>
          {recognitionState === 'unknown' && <Button type="primary" disabled={!canReparse} onClick={onReparse}>重新解析</Button>}
        </Space>
      </Empty>}
    </Space>
  </Drawer>;
}

export function RoleBindingDialog({ feature, faces, busy, onClose, onSave, errorNotice }) {
  const [form] = Form.useForm();
  return <Modal open title="编辑角色绑定" onCancel={onClose} confirmLoading={busy} okText="保存绑定" cancelText="取消" onOk={() => form.submit()}>
    {errorNotice}
    <p>必需角色需绑面，同一个面只能用于一个角色。修改绑定后，原测量值将清空，特征回到待确认。</p>
    <Form form={form} layout="vertical" initialValues={{ faceRoles: feature.faceRoles }} onFinish={onSave}>
      {featureSchema(feature)?.roles.map(({ key: role, kind, acceptedKinds = [kind], label, optional }) => <Form.Item key={role} name={['faceRoles', role]} label={label}
        rules={optional ? [] : [{ type: 'array', min: 1, required: true, message: `请选择${label}` }]}>
        <Select mode="multiple" options={faces.filter(face => acceptedKinds.includes(face.kind)).map(face => ({ value: face.id, label: face.id }))} />
      </Form.Item>)}
      <Form.Item name="note" label="修改依据" rules={[{ required: true, whitespace: true }]}><Input.TextArea maxLength={400} rows={2} /></Form.Item>
    </Form>
  </Modal>;
}
