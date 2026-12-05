import { lazy, Suspense, useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Form, Input, InputNumber, Select, Slider, Space, Steps, Table, Tag } from 'antd';
import { Link } from 'react-router-dom';
import { endpoints } from '../../api/endpoints.js';
import { materialGradeKey } from '../../api/masterData.js';
import { issueText } from '../../api/issueText.js';
import { Resource, useResource } from '../shared/business';
import '../cad-analysis/cad-analysis.css';

const AnalysisViewer = lazy(() => import('../cad-analysis/AnalysisViewer'));
const noFaces = [];
const noRoles = {};

const labels = {
  WAITING_ROUTE_REVIEW: '待确认路线', READY: '待执行首道工序', RUNNING: '详细推理进行中',
  WAITING_FINAL_REVIEW: '待确认完整工艺', TRIAL_CONFIRMED: '试验快照已锁定', BLOCKED: '校验阻断',
  FORMAL_CONFIRMED: '正式工艺已锁定',
};
const stageNames = { FINAL_FORM: '最终成形', INTERMEDIATE: '中间加工', INSPECTION: '检验' };
const methodNames = { FACE: '端面', TURN: '车削', BORE: '镗孔', MILL: '铣削', DRILL: '钻孔', GROOVE: '切槽',
  CHAMFER: '倒角', THREAD: '螺纹', MANUAL: '待定', HEAT: '热处理', SURFACE: '表面处理', INSPECT: '检验' };

function PlanningIssues({ codes, unresolved = [], archiveId }) {
  return <Alert type="warning" showIcon message="完成以下核对后才能生成候选路线"
    description={<>
      <ul className="workbench-issue-list">
        {codes.map(code => {
          const refs = [...new Set(unresolved.filter(row => row.code === code && row.ref).map(row => row.ref))];
          return <li key={code}>{issueText(code, '有一项制造校验未通过，请查看依据与诊断。')}
            {refs.length > 0 && <small>相关标注或特征（{refs.length} 项）{refs.join('、')}</small>}
          </li>;
        })}
      </ul>
      {archiveId && <Link to={'/cad-results/' + encodeURIComponent(archiveId)}>查看任务绑定的零件解析档案</Link>}
    </>} />;
}

