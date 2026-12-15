import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Alert, Button, Checkbox, Drawer, Form, Input, InputNumber, Modal, Select, Slider, Space, Table, Tag } from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined, CheckOutlined, DeleteOutlined, PlusOutlined, RightOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { endpoints } from '../../api/endpoints.js';
import { materialGradeKey } from '../../api/masterData.js';
import { issueText } from '../../api/issueText.js';
import { requirementSummary, SourceOverview } from './PlanningFacts';
import { PlanningRevision } from './PlanningTaskSource';
import { Resource, useResource } from '../shared/business';
import '../cad-analysis/cad-analysis.css';

const AnalysisViewer = lazy(() => import('../cad-analysis/AnalysisViewer'));
const noFaces = [];
const noRoles = {};

const labels = {
  WAITING_ROUTE_REVIEW: '待确认路线', READY: '待生成工序方案', RUNNING: '工序方案与图模计算',
  WAITING_FINAL_REVIEW: '待确认完整工艺', TRIAL_CONFIRMED: '试验快照已锁定', BLOCKED: '校验阻断',
  FORMAL_CONFIRMED: '正式工艺已锁定',
};
const stageNames = { FINAL_FORM: '最终成形', INTERMEDIATE: '中间加工', INSPECTION: '检验' };
const methodNames = { STOCK_CUT: '下料', FACE: '端面', TURN: '车削', BORE: '镗孔', MILL: '铣削', DRILL: '钻孔', GROOVE: '切槽',
  CHAMFER: '倒角', THREAD: '螺纹', MANUAL: '待定', HEAT: '热处理', SURFACE: '表面处理', INSPECT: '检验' };
const targetLabels = {
  diameterMm: ['直径', '⌀'], bottomDiameterMm: ['槽底直径', '⌀'], lengthMm: ['长度', ''],
  widthMm: ['宽度', ''], depthMm: ['深度', ''], radialAllowanceMm: ['径向余量', ''],
  stationMm: ['轴向位置', ''], bottomLengthMm: ['槽底长度', ''], radiusMm: ['半径', 'R'],
  startMm: ['轴向起点', ''], endMm: ['轴向终点', ''], chamferWidthMm: ['倒角宽度', ''],
};
const millimetres = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4, useGrouping: false });

function PlanningIssues({ codes, unresolved = [], archiveId, trial = false, trialReady = false }) {
  const title = trial
    ? (trialReady ? '可生成试推理草案，正式确认前须完成以下核对' : '正式确认前须完成以下核对')
    : '完成以下核对后才能生成候选路线';
  return <Alert type="warning" showIcon message={title}
    description={<>
      {trial && <p>草案仅使用已确认的加工特征和制造要求。下列问题标记为待核对。</p>}
      <ul className="workbench-issue-list">
        {codes.map(code => {
          const refs = [...new Set(unresolved.filter(row => row.code === code && row.ref && row.severity !== 'warning').map(row => row.ref))];
          return <li key={code}>{issueText(code, '有一项制造校验未通过，请查看依据与诊断。')}
            {refs.length > 0 && <small>相关标注或特征（{refs.length} 项）{refs.join('、')}</small>}
          </li>;
        })}
      </ul>
      {archiveId && <Link to={'/cad-results/' + encodeURIComponent(archiveId)}>查看任务绑定的零件解析档案</Link>}
    </>} />;
}

function OperationReview({ operation, items }) {
  const related = items.filter(item => !item.featureIds.length || item.featureIds.some(id =>
    operation.featureIds.includes(id) || operation.retainedFeatureIds.includes(id)) || operation.requirementIds.includes(item.ref));
  if (!related.length) return null;
  const refs = [...new Set(related.map(item => item.ref).filter(Boolean))];
  return <span><Tag color="orange">待核对</Tag>{refs.join('、')}</span>;
}

const routeCatalogNames = { knowledge: '知识库', rules: '规则库', resources: '资源台账' };

function RouteCatalogEvidence({ source }) {
  if (!source?.catalogCounts) return <p className="muted">这版路线没有条目引用记录。重新推理后可查看所读库及具体依据。</p>;
  const catalogs = Object.entries(source.catalogCounts);
  return <div className="workbench-route-coverage">
    <Space wrap size={6}>
      {source.inputVersion != null && <Tag>制造输入 V{source.inputVersion}</Tag>}
      {catalogs.map(([name, count]) => <Tag key={name}>{routeCatalogNames[name]}读取 {count} 条</Tag>)}
      {!catalogs.length && <span className="muted">当前节点未选择可读取的业务库。</span>}
    </Space>
    {source.references?.length ? <details>
      <summary>智能体引用的库条目 · {source.references.length} 条</summary>
      <ul className="workbench-issue-list">{source.references.map(row => <li key={`${row.catalog}:${row.id}`}>
        {routeCatalogNames[row.catalog]} · {row.id} · {row.title}
      </li>)}</ul>
    </details> : <p className="muted">本次推理没有报告具体库条目引用。</p>}
  </div>;
}

