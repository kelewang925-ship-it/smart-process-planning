import { lazy, Suspense, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Alert, Button, Form, Input, InputNumber, Select, Space, Tabs, Tag } from 'antd';
import { endpoints } from '../../api/endpoints';
import { listOf, Resource, useBusiness, useCommand, useResource } from '../shared/business';
import { PlanningReadiness, SourceOverview, TestAssumptions } from './PlanningFacts';
import './cad-preview.css';

const CadViewer = lazy(() => import('./CadViewer'));
const required = [{ required: true, message: '请选择' }];
const presetSource = '开发测试假设，按样本预设供结构化试运行';
const stockFields = ['blank', 'diameter', 'length'];
const methods = { FACE: '端面', TURN: '车削', BORE: '镗孔', MILL: '铣削', DRILL: '钻孔', GROOVE: '切槽',
  CHAMFER: '倒角', THREAD: '螺纹', HEAT: '热处理', SURFACE: '表面处理', INSPECT: '检验' };
const methodOptions = Object.entries(methods).map(([value, label]) => ({ value, label: label + ' · ' + value }));

export function WorkflowFields({ form, reference }) {
  const { api } = useBusiness();
  const partTypeId = Form.useWatch('partTypeId', form);
  const types = useResource(endpoints.partTypes, api);
  const scenes = useResource(endpoints.scenes, api);
  const workflows = useResource(partTypeId ? endpoints.availableWorkflows(partTypeId) : null, api);
  const versionOptions = listOf(workflows).flatMap(item => (item.versions ?? item.publishedVersions ?? []).map(version => ({
    label: item.name + ' · ' + version.version, value: version.id,
  })));
  return <>
    <Form.Item name="partTypeId" label="零件类型" rules={required}>
      <Select aria-label="零件类型" loading={types.loading} options={listOf(types).filter(item => item.status !== '停用' && (!reference || item.name === reference.part)).map(item => ({ label: item.name, value: item.id }))}
        onChange={() => form.setFieldValue('workflowVersionId', undefined)} />
    </Form.Item>
    <Form.Item name="sceneId" label="装配场景" rules={required}>
      <Select aria-label="装配场景" loading={scenes.loading} options={listOf(scenes).filter(item => item.status !== '停用').map(item => ({ label: item.name, value: item.id }))} />
    </Form.Item>
    <Form.Item name="workflowVersionId" label="已发布版本" rules={required}>
      <Select aria-label="已发布版本" placeholder="选择工作流及版本" disabled={!partTypeId} loading={workflows.loading} options={versionOptions}
        notFoundContent={workflows.error?.message ?? '暂无可用的已发布版本'} />
    </Form.Item>
  </>;
}

function PublishedArchives() {
  const { api } = useBusiness();
  const archives = useResource(endpoints.cadResults, api);
  const [id, setId] = useState(null);
  const published = listOf(archives).filter(row => row.status === 'published' && row.taskId);
  const selected = published.find(row => row.id === id);
  return <div className="planning-source">
    <p>发布解析档案时同步创建工艺任务。已发布的档案可直接进入绑定的工作台。</p>
    <Resource resource={archives}>{() => <Space wrap>
      <Select showSearch optionFilterProp="label" aria-label="已发布解析档案" placeholder="选择已发布的零件" style={{ width: 320 }}
        options={published.map(row => ({ value: row.id, label: [row.partNumber ?? row.fileName, 'V' + row.version, row.taskId].join(' · ') }))}
        notFoundContent="暂无已发布的解析档案" onChange={setId} />
      {selected && <>
        <Link to={'/cad-results/' + encodeURIComponent(selected.id)}>查看档案</Link>
        <Link to={'/tasks/' + encodeURIComponent(selected.taskId)}>打开工艺任务</Link>
      </>}
    </Space>}</Resource>
    <Link to="/cad-results">前往零件解析档案，发布并创建任务</Link>
  </div>;
}