function RouteEditor({ run, editable, submit, archiveId }) {
  const [rows, setRows] = useState(run.route.operations);
  const features = run.context.features.map(row => ({ value: row.id, label: `${row.id} · ${row.name}` }));
  const requirements = run.context.requirements.map(row => ({ value: row.id, label: `${row.id} · ${row.kind}` }));
  const datums = run.context.datums.map(row => ({ value: row.id, label: row.label ?? row.id }));
  const revise = (id, change) => setRows(value => value.map(row => row.id === id ? { ...row, ...change } : row));
  const move = (index, offset) => setRows(value => {
    const updated = [...value];
    [updated[index], updated[index + offset]] = [updated[index + offset], updated[index]];
    return updated;
  });
  const append = () => setRows(value => [...value, { id: `OP-${crypto.randomUUID()}`, number: String(10 * (value.length + 1)),
    name: '新增工序', method: 'MANUAL', stage: 'FINAL_FORM', featureIds: [], requirementIds: [], datumIds: [], retainedFeatureIds: [] }]);
  const columns = [
    { title: '工序编号与名称', key: 'name', render: (_, row) => editable ? <Space.Compact>
      <Input aria-label="工序编号" value={row.number} onChange={event => revise(row.id, { number: event.target.value })} />
      <Input aria-label="工序名称" value={row.name} onChange={event => revise(row.id, { name: event.target.value })} />
    </Space.Compact> : `${row.number} ${row.name}` },
    { title: '方法与阶段', key: 'method', render: (_, row) => editable ? <Space wrap>
      <Select aria-label="工序方法" value={row.method} options={Object.entries(methodNames).map(([value, label]) => ({ value, label }))}
        onChange={method => revise(row.id, { method, stage: method === 'INSPECT' ? 'INSPECTION' : 'FINAL_FORM' })} />
      {row.method !== 'INSPECT' && <Checkbox checked={row.stage === 'INTERMEDIATE'}
        onChange={event => revise(row.id, { stage: event.target.checked ? 'INTERMEDIATE' : 'FINAL_FORM' })}>中间加工</Checkbox>}
    </Space> : `${methodNames[row.method]} · ${stageNames[row.stage]}` },
    { title: '特征', key: 'features', render: (_, row) => editable ? <Select mode="multiple" aria-label="加工特征" style={{ minWidth: 160 }}
      options={features} value={row.featureIds} onChange={featureIds => revise(row.id, { featureIds })} /> : row.featureIds.join('、') || '—' },
    { title: '制造要求', key: 'requirements', render: (_, row) => editable ? <Select mode="multiple" aria-label="制造要求" style={{ minWidth: 145 }}
      options={requirements} value={row.requirementIds} onChange={requirementIds => revise(row.id, { requirementIds })} /> : row.requirementIds.join('、') || '—' },
    ...(editable ? [{ title: '顺序', key: 'actions', render: (_, row, index) => <Space wrap>
      <Button size="small" disabled={!index} onClick={() => move(index, -1)}>上移</Button>
      <Button size="small" disabled={index === rows.length - 1} onClick={() => move(index, 1)}>下移</Button>
      <Button size="small" onClick={() => setRows(value => value.filter(entry => entry.id !== row.id))}>删除</Button>
    </Space> }] : []),
  ];
  return <Space direction="vertical" size="middle" style={{ width: '100%' }}>
    <Table rowKey="id" size="small" dataSource={rows} columns={columns} pagination={false} scroll={{ x: 680 }} />
    <details>
      <summary>定位基准与前序保留要求</summary>
      <Table rowKey="id" size="small" pagination={false} dataSource={rows} columns={[
        { title: '工序', render: (_, row) => `${row.number} ${row.name}` },
        { title: '定位基准', render: (_, row) => editable ? <Select aria-label="定位基准" mode="multiple" style={{ minWidth: 160 }}
          options={datums} value={row.datumIds} onChange={datumIds => revise(row.id, { datumIds })} /> : row.datumIds.join('、') || '待核对' },
        { title: '需要前序保留的特征', render: (_, row) => editable ? <Select aria-label="前序保留特征" mode="multiple" style={{ minWidth: 160 }}
          options={features} value={row.retainedFeatureIds} onChange={retainedFeatureIds => revise(row.id, { retainedFeatureIds })} />
          : row.retainedFeatureIds.join('、') || '—' },
      ]} />
    </details>
    <details open={editable}>
      <summary>特征与制造要求覆盖矩阵</summary>
      <Table rowKey="key" size="small" pagination={false} scroll={{ x: 'max-content' }}
        dataSource={[
          ...run.context.features.map(row => ({ key: `feature:${row.id}`, id: row.id, field: 'featureIds',
            label: <Link to={`/cad-results/${encodeURIComponent(archiveId)}?view=model&feature=${encodeURIComponent(row.id)}`}>{row.id} · {row.name}</Link> })),
          ...run.context.requirements.map(row => ({ key: `requirement:${row.id}`, id: row.id, label: `${row.id} · ${row.kind}`, field: 'requirementIds' })),
        ]}
        columns={[{ title: '加工对象或要求', dataIndex: 'label' }, ...rows.map(row => ({ title: row.number, key: row.id,
          render: (_, target) => row[target.field].includes(target.id) ? stageNames[row.stage] : '—' }))]} />
    </details>
    {editable && <Space><Button onClick={append}>新增工序</Button>
      <Button type="primary" onClick={() => submit('review', { routeRevisionId: run.route.id, operations: rows })}>确认路线与特征分配</Button></Space>}
  </Space>;
}

function Amendment({ run, send }) {
  const [preview, setPreview] = useState(null);
  const [operationId, setOperation] = useState(null);
  const [form] = Form.useForm();
  const operation = run.route.operations.find(row => row.id === operationId);
  const resourceOptions = run.checkpoints.find(row => row.operationId === operationId)?.resources.refs ?? [];
  return <details>
    <summary>修改工序并预览影响</summary>
    <Form form={form} layout="vertical" onFinish={async ({ operationId: id, featureId, field, value, note, reason, resourceIds }) => {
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

function WorkpieceTimeline({ run, api, taskId, operationId, selectOperation }) {
  const [view, selectView] = useState('after');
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
      }} options={operation.featureIds.map(id => ({ value: id, label: id, disabled: !faces.some(face => face.featureIds?.includes(id)) }))} />}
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
    blankSource: input?.blank.source, batchSize: input?.production.batchSize,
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
      <Form.Item name="batchSize" label="生产批量"><InputNumber min={1} precision={0} /></Form.Item>
    </Space>
    {isRound && <Space wrap>
      <Form.Item name="diameter" label="棒料直径（mm）" preserve={false}><InputNumber min={0.001} /></Form.Item>
      <Form.Item name="length" label="棒料长度（mm）" preserve={false}><InputNumber min={0.001} /></Form.Item>
    </Space>}
    <Button loading={busy} htmlType="submit">冻结制造输入</Button>
  </Form>;
}

