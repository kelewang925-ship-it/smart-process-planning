import { useState } from 'react';
import { Alert, Button, Drawer, Empty, Form, Input, Modal, Progress, Select, Space, Table, Tag } from 'antd';
import { Link } from 'react-router-dom';
import { ringRoleKinds } from '../../api/cad/manufacturingFeatures';

export const roleLabels = { bottom: '槽底', leftWall: '左槽壁', rightWall: '右槽壁' };
export const roleColors = { bottom: '#7c3aed', leftWall: '#057f74', rightWall: '#bd5708' };
const statuses = { pending: ['待确认', 'orange'], confirmed: ['已确认', 'green'], rejected: ['已驳回', 'red'] };
const roleCoverage = row => `${Object.keys(roleLabels).filter(key => row.faceRoles?.[key]?.length).length}/${Object.keys(roleLabels).length}`;
const formatMm = (value, label) => value == null ? '—' : `${label} ${Number(value.toFixed(4))} mm`;
const name = row => row.definition?.name ?? '外圆环槽';
const emptyPlan = {
  unknown: ['作业未记录外圆环槽识别条件', '从当前作业无法判断是否执行过环槽识别。重新解析将使用加工特征库里的当前设置。'],
  disabled: ['本次作业停用了外圆环槽识别', '可在加工特征库启用识别，再重新解析当前模型。'],
  enabled: ['本次解析没有匹配的外圆环槽', '本次只检查适用规则范围内的外圆环槽。可切回几何特征检查模型，或在特征库核对识别条件。'],
};

function commonColumns() {
  return [
    { title: '实例', key: 'instance', render: (_, row) => <><strong>{name(row)}</strong> <code>{row.id}</code></> },
    { title: '匹配定义', key: 'definition', render: (_, row) => row.definition?.code ?? '人工录入' },
    { title: '角色覆盖', key: 'coverage', render: (_, row) => roleCoverage(row) },
    { title: '主要参数', key: 'parameters', render: (_, row) => <span>{formatMm(row.parameters?.widthMm, '宽')} · {formatMm(row.parameters?.bottomDiameterMm, '槽底 Ø')}</span> },
  ];
}

export function ManufacturingTable({ features, selected, recognitionState, candidateCount, busy, onLocate, onReview, onPlan }) {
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
      <Button size="small" onClick={onPlan}>生成预览</Button>
    </div>
    {features.length ? <Table size="small" rowKey="id" columns={columns} dataSource={features} scroll={{ x: 720 }}
      pagination={{ pageSize: 10, hideOnSinglePage: true }} rowClassName={row => row.id === selected ? 'cad-manufacturing-selected' : ''} /> :
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={candidateCount ? '当前没有纳入核对的加工特征' : emptyPlan[recognitionState][0]}>
        {candidateCount ? <Button size="small" onClick={onPlan}>选择候选</Button> : <Link to="/feature-library">查看加工特征库</Link>}
      </Empty>}
  </>;
}

export function GenerationPlan({ candidates, skipped, diagnosticsRecorded, currentIds, definition, recognitionState, fileName, faceCount, geometryCount, busy,
  canReparse, onClose, onApply, onReparse }) {
  const [ids, setIds] = useState(currentIds);
  const hasCandidates = candidates.length > 0;
  const missing = skipped.filter(row => row.decision === 'missing_roles').length;
  const threshold = skipped.filter(row => row.decision === 'threshold').length;
  const rows = [...candidates, ...skipped.map((row, index) => ({ ...row, id: `skipped-${index}` }))];
  const columns = [
    { title: '几何来源', key: 'source', render: (_, row) => <>
      <strong>{name(row)}</strong><br /><code>{row.faceRoles?.bottom?.join(' / ') || row.id}</code>
    </> },
    { title: '匹配定义', key: 'definition', render: (_, row) => row.definition?.code ?? '人工录入' },
    { title: '角色覆盖', key: 'coverage', render: (_, row) => {
      const count = Object.keys(roleLabels).filter(role => row.faceRoles?.[role]?.length).length;
      return <Progress size="small" percent={count / 3 * 100} format={() => `${count}/3`} />;
    } },
    { title: '结论', key: 'decision', render: (_, row) => {
      if (row.decision === 'missing_roles') return <><Tag color="orange">缺角色</Tag><div>{Object.entries(roleLabels)
        .filter(([role]) => !row.faceRoles?.[role]?.length).map(([, label]) => label).join('、')}</div></>;
      if (row.decision === 'threshold') return <><Tag color="orange">尺寸未达下限</Tag><div>{row.failed?.map(key => key === 'width'
        ? formatMm(row.parameters.widthMm, '槽宽') : formatMm(Math.min(row.parameters.leftDepthMm, row.parameters.rightDepthMm), '较小槽深')).join(' · ')}</div></>;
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
      <Space wrap><strong>{fileName}</strong><Tag>{faceCount} 个几何面</Tag><Tag>外圆环槽</Tag></Space>
      {definition && <Alert type="info" showIcon message="核对匹配结果后选择纳入范围"
        description={`槽宽 ≥ ${definition.minimumWidthMm} mm，两侧槽深 ≥ ${definition.minimumDepthMm} mm。缺少角色或尺寸未达下限的候选会跳过。`} />}
      {(rows.length > 0 || recognitionState === 'enabled') && <dl className="cad-plan-stats">
        {[['几何特征', geometryCount], ['已匹配', candidates.length], ['缺角色', diagnosticsRecorded ? missing : '—'],
          ['尺寸未达下限', diagnosticsRecorded ? threshold : '—'], ['本次纳入', ids.length]].map(([label, count]) =>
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

export function RoleBindingDialog({ feature, faces, busy, onClose, onSave }) {
  const [form] = Form.useForm();
  return <Modal open title="编辑角色绑定" onCancel={onClose} confirmLoading={busy} okText="保存绑定" cancelText="取消" onOk={() => form.submit()}>
    <p>三个角色均需绑面，同一个面只能用于一个角色。修改绑定后，原测量值将清空，特征回到待确认。</p>
    <Form form={form} layout="vertical" initialValues={{ faceRoles: feature.faceRoles }} onFinish={onSave}>
      {Object.entries(ringRoleKinds).map(([role, kind]) => <Form.Item key={role} name={['faceRoles', role]} label={roleLabels[role]}
        rules={[{ type: 'array', min: 1, required: true, message: `请选择${roleLabels[role]}` }]}>
        <Select mode="multiple" options={faces.filter(face => face.kind === kind).map(face => ({ value: face.id, label: face.id }))} />
      </Form.Item>)}
      <Form.Item name="note" label="修改依据" rules={[{ required: true, whitespace: true }]}><Input.TextArea maxLength={400} rows={2} /></Form.Item>
    </Form>
  </Modal>;
}