function presetFields(assumptions, remove = false) {
  const values = Object.fromEntries(assumptions.map(row => [row.key, row.value]));
  return {
    ...(values.blank && { blank: remove ? null : values.blank, blankSource: remove ? null : presetSource }),
    ...(values.blankDimensionsMm && { diameter: remove ? null : values.blankDimensionsMm[0],
      length: remove ? null : values.blankDimensionsMm[1] }),
    ...(values.batchSize && { batchSize: remove ? null : values.batchSize }),
  };
}

function productionConditions({ diameter, length, ...conditions }) {
  if ((diameter == null) !== (length == null)) throw new Error('请同时填写毛坯直径和长度，或同时清空。');
  if (conditions.blank && !conditions.blankSource?.trim()) throw new Error('请填写毛坯依据。');
  if ((diameter != null || conditions.blankSource?.trim()) && !conditions.blank?.trim()) throw new Error('请填写毛坯类型。');
  return { ...conditions, blankDimensionsMm: diameter == null ? null : [diameter, length] };
}

function PlanningConditions({ form, part, assumptions = [] }) {
  const blank = Form.useWatch('blank', form);
  const material = Form.useWatch('material', form);
  const { api, can } = useBusiness();
  const resources = useResource(can('resource.read') ? endpoints.records('resources') : null, api);
  return <>
    {assumptions.length > 0 && <div className="planning-presets">
      <Space wrap>
        <Tag color="orange">测试假设</Tag><span>可修改或移除，采用项随输入冻结。</span>
        <Button size="small" onClick={() => form.setFieldsValue(presetFields(assumptions))}>恢复预设</Button>
        <Button size="small" onClick={() => form.setFieldsValue(presetFields(assumptions, true))}>清空测试条件</Button>
      </Space>
      <TestAssumptions assumptions={assumptions} />
    </div>}
    <div className="planning-fields">
      {part.material ? <Form.Item label="材料牌号"><Input value={part.material} disabled /></Form.Item> : <>
        <Form.Item name="material" label="材料牌号" rules={[{ required: true, whitespace: true }]}><Input /></Form.Item>
        <Form.Item name="materialEvidence" label="材料依据" rules={[{ required: Boolean(material), whitespace: true }]}><Input /></Form.Item>
      </>}
      <Form.Item name="batchSize" label="生产批量（件）"><InputNumber min={1} precision={0} /></Form.Item>
      <Form.Item name="productionType" label="生产组织"><Input placeholder="待补充" maxLength={400} /></Form.Item>
      <Form.Item name="blank" label="毛坯类型"><Input placeholder="待补充" maxLength={400} /></Form.Item>
      <Form.Item name="diameter" label="毛坯直径（mm）"><InputNumber min={0.001} /></Form.Item>
      <Form.Item name="length" label="毛坯长度（mm）"><InputNumber min={0.001} /></Form.Item>
      <Form.Item name="blankSource" label="毛坯依据" className="planning-wide" rules={[{ required: Boolean(blank), whitespace: true, message: '请说明毛坯条件依据' }]}><Input maxLength={400} /></Form.Item>
      <Form.Item name="includeStockCut" label="下料需求（供后续推理）">
        <Select allowClear placeholder="未指定" options={[{ value: true, label: '需要下料' }, { value: false, label: '无需下料' }]} />
      </Form.Item>
    </div>
    <details><summary>加工限制、可用资源及外协条件</summary>
      <div className="planning-fields">
        <Form.Item name="requiredMethodCodes" label="必须采用"><Select mode="multiple" options={methodOptions} /></Form.Item>
        <Form.Item name="excludedMethodCodes" label="排除方法"><Select mode="multiple" options={methodOptions} /></Form.Item>
        <Form.Item name="externalProcessingAllowed" label="外协许可">
          <Select allowClear placeholder="未指定" options={[{ value: true, label: '允许' }, { value: false, label: '不允许' }]} />
        </Form.Item>
        <Form.Item name="equipmentScopeIds" label="可用设备范围" className="planning-wide">
          <Select mode="multiple" optionFilterProp="label" placeholder="按已审核的可用设备限定" loading={resources.loading}
            notFoundContent={resources.error?.message ?? '暂无已核验可用设备'}
            options={listOf(resources).filter(row => row.availabilityStatus === 'available' && row.reviewStatus === 'approved' && row.kind === '设备')
              .map(row => ({ value: row.id, label: row.id + ' · ' + row.name }))} />
        </Form.Item>
        <Form.Item name="blankAllowance" label="毛坯余量（mm）"><InputNumber min={0} /></Form.Item>
      </div>
    </details>
  </>;
}