function RouteEditor({ run, editable, submit, archiveId, busy, back }) {
  const route = run.outline ?? run.route;
  const [rows, setRows] = useState(route.operations);
  const [confirming, setConfirming] = useState(false);
  const [assignment, setAssignment] = useState(null);
  const features = run.context.features.map(row => ({ value: row.id, label: row.name }));
  const requirements = run.context.requirements.map(row => ({ value: row.id, label: requirementSummary(row) }));
  const datums = run.context.datums.map(row => ({ value: row.id, label: row.label ?? row.id }));
  const featureNames = new Map(features.map(row => [row.value, row.label]));
  const requirementNames = new Map(requirements.map(row => [row.value, row.label]));
  const availableRefs = new Set((route.source?.references ?? []).map(row => `${row.catalog}:${row.id}`));
  const assignmentFields = [
    ['featureIds', '加工部位', features], ['requirementIds', '制造要求', requirements],
    ['datumIds', '定位基准', datums], ['retainedFeatureIds', '前序保留部位', features],
  ];
  const routeBlockers = route.issues.filter(issue => issue.severity === 'error').length;
  const pendingAssignments = run.context.trialReviewItems?.length ?? 0;
  const revise = (id, change) => setRows(value => value.map(row => row.id === id ? { ...row, ...change } : row));
  const move = (index, offset) => setRows(value => {
    const updated = [...value];
    [updated[index], updated[index + offset]] = [updated[index + offset], updated[index]];
    return updated;
  });
  const append = () => setRows(value => [...value, { id: 'OP-' + crypto.randomUUID(), number: String(10 * (value.length + 1)),
    name: '新增工序', method: 'MANUAL', stage: 'FINAL_FORM', featureIds: [], requirementIds: [], datumIds: [], retainedFeatureIds: [] }]);
  const columns = [
    { title: run.outline ? '加工阶段' : '工序', width: editable ? 224 : 180, key: 'name', render: (_, row) => <div className="workbench-route-name">
      {editable ? <>
        <Input size="small" aria-label="工序编号" value={row.number} disabled={Boolean(run.outline)} onChange={event => revise(row.id, { number: event.target.value })} />
        <Input size="small" variant="borderless" aria-label="工序名称" disabled={row.method === 'STOCK_CUT'} value={row.name} onChange={event => revise(row.id, { name: event.target.value })} />
      </> : <><span className="workbench-route-number">{row.number}</span><strong>{row.name}</strong></>}
    </div> },
    { title: '主要方法', width: 100, key: 'method', render: (_, row) => editable && row.method !== 'STOCK_CUT' ? <Select size="small" aria-label="工序方法" value={row.method}
      options={Object.entries(methodNames).filter(([value]) => value !== 'STOCK_CUT').map(([value, label]) => ({ value, label }))}
      onChange={method => revise(row.id, { method, stage: method === 'INSPECT' ? 'INSPECTION' : row.stage === 'INSPECTION' ? 'FINAL_FORM' : row.stage })} />
      : methodNames[row.method] },
    ...(!run.outline ? [{ title: '加工阶段', width: 112, key: 'stage', render: (_, row) => editable && row.method !== 'INSPECT'
      ? <Select size="small" aria-label="加工阶段" value={row.stage} onChange={stage => revise(row.id, { stage })}
        options={['INTERMEDIATE', 'FINAL_FORM'].map(value => ({ value, label: stageNames[value] }))} />
      : <Tag>{stageNames[row.stage]}</Tag> }] : []),
    { title: '负责特征 / 要求', key: 'assignment', render: (_, row) => {
      const count = row.featureIds.length + row.requirementIds.length;
      const firstId = row.featureIds[0] ?? row.requirementIds[0];
      const label = row.featureIds.length ? featureNames.get(firstId) : requirementNames.get(firstId);
      return <div className="workbench-route-assignment">
        {count > 0 ? <Tag title={label ?? firstId}>{label ?? firstId}</Tag> : <small>未分配</small>}
        {count > 1 && <small>另 {count - 1} 项</small>}
        <Button size="small" type="link" onClick={() => setAssignment(row)} aria-label={(editable ? '编辑' : '查看') + '工序 ' + row.number + ' 的分配'}>
          {editable ? '编辑' : '明细'}
        </Button>
      </div>;
    } },
    ...(run.outline ? [{ title: '依据', key: 'reason', render: (_, row) => <div>
      <div>{row.reason || '—'}</div>
      {(row.catalogRefs ?? []).filter(ref => availableRefs.has(`${ref.catalog}:${ref.id}`)).map(ref =>
        <Tag key={`${ref.catalog}:${ref.id}`}>{ref.id}</Tag>)}
    </div> }] : []),
    ...(editable ? [{ title: '顺序', width: 100, key: 'actions', render: (_, row, index) => row.method === 'STOCK_CUT' ? null : <Space size={1}>
      <Button type="text" size="small" aria-label={'上移工序 ' + row.number} title="上移" icon={<ArrowUpOutlined />} disabled={!index || rows[index - 1].method === 'STOCK_CUT'} onClick={() => move(index, -1)} />
      <Button type="text" size="small" aria-label={'下移工序 ' + row.number} title="下移" icon={<ArrowDownOutlined />} disabled={index === rows.length - 1} onClick={() => move(index, 1)} />
      <Button type="text" size="small" aria-label={'删除工序 ' + row.number} title="删除" icon={<DeleteOutlined />} onClick={() => setRows(value => value.filter(entry => entry.id !== row.id))} />
    </Space> }] : []),
  ];
  return <div className="workbench-route">
    <section className="workbench-route-table" aria-label="工艺路线表">
      <header><h3>{run.route.confirmedBy ? '已确认工艺路线' : '候选工艺路线'}</h3><Space wrap size={6}>
        {routeBlockers > 0 && <Tag color="red">生成时发现 {routeBlockers} 项阻断</Tag>}
        {pendingAssignments > 0 && <Tag color="orange">有制造要求待核对</Tag>}
        {route.source?.agentName && <Tag color="blue">{route.source.agentName}</Tag>}
        {route.editedBy && <Tag>已手动调整</Tag>}
        <span>{rows.length} {run.outline ? '个加工阶段' : '道工序'}</span>
      </Space></header>
      <Table rowKey="id" size="small" dataSource={rows} columns={columns} pagination={false} scroll={{ x: editable ? 720 : 530 }} />
      {editable && <footer><Button size="small" disabled={busy} icon={<PlusOutlined />} onClick={append}>{run.outline ? '新增阶段' : '新增工序'}</Button></footer>}
    </section>
    {(archiveId || route.source?.catalogCounts) && <RouteCatalogEvidence source={route.source} />}
    <details className="workbench-route-coverage">
      <summary>特征与制造要求覆盖矩阵</summary>
      <Table rowKey="key" size="small" pagination={false} scroll={{ x: 'max-content' }}
        dataSource={[
          ...run.context.features.filter(row => !run.context.planningSource || row.machiningRoot).map(row => ({ key: 'feature:' + row.id, id: row.id, field: 'featureIds',
            label: archiveId ? <Link to={'/cad-results/' + encodeURIComponent(archiveId) + '?view=model&feature=' + encodeURIComponent(row.id)}>{row.id} · {row.name}</Link>
              : row.id + ' · ' + row.name })),
          ...run.context.requirements.map(row => ({ key: 'requirement:' + row.id, id: row.id,
            label: run.context.planningSource ? row.id + ' · ' + requirementSummary(row) : requirementSummary(row), field: 'requirementIds' })),
        ]}
        columns={[{ title: '加工对象或要求', dataIndex: 'label' }, ...rows.map(row => ({ title: row.number, key: row.id,
          render: (_, target) => row[target.field].includes(target.id) ? stageNames[row.stage] : '—' }))]} />
    </details>
    {editable && <div className="workbench-stage-actions workbench-route-confirm">
      <Button onClick={back}>返回制造信息</Button>
      <Button loading={busy} onClick={() => submit('ai-regenerate', { routeRevisionId: run.route.id })}>重新推理</Button>
      {run.outline && <Button disabled={busy} onClick={() => submit('edit-outline', { routeRevisionId: run.route.id, operations: rows })}>保存手动调整</Button>}
      <Button type="primary" loading={busy} disabled={!rows.length} onClick={() => setConfirming(true)}>确认路线与特征分配</Button>
    </div>}
    {assignment && <Modal title={'工序 ' + assignment.number + ' · ' + assignment.name} open
      okText="应用分配" cancelText="取消" footer={editable ? undefined : null} onCancel={() => setAssignment(null)}
      onOk={() => {
        revise(assignment.id, Object.fromEntries(assignmentFields.map(([field]) => [field, assignment[field]])));
        setAssignment(null);
      }}>
      <div className="workbench-route-assignment-form">
        {assignmentFields.map(([field, label, options]) => <div key={field}>
          <strong>{label}</strong>
          {editable ? <Select mode="multiple" aria-label={label} placeholder="未分配" optionFilterProp="label"
            options={options.map(option => ({ ...option, label: option.label + ' · ' + option.value }))}
            value={assignment[field]} onChange={value => setAssignment(current => ({ ...current, [field]: value }))} />
            : <div>{assignment[field].map(id => options.find(option => option.value === id)?.label ?? id).join('；') || '未分配'}</div>}
        </div>)}
        <OperationReview operation={assignment} items={run.context.trialReviewItems ?? []} />
      </div>
    </Modal>}
    <Modal title="确认工艺路线" open={confirming} okText="确认并推理全部工序" cancelText="返回核对" confirmLoading={busy}
      onCancel={() => !busy && setConfirming(false)} onOk={async () => {
        setConfirming(false);
        await submit(run.outline ? 'ai-review' : 'review', { routeRevisionId: run.route.id, operations: rows });
      }}>
      <p>当前路线有 {rows.length} {run.outline ? '个加工阶段' : '道工序'}，已分配 {new Set(rows.flatMap(row => row.featureIds)).size} 个加工部位。</p>
      <p>请核对工序顺序、加工阶段和特征分配。确认后将按路线生成全部工序方案。图模试验会继续按工序顺序生成工序图。</p>
    </Modal>
  </div>;
}

