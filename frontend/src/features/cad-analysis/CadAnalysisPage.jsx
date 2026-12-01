import { Alert, App, Button, Collapse, Empty, Form, Input, Modal, Select, Space, Table, Tabs, Tag, Upload } from 'antd';
import { BorderOutlined, DatabaseOutlined, InboxOutlined } from '@ant-design/icons';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useBusiness } from '../shared/business';
import { recognitionFileName, recognitionFolderFiles } from '../../api/cad/recognitionFolderFiles';
import RecognitionFolderDetails, { display, formatTolerance } from './RecognitionFolderDetails';
import { recognitionOverview } from './recognitionOverview';
import './cad-analysis.css';

const AnalysisViewer = lazy(() => import('./AnalysisViewer'));
const ROOT = '/cad-analysis/jobs';
const jobEndpoint = (method, id, action) => `${method} ${ROOT}${id ? '/' + encodeURIComponent(id) : ''}${action ? '/' + action : ''}`;
const stages = { QUEUED: '排队', CONVERTING: 'CATPart 转 STEP', IMPORTING: '导入精确几何', RECOGNIZING: '识别加工特征',
  MESHING: '生成逐面网格', VALIDATING: '校验面映射', SUCCEEDED: '解析完成', FAILED: '解析失败' };
const types = { external_cylinder: '外圆', cylinder: '圆柱面待确认', plane: '平面', through_hole: '通孔', blind_hole: '盲孔',
  hole_candidate: '孔候选', groove: '槽', pocket: '型腔', chamfer: '倒角', fillet: '圆角', other: '其他' };