function clearPresetEvidence(form, changes) {
  if (stockFields.some(name => Object.hasOwn(changes, name)) && form.getFieldValue('blankSource') === presetSource) {
    form.setFieldValue('blankSource', '');
  }
}

export function PlanningRevision({ input, busy, send, onClose }) {
  const [form] = Form.useForm();
  const { run, error } = useCommand({ inlineErrors: true });
  const { blank, production, constraints, part } = input;
  const initial = { blank: blank.type, blankSource: blank.source, diameter: blank.dimensionsMm?.[0],
    length: blank.dimensionsMm?.[1], blankAllowance: blank.allowance, includeStockCut: blank.includeStockCut,
    ...production, ...constraints, ...(!part.material && { material: input.material.grade, materialEvidence: input.material.review?.reason }) };
  return <Form className="planning-source" layout="vertical" form={form} disabled={busy} initialValues={initial}
    onValuesChange={changes => clearPresetEvidence(form, changes)} onFinish={values => run(async () => {
      if (await send('input', { conditions: productionConditions(values) })) onClose();
    })}>
    <Alert type="info" showIcon message="变更条件后会生成新版本，历史输入保留原值。新版本需要重新试运行。" />
    <PlanningConditions form={form} part={part} assumptions={input.assumptions} />
    {error && <Alert type="error" showIcon message={error} />}
    <footer>
      <Button onClick={onClose}>取消修改</Button>
      <Button type="primary" htmlType="submit" loading={busy}>冻结新版输入</Button>
    </footer>
  </Form>;
}

function PrepareTask({ source, preview, close, back }) {
  const [form] = Form.useForm();
  const { api } = useBusiness();
  const navigate = useNavigate();
  const [review, setReview] = useState(null);
  const { run, busy, error, clearError } = useCommand({ inlineErrors: true });
  const { part, assumptions } = preview;
  const validate = ({ partTypeId, workflowVersionId, sceneId, ...fields }) => run(async () => {
    const data = { source, code: part.partNumber, partTypeId, workflowVersionId, sceneId, conditions: productionConditions(fields) };
    const result = await api(endpoints.previewPlanningSource, { data });
    setReview({ result, data });
  });
  const create = () => run(async () => {
    const task = await api(endpoints.createTask, { data: review.data });
    close();
    navigate('/tasks/' + encodeURIComponent(task.taskId ?? task.id));
  }, '工艺任务已创建，制造输入已冻结');
  return <div className="planning-source">
    <header><strong>{part.partNumber} · {part.partName}</strong><Tag color="orange">开发测试数据</Tag></header>
    <div hidden={Boolean(review)}>
      <Form form={form} layout="vertical" disabled={busy} initialValues={{
        partTypeId: part.partTypeCandidate?.id, ...presetFields(assumptions),
      }} onValuesChange={changes => clearPresetEvidence(form, changes)} onFinish={validate}>
        <div className="planning-fields"><WorkflowFields form={form} /></div>
        <PlanningConditions form={form} part={part} assumptions={assumptions} />
        <footer>
          <Button onClick={back}>返回制造数据</Button>
          <Button type="primary" loading={busy} htmlType="submit">检查推理条件</Button>
        </footer>
      </Form>
    </div>
    {review && <>
      <h4>推理准备检查</h4>
      <PlanningReadiness readiness={review.result.readiness} />
      <h4>本次采用的测试假设</h4>
      <TestAssumptions assumptions={review.result.assumptions} />
      <Alert type="info" showIcon message="创建后将冻结制造事实、任务条件、三库及工作流版本。测试任务仅限本地试运行。" />
      <footer>
        <Button disabled={busy} onClick={() => { clearError(); setReview(null); }}>返回修改条件</Button>
        <Button type="primary" disabled={!review.result.canCreate} loading={busy} onClick={create}>创建任务并冻结输入</Button>
      </footer>
    </>}
    {error && <Alert type="error" showIcon message={error} />}
  </div>;
}