export default function ProcessInferencePanel({ model, task, api, editable, canSend, refresh }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [geometryMode, setGeometryMode] = useState('STRUCTURED');
  const [editingInput, editInput] = useState(false);
  const [viewedOperation, setViewedOperation] = useState(null);
  const { input, run, release } = model;
  async function send(command, data = {}) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const endpoint = command === 'input' ? endpoints.freezePlanningInput(task.id) : command === 'delivery' ? endpoints.sendTask(task.id)
        : endpoints.inferenceAction(task.id, command);
      const result = await api(endpoint, { data: { expectedRevision: model.revision, ...data } });
      if (command !== 'preview') await refresh();
      return result;
    } catch (failure) {
      setError(issueText(failure));
    } finally {
      setBusy(false);
    }
  }

  const catalog = useResource(editable && (!run || editingInput && !run.snapshot) ? endpoints.planningCatalog(task.id) : null, api);
  const geometryModes = input?.workflowExecution?.geometryModes ?? ['STRUCTURED', 'L2'];
  const selectedMode = geometryModes.includes(geometryMode) ? geometryMode : geometryModes[0];
  const next = run?.route.operations[run.checkpoints.length];
  const needsRoute = !run || run.status === 'WAITING_ROUTE_REVIEW';
  const active = editable && !busy && !run?.snapshot;
  const pendingGeometry = run?.checkpoints.at(-1)?.geometry.status === 'PENDING' ? run.checkpoints.at(-1) : null;
  const stepIndex = !input ? 0 : needsRoute ? 1 : run?.snapshot ? 5 : run?.report ? 4 : pendingGeometry ? 3 : 2;
  const currentDelivery = task.deliveries?.find(row => row.snapshotId === run?.snapshot?.id);
  return <Space direction="vertical" size="middle" style={{ width: '100%' }}>
    <Steps size="small" current={stepIndex} status={run?.snapshot ? 'finish' : 'process'}
      items={['制造信息', '工艺路线', '工序推理', '工步与模型', '综合校验', '最终确认'].map(title => ({ title }))} />
    <Space wrap><Tag color="blue">{labels[run?.status] ?? (input ? '待生成路线' : '待冻结制造输入')}</Tag>{input && <span>制造输入 V{input.inputVersion}</span>}
      {run && <span>路线 V{run.route.sequence}</span>}</Space>
    {error && <Alert showIcon type="error" message="当前操作未完成" description={error} />}
    {input?.validation.blockingIssues.length > 0 && <PlanningIssues codes={input.validation.blockingIssues}
      unresolved={input.unresolved} archiveId={task.analysisResultId} />}
    {active && run && <Button size="small" onClick={() => editInput(!editingInput)}>{editingInput ? '收起制造信息' : '重新核对制造信息'}</Button>}
    {editable && (!run || editingInput && !run.snapshot) && <details open={editingInput || !input || input.validation.readiness === 'draft'}>
      <summary>制造信息与毛坯条件</summary>
      <ManufacturingInputForm key={input?.inputId ?? 'new'} input={input} catalog={catalog} busy={busy}
        onSubmit={async ({ diameter, length, ...conditions }) => {
          if ((diameter == null) !== (length == null)) { setError('请同时填写棒料直径和长度。'); return; }
          const sameMaterial = (conditions.materialId ?? null) === (input?.material.masterRecord?.id ?? null)
            && (conditions.materialId || materialGradeKey(conditions.material) === materialGradeKey(input?.material.grade));
          if (await send('input', { conditions: {
            ...input?.constraints, productionType: input?.production.productionType, equipmentScopeIds: input?.production.equipmentScopeIds,
            materialCondition: sameMaterial ? input?.material.condition : undefined,
            blankAllowance: (conditions.blankId ?? null) === (input?.blank.masterRecord?.id ?? null) ? input?.blank.allowance : undefined,
            ...conditions,
            blankDimensionsMm: diameter == null ? null : [diameter, length],
          } })) editInput(false);
        }} />
    </details>}
    {!run && input && <Space wrap>
      <Select aria-label="选择推理范围" value={selectedMode} onChange={setGeometryMode} options={[
        { value: 'STRUCTURED', label: '结构化试验' }, { value: 'L2', label: '工序级三维试验' },
      ].filter(option => geometryModes.includes(option.value))} />
      <Button type="primary" loading={busy} disabled={!editable || input.validation.readiness === 'draft'}
        onClick={() => send('draft', { geometryMode: selectedMode })}>生成候选路线</Button>
    </Space>}
    {run && <>
      {needsRoute && run.route.issues.map((entry, index) => <Alert key={`${entry.code}-${index}`} type={entry.severity === 'error' ? 'error' : 'warning'}
        showIcon message="工艺路线校验" description={issueText(entry)} />)}
      <RouteEditor key={run.route.id} editable={active && needsRoute} run={run} submit={send} archiveId={task.analysisResultId} />
      {!needsRoute && <><Table rowKey="id" size="small" pagination={false} dataSource={run.checkpoints} columns={[
        { title: '工序', render: (_, row) => run.route.operations.find(operation => operation.id === row.operationId)?.name },
        { title: '工步及制造目标', render: (_, row) => row.steps.map(step => `${step.featureId ?? '整件'} · ${methodNames[step.method]}${step.target.diameterMm ? ` Φ${step.target.diameterMm} mm` : ''}`).join('；') },
        { title: '资源候选', render: (_, row) => row.resources.refs.map(resource => `${resource.id} · ${resource.name}`).join('、')
          || (row.resources.requiredEquipment ? `${row.resources.requiredEquipment} · 实体待核对` : '待核对') },
        { title: '已选资源', render: (_, row) => row.resources.selectedRefs?.map(resource => resource.name).join('、') || '—' },
        { title: '参数依据', render: (_, row) => row.parameterCandidates?.length ? <details>
          <summary>{row.parameterCandidates.length} 项待选参数</summary>
          {row.parameterCandidates.map(item => <p key={item.id}>{item.id} · {item.type} · {item.tool} · {item.source}</p>)}
        </details> : '待补充' },
        { title: '工序说明', render: (_, row) => run.amendments[row.operationId]?.note ?? row.note ?? '—' },
        { title: '工序模型', render: (_, row) => row.geometry.status === 'READY' ? <Button type="link" onClick={() => setViewedOperation(row.operationId)}>
          查看模型与图样</Button> : ({ NOT_CALCULATED: '仅结构化状态', PENDING: '待计算' }[row.geometry.status]) },
      ]} />
        {pendingGeometry?.geometry.lastError && <Alert type="error" showIcon message="当前工序几何待重试"
          description={issueText(pendingGeometry.geometry.lastError, '工序模型计算未完成，请重试。')} />}
        {active && <Space wrap>
          {pendingGeometry ? <Button type="primary" onClick={() => send('geometry', { routeRevisionId: run.route.id, checkpointId: pendingGeometry.id })}>
            {pendingGeometry.geometry.lastError ? '重试几何计算' : '计算工序模型与工序图'}</Button>
            : next && <Button type="primary" onClick={() => send('execute', { routeRevisionId: run.route.id, operationId: next.id })}>执行工序 {next.number} · {next.name}</Button>}
          <Button onClick={() => send('reopen', { routeRevisionId: run.route.id })}>发起路线变更</Button>
        </Space>}
        {busy && <span role="status">正在执行当前任务…</span>}
        <WorkpieceTimeline run={run} api={api} taskId={task.id} operationId={viewedOperation} selectOperation={setViewedOperation} />
        {active && <Amendment run={run} send={send} />}
      </>}
      {run.report && <Alert showIcon type={run.report.blockerCount ? 'error' : 'info'} message={`综合校验 · ${run.report.verifiedScope === 'L2_TRIAL' ? '工序级三维试验' : '结构化试验'}`}
        description={<><p>阻断项 {run.report.blockerCount} 条。</p>
          {!!run.report.issues.length && <ul className="workbench-issue-list">{run.report.issues.map((entry, index) =>
            <li key={`${entry.code}-${index}`}>{issueText(entry)}</li>)}</ul>}</>} />}
      {active && run.status === 'WAITING_FINAL_REVIEW' && <>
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
            <Button htmlType="submit" type="primary">锁定正式工艺</Button>
          </Form>
        </details>}
        <Button onClick={() => send('finalize', { reportId: run.report.id })}>确认并保存试验快照</Button>
      </>}
      {run.snapshot?.purpose === 'TRIAL' && <Tag color="green">试验快照 {run.snapshot.id}</Tag>}
      {run.snapshot?.purpose === 'FORMAL' && <Space wrap>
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
  </Space>;
}