function Amendment({ run, send, busy }) {
  const [preview, setPreview] = useState(null);
  const [operationId, setOperation] = useState(null);
  const [form] = Form.useForm();
  const operation = run.route.operations.find(row => row.id === operationId);
  const resourceOptions = run.checkpoints.find(row => row.operationId === operationId)?.resources.refs ?? [];
  return <details>
    <summary>修改工序并预览影响</summary>
    <Form form={form} layout="vertical" disabled={busy} onFinish={async ({ operationId: id, featureId, field, value, note, reason, resourceIds }) => {
      if (preview) {
        if (await send('apply', { previewId: preview.id, routeRevisionId: run.route.id, reason })) setPreview(null);
        return;
      }
      const targets = featureId && field && value != null ? { [featureId]: { [field]: value } } : {};
      setPreview(await send('preview', { routeRevisionId: run.route.id, operationId: id, note, targets, resourceIds }) ?? null);
    }}>
      {preview ? <><Alert type="info" message={preview.affectedOperationIds.length ? `待重算：${preview.affectedOperationIds.join('、')}`
        : preview.resourceIds ? '更新资源选择及校验，可复用现有工序几何' : '此次修改仅更新工序说明'} />
        <Form.Item name="reason" label="修改原因" rules={[{ required: true, whitespace: true }]}><Input /></Form.Item>
        <Space><Button onClick={() => setPreview(null)}>返回编辑</Button><Button htmlType="submit" type="primary">应用修改</Button></Space></> : <>
        <Form.Item name="operationId" label="工序" rules={[{ required: true }]}><Select options={run.route.operations.map(row => ({ value: row.id, label: `${row.number} ${row.name}` }))}
          onChange={id => { setOperation(id); form.setFieldsValue({ featureId: undefined, resourceIds: undefined }); }} /></Form.Item>
        <Space wrap>
          <Form.Item name="featureId" label="目标特征"><Select allowClear style={{ width: 140 }} options={(operation?.featureIds ?? []).map(id => ({ value: id, label: id }))} /></Form.Item>
          <Form.Item name="field" label="尺寸字段"><Select allowClear style={{ width: 140 }} options={[
            { value: 'diameterMm', label: '直径' }, { value: 'lengthMm', label: '长度' }, { value: 'depthMm', label: '深度' },
            { value: 'widthMm', label: '宽度' }, { value: 'radialAllowanceMm', label: '径向余量' },
          ]} /></Form.Item>
          <Form.Item name="value" label="目标值（mm）"><InputNumber min={0} /></Form.Item>
        </Space>
        {resourceOptions.length > 0 && <Form.Item name="resourceIds" label="已核验资源候选">
          <Select mode="multiple" options={resourceOptions.map(row => ({ value: row.id, label: `${row.id} · ${row.name}` }))} />
        </Form.Item>}
        <Form.Item name="note" label="工序说明"><Input /></Form.Item>
        <Button htmlType="submit">预览修改影响</Button>
      </>}
    </Form>
  </details>;
}

function DrawingImage({ svg }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    const source = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [svg]);
  return url && <img src={url} alt="当前工序工程投影与计划尺寸" style={{ width: '100%' }} />;
}

function drawingError(failure) {
  if (failure?.message?.startsWith('当前几何算子不覆盖')) {
    return '当前几何引擎暂不支持这个加工部位和方法的组合，无法计算本工序的图纸和加工后模型。';
  }
  return issueText(failure, '工序图计算未完成，请查看工序条件后重试。');
}

function OperationCards({ run, operationId, selectOperation, openDrawing, showSteps }) {
  const features = new Map(run.context.features.map(row => [row.id, row.name]));
  const requirements = new Map(run.context.requirements.map(row => [row.id, row]));
  const datums = new Map(run.context.datums.map(row => [row.id, row.label]));
  const checkpoints = new Map(run.checkpoints.map(row => [row.operationId, row]));
  return <section aria-label="工序卡" className="workbench-operation-workspace">
    <nav className="workbench-operation-list" aria-label="按工序查看">
      <h3>工序清单</h3>
      {run.route.operations.map(operation => {
        const checkpoint = checkpoints.get(operation.id);
        const status = checkpoint?.geometry.lastError ? '图纸待处理' : checkpoint?.geometry.hashes?.drawing ? '已出图'
          : checkpoint?.geometry.status === 'PENDING' ? '待出图' : checkpoint ? '已推理' : '待推理';
        return <button key={operation.id} type="button" aria-pressed={operation.id === operationId}
          onClick={() => selectOperation(operation.id)}>
          <span>{operation.number}</span><strong>{operation.name}</strong><small>{status}</small>
        </button>;
      })}
    </nav>
    {run.route.operations.filter(operation => operation.id === operationId).map(operation => {
      const checkpoint = checkpoints.get(operation.id);
      const hasDrawing = checkpoint?.geometry.status === 'READY' && checkpoint.geometry.hashes?.drawing;
      const finishedLabel = checkpoint?.geometry.lastError ? '图纸计算未完成'
        : checkpoint?.geometry.status === 'PENDING' ? '等待计算工序图' : checkpoint ? '已推理' : '待推理';
      const assignedRequirements = operation.requirementIds.map(id => requirements.get(id)).filter(Boolean);
      const datumLabels = operation.datumIds.map(id => datums.get(id)).filter(Boolean);
      const selectedResources = checkpoint?.resources?.selectedRefs ?? [];
      const candidates = checkpoint?.resources?.refs ?? [];
      return <article className="workbench-operation-card" key={operation.id}>
        <header><h4>工序 {operation.number} · {operation.name}</h4><Space wrap>
          <Tag color={hasDrawing ? 'green' : undefined}>{hasDrawing ? '工序图已生成' : finishedLabel}</Tag>
          {hasDrawing && <Button size="small" onClick={() => openDrawing(operation.id)}>查看工序图</Button>}
        </Space></header>
        <p>{methodNames[operation.method]} · {stageNames[operation.stage]}</p>
        {operation.reason && <p>{operation.reason}</p>}
        {showSteps && checkpoint?.steps.length ? <>
          <div className="workbench-op-section-title">工步与计划尺寸<span className="muted">本序共 {checkpoint.steps.length} 项</span></div>
          <ul className="workbench-operation-steps" aria-label="工步与计划尺寸">
            {checkpoint.steps.map(step => {
              const targets = Object.entries(step.target).flatMap(([key, value]) => {
                const label = targetLabels[key];
                return label && Number.isFinite(value) ? [`${label[0]} ${label[1]}${millimetres.format(value)} mm`] : [];
              });
            const featureName = features.get(step.featureId) ?? (operation.method === 'STOCK_CUT' ? '毛坯' : '整件');
            return <li key={step.id}><strong>{step.name ? `${step.name} · ${featureName}` : featureName}</strong>
                {targets.length > 0 && <span>{targets.join(' · ')}</span>}
                {step.status === 'PENDING_METHOD' && <Tag color="orange">加工方法待核对</Tag>}
              </li>;
            })}
          </ul>
        </> : <p>加工部位 · {operation.featureIds.map(id => features.get(id)).filter(Boolean).join('、') || '整件'}</p>}
        <dl>
          <dt>制造要求</dt><dd>{assignedRequirements.length ? assignedRequirements.map(requirementSummary).join('；') : '本工序未单独分配'}</dd>
          <dt>定位基准</dt><dd>{datumLabels.join('、') || '待核对'}</dd>
          <dt>设备与工装</dt><dd>{selectedResources.length ? selectedResources.map(row => row.name).join('、')
            : candidates.length ? '候选 · ' + candidates.map(row => row.name).join('、') : '待选'}</dd>
          {!showSteps && <><dt>前序保留部位</dt>
            <dd>{operation.retainedFeatureIds.map(id => features.get(id)).filter(Boolean).join('、') || '未指定'}</dd></>}
        </dl>
        {checkpoint?.note && <p>{checkpoint.note}</p>}
        {showSteps && checkpoint?.parameterCandidates?.length > 0 && <details>
          <summary>切削参数参考（{checkpoint.parameterCandidates.length} 条）</summary>
          {checkpoint.parameterCandidates.map(row => <p key={row.id}>{[
            row.type, row.tool && '刀具 ' + row.tool, row.vc && `切削速度 ${row.vc} m/min`,
            row.feed && `每转进给 ${row.feed} mm/r`, row.ap && `背吃刀量 ${row.ap} mm`,
            row.hardness && '硬度 ' + row.hardness, row.coolant && '冷却 ' + row.coolant,
            row.source && '依据 ' + row.source,
          ].filter(Boolean).join(' · ')}</p>)}
        </details>}
        <OperationReview operation={operation} items={run.context.trialReviewItems ?? []} />
      </article>;
    })}
  </section>;
}