function ManufacturingSource({ samples, close }) {
  const { api } = useBusiness();
  const [selected, select] = useState(null);
  const [checked, setChecked] = useState(null);
  const [showModel, setShowModel] = useState(false);
  const [preparing, prepare] = useState(false);
  const { run, busy, error } = useCommand({ inlineErrors: true });
  function preview(sample, file) {
    select(sample?.id);
    setChecked(null);
    setShowModel(false);
    run(async () => {
      if (file && !/\.json$/i.test(file.name)) throw new Error('请导入 JSON 格式的制造数据。');
      if (file?.size > 8 * 1024 * 1024) throw new Error('文件过大，请选择小于 8 MB 的制造数据。');
      const source = sample ? { kind: 'standard', id: sample.id, sha256: sample.sha256 }
        : { kind: 'import', fileName: file.name, content: await file.text() };
      setChecked({ source, preview: await api(endpoints.previewPlanningSource, { data: { source } }) });
    });
  }
  if (preparing) return <PrepareTask {...checked} close={close} back={() => prepare(false)} />;
  return <div className="planning-source">
    <Alert type="warning" showIcon message={samples ? '开发测试数据，仅供本地试运行，禁止正式发布与下发。'
      : '仅在本机校验制造数据。文件声明的审核状态不作为可信依据，未登记的数据只能预览。'} />
    {samples ? <Select value={selected} aria-label="标准零件" placeholder="选择标准零件" disabled={busy}
      options={samples.map(row => ({ label: row.partNumber + ' · ' + row.partName + ' · V' + row.version, value: row.id }))}
      onChange={id => preview(samples.find(row => row.id === id))} />
      : <Input type="file" aria-label="制造数据文件" accept=".json,application/json" disabled={busy}
        onChange={event => {
          const file = event.target.files?.[0];
          if (file) preview(null, file);
        }} />}
    {busy && <span role="status">正在核对文件、几何引用与制造事实…</span>}
    {error && <Alert type="error" showIcon message="制造数据校验失败" description={error} />}
    {checked && <>
      <SourceOverview data={checked.preview} />
      {checked.preview.modelAvailable && <Button size="small" onClick={() => setShowModel(!showModel)}>
        {showModel ? '收起三维模型' : '查看三维模型'}
      </Button>}
      {showModel && <Suspense fallback={<span role="status">正在加载三维查看器</span>}>
        <CadViewer api={api} stats={checked.preview.counts} endpoint={endpoints.planningSourceModel(checked.preview.source.id)} />
      </Suspense>}
      {!checked.preview.canCreate && <PlanningReadiness readiness={checked.preview.readiness} />}
      <footer>
        <span>{checked.preview.canCreate ? '开发校核通过 · 可选择任务条件' : '尚未通过来源校验，仅供查看'}</span>
        <Button type="primary" disabled={!checked.preview.canCreate} onClick={() => prepare(true)}>选择推理条件</Button>
      </footer>
    </>}
  </div>;
}

export function PlanningTaskSource({ close, children }) {
  const { api } = useBusiness();
  const catalog = useResource(endpoints.planningSources, api);
  return <Resource resource={catalog}>{({ enabled, samples }) => <Tabs aria-label="制造数据来源" destroyOnHidden
    defaultActiveKey={enabled ? 'standard' : 'archive'} items={[
      { key: 'archive', label: '已发布解析档案', children: <PublishedArchives /> },
      ...(enabled ? [
        { key: 'standard', label: '标准样本', children: <ManufacturingSource key="standard" samples={samples} close={close} /> },
        { key: 'import', label: '导入制造数据', children: <ManufacturingSource key="import" close={close} /> },
      ] : []),
      { key: 'demo', label: '演示任务', children },
    ]} />}</Resource>;
}
