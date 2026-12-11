import { Alert, App, Button, Collapse, Empty, Form, Input, Modal, Progress, Segmented, Select, Space, Table, Tabs, Tag, Upload } from 'antd';
import { BorderOutlined, DatabaseOutlined, FullscreenExitOutlined, FullscreenOutlined, InboxOutlined } from '@ant-design/icons';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useHref, useLinkClickHandler, useNavigate, useSearchParams } from 'react-router-dom';
import { useBusiness } from '../shared/business';
import { endpoints } from '../../api/endpoints';
import { localDataMode } from '../../api/business';
import { issueText } from '../../api/issueText';
import { CAD_FEATURE_CONFIRM_ALL, canSaveCadResult } from '../../api/permissions';
import { recognitionFileName, recognitionFolderFiles } from '../../api/cad/recognitionFolderFiles';
import RecognitionFolderDetails, { display, formatTolerance } from './RecognitionFolderDetails';
import CatiaAnnotations, { CatiaPmiTable } from './CatiaAnnotations';
import StepPmiDetails, { valueLabel as stepPmiValue } from './StepPmiDetails';
import { catiaPmiValue, exactStepPmiFaceIds, graphicPmiValues, groupStepPmi, hasStepPmiValue, linkedStepPmi, stepPmiKind, stepPmiWithinSelection } from './stepPmiSummary';
import { recognitionOverview } from './recognitionOverview';
import { scopedFeatureFusion } from '../../api/cad/cadFeatureFusion';
import FeatureFusionReview from './FeatureFusionReview';
import { activeCadFeatures, isManufacturingFeature, isPartFeature, isUsedGeometry, jobFeatureDefinitions,
  manufacturingTreeGroups, recognitionStateOf } from '../../api/cad/manufacturingFeatures';
import { featureDefinitions, featureSchema } from '../../api/cad/featureDefinitions';
import { GenerationPlan, ManufacturingTable, RoleBindingDialog, RoundTransitionsTable } from './ManufacturingReview';
import CadAssistantPanel from './CadAssistantPanel';
import CadFeatureAssistant from './CadFeatureAssistant';
import { manualRequirement, manufacturingRequirements } from '../../api/cad/cadRequirements';
import { FeatureRequirementList, RequirementEditor, RequirementTable } from './RequirementReview';
import { needsGraphicRecognition } from '../../api/cad/manufacturingValues';
import './cad-analysis.css';

const AnalysisViewer = lazy(() => import('./AnalysisViewer'));
const ROOT = '/cad-analysis/jobs';
const jobEndpoint = (method, id, action) => `${method} ${ROOT}${id ? '/' + encodeURIComponent(id) : ''}${action ? '/' + action : ''}`;
const stages = { PENDING_ANALYSIS: '待解析', QUEUED: '排队', CONVERTING: 'CATIA 原生解析', CAPTURING_NATIVE_GEOMETRY: '采集 CATIA 几何',
  IMPORTING: '导入精确几何', EXTRACTING_GEOMETRY: '提取几何与拓扑', GEOMETRY_CONTEXT: '登记规范几何', FUSING: '校验融合证据', RECOGNIZING: '识别加工特征',
  MESHING: '生成逐面网格', VALIDATING: '校验面映射', RECOGNIZING_PMI: '识别 PMI 标注', SHADOW_RECOGNITION: '加工特征影子识别',
  SUCCEEDED: '解析完成', FAILED: '解析失败' };
const types = { external_cylinder: '外圆', cylinder: '圆柱面待确认', plane: '平面', through_hole: '通孔', blind_hole: '盲孔',
  hole_candidate: '孔候选', groove: '槽', pocket: '型腔', chamfer: '倒角', fillet: '圆角', other: '其他',
  ...Object.fromEntries(featureDefinitions.map(schema => [schema.type, schema.name])) };
const statusNames = { pending: '待确认', confirmed: '已确认', rejected: '已驳回' };
const reviewColors = { pending: 'orange', confirmed: 'green', rejected: 'red' };
const geometryLabels = { plane: '平面', cylinder: '圆柱面', cone: '圆锥面', torus: '圆环面', sphere: '球面', bspline: '样条曲面' };
const parameterLabels = { areaMm2: '面积 mm²', normal: '法向', diameterMm: '直径 mm', axialSpanMm: '轴向范围 mm',
  axis: '轴线方向', centerMm: '中心 mm', angleDeg: '与轴线夹角 °', radialWidthMm: '径向宽度 mm', radiusMm: '半径 mm',
  widthMm: '槽宽 mm', bottomLengthMm: '槽底长度 mm', bottomDiameterMm: '槽底直径 mm', leftDepthMm: '左槽深 mm', rightDepthMm: '右槽深 mm',
  startMm: '轴向起点 mm', endMm: '轴向终点 mm', stationMm: '轴向位置 mm', axisAngleDeg: '孔轴与主轴夹角 °' };