function WorkpieceTimeline({ run, api, taskId, operationId, selectOperation }) {
  const [view, selectView] = useState('drawing');
  const [playing, play] = useState(false);
  const [selectedFeature, setSelectedFeature] = useState(null);
  const [pickedFace, setPickedFace] = useState(null);
  const available = run.checkpoints.filter(row => row.geometry.status === 'READY');
  const selectedIndex = available.findIndex(row => row.operationId === operationId);
  const index = selectedIndex < 0 ? Math.max(0, available.length - 1) : selectedIndex;
  const checkpoint = available[index];
  const geometry = checkpoint?.geometry;
  const activeView = view === 'drawing' || geometry?.models[view] ? view : 'after';
  const operation = run.route.operations.find(row => row.id === checkpoint?.operationId);
  const path = geometry ? endpoints.inferenceAsset(taskId, geometry.id, activeView) : null;
  const drawing = useResource(activeView === 'drawing' ? path : null, api);
  const nextOperationId = available[index + 1]?.operationId;
  useEffect(() => {
    if (!playing || !nextOperationId) return undefined;
    const timer = window.setTimeout(() => selectOperation(nextOperationId), 1600);
    return () => window.clearTimeout(timer);
  }, [nextOperationId, playing, selectOperation]);
  if (!geometry) return null;
  const faces = geometry.models[activeView]?.faceMap ?? noFaces;
  const matching = selectedFeature?.artifact === geometry.id ? selectedFeature.id : null;
  const featureFaces = matching ? faces.filter(face => face.featureIds?.includes(matching)).map(face => face.id) : noFaces;
  const picked = pickedFace?.path === path ? [pickedFace.id].filter(Boolean) : noFaces;
  const select = next => { play(false); selectOperation(available[next]?.operationId ?? null); };
  return <section aria-label="工序状态时间轴">
    <Space wrap><strong>工序 {operation.number} · {operation.name}</strong>
      <Button size="small" disabled={index === 0} onClick={() => select(index - 1)}>上一道</Button>
      <Button size="small" disabled={index >= available.length - 1} onClick={() => select(index + 1)}>下一道</Button>
      {available.length > 1 && <Button size="small" onClick={() => {
        if (playing && nextOperationId) { play(false); return; }
        selectView('after');
        if (!nextOperationId) selectOperation(available[0].operationId);
        play(true);
      }}>{playing && nextOperationId ? '暂停' : '播放工序'}</Button>}
      <Select aria-label="显示工序产物" value={activeView} onChange={selectView} options={[
        { value: 'before', label: '加工前' }, { value: 'after', label: '加工后' },
        { value: 'removed', label: '材料去除区域', disabled: !geometry.models.removed }, { value: 'drawing', label: '工序图' },
      ]} />
    </Space>
    {available.length > 1 && <Slider aria-label="选择工序" min={0} max={available.length - 1} value={index} onChange={select} />}
    <p>计划去除量 {geometry.removedVolumeMm3.toFixed(2)} mm³</p>
    {activeView !== 'drawing' && operation.featureIds.length > 0 && <Select aria-label="突出显示加工特征" allowClear style={{ width: 200 }}
      placeholder="突出显示加工特征" value={matching ?? undefined} onChange={id => {
        setSelectedFeature({ artifact: geometry.id, id });
        setPickedFace(null);
      }} options={operation.featureIds.map(id => ({ value: id, label: run.context.features.find(row => row.id === id)?.name ?? id,
        disabled: !faces.some(face => face.featureIds?.includes(id)) }))} />}
    {activeView === 'drawing' ? <Resource resource={drawing}>{data => <>
      <DrawingImage svg={data.svg} />
      <Space wrap aria-label="工序图尺寸联动">{(geometry.annotations ?? []).filter(item => item.featureId).map(item => {
        const associated = geometry.models.after?.faceMap.some(face => face.featureIds?.includes(item.featureId));
        return <Button key={item.featureId} type={matching === item.featureId ? 'primary' : 'default'} disabled={!associated} onClick={() => {
          setSelectedFeature({ artifact: geometry.id, id: item.featureId });
          setPickedFace(null);
          selectView('after');
        }}>{item.featureId} · {item.label}</Button>;
      })}</Space>
    </>}</Resource>
      : <div className="cad-analysis cad-analysis-result-model"><Suspense fallback={<p role="status">正在加载三维查看器</p>}>
        <AnalysisViewer key={path} endpoint={path} api={api} faces={faces} picked={picked} featureFaces={featureFaces}
          roleFaces={noFaces} roleColors={noRoles} assistantFaces={noFaces} pmiAnnotations={noFaces}
          onPick={id => {
            setPickedFace({ path, id });
            const featureId = faces.find(face => face.id === id)?.featureIds?.[0];
            setSelectedFeature(featureId ? { artifact: geometry.id, id: featureId } : null);
          }} onClear={() => { setPickedFace(null); setSelectedFeature(null); }} />
        </Suspense></div>}
  </section>;
}