const statusNames = { pending: '待确认', confirmed: '已确认', rejected: '已驳回' };
const reviewColors = { pending: 'orange', confirmed: 'green', rejected: 'red' };
const geometryLabels = { plane: '平面', cylinder: '圆柱面', cone: '圆锥面', torus: '圆环面', sphere: '球面', bspline: '样条曲面' };
const parameterLabels = { areaMm2: '面积 mm²', normal: '法向', diameterMm: '直径 mm', axialSpanMm: '轴向范围 mm', axis: '轴线方向', centerMm: '中心 mm' };
const noRows = [];
const active = job => job && !['SUCCEEDED', 'FAILED'].includes(job.status);
const round = value => typeof value === 'number' ? Number(value.toFixed(4)) : value;
const showValue = value => Array.isArray(value) ? value.map(round).join(' / ') : round(value);
const formatCount = value => new Intl.NumberFormat('zh-CN').format(value);
const formatTime = value => value == null ? '—' : `${(value / 1000).toFixed(2)} s`;
const formatSize = value => value >= 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(2)} MB` : `${(value / 1024).toFixed(1)} KB`;
const featureName = feature => feature.parameters?.diameterMm == null
  ? types[feature.type] : `${types[feature.type]} Ø${round(feature.parameters.diameterMm)}`;
const stageDetails = {
  QUEUED: '接收文件并等待解析进程',
  CONVERTING: '通过 CATPart 转换器生成 STEP',
  IMPORTING: '由 OCCT 导入并校验闭合实体',
  RECOGNIZING: '识别加工特征并建立面组',
  MESHING: '生成逐面网格和 GLB 模型',
  VALIDATING: '校验几何面、特征引用及网格映射',
};
const groups = [
  ['回转体特征', ['external_cylinder', 'cylinder']],
  ['孔特征', ['through_hole', 'blind_hole', 'hole_candidate']],
  ['平面与槽', ['plane', 'groove', 'pocket']],
  ['其他特征', ['chamfer', 'fillet', 'other']],
];

function FeatureTree({ features, imported, unassigned, ignored, selected, related, picked, onFeature, onFace }) {
  const groupLabel = (label, count) => <span className="cad-analysis-group-label">{label}<span>{count}</span></span>;
  const items = groups.map(([label, kinds]) => {
    const rows = features.filter(item => kinds.includes(item.type));
    return { key: label, label: groupLabel(label, rows.length), children: rows.map(item =>
      <button key={item.id} type="button" className="cad-analysis-tree-row" aria-pressed={selected === item.id}
        data-related={related.some(match => match.id === item.id)} onClick={() => onFeature(item.id)}>
        {item.type === 'plane' ? <BorderOutlined /> : <DatabaseOutlined />}
        <span className="cad-analysis-tree-name" title={item.id}>{featureName(item)}</span>
        <Tag color={reviewColors[item.status]}>{statusNames[item.status]}</Tag>
      </button>) };
  }).filter(item => item.children.length);
  const importedGroups = [['catia', 'CATIA 设计特征', imported.catia], ['profile', '轴类主轮廓', imported.profile]]
    .filter(([, , rows]) => rows.length);
  const hasImported = importedGroups.length > 0;
  items.unshift(...importedGroups.map(([key, title, rows]) => ({
    key, label: groupLabel(title, rows.length),
    children: rows.map(row => <button key={row.id} type="button" className="cad-analysis-tree-row"
      aria-pressed={selected === row.id} onClick={() => onFeature(row.id)}>
      <DatabaseOutlined /><span className="cad-analysis-tree-name">{row.name}</span>
      {row.matches.length === 1 && <Tag color="blue">候选面</Tag>}
    </button>),
  })));
  const makeFaceRows = rows => rows.map(face =>
    <button key={face.id} type="button" className="cad-analysis-tree-row" aria-pressed={picked.includes(face.id)}
      onClick={event => onFace(face.id, event.ctrlKey || event.metaKey)}>{face.id}</button>);
  if (unassigned.length) items.push({ key: 'unassigned', label: groupLabel('未归属几何面', unassigned.length), children: makeFaceRows(unassigned) });
  if (ignored.length) items.push({ key: 'ignored', label: groupLabel('已忽略', ignored.length), children: makeFaceRows(ignored) });
  return <Collapse size="small" ghost defaultActiveKey={hasImported ? ['catia'] : items.map(item => item.key).filter(key => !['unassigned', 'ignored'].includes(key))} items={items} />;
}

function DetailGrid({ items }) {
  return <dl className="cad-analysis-properties">{items.map(({ key, label, children }) => <div key={key}>
    <dt>{label}</dt><dd>{children}</dd>
  </div>)}</dl>;
}

function DetailSection({ title, detail, children }) {
  return <section className="cad-analysis-detail-section">
    <h4>{title}{detail && <small>{detail}</small>}</h4>
    {children}
  </section>;
}

function ImportedDetails({ row, onFace }) {
  const { item, family, annotations, matches } = row;
  const fields = family === 'profile'
    ? [['半径 mm', item.radius_mm], ['轴向起点 mm', item.from_mm ?? item.axial_mm], ['轴向终点 mm', item.to_mm]]
    : Object.entries(item.dimensions_mm ?? {});
  return <>
    <h3>{row.name}</h3>
    <Space wrap><Tag color="purple">{family === 'catia' ? 'CATIA 导出' : 'CATIA 主轮廓'}</Tag>
      {item.kind === 'cylindrical_cut_surface' && <Tag color="orange">孔型待确认</Tag>}</Space>
    {fields.length > 0 && <DetailSection title="设计参数">
      <DetailGrid items={fields.map(([label, value]) => ({ key: label, label, children: display(value) }))} />
    </DetailSection>}
    <DetailSection title="制造标注" detail={`${annotations.length} 条`}>
      {annotations.length ? <ul className="cad-analysis-diagnostics">{annotations.map((annotation, index) =>
        <li key={annotation.id ?? index}>{display(annotation.text)}{annotation.value != null && ` · ${display(annotation.value)}`}
          {annotation.tolerance && ` · ${formatTolerance(annotation.tolerance)}`}
          {annotation.geometry_link && ` · ${display(annotation.geometry_link)}`}</li>)}</ul> : <p className="muted">暂无可归属到此项的标注。</p>}
    </DetailSection>
    <DetailSection title="三维面关联">
      {matches.length === 1 ? <>
        <p>候选圆柱与轮廓同轴、等径，且位于该轮廓段内。已高亮候选面，待核对。</p>
        <Space wrap size={4}>{matches[0].faceIds.map(id => <Button size="small" key={id} onClick={() => onFace(id)}>{id}</Button>)}</Space>
      </> : <p className="muted">{matches.length > 1 ? '找到多个候选面，待核对。' : '暂无可唯一定位的 OCCT 面。'}</p>}
    </DetailSection>
  </>;
}

function AnalysisDetails({ result, feature, importedRow, imported, folderData, picked, faces, related, onFeature, onFace, onReview, ignored, saving }) {
  const face = picked.length === 1 ? faces.find(item => item.id === picked[0]) : null;
  if (importedRow) return <ImportedDetails row={importedRow} onFace={onFace} />;
  if (feature) return <>
    <h3>{featureName(feature)}</h3>
    <Space wrap><Tag color={feature.source === 'manual' ? 'purple' : 'blue'}>{feature.source === 'manual' ? '人工录入' : 'OCCT 几何'}</Tag>
      <Tag color={reviewColors[feature.status]}>{statusNames[feature.status]}</Tag></Space>
    {Object.keys(feature.parameters).length > 0 && <DetailSection title="几何参数">
      <DetailGrid items={Object.entries(feature.parameters).map(([key, value]) => ({ key, label: parameterLabels[key] ?? key, children: showValue(value) }))} />
    </DetailSection>}
    <DetailSection title="制造要求">
      <DetailGrid items={[
        { key: 'tol', label: '公差', children: feature.requirements?.tolerance ?? '未标注' },
        { key: 'ra', label: '粗糙度', children: feature.requirements?.roughness ?? '未标注' },
      ]} />
      {feature.note && <p>{feature.note}</p>}
    </DetailSection>
    <DetailSection title="关联面组" detail={`${feature.faceIds.length} 个面`}>
      <Space wrap size={4}>{feature.faceIds.map(id => <Button key={id} size="small" onClick={() => onFace(id)}>{id}</Button>)}</Space>
    </DetailSection>
    <Space wrap className="cad-analysis-detail-actions">
      <Button size="small" type="primary" loading={saving} disabled={feature.status === 'confirmed'} onClick={() => onReview('confirm')}>确认特征</Button>
      <Button size="small" onClick={() => onReview('edit')}>修改</Button>
      <Button size="small" disabled={feature.status === 'rejected'} onClick={() => onReview('reject')}>驳回</Button>
    </Space>
  </>;
  if (picked.length) return <>
    <h3>{face ? (related.length === 1 ? featureName(related[0]) : geometryLabels[face.kind] ?? face.kind) : `已选 ${picked.length} 个面`}</h3>
    {face ? <>
      <Space wrap><Tag color={related.length ? 'blue' : 'orange'}>{related.length ? '已归属特征' : '未归属'}</Tag><Tag>可拾取</Tag></Space>
      <DetailSection title="faceId 与映射" detail="同产物版本">
        <DetailGrid items={[
          { key: 'id', label: 'faceId', children: <code>{face.id}</code> },
          { key: 'mesh', label: 'meshKey', children: <code>{face.meshKey}</code> },
          { key: 'kind', label: '曲面类型', children: geometryLabels[face.kind] ?? face.kind },
          { key: 'area', label: '面积', children: `${round(face.areaMm2)} mm²` },
          { key: 'range', label: '三角区间', children: `${face.triangleStart}–${face.triangleStart + face.triangleCount - 1}` },
          { key: 'triangles', label: '三角面', children: formatCount(face.triangleCount) },
        ]} />
        {face.pairedFaceId && <Button type="link" size="small" onClick={() => onFace(face.pairedFaceId)}>同一圆柱的另一面 · {face.pairedFaceId}</Button>}
      </DetailSection>
      {related.length === 1 && related[0].parameters?.diameterMm != null && <DetailSection title="几何参数">
        <DetailGrid items={[
          { key: 'radius', label: '半径', children: `${round(related[0].parameters.diameterMm / 2)} mm` },
          ...(related[0].parameters.axis ? [{ key: 'axis', label: '轴向', children: showValue(related[0].parameters.axis) }] : []),
        ]} />
      </DetailSection>}
    </> : <p>{picked.join('、')}</p>}
    <DetailSection title="所属特征" detail={related.length ? `${related.length} 项` : undefined}>
      {related.length ? <Space wrap size={4}>{related.map(item =>
        <Button key={item.id} size="small" type="dashed" onClick={() => onFeature(item.id)}>{item.id} {featureName(item)} →</Button>)}</Space>
        : <p className="muted">{ignored.find(item => face?.id === item.id)?.reason ?? '所选面未归属加工特征。'}</p>}
      {face && related.length === 1 && <div className="cad-analysis-note">
        <strong>面与特征的映射</strong><div>该面属于 {related[0].id}，此特征关联 {related[0].faceIds.length} 个面。</div>
      </div>}
    </DetailSection>
    {related.flatMap(item => imported.matchesByGeometry.get(item.id) ?? []).map(row =>
      <Button key={row.id} type="link" size="small" onClick={() => onFeature(row.id)}>查看 CATIA 轮廓候选 · {row.name}</Button>)}
    <Space wrap className="cad-analysis-detail-actions">
      <Button size="small" type="primary" onClick={() => onReview('add')}>用所选面新建特征</Button>
      {!related.length && <Button size="small" onClick={() => onReview('ignore')}>记录忽略</Button>}
    </Space>
  </>;
  return <><DetailGrid items={[
    ...(folderData ? [
      { key: 'part', label: 'CATIA 零件号', children: display(folderData.partNumber) },
      { key: 'material', label: '材料字段', children: display(folderData.requirements?.material?.name) },
      { key: 'sourceFeatures', label: 'CATIA 设计特征', children: imported.catia.length },
      { key: 'pmi', label: 'CATIA 制造标注', children: `${folderData.pmi.length} 条` },
    ] : []),
    { key: 'size', label: '包围盒 mm', children: showValue(result.sizeMm) },
    { key: 'volume', label: '体积 mm³', children: round(result.volumeMm3) },
    { key: 'mapping', label: '映射模式', children: '逐面网格' },
  ]} />
    {folderData && <DetailSection title="技术要求">
      {['heat_treatments', 'surface_treatments', 'technical_notes'].flatMap(key => folderData.requirements?.[key] ?? [])
        .filter(item => typeof item?.text === 'string').slice(0, 5).map((item, index) => <p key={index}>{item.text}</p>)}
    </DetailSection>}
  </>;
}

function ReviewDialog({ operation, feature, saving, onCancel, onSave }) {
  const [form] = Form.useForm();
  const edit = operation === 'edit';
  const typeNeeded = edit || operation === 'add';
  const labels = { add: '人工新建特征', edit: '修改特征', reject: '驳回特征', ignore: '忽略未归属面', snapshot: '确认并生成审核快照' };
  return <Modal open title={labels[operation]} onCancel={onCancel} confirmLoading={saving} onOk={() => form.submit()} okText="确认" cancelText="取消">
    <Form form={form} layout="vertical" initialValues={{ type: edit ? feature?.type : 'other',
      tolerance: feature?.requirements?.tolerance, roughness: feature?.requirements?.roughness }}
      onFinish={onSave}>
      {operation === 'snapshot' ? <p>保存当前的特征、面关联、审核状态及忽略记录。未标注的制造要求保留空值。</p> : <>
        {typeNeeded && <Form.Item name="type" label="特征类型" rules={[{ required: true }]}>
          <Select options={Object.entries(types).map(([value, label]) => ({ value, label }))} />
        </Form.Item>}
        {edit && <><Form.Item name="tolerance" label="公差"><Input maxLength={120} /></Form.Item>
          <Form.Item name="roughness" label="粗糙度"><Input maxLength={120} /></Form.Item></>}
        <Form.Item name="note" label={typeNeeded ? '补录或修改依据' : '原因'} rules={[{ required: operation !== 'add', whitespace: true }]}>
          <Input.TextArea rows={3} maxLength={400} />
        </Form.Item>
      </>}
    </Form>
  </Modal>;
}

export default function CadAnalysisPage() {
  const { api, user } = useBusiness();
  return <CadAnalysisWorkspace key={user.person.id} api={api} />;
}

function CadAnalysisWorkspace({ api }) {
  const { message } = App.useApp();
  const [config, setConfig] = useState(null);
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [upload, setUpload] = useState(false);
  const [dialog, setDialog] = useState('');
  const [selected, setSelected] = useState(null);
  const [picked, setPicked] = useState([]);
  const [expandPairedFace, setExpandPairedFace] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const folderInput = useRef(null);
  const jobId = job?.jobId;
  const isActive = active(job);

  useEffect(() => {
    const controller = new window.AbortController();
    const options = { signal: controller.signal };
    Promise.all([api(jobEndpoint('GET'), options), api(jobEndpoint('GET', 'current'), options)])
      .then(([capabilities, current]) => {
        if (controller.signal.aborted) return;
        setConfig(capabilities);
        setJob(current);
        setError('');
        setSelected(null);
        setPicked([]);
      }).catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [api, refresh]);

  useEffect(() => {
    if (!jobId || !isActive) return;
    const controller = new window.AbortController();
    let timer;
    async function tick() {
      try {
        const next = await api(jobEndpoint('GET', jobId), { signal: controller.signal });
        if (controller.signal.aborted) return;
        setJob(next);
        if (active(next)) timer = window.setTimeout(tick, 750);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure.message);
      }
    }
    tick();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [api, jobId, isActive]);

  const result = job?.result;
  const folderData = job?.recognitionFolder;
  const imported = useMemo(() => recognitionOverview(folderData, result?.features), [folderData, result?.features]);
  const importedRow = imported.catia.find(item => item.id === selected) ?? imported.profile.find(item => item.id === selected);
  const features = job?.review?.features ?? result?.features ?? noRows;
  const ignored = job?.review?.ignored ?? noRows;
  const faces = result?.geometry ?? noRows;
  const feature = features.find(item => item.id === selected);
  const mate = expandPairedFace && picked.length === 1 ? faces.find(face => face.id === picked[0])?.pairedFaceId : null;
  const related = features.filter(item => picked.some(id => item.faceIds.includes(id)));
  const highlightedFeature = feature ?? (expandPairedFace && picked.length === 1 && related.length === 1 ? related[0] : null);
  const highlightedGroup = importedRow?.matches.length === 1 ? importedRow.matches[0].faceIds :
    highlightedFeature?.faceIds ?? (mate ? [mate] : noRows);
  const unassigned = faces.filter(face => !features.some(item => item.faceIds.includes(face.id)) && !ignored.some(item => item.id === face.id));
  const pendingCount = features.filter(item => item.status === 'pending').length;
  const mappedCount = faces.filter(face => face.meshKey && face.triangleCount > 0).length;
  const diagnostics = [...new Set([job?.error?.message, ...(result?.warnings ?? [])].filter(Boolean))]
    .filter(note => !folderData?.pmi.length || note !== '公差、粗糙度和 PMI 当前未提取。');
  const exportDiagnostics = [...new Set(folderData?.diagnostics ?? [])];
  const json = result ? JSON.stringify({
    jobId, unit: result.unit, features, unassigned: unassigned.map(face => face.id), ignored,
    ...(folderData && { catia: {
      partNumber: folderData.partNumber, features: folderData.features, profile: folderData.profile,
      pmi: folderData.pmi, requirements: folderData.requirements,
      profileFaceCandidates: imported.profile.filter(row => row.matches.length === 1).map(row => ({
        segment: row.item, faceIds: row.matches[0].faceIds, status: 'candidate',
      })),
    } }),
  }, null, 2) : '';
  const clear = () => { setPicked([]); setSelected(null); };
  function pick(id, multi) {
    setSelected(null);
    setExpandPairedFace(Boolean(id && !multi));
    setPicked(previous => !id ? [] : !multi ? [id] : previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]);
  }
  function selectFeature(id) { setPicked([]); setSelected(id); }

  async function start(body) {
    if (busy || isActive) return;
    setBusy(true);
    setError('');
    try {
      const next = await api(jobEndpoint('POST', body ? null : jobId, body ? null : 'retry'), { data: body });
      clear();
      setJob(next);
      setUpload(false);
    } catch (failure) {
      message.error(failure.message);
    } finally {
      setBusy(false);
    }
  }
  function uploadFile(file) {
    const body = new window.FormData();
    body.append('file', file);
    void start(body);
    return Upload.LIST_IGNORE;
  }
  function uploadFolder(event) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (!files.length) return;
    const folderName = files[0].webkitRelativePath.split('/')[0];
    if (!folderName || !files[0].webkitRelativePath.includes('/')) {
      message.error('请使用「选择识别文件夹」选择一个目录。');
      return;
    }
    const body = new window.FormData();
    body.append('folderName', folderName);
    const included = new Set();
    for (const file of files) {
      if (file.webkitRelativePath !== `${folderName}/${file.name}`) continue;
      const name = recognitionFileName(file.name);
      if (!name) continue;
      included.add(name);
      body.append('folderFiles', file, name);
    }
    const missing = recognitionFolderFiles.filter(name => !included.has(name));
    if (missing.length) {
      message.error(`所选目录的顶层缺少：${missing.join('、')}。请选择零件对应的解包目录。`);
      return;
    }
    void start(body);
  }
  function exportJson() {
    const url = window.URL.createObjectURL(new window.Blob([json], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'features.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  }
  async function saveReview(operation, values = {}) {
    if (!jobId || saving) return;
    setSaving(true);
    try {
      const review = await api(jobEndpoint('POST', jobId, operation === 'snapshot' ? 'snapshot' : 'review'), {
        data: { operation, featureId: feature?.id, faceIds: picked, expectedRevision: job.review?.revision ?? 0, ...values },
      });
      setJob(previous => previous?.jobId === jobId ? { ...previous, review } : previous);
      setDialog('');
      message.success(operation === 'snapshot' ? '已生成审核快照' : '审核已保存');
    } catch (failure) {
      message.error(failure.message);
    } finally { setSaving(false); }
  }

  const mapColumns = [
    { title: '面号', dataIndex: 'id', render: id => <Button size="small" type="link" onClick={() => pick(id)}>{id}</Button> },
    { title: '曲面类型', dataIndex: 'kind', render: kind => geometryLabels[kind] ?? kind },
    { title: '面积 mm²', dataIndex: 'areaMm2', render: round },
    { title: '网格键', dataIndex: 'meshKey' },
    { title: '三角区间', render: (_, row) => `${row.triangleStart}–${row.triangleStart + row.triangleCount - 1}` },
    { title: '所属特征', render: (_, row) => features.filter(feature => feature.faceIds.includes(row.id)).map(feature =>
      <Button key={feature.id} size="small" type="link" onClick={() => selectFeature(feature.id)}>{feature.id}</Button>) },
  ];

  return <div className="cad-analysis">
    <header className="cad-analysis-heading">
      <div><h2>三维模型解析</h2><p>上传 CATPart、STEP 或 CATIA 识别文件夹，核对加工特征和制造要求。</p></div>
      <Space wrap>
        <Button disabled={!config || isActive} onClick={() => setUpload(true)}>上传模型</Button>
        <Button disabled={!jobId || isActive || saving} loading={busy && !upload} onClick={() => start()}>重新解析</Button>
        <Button disabled={!result} onClick={exportJson}>导出 features.json</Button>
        <Button type="primary" disabled={!result} onClick={() => setDialog('snapshot')}>生成审核快照</Button>
      </Space>
    </header>
    {error && <Alert showIcon type="error" message={error} action={<Button size="small" onClick={() => setRefresh(value => value + 1)}>重试</Button>} />}
    {job && <section className="cad-analysis-meta" aria-label="解析作业">
      <DetailGrid items={[
        { key: 'source', label: '源文件', children: job.fileName },
        { key: 'input', label: '输入类型', children: job.inputKind === 'CATIA_FOLDER' ? 'CATIA 识别文件夹' : job.inputKind === 'CATPART' ? 'CATPart' : 'STEP' },
        { key: 'size', label: '大小 / 单位', children: `${formatSize(job.fileSize)}${result ? ' · ' + result.unit : ''}` },
        { key: 'job', label: '解析作业', children: <code title={jobId}>{jobId.slice(0, 8)}</code> },
        { key: 'status', label: '状态', children: <Tag color={result ? 'success' : job.status === 'FAILED' ? 'error' : 'processing'}>
          {job.review?.snapshot ? '已生成快照' : stages[job.status]}</Tag> },
        ...(result ? [
          { key: 'version', label: '产物版本', children: jobId.slice(0, 8) },
          { key: 'engine', label: '引擎链路', children: job.inputKind === 'CATPART' ? `CATPart → STEP → ${result.engine}` : `STEP → ${result.engine}` },
          { key: 'time', label: '耗时', children: formatTime(job.elapsedMs) },
        ] : []),
      ]} />
    </section>}
    {job?.error && <Alert showIcon type="error" message={job.error.message} />}
    {isActive && <Alert showIcon type="info" message={`正在处理 · ${stages[job.status]}`} />}
    {result && folderData && <div className="cad-analysis-folder-summary" aria-label="CATIA 数据概览">
      <Tag color="purple">CATIA 数据已导入</Tag><strong>{display(folderData.partNumber)}</strong>
      <span>设计特征 {imported.catia.length} · 主轮廓 {imported.profile.length} 段 · PMI {folderData.pmi.length} 条</span>
    </div>}
    {result ? <div className="cad-analysis-grid">
      <aside className="cad-analysis-panel cad-analysis-tree">
        <header><h2>特征树</h2><span>{folderData ? `CATIA ${imported.catia.length} 项` : `${features.length} 项特征`}</span></header>
        <div className="cad-analysis-tree-body">
          <FeatureTree key={jobId} features={features} imported={imported} unassigned={unassigned} ignored={faces.filter(face => ignored.some(item => item.id === face.id))}
            selected={selected} related={related} picked={picked} onFeature={selectFeature} onFace={pick} />
        </div>
        <footer><div>{folderData && 'OCCT '}<b>{features.length}</b> 项特征 · <b>{faces.length}</b> 个几何面</div>
          <div>待确认 {pendingCount} · 未归属 {unassigned.length} · 映射 {mappedCount}/{faces.length}</div></footer>
      </aside>
      <section className="cad-analysis-panel cad-analysis-model">
        <header><div><h2>三维查看器</h2><span>model.glb · 逐面网格 · {mappedCount}/{faces.length} 面已映射</span></div>
          <span>面 {formatCount(faces.length)} · 三角面 {formatCount(result.triangleCount)}</span></header>
        <Suspense fallback={<p role="status">正在加载 Three.js</p>}>
          <AnalysisViewer key={jobId} api={api} endpoint={jobEndpoint('GET', jobId, 'model')} faces={faces}
            picked={picked} featureFaces={highlightedGroup} onPick={pick} onClear={clear}
            selectionLabel={importedRow ? importedRow.name : highlightedFeature ? `${highlightedFeature.id} ${featureName(highlightedFeature)}` : undefined} />
        </Suspense>
      </section>
      <aside className="cad-analysis-panel cad-analysis-details">
        <header><h2>{importedRow ? 'CATIA 属性' : feature ? '特征属性' : picked.length ? '几何面详情' : '模型属性'}</h2>
          {(feature || picked.length === 1) && <span>{feature?.id || picked[0]}</span>}</header>
        <div><AnalysisDetails result={result} feature={feature} importedRow={importedRow} imported={imported} folderData={folderData} picked={picked} related={related} faces={faces} ignored={ignored}
          saving={saving} onFeature={selectFeature} onFace={pick} onReview={operation => operation === 'confirm' ? saveReview(operation) : setDialog(operation)} /></div>
      </aside>
    </div> : !job && config && <section className="cad-analysis-panel cad-analysis-empty"><Empty description="上传模型后查看三维几何与加工特征" /></section>}
    {job && <section className="cad-analysis-panel cad-analysis-bottom">
      <Tabs items={[
        { key: 'pipeline', label: '解析流水线', children: <ol className="cad-analysis-stages">{job.stages.map((item, index) =>
          <li key={item.name} data-status={item.elapsedMs == null ? 'running' : job.status === 'FAILED' && index === job.stages.length - 1 ? 'failed' : 'done'}>
            <strong>{stages[item.name]}</strong><span>{stageDetails[item.name]}</span><time>{item.elapsedMs == null ? '处理中' : formatTime(item.elapsedMs)}</time>
          </li>)}</ol> },
        { key: 'mapping', label: `面映射表 · ${faces.length}`, children: <Table rowKey="id" size="small" dataSource={faces} columns={mapColumns} pagination={{ pageSize: 10 }} scroll={{ x: 650 }} /> },
        { key: 'diagnostics', label: `解析诊断 · ${diagnostics.length}`, children:
          diagnostics.length ? <ul className="cad-analysis-diagnostics">{diagnostics.map(note => <li key={note}>{note}</li>)}</ul> : <p>本次解析未报告问题。</p> },
        ...(folderData ? [{ key: 'catia-diagnostics', label: `CATIA 导出记录 · ${exportDiagnostics.length}`, children:
          <><p>这些记录来自生成文件夹时的 CATIA 导出。</p><ul className="cad-analysis-diagnostics">{exportDiagnostics.map(note => <li key={note}>{note}</li>)}</ul></> }] : []),
        ...(folderData ? [{ key: 'catia', label: 'CATIA 辅助数据', children: <RecognitionFolderDetails data={folderData} /> }] : []),
        { key: 'json', label: 'features.json', children: <pre className="cad-analysis-json">{json || '解析完成后生成'}</pre> },
      ]} />
      {job.review?.snapshot && <p className="muted">已保存快照 {job.review.snapshot.id}</p>}
    </section>}
    <Modal title="上传 CAD 模型" open={upload} footer={null} onCancel={() => setUpload(false)} destroyOnHidden>
      <Upload.Dragger accept=".CATPart,.stp,.step" multiple={false} showUploadList={false} disabled={busy}
        beforeUpload={uploadFile}>
        <p className="ant-upload-drag-icon"><InboxOutlined /></p>
        <p>{busy ? '正在上传文件' : '点击或拖入 CATPart / STEP 文件'}</p>
        <p className="muted">单零件 · 单闭合实体 · 最大 24 MB</p>
        {config && !config.catpartEnabled && <p className="muted">当前可直接解析 STEP。CATPart 需要服务端配置转换器。</p>}
      </Upload.Dragger>
      <div className="cad-analysis-folder-upload">
        <input ref={folderInput} type="file" webkitdirectory="" multiple hidden onChange={uploadFolder} />
        <Button disabled={busy} onClick={() => folderInput.current?.click()}>选择识别文件夹</Button>
        <span>包含 viewable.derived.stp、JSON 和校验清单的完整目录 · 总计不超过 24 MB</span>
      </div>
    </Modal>
    {dialog && <ReviewDialog key={dialog} operation={dialog} feature={feature} saving={saving} onCancel={() => setDialog('')}
      onSave={values => saveReview(dialog, values)} />}
  </div>;
}