const noRows = [];
const defaultRoleColor = '#7c3aed';
const featureSources = { assistant: '解析助手添加', manual: '人工录入', pmi: 'STEP PMI', geometry: 'OCCT 几何' };
const active = job => job && !['PENDING_ANALYSIS', 'SUCCEEDED', 'FAILED'].includes(job.status);
const round = value => typeof value === 'number' ? Number(value.toFixed(4)) : value;
const showValue = value => Array.isArray(value) ? value.map(round).join(' / ') : round(value);
function showOutputValue(key, value) {
  if (key === 'axialProfile' && Array.isArray(value)) {
    return value.map(({ startMm, endMm, diameterMm }) =>
      `Ø${round(diameterMm)} mm（${round(startMm)}–${round(endMm)} mm）`).join(' → ');
  }
  if (key === 'termination') return ({ through: '通孔', blind: '盲孔' })[value] ?? showValue(value);
  if (key === 'surfaceKind' || key === 'floorKind') return geometryLabels[value] ?? showValue(value);
  if (key === 'form') return ({ parallel: '圆柱', tapered: '圆锥' })[value] ?? showValue(value);
  if (key === 'handedness') return ({ left: '左旋', right: '右旋' })[value] ?? showValue(value);
  if (key === 'endTypes' && Array.isArray(value)) {
    const labels = { flat: '方端', round: '圆端', open: '开口' };
    return value.map(end => labels[end] ?? end).join(' / ');
  }
  return showValue(value);
}
const formatCount = value => new Intl.NumberFormat('zh-CN').format(value);
const formatTime = value => value == null ? '—' : `${(value / 1000).toFixed(2)} s`;
const formatSize = value => value >= 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(2)} MB` : `${(value / 1024).toFixed(1)} KB`;
const featureName = feature => {
  if (feature.customDefinition) return feature.name;
  if (isPartFeature(feature) && feature.type === 'groove') return '凹槽';
  const name = feature.definition?.name ?? types[feature.type];
  if (feature.parameters?.widthMm != null && feature.type === 'ring_groove') return `${name} · ${round(feature.parameters.widthMm)} mm`;
  return feature.parameters?.diameterMm == null ? name : `${name} Ø${round(feature.parameters.diameterMm)}`;
};
const featureFocus = (feature, shaftAxis) => feature?.faceIds?.length ? {
  faceIds: feature.faceIds,
  type: feature.type,
  normal: feature.parameters?.normal,
  axis: feature.parameters?.axis ?? (feature.type === 'ring_groove' ? shaftAxis : undefined),
} : null;
const stageDetails = {
  QUEUED: '接收文件并等待解析进程',
  CONVERTING: '由 CATIA 原生服务读取 PMI/设计数据并导出 STEP',
  CAPTURING_NATIVE_GEOMETRY: '从同一原件的工作副本采集面和边',
  IMPORTING: '由 OCCT 导入并校验闭合实体',
  EXTRACTING_GEOMETRY: '提取面、边与邻接关系',
  GEOMETRY_CONTEXT: '在同一 STEP 快照上登记规范面身份',
  FUSING: '校验 CATIA 和 OCCT 产物并生成识别提示',
  RECOGNIZING: '识别加工特征并建立面组',
  MESHING: '生成逐面网格和 GLB 模型',
  VALIDATING: '校验几何面、特征引用及网格映射',
  RECOGNIZING_PMI: '提取文字证据并校验待核候选',
  SHADOW_RECOGNITION: '比较外部识别候选及规范几何',
};
const groups = [
  ['回转体特征', ['external_cylinder', 'cylinder']],
  ['孔特征', ['through_hole', 'blind_hole', 'hole_candidate']],
  ['平面与槽', ['plane', 'groove', 'pocket']],
  ['其他特征', ['chamfer', 'fillet', 'other']],
];

const geometryUsage = (faceIds, usedFaces) => isUsedGeometry(faceIds, usedFaces) ? 'used' : 'unused';
const usageLabels = { used: '已使用', unused: '未使用' };

function FeatureTree({ features, mode, imported, stepProfile, unassigned, ignored, selected, related, picked, usedFaces, treeTarget, onFeature, onFace, onPlan }) {
  const tree = useRef(null);
  const [expansion, setExpansion] = useState({ keys: null, target: null });
  const groupLabel = (label, count) => <span className="cad-analysis-group-label">{label}<span>{count}</span></span>;
  const isGeometry = mode === 'geometry';
  const targetId = isGeometry && picked.includes(treeTarget?.id) ? treeTarget.id : null;
  const containsTarget = feature => Boolean(targetId && feature.faceIds.includes(targetId));
  const targetGroups = [];
  const geometryName = (name, geometry, title) => {
    const usage = isGeometry && geometry ? geometryUsage(geometry.faceIds, usedFaces) : undefined;
    return <span className="cad-analysis-tree-name" data-geometry-usage={usage}
      title={usage ? [title, usageLabels[usage]].filter(Boolean).join(' · ') : title}>
      {name}{usage && <span className="cad-analysis-visually-hidden"> · {usageLabels[usage]}</span>}
    </span>;
  };
  const treeGroups = isGeometry ? groups.map(([label, kinds]) => [kinds[0], label, features.filter(row => kinds.includes(row.type))])
    : manufacturingTreeGroups(features);
  const items = treeGroups.map(([key, label, rows]) => {
    if (rows.some(containsTarget)) targetGroups.push(key);
    return { key, label: groupLabel(label, rows.length), children: rows.map(item =>
      <button key={item.id} type="button" className="cad-analysis-tree-row" aria-pressed={selected === item.id}
        data-tree-target={containsTarget(item) || undefined}
        data-related={related.some(match => match.id === item.id)} onClick={() => onFeature(item.id)}>
        {item.type === 'plane' ? <BorderOutlined /> : <DatabaseOutlined />}
        {isGeometry ? geometryName(featureName(item), item, item.id) : <span className="cad-analysis-tree-name" title={item.id}>
          {featureName(item)}<small>{item.id}{item.definition && ` · ${item.definition.code}`}</small>
        </span>}
        {item.source === 'assistant' && <Tag color="purple">{item.customDefinition ? '助手自定义' : '解析助手添加'}</Tag>}
        <Tag color={reviewColors[item.status]}>{statusNames[item.status]}</Tag>
      </button>) };
  }).filter(item => item.children.length);
  const importedGroups = [['catia', 'CATIA 设计特征', imported.catia], ['profile', 'CATIA 轴类主轮廓', imported.profile],
    ['stepProfile', 'STEP 轴类主轮廓', stepProfile]]
    .filter(([, , rows]) => rows.length);
  if (isGeometry) {
    items.unshift(...importedGroups.map(([key, title, rows]) => ({
      key, label: groupLabel(title, rows.length),
      children: rows.map(row => <button key={row.id} type="button" className="cad-analysis-tree-row"
        aria-pressed={selected === row.id} onClick={() => onFeature(row.id)}>
        <DatabaseOutlined />{geometryName(row.name, row.matches.length === 1 ? row.matches[0] : null)}
        {row.matches.length === 1 && <Tag color="blue">{row.family === 'stepProfile' ? `${row.item.faceIds.length} 个面` : '候选面'}</Tag>}
      </button>),
    })));
    const makeFaceRows = rows => rows.map(face =>
      <button key={face.id} type="button" className="cad-analysis-tree-row" aria-pressed={picked.includes(face.id)}
        data-tree-target={face.id === targetId || undefined}
        onClick={event => onFace(face.id, event.ctrlKey || event.metaKey)}>{face.id}</button>);
    if (targetId && !targetGroups.length) {
      if (unassigned.some(face => face.id === targetId)) targetGroups.push('unassigned');
      else if (ignored.some(face => face.id === targetId)) targetGroups.push('ignored');
      else {
        targetGroups.push('picked-face');
        items.push({ key: 'picked-face', label: groupLabel('当前选中面', 1), children: makeFaceRows([{ id: targetId }]) });
      }
    }
    if (unassigned.length) items.push({ key: 'unassigned', label: groupLabel('未归属几何面', unassigned.length), children: makeFaceRows(unassigned) });
    if (ignored.length) items.push({ key: 'ignored', label: groupLabel('已忽略', ignored.length), children: makeFaceRows(ignored) });
  }

  const defaultKeys = importedGroups.length ? [importedGroups[0][0]]
    : items.map(item => item.key).filter(key => !['unassigned', 'ignored', 'picked-face'].includes(key));
  const expandedKeys = expansion.keys ?? defaultKeys;
  const activeKeys = expansion.target === treeTarget ? expandedKeys : [...new Set([...expandedKeys, ...targetGroups])];

  useEffect(() => {
    if (!targetId) return;
    const row = tree.current?.querySelector('[data-tree-target="true"]');
    const viewport = tree.current?.parentElement;
    if (!row || !viewport) return;
    const reveal = () => {
      const item = row.getBoundingClientRect();
      const bounds = viewport.getBoundingClientRect();
      if (item.top < bounds.top) viewport.scrollTop += item.top - bounds.top;
      else if (item.bottom > bounds.bottom) viewport.scrollTop += item.bottom - bounds.bottom;
    };
    const frame = window.requestAnimationFrame(reveal);
    const panel = row.closest('.ant-collapse-content');
    panel?.addEventListener('transitionend', reveal, { once: true });
    return () => {
      window.cancelAnimationFrame(frame);
      panel?.removeEventListener('transitionend', reveal);
    };
  }, [targetId, treeTarget]);

  if (!isGeometry) {
    return items.length ? <Collapse size="small" ghost defaultActiveKey={['part', ...items.filter(item => item.key !== 'part').map(item => item.key)]} items={items} /> :
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无加工特征"><Button size="small" onClick={onPlan}>生成预览</Button></Empty>;
  }
  return <div ref={tree}><Collapse size="small" ghost activeKey={activeKeys}
    onChange={keys => setExpansion({ keys, target: treeTarget })} items={items} /></div>;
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

function RelatedFeatureGroups({ related, ignoredReason, onFeature }) {
  const groups = [
    { title: '几何特征', items: related.filter(item => !isManufacturingFeature(item)) },
    { title: '加工特征', items: related.filter(isManufacturingFeature) },
  ];
  return <div className="cad-analysis-related-groups">
    {groups.map(({ title, items }) => <div key={title}>
      <h5>{title}<small>{items.length} 项</small></h5>
      {items.length ? <Space wrap size={4}>{items.map(item =>
        <Button key={item.id} size="small" type="dashed" onClick={() => onFeature(item.id)}>{item.id} {featureName(item)} →</Button>)}</Space>
        : <p className="muted">暂无关联{title}</p>}
    </div>)}
    {ignoredReason && <p className="muted">{ignoredReason}</p>}
  </div>;
}

function ImportedDetails({ row, onFace }) {
  const { item, family, annotations, matches } = row;
  if (family === 'stepProfile') return <>
    <h3>{row.name}</h3>
    <Tag color="blue">OCCT 几何测量</Tag>
    <DetailSection title="轮廓尺寸">
      <DetailGrid items={[
        ['半径 mm', item.radius_mm], ['轴向起点 mm', item.from_mm], ['轴向终点 mm', item.to_mm],
        ['起点半径 mm', item.start_radius_mm], ['终点半径 mm', item.end_radius_mm],
        ['圆弧中心轴向位置 mm', item.center_axial_mm], ['圆弧中心径向位置 mm', item.center_radius_mm],
      ].filter(([, value]) => value != null).map(([label, value]) => ({ key: label, label, children: showValue(value) }))} />
    </DetailSection>
    <DetailSection title="关联面组" detail={`${item.faceIds.length} 个面`}>
      <Space wrap size={4}>{item.faceIds.map(id => <Button key={id} size="small" onClick={() => onFace(id)}>{id}</Button>)}</Space>
    </DetailSection>
  </>;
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

function PmiRequirements({ pmi, rows, manual, faceIds, catiaAnnotations, audits = [], reparsing, onInspect, onInspectCatia, onShowGraphics }) {
  const scoped = Boolean(faceIds);
  const auditById = new Map(audits.map(row => [row.id, row]));
  const candidatesById = new Map(rows.map(row => [row.annotationId, graphicPmiValues(auditById.get(row.annotationId))]));
  const groups = groupStepPmi(rows, row => {
    const kind = stepPmiKind(row);
    const audit = auditById.get(row.annotationId);
    const candidates = candidatesById.get(row.annotationId);
    if (kind === 'other' && candidates.length) return candidates[0].kind;
    const hasFit = audit?.normalizedValue?.fitDesignation
      || candidates.some(candidate => candidate.kind === 'tolerance');
    return kind === 'dimension' && hasFit ? 'tolerance' : kind;
  });
  const names = new Map();
  if (catiaAnnotations?.length) {
    for (const row of pmi?.annotations ?? []) {
      const name = row.presentation?.name ?? row.semanticName;
      if (name) names.set(name, (names.get(name) ?? 0) + 1);
    }
  }
  const empty = scoped && pmi?.annotations.length ? '当前选择未关联'
    : catiaAnnotations?.length ? 'STEP 侧无标注，见下方 CATIA 原生标注' : '未读取到';
  const kinds = [['tolerance', '公差'], ['roughness', '粗糙度'], ['dimension', '尺寸'], ['datum', '基准']];
  const fromEdge = scoped && rows.some(row => row.references.some(ref => ref.geometryType === 'edge'
    && ref.mappingStatus === 'exact' && ref.faceIds.some(id => faceIds.includes(id))));
  const crossFace = scoped && rows.some(row => exactStepPmiFaceIds(row).some(id => !faceIds.includes(id)));
  return <DetailSection title={scoped ? '制造要求与关联标注' : '制造要求'}
    detail={[rows.length ? `${rows.length} 条 STEP PMI` : null, catiaAnnotations?.length ? `${catiaAnnotations.length} 条 CATIA 标注` : null]
      .filter(Boolean).join(' · ') || undefined}>
    {reparsing && <p className="muted" role="status">正在重新解析，当前显示的是上一版标注。</p>}
    <DetailGrid items={kinds.flatMap(([key, label]) => {
      const annotations = groups[key];
      const reviewedManual = audits.filter(row => row.source === 'manual' && row.kind === key && row.status === 'confirmed');
      if (scoped && !annotations.length && !reviewedManual.length && key !== 'tolerance' && key !== 'roughness') return [];
      const values = annotations.flatMap(row => {
        const checked = auditById.get(row.annotationId);
        if (checked?.status === 'confirmed') return [{ id: row.annotationId, text: checked.value, source: '已核对' }];
        if (hasStepPmiValue(row)) return [{ id: row.annotationId, text: stepPmiValue(row) }];
        const text = names.get(row.presentation?.name ?? row.semanticName) === 1 ? catiaPmiValue(row, key, catiaAnnotations) : null;
        return text ? [{ id: row.annotationId, text, source: 'CATIA' }] : [];
      });
      const candidates = annotations.flatMap(row => candidatesById.get(row.annotationId));
      const displayedIds = new Set(values.map(value => value.id));
      const unread = annotations.filter(row => !displayedIds.has(row.annotationId) && !candidatesById.get(row.annotationId).length).length;
      const displayable = annotations.filter(row => row.presentation?.polylines?.length);
      const unavailableGraphics = annotations.filter(row => row.parseStatus === 'graphic_only' && !row.presentation?.polylines?.length);
      return [{ key, label, children: <div className="cad-pmi-requirement">
        {reviewedManual.map(row => <span key={row.id}>{row.value} <Tag color="green">已核对</Tag></span>)}
        {!reviewedManual.length && manual?.[key] && <span>{manual[key]} <Tag>人工录入</Tag></span>}
        {values.slice(0, scoped ? values.length : 2).map(value => <span key={value.id}>
          {value.text}{value.source && <small className="muted"> · {value.source}</small>}
        </span>)}
        {candidates.slice(0, scoped ? candidates.length : 2).map(candidate => <span key={candidate.id}>
          {candidate.text}<small className="muted"> · {candidate.source}</small>
        </span>)}
        {!manual?.[key] && !annotations.length && !reviewedManual.length && <span className="muted">{empty}</span>}
        {unread > 0 && <span className="muted">
          {unread < annotations.length ? `${unread} 条未读取到数值` : '未读取到数值'}
        </span>}
        {(values.length > 2 || candidates.length > 2) && !scoped && <Button size="small" type="link" onClick={onInspect}>查看全部标注</Button>}
        {displayable.length > 0 && <Button size="small" type="link"
          onClick={() => onShowGraphics(displayable.map(row => row.annotationId))}>{displayable.length} 条原始图形</Button>}
        {unavailableGraphics.length > 0 && <Button size="small" type="link" onClick={onInspect}>
          {unavailableGraphics.length} 条图形待核对</Button>}
      </div> }];
    })} />
    {(fromEdge || crossFace) && <Space wrap size={4}>
      {fromEdge && <Tag>含相邻边标注</Tag>}{crossFace && <Tag>含跨面标注</Tag>}
    </Space>}
    {catiaAnnotations?.length > 0 && <div className="cad-pmi-requirement" data-catia-annotations>
      <CatiaAnnotations annotations={catiaAnnotations} onInspect={onInspectCatia} />
    </div>}
    {rows.length > 0 && <Button size="small" type="link" onClick={onInspect}>查看 STEP PMI</Button>}
  </DetailSection>;
}

function AnalysisDetails({ job, result, feature, importedRow, imported, folderData, picked, faces, related, onFeature, onFace, onReview,
  onRole, selectedRole, onRoleFace, ignored, saving, reparsing, selectionPmi, selectionFaces, requirementRows, onInspectPmi, onInspectCatiaPmi, onShowPmi, onAddRequirement,
  onRecognizePmi, onReviewRequirement, onViewGraphicPmi }) {
  const face = picked.length === 1 ? faces.find(item => item.id === picked[0]) : null;
  const pmi = result.pmi;
  const audits = requirementRows.filter(row => (feature && row.featureIds.includes(feature.id))
    || (row.scopeType === 'face' || row.scopeType === 'unresolved') && row.faceIds.some(id => (feature?.faceIds ?? selectionFaces).includes(id)));
  const selectedFaces = new Set(selectionFaces);
  const crossingPmiIds = new Set(selectionPmi.filter(row => exactStepPmiFaceIds(row).some(id => !selectedFaces.has(id)))
    .map(row => row.annotationId));
  const catiaAnnotations = folderData?.pmi;
  const schema = featureSchema(feature);
  const outputs = feature && (Array.isArray(feature.definition?.outputs)
    ? schema?.outputs.filter(({ key }) => Object.hasOwn(feature.parameters, key))
      .map(({ key, label, unit }) => ({ key, label: [label, unit].filter(Boolean).join(' '), children: showOutputValue(key, feature.parameters[key]) }))
    : Object.entries(feature.parameters).map(([key, value]) => ({ key, label: parameterLabels[key] ?? key, children: showValue(value) })));
  if (importedRow) return <>
    <ImportedDetails row={importedRow} onFace={onFace} />
    {importedRow.family === 'stepProfile' && pmi && <PmiRequirements pmi={pmi} rows={selectionPmi} faceIds={selectionFaces}
      catiaAnnotations={catiaAnnotations} audits={audits} reparsing={reparsing} onInspect={onInspectPmi} onInspectCatia={onInspectCatiaPmi} onShowGraphics={onShowPmi} />}
  </>;
  if (feature) return <>
    <h3>{featureName(feature)}</h3>
    <Space wrap><Tag color={feature.source === 'geometry' ? 'blue' : 'purple'}>{featureSources[feature.source] ?? featureSources.geometry}</Tag>
      {isPartFeature(feature) && <Tag>仅当前零件</Tag>}
      {feature.customDefinition && <Tag color="gold">用户定义 · 未自动识别</Tag>}
      <Tag color={reviewColors[feature.status]}>{statusNames[feature.status]}</Tag>
      {feature.roleBindingSource === 'manual' && <Tag color="purple">人工绑面</Tag>}
      {feature.definition && <Tag>{feature.definition.code}</Tag>}</Space>
    {feature.recognition?.algorithmVersion != null && <p>JavaScript 识别脚本
      {feature.recognition.sourceHash && <> · <code title={feature.recognition.sourceHash}>{feature.recognition.sourceHash.slice(0, 12)}</code></>}
    </p>}
    {feature.faceRoles && <DetailSection title="角色与几何面">
      <div className="cad-manufacturing-roles">{schema?.roles.map(({ key: role, label, color }) => <div key={role}>
        <Button size="small" aria-pressed={selectedRole === role} onClick={() => onRole(role)} disabled={!feature.faceRoles[role]?.length}>
          <i className="cad-role-color" style={{ backgroundColor: color ?? defaultRoleColor }} />{label}
        </Button>
        <Space wrap size={4}>{(feature.faceRoles[role] ?? []).map(id => <Button key={id} size="small" onClick={() => onRoleFace(role, id)}>{id}</Button>)}</Space>
      </div>)}</div>
    </DetailSection>}
    {feature.supportFaceIds?.length > 0 && <DetailSection title="参考几何面">
      <Space wrap size={4}>{feature.supportFaceIds.map(id =>
        <Button key={id} size="small" onClick={() => onFace(id)}>{id}</Button>)}</Space>
    </DetailSection>}
    {outputs?.length > 0 && <DetailSection title={isManufacturingFeature(feature) ? '输出参数' : '几何参数'}
      detail={feature.recognition ? 'JavaScript 识别 · OCCT 几何' :
        isManufacturingFeature(feature) && feature.source === 'geometry' ? 'OCCT 精确几何' : undefined}>
      <DetailGrid items={outputs} />
    </DetailSection>}
    {feature.roleBindingSource === 'manual' && <Alert showIcon type="info" message="绑定已人工调整，尺寸待复核。" />}
    {isManufacturingFeature(feature) ? <DetailSection title="制造要求与关联标注" detail={audits.length ? `${audits.length} 条` : undefined}>
      <FeatureRequirementList rows={audits} crossingPmiIds={crossingPmiIds} busy={saving || reparsing}
        canRecognize={Boolean(onRecognizePmi && audits.some(row => row.canRecognize))}
        onRecognize={onRecognizePmi} onReview={onReviewRequirement} onView={onViewGraphicPmi} />
    </DetailSection> : <PmiRequirements pmi={pmi} rows={selectionPmi} manual={feature.requirements} faceIds={selectionFaces}
      catiaAnnotations={catiaAnnotations} audits={audits} onInspect={onInspectPmi} onInspectCatia={onInspectCatiaPmi} onShowGraphics={onShowPmi} />}
    {onAddRequirement && isManufacturingFeature(feature) && feature.status !== 'rejected' && <Space wrap>
      <Button size="small" onClick={() => onAddRequirement(feature, 'tolerance')}>补录公差</Button>
      <Button size="small" onClick={() => onAddRequirement(feature, 'roughness')}>补录粗糙度</Button>
    </Space>}
    {feature.note && <p>{feature.note}</p>}
    {!feature.faceRoles && <DetailSection title="关联面组" detail={`${feature.faceIds.length} 个面`}>
      <Space wrap size={4}>{feature.faceIds.map(id => <Button key={id} size="small" onClick={() => onFace(id)}>{id}</Button>)}</Space>
    </DetailSection>}
    <Space wrap className="cad-analysis-detail-actions">
      {feature.status === 'rejected' && isManufacturingFeature(feature)
        ? <Button size="small" loading={saving} disabled={reparsing} onClick={() => onReview('restore')}>恢复待确认</Button>
        : <Button size="small" type="primary" loading={saving} disabled={reparsing || feature.status === 'confirmed'} onClick={() => onReview('confirm')}>确认特征</Button>}
      <Button size="small" disabled={reparsing} onClick={() => onReview('edit')}>修改</Button>
      {schema && !isPartFeature(feature) && !feature.subFeatureIds?.length
        && <Button size="small" disabled={reparsing} onClick={() => onReview('bindRoles')}>编辑角色绑定</Button>}
      <Button size="small" disabled={reparsing || feature.status === 'rejected'} onClick={() => onReview('reject')}>驳回</Button>
      {schema && !isPartFeature(feature) && <Link to="/feature-library">查看定义来源</Link>}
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
    {pmi && <PmiRequirements pmi={pmi} rows={selectionPmi} faceIds={selectionFaces} catiaAnnotations={catiaAnnotations}
      audits={audits} reparsing={reparsing} onInspect={onInspectPmi} onInspectCatia={onInspectCatiaPmi} onShowGraphics={onShowPmi} />}
    <DetailSection title="所属特征" detail={related.length ? `${related.length} 项` : undefined}>
      <RelatedFeatureGroups related={related} onFeature={onFeature}
        ignoredReason={!related.length && ignored.find(item => face?.id === item.id)?.reason} />
      {face && related.length === 1 && <div className="cad-analysis-note">
        <strong>面与特征的映射</strong><div>该面属于 {related[0].id}，此特征关联 {related[0].faceIds.length} 个面。</div>
      </div>}
    </DetailSection>
    {related.flatMap(item => imported.matchesByGeometry.get(item.id) ?? []).map(row =>
      <Button key={row.id} type="link" size="small" onClick={() => onFeature(row.id)}>查看 CATIA 轮廓候选 · {row.name}</Button>)}
    <Space wrap className="cad-analysis-detail-actions">
      <Button size="small" type="primary" disabled={reparsing} onClick={() => onReview('add')}>用所选面新建特征</Button>
      {!related.length && <Button size="small" disabled={reparsing} onClick={() => onReview('ignore')}>记录忽略</Button>}
    </Space>
  </>;
  return <>
    <h3>{folderData?.partName || job.fileName}</h3>
    <Space wrap><Tag color="green">解析完成</Tag><Tag>单闭合实体</Tag></Space>
    <DetailSection title="文件信息"><DetailGrid items={[
      { key: 'file', label: '源文件', children: job.fileName },
      { key: 'fileSize', label: '文件大小', children: formatSize(job.fileSize) },
    ]} /></DetailSection>
    <DetailSection title="几何统计"><DetailGrid items={[
    ...(folderData ? [
      { key: 'part', label: 'CATIA 零件号', children: display(folderData.partNumber) },
      { key: 'material', label: '材料字段', children: display(folderData.requirements?.material?.name) },
      { key: 'sourceFeatures', label: 'CATIA 设计特征', children: imported.catia.length },
      { key: 'pmi', label: 'CATIA 制造标注', children: `${folderData.pmi.length} 条` },
    ] : []),
    { key: 'size', label: '包围盒 mm', children: showValue(result.sizeMm) },
    { key: 'volume', label: '体积 mm³', children: round(result.volumeMm3) },
    { key: 'faces', label: '几何面', children: formatCount(faces.length) },
    { key: 'mapping', label: '映射模式', children: '逐面网格' },
    ]} /></DetailSection>
    {pmi && <PmiRequirements pmi={pmi} rows={pmi.annotations} catiaAnnotations={catiaAnnotations} audits={audits}
      reparsing={reparsing} onInspect={onInspectPmi} onInspectCatia={onInspectCatiaPmi} onShowGraphics={onShowPmi} />}
    {folderData && <DetailSection title="技术要求">
      {['heat_treatments', 'surface_treatments', 'technical_notes'].flatMap(key => folderData.requirements?.[key] ?? [])
        .filter(item => typeof item?.text === 'string').slice(0, 5).map((item, index) => <p key={index}>{item.text}</p>)}
    </DetailSection>}
    <DetailSection title="操作提示"><p>单击几何面查看关联特征。选择加工特征查看完整面组，按角色或面号定位。按住 Ctrl 或 Command 可多选。</p></DetailSection>
  </>;
}

function ReviewDialog({ operation, feature, saving, onCancel, onSave, errorNotice }) {
  const [form] = Form.useForm();
  const edit = operation === 'edit';
  const typeNeeded = edit || operation === 'add';
  const labels = { add: '人工新建特征', edit: '修改特征', reject: '驳回特征', ignore: '忽略未归属面', snapshot: '确认并生成审核快照' };
  return <Modal open title={labels[operation]} onCancel={onCancel} confirmLoading={saving} onOk={() => form.submit()} okText="确认" cancelText="取消">
    {errorNotice}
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
  const { api, can, user } = useBusiness();
  return <CadAnalysisWorkspace key={user.person.id} api={api} canReadLibrary={can('master-data.read')}
    canOperate={can('task.operate')} canSave={canSaveCadResult(user.allowedActions)}
    canConfirmAll={can(CAD_FEATURE_CONFIRM_ALL, 'task.operate')} />;
}

function CadAnalysisWorkspace({ api, canReadLibrary, canOperate, canSave, canConfirmAll }) {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const [searchParams] = useSearchParams();
  const linkedJob = searchParams.get('job');
  const linkedArchive = searchParams.get('archive');
  const archiveReturnPath = linkedArchive ? `/cad-results/${encodeURIComponent(linkedArchive)}` : '/cad-results';
  const archiveReturnHref = useHref(archiveReturnPath);
  const returnToArchive = useLinkClickHandler(archiveReturnPath);
  const linkedFeature = searchParams.get('feature');
  const [config, setConfig] = useState(null);
  const [job, setJob] = useState(null);
  const [reparseJob, setReparseJob] = useState(null);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [requirement, setRequirement] = useState(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [upload, setUpload] = useState(false);
  const [dialog, setDialog] = useState('');
  const [planOpen, setPlanOpen] = useState(false);
  const [treeMode, setTreeMode] = useState(null);
  const [treeTarget, setTreeTarget] = useState(null);
  const [focusRequest, setFocusRequest] = useState(null);
  const [selectedRole, setSelectedRole] = useState(null);
  const [bottomTab, setBottomTab] = useState('pipeline');
  const [selected, setSelected] = useState(null);
  const [picked, setPicked] = useState([]);
  const [visiblePmi, setVisiblePmi] = useState(null);
  const [followPmi, setFollowPmi] = useState(false);
  const [expandPairedFace, setExpandPairedFace] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [featureAssistant, setFeatureAssistant] = useState(null);
  const [assistantHighlight, setAssistantHighlight] = useState(null);
  const [assistantTurns, setAssistantTurns] = useState([]);
  const folderInput = useRef(null);
  const workspaceGrid = useRef(null);
  const bottomPanel = useRef(null);
  const fullscreenButton = useRef(null);
  const restoreViewButton = useRef(null);
  const ownsBrowserFullscreen = useRef(false);
  const jobId = job?.jobId;
  const pendingAnalysis = job?.status === 'PENDING_ANALYSIS';
  const loadPmiPreviews = useCallback(signal => api(jobEndpoint('GET', jobId, 'pmi-previews'), { signal }), [api, jobId]);
  const pollJobId = reparseJob?.jobId ?? (active(job) ? jobId : null);
  const reparsing = Boolean(reparseJob);
  const isActive = Boolean(pollJobId);

  useEffect(() => {
    const controller = new window.AbortController();
    const options = { signal: controller.signal };
    Promise.all([api(jobEndpoint('GET'), options), api(jobEndpoint('GET', linkedJob || 'current'), options)])
      .then(([capabilities, current]) => {
        if (controller.signal.aborted) return;
        setConfig(capabilities);
        setJob(current);
        setReparseJob(current?.reparseJob ?? null);
        setAssistantTurns([]);
        setError('');
        const linked = activeCadFeatures(current?.result, current?.review).find(feature => feature.id === linkedFeature);
        setSelected(linked?.id ?? null);
        setFocusRequest(featureFocus(linked, current?.result?.shaftProfile?.axis));
        setTreeMode(linked ? isManufacturingFeature(linked) ? 'manufacturing' : 'geometry' : null);
        setSelectedRole(null);
        setPicked([]);
      }).catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [api, linkedJob, linkedFeature, refresh]);

  useEffect(() => {
    if (!pollJobId) return;
    const controller = new window.AbortController();
    let timer;
    async function tick() {
      try {
        const next = await api(jobEndpoint('GET', pollJobId), { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (reparsing) {
          setError('');
          if (active(next)) setReparseJob(next);
          else {
            setReparseJob(null);
            if (next.result) {
              const ids = new Set(next.result.geometry.map(face => face.id));
              const availableFeatures = new Set(activeCadFeatures(next.result, next.review).map(row => row.id));
              setSelected(previous => availableFeatures.has(previous) ? previous : null);
              setPicked(previous => previous.filter(id => ids.has(id)));
              setSelectedRole(null);
              setTreeTarget(null);
              setFocusRequest(null);
              setVisiblePmi(null);
              setAssistantHighlight(null);
              setJob(next);
              message.success('重新解析完成');
            } else setError(issueText(next.error, '重新解析未完成，请重试。'));
          }
        } else setJob(next);
        if (active(next)) timer = window.setTimeout(tick, 750);
      } catch (failure) {
        if (!controller.signal.aborted) {
          setError(failure.message);
          if (reparsing) timer = window.setTimeout(tick, 1500);
        }
      }
    }
    tick();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [api, message, pollJobId, reparsing]);

  const result = job?.result;
  const reviewRevision = job?.review?.revision ?? 0;
  const assistantFaces = assistantHighlight?.jobId === jobId && assistantHighlight?.revision === reviewRevision
    ? assistantHighlight.faceIds : noRows;
  const viewerFullscreen = fullscreen && Boolean(result);
  useEffect(() => {
    if (!viewerFullscreen) return;
    function onFullscreenChange() {
      if (ownsBrowserFullscreen.current && !document.fullscreenElement) {
        ownsBrowserFullscreen.current = false;
        setFullscreen(false);
        fullscreenButton.current?.focus({ preventScroll: true });
      }
    }
    document.addEventListener('fullscreenchange', onFullscreenChange);
    restoreViewButton.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (ownsBrowserFullscreen.current && document.fullscreenElement === document.documentElement) {
        void document.exitFullscreen().catch(() => {});
      }
      ownsBrowserFullscreen.current = false;
    };
  }, [viewerFullscreen]);

  async function enterFullscreen() {
    setFullscreen(true);
    if (!document.fullscreenEnabled || document.fullscreenElement) return;
    ownsBrowserFullscreen.current = true;
    try {
      // Keep Ant Design dialogs and popup menus, which render under body, visible in fullscreen.
      await document.documentElement.requestFullscreen();
      if (!ownsBrowserFullscreen.current && document.fullscreenElement === document.documentElement) {
        await document.exitFullscreen();
      }
    } catch {
      ownsBrowserFullscreen.current = false;
    }
  }

  function restoreView() {
    setFullscreen(false);
    fullscreenButton.current?.focus({ preventScroll: true });
  }

  const roleColors = useMemo(() => {
    const settings = jobFeatureDefinitions(result);
    const legacy = featureDefinitions.flatMap(schema =>
      (settings?.[schema.code]?.roles ?? schema.roles).map(role => [`${schema.code}:${role.key}`, role.color ?? defaultRoleColor]));
    const dynamic = (result?.features ?? []).filter(feature => feature.featureKind === 'MANUFACTURING')
      .flatMap(feature => {
        const schema = featureSchema(feature);
        return schema?.roles.map(role => [`${schema.code}:${role.key}`, role.color ?? defaultRoleColor]) ?? [];
      });
    return Object.fromEntries([...legacy, ...dynamic]);
  }, [result]);
  const recognitionState = recognitionStateOf(result);
  const folderData = job?.recognitionFolder;
  const imported = useMemo(() => recognitionOverview(folderData, result?.features), [folderData, result?.features]);
  const stepProfile = useMemo(() => {
    const profile = result?.shaftProfile;
    return [...(profile?.segments ?? []), ...(profile?.arcs ?? [])].sort((a, b) => a.from_mm - b.from_mm).map((item, index) => ({
      id: `step-profile:${index}`, family: 'stepProfile', item, matches: [item],
      name: item.type === '外圆段' ? `${item.type} Ø${round(item.radius_mm * 2)}`
        : item.type === '圆弧' ? `过渡圆弧 R${round(item.radius_mm)} · ${round(item.from_mm)} mm`
          : `${item.type} · ${round(item.from_mm)} mm`,
    }));
  }, [result?.shaftProfile]);
  const importedRow = imported.catia.find(item => item.id === selected) ?? imported.profile.find(item => item.id === selected)
    ?? stepProfile.find(item => item.id === selected);
  const features = activeCadFeatures(result, job?.review);
  const manufacturing = features.filter(isManufacturingFeature);
  const usedManufacturingIds = new Set(manufacturing.map(row => row.id));
  const usedFaces = new Set(manufacturing.flatMap(row => row.faceIds));
  const geometric = features.filter(feature => !isManufacturingFeature(feature));
  const usedGeometryCount = geometric.filter(feature => geometryUsage(feature.faceIds, usedFaces) === 'used').length;
  const reviewedById = new Map((job?.review?.features ?? result?.features ?? noRows).filter(isManufacturingFeature).map(row => [row.id, row]));
  const candidates = (result?.features ?? noRows).filter(row => isManufacturingFeature(row) && reviewedById.has(row.id)).map(row => reviewedById.get(row.id));
  const recordedSkipped = result?.manufacturingPlan?.skipped ?? result?.manufacturingPlan?.skippedRingGrooves;
  const skipped = recordedSkipped ?? noRows;
  const mode = treeMode ?? (manufacturing.length ? 'manufacturing' : 'geometry');
  const treeFeatures = mode === 'manufacturing' ? manufacturing : geometric;
  const machiningConfirmed = manufacturing.filter(row => row.status === 'confirmed').length;
  const ignored = job?.review?.ignored ?? noRows;
  const faces = result?.geometry ?? noRows;
  const feature = features.find(item => item.id === selected);
  const pmiAnnotations = result?.pmi?.annotations ?? noRows;
  const requirementRows = useMemo(() => {
    if (!result) return noRows;
    const byId = new Map(pmiAnnotations.map(row => [row.annotationId, row]));
    const names = new Map();
    for (const row of pmiAnnotations) {
      const name = row.presentation?.name ?? row.semanticName;
      names.set(name, (names.get(name) ?? 0) + 1);
    }
    return manufacturingRequirements(result, job?.review, folderData, job?.jobId).map(row => {
      const annotation = byId.get(row.id);
      const annotationName = annotation?.presentation?.name ?? annotation?.semanticName;
      const catiaValue = annotation && names.get(annotationName) === 1 ? catiaPmiValue(annotation, row.kind, folderData?.pmi) : null;
      const stepValue = annotation && hasStepPmiValue(annotation) ? stepPmiValue(annotation) : null;
      return { ...row, preview: Boolean(annotation?.presentation?.polylines?.length),
        canRecognize: row.status === 'pending' && (!row.review || row.review.status === 'pending') && needsGraphicRecognition(annotation),
        enteredValue: row.enteredValue ?? stepValue ?? catiaValue,
        enteredValueSource: row.enteredValue != null ? row.source : stepValue != null ? 'STEP' : catiaValue != null ? 'CATIA' : null };
    });
  }, [result, pmiAnnotations, job?.review, job?.jobId, folderData]);
  const pendingRequirements = requirementRows.filter(row => row.status === 'pending');
  const selectionFaces = picked.length ? picked : (selectedRole ? feature?.faceRoles?.[selectedRole] : feature?.faceIds)
    ?? (importedRow?.family === 'stepProfile' ? importedRow.item.faceIds : noRows);
  const canDraftFeature = localDataMode && canOperate && canReadLibrary && job?.artifactHashes?.result && !reparsing;
  const featureFusion = scopedFeatureFusion(job, result);
  const openFeatureAssistant = canDraftFeature && selectionFaces.length && selectionFaces.length <= 30
    ? () => setFeatureAssistant({ job, faceIds: [...selectionFaces] }) : undefined;
  const selectionPmi = useMemo(() => linkedStepPmi(pmiAnnotations, selectionFaces), [pmiAnnotations, selectionFaces]);
  const selectedGraphicIds = useMemo(() => new Set(stepPmiWithinSelection(selectionPmi, selectionFaces)
    .filter(row => row.presentation?.polylines?.length).map(row => row.annotationId)), [selectionPmi, selectionFaces]);
  const pinnedPmi = visiblePmi?.jobId === jobId ? visiblePmi : null;
  const followingPmi = followPmi && !pinnedPmi;
  const pmiDisplay = useMemo(() => followingPmi ? { annotationIds: selectedGraphicIds } : pinnedPmi,
    [followingPmi, selectedGraphicIds, pinnedPmi]);
  const mate = expandPairedFace && picked.length === 1 ? faces.find(face => face.id === picked[0])?.pairedFaceId : null;
  const related = features.filter(item => picked.some(id => item.faceIds.includes(id)));
  const highlightedFeature = feature ?? (expandPairedFace && picked.length === 1 && related.length === 1 ? related[0] : null);
  const highlightedGroup = importedRow?.matches.length === 1 ? importedRow.matches[0].faceIds :
    highlightedFeature?.faceIds ?? (mate ? [mate] : noRows);
  const schema = featureSchema(feature);
  const coloredRoles = schema?.roles.flatMap(({ key }) =>
    !selectedRole || key === selectedRole ? (feature.faceRoles?.[key] ?? []).map(id => [id, `${schema.code}:${key}`]) : []) ?? noRows;
  const unassigned = faces.filter(face => !features.some(item => item.faceIds.includes(face.id)) && !ignored.some(item => item.id === face.id));
  const mappedCount = faces.filter(face => face.meshKey && face.triangleCount > 0).length;
  const diagnostics = [...new Set([job?.error?.message, ...(result?.warnings ?? [])].filter(Boolean))]
    .filter(note => !folderData?.pmi.length || note !== '公差、粗糙度和 PMI 当前未提取。');
  const exportDiagnostics = [...new Set(folderData?.diagnostics ?? [])];
  const json = result ? JSON.stringify({
    jobId, unit: result.unit, features, unassigned: unassigned.map(face => face.id), ignored,
    ...(result.featureDefinitions && { featureDefinitions: result.featureDefinitions }),
    ...(result.shaftProfile && { shaftProfile: result.shaftProfile }),
    ...(result.roundTransitions && { roundTransitions: result.roundTransitions }),
    ...(result.pmi && { stepPmi: result.pmi }),
    ...(folderData && { catia: {
      partNumber: folderData.partNumber, features: folderData.features, profile: folderData.profile,
      pmi: folderData.pmi, requirements: folderData.requirements,
      profileFaceCandidates: imported.profile.filter(row => row.matches.length === 1).map(row => ({
        segment: row.item, faceIds: row.matches[0].faceIds, status: 'candidate',
      })),
    } }),
  }, null, 2) : '';
  const clear = () => { setPicked([]); setSelected(null); setSelectedRole(null); setTreeTarget(null); setFocusRequest(null); setVisiblePmi(null); };
  function viewGraphicPmi(annotationId) {
    setVisiblePmi({ jobId, annotationId });
    workspaceGrid.current?.scrollIntoView({ block: 'nearest' });
  }
  function viewPmiGroup(ids) {
    setVisiblePmi({ jobId, annotationIds: new Set(ids) });
    workspaceGrid.current?.scrollIntoView({ block: 'nearest' });
  }
  function showBottomTab(tab) {
    setBottomTab(tab);
    if (viewerFullscreen) {
      restoreView();
      window.requestAnimationFrame(() => bottomPanel.current?.scrollIntoView({ block: 'start' }));
    } else {
      bottomPanel.current?.scrollIntoView({ block: 'start' });
    }
  }
  function openAssistant() {
    setAssistantOpen(true);
    workspaceGrid.current?.scrollIntoView({ block: 'nearest' });
  }
  function applyAssistantOperation(operation) {
    if (operation.jobId !== jobId || operation.revision !== reviewRevision) return false;
    if (operation.name === 'locate_manufacturing_feature') {
      setAssistantHighlight(null);
      selectFeature(operation.featureId);
      return true;
    }
    setAssistantHighlight(operation.name === 'clear_highlight' ? null : operation);
    if (operation.name === 'highlight_used_geometry') setTreeMode('geometry');
    if (operation.focus) setFocusRequest(featureFocus(operation));
    return true;
  }
  function applyAssistantPartUpdate(update) {
    if (update.jobId !== jobId) return;
    setJob(previous => previous?.jobId === jobId && (previous.review?.revision ?? 0) <= update.review.revision
      ? { ...previous, review: update.review } : previous);
    if (update.requirementId) return;
    const summary = update.customName ? `已定位当前零件的自定义特征「${update.customName}」`
      : update.createdCount ? `解析助手已添加 ${update.createdCount} 项凹槽 · 仅当前零件` : '指定凹槽已纳入当前零件的加工特征';
    clear();
    setAssistantHighlight(null);
    setTreeMode('manufacturing');
    setSelected(update.instanceIds[0] ?? null);
    if (update.nextJob) {
      setError('');
      setReparseJob(update.nextJob);
      message.success(`${summary}，正在重新解析`);
      return;
    }
    setBottomTab('manufacturing');
    if (update.reparseError) message.warning(update.reparseError);
  }
  function locateFaces(ids) {
    clear();
    setExpandPairedFace(false);
    setTreeMode('geometry');
    setPicked(ids);
    setFocusRequest(featureFocus({ faceIds: ids }));
    workspaceGrid.current?.scrollIntoView({ block: 'nearest' });
  }
  function pick(id, multi) {
    setVisiblePmi(null);
    setTreeTarget(null);
    setFocusRequest(null);
    setSelected(null);
    setSelectedRole(null);
    setExpandPairedFace(Boolean(id && !multi));
    setPicked(previous => !id ? [] : !multi ? [id] : previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]);
  }
  function pickModelFace(id, multi) {
    pick(id, multi);
    if (!id) return;
    setTreeMode('geometry');
    if (!multi || !picked.includes(id)) setTreeTarget({ id });
  }
  function selectFeature(id, locate = false) {
    setVisiblePmi(null);
    setTreeTarget(null);
    setPicked([]);
    setSelectedRole(null);
    setSelected(id);
    const target = features.find(row => row.id === id);
    const importedTarget = [...imported.catia, ...imported.profile, ...stepProfile].find(row => row.id === id);
    const candidate = importedTarget?.matches.length === 1 ? importedTarget.matches[0] : null;
    setFocusRequest(featureFocus(target ?? candidate, result?.shaftProfile?.axis));
    setTreeMode(manufacturing.some(row => row.id === id) ? 'manufacturing' : 'geometry');
    if (locate) workspaceGrid.current?.scrollIntoView({ block: 'nearest' });
  }

  async function start(body) {
    if (busy || isActive) return;
    setBusy(true);
    setError('');
    setActionError(null);
    try {
      const endpoint = !body && pendingAnalysis ? endpoints.startCadIntake(jobId)
        : jobEndpoint('POST', body ? null : jobId, body ? null : 'retry');
      const next = await api(endpoint, { data: body });
      if (!body && result) {
        setPlanOpen(false);
        setAssistantTurns(previous => previous.filter(turn => turn.reply || turn.error));
        setReparseJob(next);
        return;
      }
      clear();
      setPlanOpen(false);
      setTreeMode(null);
      setBottomTab('pipeline');
      setFullscreen(false);
      setAssistantHighlight(null);
      setAssistantTurns(previous => body ? [] : previous.filter(turn => turn.reply || turn.error));
      setJob(next);
      if (!body && job?.intakeId && linkedJob && next.jobId !== linkedJob) {
        const query = new URLSearchParams({ job: next.jobId, ...(linkedArchive && { archive: linkedArchive }) });
        navigate(`/cad-analysis?${query}`, { replace: true });
      }
      setUpload(false);
    } catch (failure) {
      setActionError({ operation: body ? 'upload' : 'reparse', text: issueText(failure) });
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
      setActionError({ operation: 'upload', text: '请使用「选择识别文件夹」选择一个目录。' });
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
      setActionError({ operation: 'upload', text: `所选目录缺少 ${missing.join('、')}。请选择该零件对应的解包目录。` });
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
    if (!jobId || saving || reparsing) return false;
    setSaving(true);
    setActionError(null);
    try {
      const response = await api(jobEndpoint('POST', jobId, operation === 'snapshot' ? 'snapshot' : 'review'), {
        data: { operation, featureId: feature?.id, faceIds: picked, expectedRevision: job.review?.revision ?? 0, ...values },
      });
      const review = operation === 'confirmAllStepPmi' ? response.review : response;
      setJob(previous => previous?.jobId === jobId ? { ...previous, review } : previous);
      setDialog('');
      if (operation === 'reviewManufacturingRequirement') setRequirement(null);
      if (operation === 'generateManufacturing') {
        if (!activeCadFeatures(result, review).some(row => row.id === selected)) clear();
        setPlanOpen(false);
        setTreeMode('manufacturing');
        setBottomTab('manufacturing');
      }
      const success = {
        snapshot: '已生成审核快照', generateManufacturing: '加工特征生成范围已更新', confirmAllManufacturing: '全部待确认加工特征已确认',
        recognizePmi: '已更新 PMI 识别记录',
      };
      message.success(operation === 'confirmAllStepPmi'
        ? `已确认 ${response.confirmedCount} 条 STEP PMI，剩余 ${response.pendingCount} 条待核对`
        : success[operation] ?? '审核已保存');
      return true;
    } catch (failure) {
      setActionError({ operation, text: issueText(failure) });
      return false;
    } finally { setSaving(false); }
  }

  const saveRequirementReview = values => saveReview('reviewManufacturingRequirement', values);

  async function saveAnalysisResult() {
    if (!canSave || !result || !jobId || saving || reparsing) return;
    setSaving(true);
    setActionError(null);
    try {
      const canPublishFeatures = manufacturing.some(row => row.status === 'confirmed')
        && manufacturing.every(row => ['confirmed', 'rejected'].includes(row.status));
      const record = await api(jobEndpoint('POST', jobId, 'save-result'), {
        data: { expectedRevision: job.review?.revision ?? 0, draft: !canPublishFeatures, ...(linkedArchive && { archiveId: linkedArchive }) },
      });
      setSaveOpen(false);
      message.success(`已保存档案 V${record.version}`);
      navigate(`/cad-results/${encodeURIComponent(record.id)}`);
    } catch (failure) { setActionError({ operation: 'archive', text: issueText(failure) }); }
    finally { setSaving(false); }
  }

  function addRequirement(row, kind) {
    const manual = manualRequirement({ ...row, name: featureName(row) }, kind);
    setRequirement(requirementRows.find(item => item.id === manual.id) ?? { ...manual, status: 'pending' });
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
  const actionNotice = actionError && <Alert showIcon type="error" message="当前操作未完成" description={actionError.text} />;
  const clearActionError = () => setActionError(null);
  const stepPmiError = ['reviewManufacturingRequirement', 'confirmAllStepPmi'].includes(actionError?.operation) ? actionError.text : null;
  const hasActionDialog = upload || requirement || saveOpen || dialog || planOpen || (bottomTab === 'step-pmi' && stepPmiError);

  return <div className="cad-analysis">
    <header className="cad-analysis-heading">
      <div><h2>三维模型解析</h2><p>上传 CATPart、STEP 或 CATIA 识别文件夹，核对加工特征和制造要求。</p></div>
      <Space wrap>
        <Button disabled={!config || isActive} onClick={() => setUpload(true)}>上传模型</Button>
        <Button disabled={!jobId || isActive || saving || (job?.intakeId && !canSave)} loading={busy && !upload} onClick={() => start()}>
          {pendingAnalysis ? '开始解析' : '重新解析'}</Button>
        {(linkedArchive || job?.intakeId) && <Button href={archiveReturnHref} onClick={returnToArchive}>
          {linkedArchive ? '返回当前档案' : '返回零件解析档案'}
        </Button>}
        <Button disabled={!result || saving || reparsing} onClick={() => setPlanOpen(true)}>加工特征生成预览</Button>
        <Button disabled={!result} onClick={exportJson}>导出 features.json</Button>
        <Button disabled={!result} onClick={openAssistant}>问助手</Button>
        <span title={!canSave ? '当前账号没有保存权限' : undefined}>
          <Button type="primary" disabled={!canSave || !result || saving || reparsing}
            onClick={() => setSaveOpen(true)}>保存</Button>
        </span>
      </Space>
    </header>
    {error && <Alert showIcon type="error" message="解析作业暂不可用" description={issueText(error)}
      action={<Button size="small" onClick={() => setRefresh(value => value + 1)}>重试</Button>} />}
    {!hasActionDialog && actionNotice}
    {job && <section className="cad-analysis-meta" aria-label="解析作业">
      <DetailGrid items={[
        { key: 'source', label: '源文件', children: job.fileName },
        ...(job.partName ? [{ key: 'part-name', label: '零件名称', children: job.partName }] : []),
        ...(job.partNumber ? [{ key: 'part-number', label: '零件编号', children: job.partNumber }] : []),
        { key: 'input', label: '输入类型', children: job.inputKind === 'CATIA_FOLDER' ? 'CATIA 识别文件夹' : job.inputKind === 'CATPART' ? 'CATPart' : 'STEP' },
        { key: 'size', label: '大小 / 单位', children: `${formatSize(job.fileSize)}${result ? ' · ' + result.unit : ''}` },
        { key: 'job', label: '解析作业', children: <code title={jobId}>{jobId.slice(0, 8)}</code> },
        { key: 'status', label: '状态', children: <Tag color={result ? 'success' : job.status === 'FAILED' ? 'error' : 'processing'}>
          {job.review?.snapshot ? '已生成快照' : stages[job.status]}</Tag> },
        ...(result ? [
          { key: 'version', label: '产物版本', children: jobId.slice(0, 8) },
          { key: 'manufacturing', label: '加工特征', children: `${manufacturing.length} 项 · 已确认 ${machiningConfirmed}` },
          { key: 'engine', label: '引擎链路', children: job.inputKind === 'CATPART' ? `CATPart → STEP → ${result.engine}` : `STEP → ${result.engine}` },
          { key: 'time', label: '耗时', children: formatTime(job.elapsedMs) },
        ] : []),
      ]} />
      {result && <div className="cad-analysis-meta-action">
        <Button ref={fullscreenButton} type="text" aria-label="全屏" icon={<FullscreenOutlined aria-hidden="true" />}
          onClick={enterFullscreen} />
      </div>}
    </section>}
    {job?.error && <Alert showIcon type="error" message="解析作业未完成" description={issueText(job.error)} />}
    {job?.partFeatureCarry?.skipped > 0 && <Alert showIcon type="warning"
      message={`${job.partFeatureCarry.skipped} 项当前零件特征因面映射变化未沿用，请重新定位对应几何面。`} />}
    {active(job) && <Alert showIcon type="info" message={`正在处理 · ${stages[job.status]}`} />}
    {result && folderData && <div className="cad-analysis-folder-summary" aria-label="CATIA 数据概览">
      <Tag color="purple">CATIA 数据已导入</Tag><strong>{display(folderData.partNumber)}</strong>
      <span>设计特征 {imported.catia.length} · 主轮廓 {imported.profile.length} 段 · PMI {folderData.pmi.length} 条</span>
    </div>}
    {result ? <div className="cad-analysis-grid" ref={workspaceGrid} data-fullscreen={viewerFullscreen}
      onKeyDown={event => {
        if (event.key === 'Escape' && viewerFullscreen && !dialog && !planOpen) restoreView();
      }}>
      <aside className="cad-analysis-panel cad-analysis-tree">
        <header><h2>特征树</h2><span>{treeFeatures.length} 项</span></header>
        <div className="cad-analysis-tree-switch">
          <Segmented block aria-label="特征树视图" value={mode} options={[
            { value: 'geometry', label: '几何特征' }, { value: 'manufacturing', label: `加工特征 ${manufacturing.length}` },
          ]} onChange={value => { clear(); setTreeMode(value); }} />
        </div>
        <div className="cad-analysis-tree-body">
          <FeatureTree key={`${jobId}:${mode}`} mode={mode} features={treeFeatures} imported={imported} stepProfile={stepProfile} unassigned={unassigned}
            ignored={faces.filter(face => ignored.some(item => item.id === face.id))} selected={selected} related={related} picked={picked} usedFaces={usedFaces}
            treeTarget={treeTarget} onFeature={selectFeature} onFace={pick} onPlan={() => setPlanOpen(true)} />
        </div>
        <footer>{mode === 'manufacturing' ? <>
          <div>加工特征共 {manufacturing.length} 项</div>
          <div>几何特征共 {geometric.length} 项 · 已使用 {usedGeometryCount} 项 · 未使用 {geometric.length - usedGeometryCount} 项</div>
        </> : <>
            <div className="cad-analysis-tree-legend" aria-label="几何特征使用状态">
              {Object.entries(usageLabels).map(([usage, label]) => <span key={usage} data-geometry-usage={usage}>{label}</span>)}
            </div>
            <div>{faces.length} 个几何面 · 未归属 {unassigned.length} · 映射 {mappedCount}/{faces.length}</div>
          </>}</footer>
      </aside>
      <section className="cad-analysis-panel cad-analysis-model">
        <header><div><h2>三维查看器</h2><span>model.glb · 逐面网格 · {mappedCount}/{faces.length} 面已映射</span></div>
          <span>面 {formatCount(faces.length)} · 三角面 {formatCount(result.triangleCount)}</span>
          {viewerFullscreen && <Button ref={restoreViewButton} size="small" icon={<FullscreenExitOutlined aria-hidden="true" />}
            onClick={restoreView}>还原视图</Button>}
        </header>
        {reparseJob && <div className="cad-analysis-reparse" role="status">
          <span>正在重新解析 · {stages[reparseJob.status]}</span>
          <Progress aria-label="重新解析进度" showInfo={false} status="active" size="small"
            percent={(Object.keys(stageDetails).indexOf(reparseJob.status) + 1) * 100 / (Object.keys(stageDetails).length + 1)} />
        </div>}
        <Suspense fallback={<p role="status">正在加载 Three.js</p>}>
          <AnalysisViewer key={jobId} api={api} endpoint={jobEndpoint('GET', jobId, 'model')} faces={faces}
            picked={picked} featureFaces={selectedRole ? noRows : highlightedGroup} roleFaces={coloredRoles} roleColors={roleColors}
            assistantFaces={assistantFaces} onPick={pickModelFace} onClear={() => { clear(); setAssistantHighlight(null); }}
            focusRequest={focusRequest}
            pmiAnnotations={pmiAnnotations} visiblePmi={pmiDisplay} followPmi={followingPmi}
            onToggleFollowPmi={() => { setVisiblePmi(null); setFollowPmi(!followingPmi); }}
            onTogglePmi={() => {
              const allVisible = pinnedPmi && pinnedPmi.annotationId == null && !pinnedPmi.annotationIds;
              setFollowPmi(false);
              setVisiblePmi(allVisible ? null : { jobId, annotationId: null });
            }}
            selectionLabel={importedRow ? importedRow.name : highlightedFeature ? `${highlightedFeature.id} ${featureName(highlightedFeature)}` : undefined} />
        </Suspense>
      </section>
      <aside className="cad-analysis-panel cad-analysis-details">
        <div className="cad-analysis-details-switch">
          <Segmented block value={assistantOpen ? 'assistant' : 'details'} aria-label="模型信息面板视图" options={[
            { value: 'details', label: '特征属性' }, { value: 'assistant', label: '解析助手' },
          ]} onChange={value => setAssistantOpen(value === 'assistant')} />
        </div>
        {!assistantOpen && <>
          <header><h2>{importedRow?.family === 'stepProfile' ? 'STEP 轮廓属性' : importedRow ? 'CATIA 属性' : feature ? isManufacturingFeature(feature) ? '加工特征详情' : '特征属性' : picked.length ? '几何面详情' : '模型信息'}</h2>
            <span>{feature?.id ?? importedRow?.name ?? (picked.length === 1 ? picked[0] : picked.length ? `${picked.length} 个面` : '未选中')}</span></header>
          <div className="cad-analysis-details-body"><AnalysisDetails job={job} result={result} feature={feature} importedRow={importedRow} imported={imported} folderData={folderData} picked={picked} related={related} faces={faces} ignored={ignored}
            saving={saving} reparsing={reparsing} onFeature={selectFeature} onFace={pick} selectedRole={selectedRole}
            selectionPmi={selectionPmi} selectionFaces={selectionFaces} requirementRows={requirementRows}
            onInspectPmi={() => showBottomTab('step-pmi')} onInspectCatiaPmi={() => showBottomTab('catia-pmi')} onShowPmi={viewPmiGroup}
            onRecognizePmi={canOperate && feature?.status !== 'rejected' ? annotationId => saveReview('recognizePmi', { annotationId }) : undefined}
            onReviewRequirement={canOperate ? setRequirement : undefined} onViewGraphicPmi={viewGraphicPmi}
            onAddRequirement={canOperate && !reparsing ? addRequirement : undefined}
            onRole={role => { setVisiblePmi(null); setPicked([]); setSelectedRole(previous => previous === role ? null : role); }}
            onRoleFace={(role, id) => { setVisiblePmi(null); setPicked([id]); setSelectedRole(role); }}
            onReview={operation => { if (!reparsing) return ['confirm', 'restore'].includes(operation) ? saveReview(operation) : setDialog(operation); }} />
            {openFeatureAssistant && <Button size="small" onClick={openFeatureAssistant}>用所选面生成或修订识别算法</Button>}
          </div>
        </>}
        <CadAssistantPanel key={jobId} active={assistantOpen} reparsing={reparsing} api={api} job={job} turns={assistantTurns} setTurns={setAssistantTurns} canReadLibrary={canReadLibrary}
          context={{ view: mode, faceIds: selectionFaces, featureId: feature?.id,
            selection: feature ? `${feature.id} ${featureName(feature)}` : picked.join('、') || importedRow?.name || '未选中',
            stage: manufacturing.length ? '加工特征已生成' : '待生成加工特征' }}
          onApply={applyAssistantOperation} onPartUpdate={applyAssistantPartUpdate} onShowMapping={() => showBottomTab('mapping')}
          onFeatureAlgorithm={openFeatureAssistant}
          onViewPmi={viewGraphicPmi} onReviewPmi={canOperate && !saving && !reparsing
            ? id => { const row = requirementRows.find(item => item.id === id); if (row) setRequirement(row); }
            : undefined} />
      </aside>
    </div> : !job && config && <section className="cad-analysis-panel cad-analysis-empty"><Empty description="上传模型后查看三维几何与加工特征" /></section>}
    {job && <section className="cad-analysis-panel cad-analysis-bottom" ref={bottomPanel}>
      <Tabs activeKey={bottomTab} onChange={setBottomTab} items={[
        { key: 'pipeline', label: '解析流水线', children: <ol className="cad-analysis-stages">{job.stages.map((item, index) =>
          <li key={item.name} data-status={item.elapsedMs == null ? 'running' : job.status === 'FAILED' && index === job.stages.length - 1 ? 'failed' : 'done'}>
            <strong>{stages[item.name]}</strong><span>{stageDetails[item.name]}</span><time>{item.elapsedMs == null ? '处理中' : formatTime(item.elapsedMs)}</time>
          </li>)}</ol> },
        ...(result ? [{ key: 'manufacturing', label: `加工特征 · ${manufacturing.length}`, children:
          <ManufacturingTable features={manufacturing} selected={selected} recognitionState={recognitionState} candidateCount={candidates.length}
            busy={saving || reparsing} canConfirmAll={canConfirmAll} onLocate={selectFeature} onPlan={() => setPlanOpen(true)}
            onReview={(operation, featureId) => saveReview(operation, { featureId })} /> }] : []),
        ...(featureFusion ? [{ key: 'feature-fusion', label: '多引擎复核', children: <FeatureFusionReview key={jobId} fusion={featureFusion}
          faces={faces} onLocate={locateFaces} onDraft={canDraftFeature ? faceIds => setFeatureAssistant({ job, faceIds }) : undefined}
          saving={saving} onResolve={canSave && !reparsing ? (differenceIndex, note) =>
            saveReview('resolveFeatureFusionConflict', { differenceIndex, note }) : undefined} /> }] : []),
        ...(result?.roundTransitions ? [{ key: 'rounds', label: `过渡圆角 · ${result.roundTransitions.length}`,
          children: <RoundTransitionsTable rounds={result.roundTransitions} features={manufacturing}
            onLocate={locateFaces} onFeature={selectFeature} /> }] : []),
        { key: 'mapping', label: `面映射表 · ${faces.length}`, children: <Table rowKey="id" size="small" dataSource={faces} columns={mapColumns} pagination={{ pageSize: 10 }} scroll={{ x: 650 }} /> },
        ...(result?.pmi ? [{ key: 'step-pmi',
          // CATPart 的 PMI 由 CATIA 原生读取：V5R20 导出的 STEP 不含标注实体，这里如实标出 0 条并指向原生来源。
          label: result.pmi.annotations.length || !folderData?.pmi?.length ? `STEP PMI · ${result.pmi.annotations.length}`
            : `STEP PMI · 0（CATIA 原生 ${folderData.pmi.length} 条）`,
          children: <StepPmiDetails key={jobId} jobId={jobId} pmi={result.pmi} review={job.review} requirements={requirementRows}
            loadPreviews={loadPmiPreviews} picked={picked} onLocate={locateFaces} onViewGraphic={viewGraphicPmi}
            reviewBusy={saving || reparsing} reviewError={stepPmiError} clearReviewError={clearActionError}
            onSaveReview={canSave ? saveRequirementReview : undefined}
            onConfirmAll={canSave ? () => saveReview('confirmAllStepPmi') : undefined}
            onReview={canSave ? (row, pmiReviewAction) => setRequirement({ ...row, pmiReviewAction }) : undefined} /> }] : []),
        ...(folderData?.pmi?.length ? [{ key: 'catia-pmi', label: `CATIA 制造标注 · ${folderData.pmi.length}`,
          children: <>
            <p className="muted">由 CATIA COM 直读的 {folderData.pmi.length} 条标注。V5R20 导出的 STEP 不含标注实体，
              所以「STEP PMI」为 0；几何关联记的是 CATIA 标签（零件几何体/旋转体.N/面），与 OCCT 面号尚未自动对应。</p>
            <CatiaPmiTable annotations={folderData.pmi} />
          </> }] : []),
        ...(result ? [{ key: 'requirements', label: `制造要求 · ${pendingRequirements.length} 待核`,
          children: <RequirementTable rows={requirementRows} features={manufacturing} canReview={canSave && !saving && !reparsing}
            onReview={setRequirement} onView={viewGraphicPmi} onLocate={locateFaces} /> }] : []),
        { key: 'diagnostics', label: `解析诊断 · ${diagnostics.length}`, children:
          diagnostics.length ? <ul className="cad-analysis-diagnostics">{diagnostics.map(note => <li key={note}>{note}</li>)}</ul> : <p>本次解析未报告问题。</p> },
        ...(folderData ? [{ key: 'catia-diagnostics', label: `CATIA 导出记录 · ${exportDiagnostics.length}`, children:
          <><p>这些记录来自生成文件夹时的 CATIA 导出。</p><ul className="cad-analysis-diagnostics">{exportDiagnostics.map(note => <li key={note}>{note}</li>)}</ul></> }] : []),
        ...(folderData ? [{ key: 'catia', label: 'CATIA 辅助数据', children: <RecognitionFolderDetails data={folderData} /> }] : []),
        { key: 'json', label: 'features.json', children: <pre className="cad-analysis-json">{json || '解析完成后生成'}</pre> },
      ]} />
      {job.review?.snapshot && <p className="muted">已保存快照 {job.review.snapshot.id}</p>}
    </section>}
    {featureAssistant && featureAssistant.job.jobId === jobId && featureAssistant.job.artifactHashes?.result === job?.artifactHashes?.result &&
      (featureAssistant.job.review?.revision ?? 0) === reviewRevision &&
      <CadFeatureAssistant api={api} {...featureAssistant} onClose={() => setFeatureAssistant(null)} onDraft={draft =>
        navigate(`/feature-library?draft=${encodeURIComponent(draft.id)}`)} />}
    {requirement && <RequirementEditor key={`${jobId}:${requirement.id}`} row={requirement} busy={saving}
      saveError={actionError?.operation === 'reviewManufacturingRequirement' ? actionError.text : undefined}
      onClearSaveError={clearActionError}
      onClose={() => { clearActionError(); setRequirement(null); }} onSave={saveRequirementReview} />}
    <Modal title="保存到零件解析档案" open={saveOpen} onCancel={() => { clearActionError(); setSaveOpen(false); }} onOk={saveAnalysisResult}
      okText="保存" confirmLoading={saving}>
      {actionError?.operation === 'archive' && actionNotice}
      <p>保存会更新当前可编辑档案。需要新版本时，请从档案详情页升版。</p>
      <p>{pendingRequirements.length} 项待核制造要求将随档案保留。</p>
      <Button type="link" onClick={() => { setSaveOpen(false); showBottomTab('requirements'); }}>查看制造要求</Button>
    </Modal>
    <Modal title="上传 CAD 模型" open={upload} footer={null}
      onCancel={() => { clearActionError(); setUpload(false); }} destroyOnHidden>
      {actionError?.operation === 'upload' && actionNotice}
      <Upload.Dragger accept=".CATPart,.stp,.step" multiple={false} showUploadList={false} disabled={busy}
        beforeUpload={uploadFile}>
        <p className="ant-upload-drag-icon"><InboxOutlined /></p>
        <p>{busy ? '正在上传文件' : '点击或拖入 CATPart / STEP 文件'}</p>
        <p className="muted">单零件 · 单闭合实体 · 最大 24 MB</p>
        {config && !config.catpartEnabled && <p className="muted">当前可直接解析 STEP。CATPart 需要服务端配置 CATIA 原生服务。</p>}
      </Upload.Dragger>
      <div className="cad-analysis-folder-upload">
        <input ref={folderInput} type="file" webkitdirectory="" multiple hidden onChange={uploadFolder} />
        <Button disabled={busy} onClick={() => folderInput.current?.click()}>选择识别文件夹</Button>
        <span>包含 viewable.derived.stp、JSON 和校验清单的完整目录 · 总计不超过 24 MB</span>
      </div>
    </Modal>
    {dialog === 'bindRoles' && feature ? <RoleBindingDialog feature={feature} faces={faces} busy={saving}
      errorNotice={actionError?.operation === dialog && actionNotice} onClose={() => { clearActionError(); setDialog(''); }}
      onSave={values => saveReview('bindRoles', values)} /> : dialog && <ReviewDialog key={dialog} operation={dialog} feature={feature} saving={saving}
      errorNotice={actionError?.operation === dialog && actionNotice} onCancel={() => { clearActionError(); setDialog(''); }}
      onSave={values => saveReview(dialog, values)} />}
    {planOpen && result && <GenerationPlan candidates={candidates} skipped={skipped} currentIds={candidates.filter(row => usedManufacturingIds.has(row.id)).map(row => row.id)}
      diagnosticsRecorded={Array.isArray(recordedSkipped)}
      definitions={jobFeatureDefinitions(result)} recognitionState={recognitionState} fileName={job.fileName} faceCount={faces.length} geometryCount={geometric.length}
      busy={saving} canReparse={!busy && !isActive && !saving} onReparse={() => start()}
      errorNotice={['generateManufacturing', 'reparse'].includes(actionError?.operation) && actionNotice}
      onClose={() => { clearActionError(); setPlanOpen(false); }}
      onApply={manufacturingIds => saveReview('generateManufacturing', { manufacturingIds })} />}
  </div>;
}