function ManufacturingInputForm({ input, catalog, busy, onSubmit }) {
  const [form] = Form.useForm();
  const previousMaterial = input?.material.masterRecord;
  const previousBlank = input?.blank.masterRecord;
  const archivedGrade = catalog.data?.archivedGrade ?? (input?.material.grade && !input.material.review ? input.material.grade : null);
  const materials = catalog.data?.materials ?? [];
  const blanks = catalog.data?.blanks ?? [];
  const materialId = Form.useWatch('materialId', form);
  const manualGrade = Form.useWatch('material', form);
  const blankId = Form.useWatch('blankId', form);
  const blankType = Form.useWatch('blank', form) ?? input?.blank.type;
  const selectedMaterial = materials.find(row => row.id === materialId);
  const grade = archivedGrade ?? selectedMaterial?.grade ?? manualGrade;
  const stockOptions = grade ? blanks.filter(row => materialGradeKey(row.grade) === materialGradeKey(grade)) : [];
  const isRound = !blankType || /棒料|bar|round.?stock/i.test(blankType);
  const options = (records, previous, label) => [
    ...records.map(row => ({ value: row.id, label: label(row) })),
    ...(previous?.id && !records.some(row => row.id === previous.id)
      ? [{ value: previous.id, label: `${label(previous)}（历史选项）`, disabled: true }] : []),
  ];
  function clearLinkedBlank() {
    if (form.getFieldValue('blankId')) {
      form.setFieldsValue({ blankId: null, blank: '', blankSource: '', diameter: null, length: null });
    }
  }
  function selectMaterial(id) {
    const selected = materials.find(row => row.id === id);
    if (selected) {
      form.setFieldsValue({ material: selected.grade,
        materialEvidence: [`材料库 ${selected.id}`, selected.standard, selected.source].filter(Boolean).join(' · ') });
    } else if (form.getFieldValue('materialEvidence')?.startsWith('材料库 ')) {
      form.setFieldValue('materialEvidence', '');
    }
    clearLinkedBlank();
  }
  function selectBlank(id) {
    const blank = stockOptions.find(row => row.id === id);
    if (blank) form.setFieldsValue({ blank: blank.type, blankSource: `毛坯库 ${blank.id} · ${blank.spec}`,
      diameter: blank.dimensionsMm?.[0] ?? null, length: blank.dimensionsMm?.[1] ?? null });
  }

  return <Form form={form} disabled={busy} layout="vertical" initialValues={{
    materialId: previousMaterial?.id, material: input?.material.review ? input.material.grade : undefined,
    materialEvidence: input?.material.review?.reason, blankId: previousBlank?.id, blank: input?.blank.type,
    blankSource: input?.blank.source, includeStockCut: input?.blank.includeStockCut ?? true,
    diameter: input?.blank.dimensionsMm?.[0], length: input?.blank.dimensionsMm?.[1],
  }} onFinish={({ diameter, length, ...conditions }) => onSubmit({ ...conditions,
    diameter: isRound ? diameter : null, length: isRound ? length : null,
  })}>
    {catalog.error && <Alert type="warning" showIcon message="目录暂不可用，可手工填写制造条件。"
      action={<Button size="small" onClick={catalog.refresh}>重新加载</Button>} />}
    {archivedGrade ? <p>档案材料牌号 {archivedGrade}</p> : <Space wrap>
      <Form.Item name="materialId" label="从材料库选择">
        <Select allowClear showSearch optionFilterProp="label" loading={catalog.loading}
          placeholder="可从材料库选取" style={{ width: 225 }}
          options={options(materials, previousMaterial, row => [row.grade, row.standard].filter(Boolean).join(' · '))}
          onChange={selectMaterial} />
      </Form.Item>
      {!materialId && <Form.Item name="material" label="材料牌号"><Input onChange={clearLinkedBlank} /></Form.Item>}
      <Form.Item name="materialEvidence" label="材料依据"><Input /></Form.Item>
    </Space>}
    <Space wrap>
      <Form.Item name="blankId" label="从毛坯库选择">
        <Select allowClear showSearch optionFilterProp="label" loading={catalog.loading} disabled={!grade}
          placeholder={grade ? '选择匹配牌号的毛坯' : '请先确定材料牌号'} style={{ width: 225 }}
          options={options(stockOptions, previousBlank,
            row => [row.type, row.spec, row.id].filter(Boolean).join(' · '))}
          onChange={selectBlank} />
      </Form.Item>
      <Form.Item name="blank" label="毛坯类型"><Input placeholder="如棒料" readOnly={Boolean(blankId)} /></Form.Item>
      <Form.Item name="blankSource" label="毛坯依据"><Input /></Form.Item>
    </Space>
    {isRound && <Space wrap>
      <Form.Item name="diameter" label="棒料直径（mm）" preserve={false}><InputNumber min={0.001} /></Form.Item>
      <Form.Item name="length" label="棒料长度（mm）" preserve={false}><InputNumber min={0.001} /></Form.Item>
    </Space>}
    <Form.Item name="includeStockCut" valuePropName="checked"><Checkbox>生成下料工序</Checkbox></Form.Item>
    <Button loading={busy} htmlType="submit">冻结制造输入</Button>
  </Form>;
}

const workbenchStages = [
  ['制造信息', '制造信息与毛坯条件'],
  ['工艺路线', '工艺路线与特征分配'],
  ['工序推理', '装夹与加工方案'],
  ['工步与图模', '工步、参数与图模'],
  ['综合校验', '综合校验'],
  ['最终确认', '最终确认'],
];

function ManufacturingFacts({ input }) {
  if (!input) return null;
  const dimensions = input.blank.dimensionsMm;
  const spec = dimensions?.length && dimensions.every(Number.isFinite)
    ? `${dimensions.length === 2 && /棒料|bar|round.?stock/i.test(input.blank.type ?? '') ? '⌀' : ''}${dimensions.map(value => millimetres.format(value)).join(' × ')} mm`
    : null;
  const stock = [input.blank.type, spec].filter(Boolean).join(' ');
  return <dl className="workbench-input-facts">
    <div><dt>制造输入</dt><dd>V{input.inputVersion}</dd></div>
    <div><dt>材料牌号</dt><dd>{input.material.grade ?? '待补录'}</dd></div>
    <div><dt>毛坯</dt><dd>{stock || '待补录'}</dd></div>
    {input.production?.batchSize != null && <div><dt>生产批量</dt><dd>{input.production.batchSize} 件</dd></div>}
  </dl>;
}

function ResultOverview({ run, drawings }) {
  return <dl className="workbench-input-facts">
    <div><dt>已推理工序</dt><dd>{run.checkpoints.length} / {run.route.operations.length}</dd></div>
    <div><dt>工步</dt><dd>{run.checkpoints.reduce((total, checkpoint) => total + checkpoint.steps.length, 0)} 项</dd></div>
    <div><dt>已生成工序图</dt><dd>{drawings.length} 张</dd></div>
    <div><dt>综合校验</dt><dd>{run.report ? `${run.report.blockerCount} 项阻断 · ${run.report.issues.filter(issue => issue.severity === 'warning').length} 项警告` : '待完成'}</dd></div>
  </dl>;
}

export default function ProcessInferencePanel({ model, task, api, editable, canSend, refresh, flowSlot, manualRouteOpen, closeManualRoute }) {
  const [busyCommand, setBusyCommand] = useState(null);
  const busy = Boolean(busyCommand);
  const [error, setError] = useState(null);
  const [geometryMode, setGeometryMode] = useState('STRUCTURED');
  // Keep the frozen manufacturing conditions visible on the first stage instead of an empty page.
  const independent = Boolean(task.planningSource);
  const [editingInput, editInput] = useState(!independent);
  const [viewedOperation, setViewedOperation] = useState(null);
  const [selectedOperation, setSelectedOperation] = useState(null);
  const [stageChoice, setStageChoice] = useState(null);
  const [progressOpen, setProgressOpen] = useState(false);
  const [locking, setLocking] = useState(false);
  const heading = useRef(null);
  const { input, run, release } = model;
  const trialReviewItems = input?.validation.trialReviewItems ?? [];
  async function send(command, data = {}) {
    if (busy) return;
    setBusyCommand(command);
    setError(null);
    let refreshNeeded = false;
    try {
      const endpoint = command === 'input' ? endpoints.freezePlanningInput(task.id) : command === 'delivery' ? endpoints.sendTask(task.id)
        : endpoints.inferenceAction(task.id, command);
      let result = await api(endpoint, { data: { expectedRevision: model.revision, ...data } });
      refreshNeeded = command !== 'preview';
      if (['review', 'ai-review', 'execute-all', 'enable-geometry', 'geometry'].includes(command)) {
        const routeRevisionId = result.route.id;
        let expectedRevision = model.revision + 1;
        if (['review', 'ai-review'].includes(command) && result.checkpoints.length < result.route.operations.length) {
          result = await api(endpoints.inferenceAction(task.id, 'execute-all'), { data: { routeRevisionId, expectedRevision } });
          expectedRevision += 1;
        }
        const failedGeometry = command === 'geometry' && result.checkpoints.some(row => row.id === data.checkpointId
          && row.geometry.status === 'PENDING');
        if (!failedGeometry && result.geometryMode === 'L2') {
          if (command !== 'geometry') refresh();
          // The next drawing must start from the preceding operation's verified workpiece.
          for (const checkpoint of result.checkpoints.filter(row => row.geometry.status === 'PENDING')) {
            if (checkpoint.geometry.lastError) break;
            result = await api(endpoints.inferenceAction(task.id, 'geometry'), {
              data: { routeRevisionId, expectedRevision, checkpointId: checkpoint.id },
            });
            if (result.checkpoints.find(row => row.id === checkpoint.id)?.geometry.status !== 'READY') break;
            expectedRevision += 1;
          }
        }
      }
      return result;
    } catch (failure) {
      setError(issueText(failure));
    } finally {
      if (refreshNeeded) refresh();
      setBusyCommand(null);
    }
  }

  const catalog = useResource(!independent && editable && (!run || editingInput && !run.snapshot) ? endpoints.planningCatalog(task.id) : null, api);
  const geometryModes = independent ? ['STRUCTURED'] : input?.workflowExecution?.geometryModes ?? ['STRUCTURED', 'L2'];
  const selectedMode = geometryModes.includes(geometryMode) ? geometryMode : geometryModes[0];
  const next = run?.route.operations[run.checkpoints.length];
  const needsRoute = !run || run.status === 'WAITING_ROUTE_REVIEW';
  const active = editable && !run?.snapshot;
  const pendingGeometry = run?.checkpoints.find(row => row.geometry.status === 'PENDING');
  const geometryBlock = run?.route.operations.find(row => row.id === pendingGeometry?.operationId);
  const geometryFailure = pendingGeometry?.geometry.lastError;
  const geometryAttempts = pendingGeometry?.geometry.attempts;
  const unsupportedFeatureCode = geometryFailure?.message?.match(/^当前几何算子不覆盖 \w+ \/ (\w+)$/)?.[1];
  const unsupportedFeature = unsupportedFeatureCode && geometryBlock && run.context.features.find(row =>
    row.code === unsupportedFeatureCode && geometryBlock.featureIds.includes(row.id));
  const drawings = run?.checkpoints.filter(row => row.geometry.status === 'READY' && row.geometry.hashes?.drawing) ?? [];
  const structuredTrial = run?.geometryMode === 'STRUCTURED';
  const canStartDrawingTrial = editable && structuredTrial && run.snapshot?.purpose === 'TRIAL'
    && geometryModes.includes('L2') && input?.validation.readiness !== 'draft';
  const canEnableGeometry = editable && structuredTrial && !run.snapshot && run.status === 'WAITING_FINAL_REVIEW'
    && geometryModes.includes('L2') && input?.validation.readiness !== 'draft';
  const stepIndex = !input || (!run && input.validation.readiness === 'draft') ? 0
    : needsRoute ? 1 : run?.snapshot ? 5 : run?.report ? 4 : pendingGeometry ? 3 : 2;
  const furthestStage = run?.status === 'WAITING_FINAL_REVIEW' ? 5 : !needsRoute && run.checkpoints.length ? Math.max(3, stepIndex) : stepIndex;
  const progressKey = [task.id, input?.inputVersion, run?.id, run?.route.sequence, stepIndex, run?.snapshot?.id].join('/');
  const stage = stageChoice?.key === progressKey ? Math.min(stageChoice.stage, furthestStage) : independent && !run ? 0 : stepIndex;
  const goTo = index => {
    setStageChoice({ key: progressKey, stage: index });
    heading.current?.scrollIntoView?.({ block: 'nearest' });
  };
  const pendingOperation = pendingGeometry ?? (next ? { operationId: next.id } : run?.checkpoints.at(-1));
  const shownOperationId = selectedOperation?.runId === run?.id && run?.route.operations.some(row => row.id === selectedOperation?.id)
    ? selectedOperation.id : pendingOperation?.operationId ?? run?.route.operations[0]?.id;
  const selectOperation = id => setSelectedOperation({ runId: run.id, id });
  const status = independent && run ? '已试运行' : labels[run?.status] ?? (input ? '待生成路线' : '待冻结制造输入');
  const stageInfo = [input ? `已冻结 V${input.inputVersion}` : '待补录', run?.route.confirmedBy ? `已确认 V${run.route.sequence}` : run ? independent ? '已试运行' : '候选待确认' : '待生成',
    run && !needsRoute ? `${run.checkpoints.length} / ${run.route.operations.length} 道` : '待开始',
    structuredTrial ? '无图方案' : run ? `${drawings.length} 张工序图` : '待开始',
    run?.report ? (run.report.blockerCount ? `${run.report.blockerCount} 项阻断` : '已校验') : '待校验',
    run?.snapshot ? '已锁定' : '待确认'];
  const guidance = [
    input ? '核对冻结的制造条件，供工艺路线使用。' : '先核对档案来源，再补录材料及已知的毛坯条件。',
    independent ? '按冻结输入在本地试运行，展开覆盖矩阵核对特征与制造要求。'
      : run?.route.confirmedBy ? '查看已确认的工序顺序及特征分配。' : run ? '逐项核对候选路线、工序顺序及负责的加工部位。' : '选择推理范围后，生成候选工艺路线。',
    '从工序清单选择一道工序，查看加工部位、定位基准、设备与前序保留要求。',
    '查看本序工步、目标尺寸和参数依据。已生成的图纸可与加工前后模型一起查看。',
    '核对本次试验的成果和校验项，处理阻断后再确认。',
    run?.snapshot ? '查看快照绑定的制造条件、路线和校验成果。' : '核对试验成果后锁定当前版本。正式确认和下发按实际审批条件执行。',
  ];
  const currentDelivery = task.deliveries?.find(row => row.snapshotId === run?.snapshot?.id);
  const doneStages = workbenchStages.filter((_, index) => index < stepIndex || Boolean(run?.snapshot)).length;
  // The step bar is page-level chrome: render it into the workbench flow slot when it exists.
  const stepper = <nav className="workbench-steps workbench-guided-steps" aria-label="工艺推理步骤">
    {workbenchStages.map(([label], index) => <button type="button" key={label} className="workbench-step"
      aria-label={independent ? label + ' · ' + (index > 1 ? '开发阶段未开放' : stageInfo[index]) : undefined}
      aria-current={stage === index ? 'step' : undefined} disabled={index > furthestStage}
      data-phase={stage === index ? 'current' : index < stepIndex || run?.snapshot ? 'done' : 'upcoming'} onClick={() => goTo(index)}>
      <span className="workbench-step-mark" aria-hidden="true">{index < stepIndex || run?.snapshot ? <CheckOutlined /> : index + 1}</span>
      <span className="workbench-step-label">{label}</span><span className="workbench-step-meta">{stageInfo[index]}</span>
    </button>)}
  </nav>;
  return <div className="workbench-guided">
    {flowSlot ? createPortal(stepper, flowSlot) : stepper}
    <header className="workbench-guided-heading" ref={heading} data-workbench-todo tabIndex={-1}>
      <div><h2>{workbenchStages[stage][1]}</h2><p>{guidance[stage]}</p></div>
      <Space wrap><Button size="small" onClick={() => setProgressOpen(true)}>进展与成果
        <span className="workbench-count">{doneStages} / {workbenchStages.length}</span></Button>
        {stage !== stepIndex && <Button size="small" type="link" data-workbench-current-step onClick={() => goTo(stepIndex)}>回到当前步骤</Button>}
      </Space>
    </header>
    {error && <Alert showIcon type="error" message="当前操作未完成" description={error} />}
    {geometryBlock && geometryFailure && [2, 3].includes(stage) && <Alert type="warning" showIcon
      message={`工序 ${geometryBlock.number} · ${geometryBlock.name} 的图模计算失败`}
      description={<Space direction="vertical" size={4}>
        <span>{unsupportedFeature ? `${unsupportedFeature.name}：` : ''}{drawingError(geometryFailure)}</span>
        {geometryAttempts > 0 && <span>已尝试 {geometryAttempts} 次</span>}
        <span>已生成的工序方案可继续核对，后续图模需等待本序完成。</span>
      </Space>} />}
    {run && [3, 5].includes(stage) && <Alert type="info" showIcon
      message={structuredTrial ? '本次试验未生成工序图' : `工序图已生成 ${drawings.length} / ${run.route.operations.length} 张`}
      description={structuredTrial
        ? (canEnableGeometry ? '可以在最终确认前沿用当前工艺方案生成工序图。' : geometryModes.includes('L2')
          ? '本次仅编制工艺方案。沿用路线开启图模试验并确认路线后，系统将按顺序生成工序图。'
          : '当前工作流设置为仅编制工艺方案。')
        : '每道工序计算完成后，可打开工序图和加工前后的三维模型。'} />}
    {[0, 1, 4].includes(stage) && input?.validation.blockingIssues.length > 0 && <PlanningIssues codes={input.validation.blockingIssues}
      unresolved={input.unresolved} archiveId={task.analysisResultId} />}
    {(stage === 4 || stage === 1 && !run) && trialReviewItems.length > 0 && <PlanningIssues trial trialReady={input.validation.readiness !== 'draft'}
      codes={[...new Set(trialReviewItems.map(item => item.code))]} unresolved={trialReviewItems} archiveId={task.analysisResultId} />}
    {stage === 5 && run?.snapshot?.purpose === 'TRIAL' && <Alert type="success" showIcon
      message={structuredTrial ? '无图试验方案已保存' : '图模试验已保存'}
      description={`路线 V${run.route.sequence} · 试验快照 ${run.snapshot.id}`}
      action={canStartDrawingTrial && <Button loading={busy} onClick={() => send('draft', { geometryMode: 'L2' })}>沿用路线生成工序图</Button>} />}
    {[0, 1, 5].includes(stage) && <ManufacturingFacts input={input} />}
    {independent && stage === 0 && input && <>
      <SourceOverview data={input} />
      {active && editingInput && <PlanningRevision key={input.inputId} input={input} busy={busy} send={send} onClose={() => editInput(false)} />}
    </>}
    {!independent && stage === 0 && input && active && <Button onClick={() => editInput(!editingInput)}>
      {editingInput ? '收起补录表单' : '重新核对制造信息'}
    </Button>}
    {!independent && editable && !run?.snapshot && (!input || editingInput || input.validation.readiness === 'draft') && <section hidden={stage !== 0}>
      <div className="workbench-form-panel">
      <ManufacturingInputForm key={input?.inputId ?? 'new'} input={input} catalog={catalog} busy={busy}
        onSubmit={async ({ diameter, length, ...conditions }) => {
          if ((diameter == null) !== (length == null)) { setError('请同时填写棒料直径和长度。'); return; }
          const sameMaterial = (conditions.materialId ?? null) === (input?.material.masterRecord?.id ?? null)
            && (conditions.materialId || materialGradeKey(conditions.material) === materialGradeKey(input?.material.grade));
          if (await send('input', { conditions: {
            ...input?.constraints, batchSize: input?.production.batchSize,
            productionType: input?.production.productionType, equipmentScopeIds: input?.production.equipmentScopeIds,
            materialCondition: sameMaterial ? input?.material.condition : undefined,
            blankAllowance: (conditions.blankId ?? null) === (input?.blank.masterRecord?.id ?? null) ? input?.blank.allowance : undefined,
            ...conditions,
            blankDimensionsMm: diameter == null ? null : [diameter, length],
          } })) editInput(false);
        }} />
      </div>
    </section>}
    {independent && stage === 0 && input && !editingInput && <div className="workbench-stage-actions">
      {active && <Button onClick={() => editInput(true)}>变更生产条件</Button>}
      <Button type="primary" disabled={input.validation.readiness === 'draft'} onClick={() => goTo(1)}>进入工艺路线 <RightOutlined /></Button>
    </div>}
    {!independent && stage === 0 && input && !run && input.validation.readiness !== 'draft' && <div className="workbench-stage-actions">
      <Button type="primary" onClick={() => goTo(1)}>进入工艺路线 <RightOutlined /></Button>
    </div>}
    {stage === 1 && !run && input && <div className="workbench-stage-actions">
      <Select aria-label="选择推理范围" value={selectedMode} onChange={setGeometryMode} options={[
        { value: 'STRUCTURED', label: '仅编制工艺方案（无图）' }, { value: 'L2', label: '编制工艺方案并生成工序图' },
      ].filter(option => geometryModes.includes(option.value))} />
      <Button type="primary" loading={busy} disabled={!editable || input.validation.readiness === 'draft'}
        onClick={() => send(independent ? 'draft' : 'ai-draft', { geometryMode: selectedMode })}>
        {independent ? '试运行候选路线' : trialReviewItems.length ? '生成试推理草案' : '开始推理工艺路线'}</Button>
    </div>}
    {run && <>
      {(needsRoute || stage === 1) && <section hidden={stage !== 1}>
        <RouteEditor key={run.outline?.id ?? run.route.id} editable={!independent && editable && !run.snapshot && needsRoute && !manualRouteOpen} busy={busy}
          run={run} submit={send} archiveId={task.analysisResultId} back={() => goTo(0)} />
      </section>}
      {stage === 1 && (run.route.issues.length > 0 || trialReviewItems.length > 0) && <details className="workbench-route-coverage">
        <summary>路线校验与待核对事项{run.route.issues.length > 0 && ' · ' + run.route.issues.length + ' 项路线提示'}</summary>
        {run.route.issues.length > 0 && <ul className="workbench-issue-list">{run.route.issues.map((entry, index) =>
          <li key={entry.code + '-' + index}><Tag color={entry.severity === 'error' ? 'red' : 'orange'}>
            {entry.severity === 'error' ? '阻断' : '提示'}
          </Tag>{issueText(entry)}</li>)}</ul>}
        {trialReviewItems.length > 0 && <PlanningIssues trial trialReady={input.validation.readiness !== 'draft'}
          codes={[...new Set(trialReviewItems.map(item => item.code))]} unresolved={trialReviewItems} archiveId={task.analysisResultId} />}
      </details>}
      {!needsRoute && [2, 3].includes(stage) && <>
        <OperationCards run={run} operationId={shownOperationId} selectOperation={selectOperation}
          openDrawing={setViewedOperation} showSteps={stage === 3} />
        {active && (stage === 3 || next) && <Amendment run={run} send={send} busy={busy} />}
        <div className="workbench-stage-actions">
          {active && <Button disabled={busy} onClick={() => send('reopen', { routeRevisionId: run.route.id })}>发起路线变更</Button>}
          {stage === 2 && furthestStage >= 3 && <Button onClick={() => goTo(3)}>查看本序工步</Button>}
          {stage === 3 && <Button onClick={() => goTo(2)}>返回装夹与加工方案</Button>}
          {active && next && <Button type="primary" disabled={busy}
            onClick={() => send('execute-all', { routeRevisionId: run.route.id })}>推理剩余工序</Button>}
          {active && !next && pendingGeometry && <Button type="primary" disabled={busy} loading={busyCommand === 'geometry'}
            onClick={() => send('geometry', { routeRevisionId: run.route.id, checkpointId: pendingGeometry.id })}>
            {busyCommand === 'geometry' ? '正在计算工序图模' : geometryFailure ? '重试剩余工序图模' : '继续生成工序图模'}
          </Button>}
          {run.report && <Button onClick={() => goTo(4)}>查看综合校验 <RightOutlined /></Button>}
          {busy && <span role="status">正在处理工序方案与图模…</span>}
        </div>
      </>}
      {[4, 5].includes(stage) && <ResultOverview run={run} drawings={drawings} />}
      {stage === 5 && <section className="workbench-confirmation">
        <h3>工艺汇总</h3>
        <ul>{run.route.operations.map(operation => {
          const checkpoint = run.checkpoints.find(row => row.operationId === operation.id);
          const hasDrawing = drawings.some(row => row.operationId === operation.id);
          return <li key={operation.id}>
            <Button type="link" onClick={() => { selectOperation(operation.id); goTo(3); }}>
              {operation.number} {operation.name}
            </Button>
            <span>{checkpoint?.steps.length ?? 0} 项工步 · {hasDrawing ? '已出图' : structuredTrial ? '无图方案' : '未出图'}</span>
          </li>;
        })}</ul>
      </section>}
      {stage === 4 && run.report && <Alert showIcon type={run.report.blockerCount ? 'error' : 'info'} message={`综合校验 · ${run.report.verifiedScope === 'L2_TRIAL' ? '工序图模试验' : '仅工艺方案'}`}
        description={<><p>{run.report.blockerCount ? `有 ${run.report.blockerCount} 条问题需要处理。` : '本次试验范围内的校验已通过。'}</p>
          {!!run.report.issues.length && <ul className="workbench-issue-list">{run.report.issues.map((entry, index) =>
            <li key={`${entry.code}-${index}`}>{issueText(entry)}</li>)}</ul>}</>} />}
      {stage === 4 && <div className="workbench-stage-actions">
        {active && run.report?.blockerCount > 0 && <Button disabled={busy} onClick={() => send('reopen', { routeRevisionId: run.route.id })}>发起路线变更</Button>}
        {furthestStage >= 5 && <Button type="primary" onClick={() => goTo(5)}>进入最终确认 <RightOutlined /></Button>}
      </div>}
      {stage === 5 && active && run.status === 'WAITING_FINAL_REVIEW' && <>
        {release?.issues.length > 0 && <Alert type="warning" showIcon message="正式确认待办"
          description={<ul className="workbench-issue-list">{release.issues.map(issue => <li key={issue.code}>{issueText(issue)}</li>)}</ul>} />}
        {release && !release.issues.length && <details>
          <summary>正式确认</summary>
          <p>发布目标 {release.targetId} · 校验报告 {run.report.id}</p>
          <p>冻结输入 {input.sha256} · 路线 {run.route.id}</p>
          <Form layout="vertical" onFinish={({ approvalToken }) => send('finalize', { purpose: 'FORMAL', reportId: run.report.id, approvalToken })}>
            <Form.Item name="approvalToken" label="审批系统签发的凭据" rules={[{ required: true, whitespace: true }]}>
              <Input.Password autoComplete="off" />
            </Form.Item>
            <Button htmlType="submit" type="primary" loading={busy}>锁定正式工艺</Button>
          </Form>
        </details>}
        <div className="workbench-stage-actions">
          <Button disabled={busy} onClick={() => { editInput(true); goTo(0); }}>返回制造信息</Button>
          <Button disabled={busy} onClick={() => send('reopen', { routeRevisionId: run.route.id })}>发起路线变更</Button>
          {canEnableGeometry && <Button disabled={busy} loading={busyCommand === 'enable-geometry'}
            onClick={() => send('enable-geometry', { routeRevisionId: run.route.id, reportId: run.report.id })}>沿用方案生成工序图</Button>}
          <Button type="primary" disabled={busy} onClick={() => setLocking(true)}>
            {structuredTrial ? '确认并保存无图试验方案' : '确认并保存图模试验'}
          </Button>
        </div>
      </>}
      {stage === 5 && run.snapshot?.purpose === 'FORMAL' && <Space wrap>
        <Tag color="green">正式快照 {run.snapshot.id}</Tag>
        {currentDelivery?.receipt && <span>下发回执 {currentDelivery.receipt}</span>}
        {currentDelivery?.error && <Alert showIcon type="error" message="正式工艺下发未完成" description={issueText(currentDelivery.error)} />}
        {canSend && task.deliveryStatus !== 'SENT' && <Form layout="vertical" onFinish={({ deliveryToken }) =>
          send('delivery', { finalSnapshotId: run.snapshot.id, deliveryToken })}>
          <Form.Item name="deliveryToken" label="正式下发凭据" rules={[{ required: true, whitespace: true }]}>
            <Input.Password autoComplete="off" />
          </Form.Item>
          <Button htmlType="submit" type="primary" loading={busy}>人工下发正式工艺</Button>
        </Form>}
        {editable && <details>
          <summary>启动正式工艺新版</summary>
          <Form layout="vertical" onFinish={({ authorizationToken }) =>
            send('supersede', { snapshotId: run.snapshot.id, authorizationToken })}>
            <Form.Item name="authorizationToken" label="发布系统签发的升版凭据" rules={[{ required: true, whitespace: true }]}>
              <Input.Password autoComplete="off" />
            </Form.Item>
            <Button htmlType="submit" loading={busy}>归档旧版并创建新版输入</Button>
          </Form>
        </details>}
      </Space>}
    </>}
    <Drawer title="手动调整候选路线" open={Boolean(manualRouteOpen && run?.outline && needsRoute)} width={760} onClose={closeManualRoute}>
      {error && <Alert showIcon type="error" message="路线调整未完成" description={error} />}
      {manualRouteOpen && run?.outline && needsRoute && <RouteEditor key={run.route.id} editable={editable} busy={busy}
        run={run} archiveId={task.analysisResultId} back={() => { closeManualRoute(); goTo(0); }} submit={async (command, data) => {
          if (await send(command, data)) closeManualRoute();
        }} />}
    </Drawer>
    <Modal title="工序图与三维模型" open={Boolean(viewedOperation)} footer={null} width={1000} onCancel={() => setViewedOperation(null)}>
      {viewedOperation && run && <WorkpieceTimeline key={run.id} run={run} api={api} taskId={task.id}
        operationId={viewedOperation} selectOperation={setViewedOperation} />}
    </Modal>
    <Modal title="锁定试验方案" open={locking} okText="确认锁定" cancelText="返回核对" confirmLoading={busy}
      onCancel={() => !busy && setLocking(false)} onOk={async () => {
        setLocking(false);
        if (stage === 5 && active && !busy && run?.status === 'WAITING_FINAL_REVIEW') await send('finalize', { reportId: run.report.id });
      }}>
      {run && <><p>将制造输入 V{input?.inputVersion}、路线 V{run.route.sequence} 和当前校验报告绑定到试验快照。</p>
        <ResultOverview run={run} drawings={drawings} /></>}
    </Modal>
    <Drawer title="进展与成果" open={progressOpen} width={420} onClose={() => setProgressOpen(false)}>
      {progressOpen && <>
        <p><Tag color="blue">{status}</Tag>{trialReviewItems.length > 0 && <Tag color="orange">有制造要求待核对</Tag>}</p>
        <ol className="workbench-drawer-steps">{workbenchStages.map(([label], index) => <li key={label}>
          <Button type="link" disabled={index > furthestStage} onClick={() => { goTo(index); setProgressOpen(false); }}>{label}</Button>
          <span>{stageInfo[index]}</span>
        </li>)}</ol>
        <ManufacturingFacts input={input} />
        {run && <ResultOverview run={run} drawings={drawings} />}
        {currentDelivery?.receipt && <p>下发回执 {currentDelivery.receipt}</p>}
      </>}
    </Drawer>
  </div>;
}
