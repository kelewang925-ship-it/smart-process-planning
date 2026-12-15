import { useState } from 'react';
import { Alert, Button, Descriptions, Drawer, Select, Table, Tabs, Tag } from 'antd';
import { endpoints } from '../../api/endpoints';
import { Resource, useResource } from '../shared/business';
import { issueText } from '../../api/issueText';
import { pmiCandidateDisplay } from '../../api/cad/cadRequirements';
import { GEOMETRIC_TOLERANCE_LABELS, MANUFACTURING_KIND_LABELS } from '../../api/cad/manufacturingValues';
import { formatCadDimensions } from '../cad-analysis/formatCadDimensions';
import './planning-source.css';

const capabilityNames = { analysis: '制造信息分析', route: '候选路线推理', detail: '详细工艺推理', geometry: '工序级三维展示', release: '正式发布' };
const assumptionNames = { blank: '毛坯类型', blankDimensionsMm: '毛坯尺寸', batchSize: '生产批量' };
const scopes = { part: '整件', face: '几何面', feature: '加工特征', unresolved: '范围待核' };
const catalogNames = { knowledge: '知识库', rules: '规则库', resources: '可用资源集合', masterData: '主数据' };
const dimensions = values => values?.length ? values.join(' × ') + ' mm' : '待补充';
const countBy = (rows, label) => {
  const counts = new Map();
  for (const row of rows) counts.set(label(row), (counts.get(label(row)) ?? 0) + 1);
  return [...counts].map(([key, count]) => key + ' ' + count).join(' · ');
};

export function requirementSummary(row) {
  const value = row.normalizedValue ?? {};
  if (row.kind === 'thread' && value.designation) return '螺纹 ' + value.designation
    + (value.activationStatus === 'UNRESOLVED' ? '（启用状态待核）' : '');
  if (row.kind === 'heat_treatment' && value.method) {
    const temperature = value.temperature == null ? '' : [value.temperature,
      value.temperatureTolerance == null ? '' : ' ± ' + value.temperatureTolerance, value.unit].join('');
    return [value.afterDesignText && value.afterDesignText + '后', value.method, temperature].filter(Boolean).join(' ');
  }
  if (row.kind === 'surface_treatment' && value.method) {
    return typeof value.conditions === 'string' && value.conditions ? value.conditions : value.method;
  }
  if (row.kind === 'geometric_tolerance' && value.toleranceType) {
    const symbol = value.zoneShape === 'diametrical' ? '⌀' : value.zoneShape === 'radius' ? 'R' : '';
    const datums = value.datumReferences?.map(ref => ref.label).filter(Boolean).join('、');
    return [GEOMETRIC_TOLERANCE_LABELS[value.toleranceType] ?? '形位公差',
      value.value == null ? null : symbol + value.value + (value.unit === 'deg' ? '°' : ' mm'),
      datums && '基准 ' + datums].filter(Boolean).join(' ');
  }
  return value.text || value.grade || pmiCandidateDisplay(row.kind, value) || MANUFACTURING_KIND_LABELS[row.kind] || '制造要求';
}

export function PlanningReadiness({ readiness }) {
  return <ul aria-label="推理准备检查" className="planning-checks">
    {Object.entries(capabilityNames).map(([key, name]) => {
      const capability = readiness?.[key];
      return <li key={key}><strong>{name}</strong>
        <Tag color={capability?.ready ? 'green' : 'default'}>{capability?.ready ? '可用' : '不可用'}</Tag>
        <span>{capability?.issues?.join('、')}</span></li>;
    })}
  </ul>;
}

export function TestAssumptions({ assumptions = [] }) {
  if (!assumptions.length) return <p>未采用预设测试条件。</p>;
  return <ul className="planning-assumptions">{assumptions.map(({ key, value, reason, scope }) => <li key={key}>
    <strong>{assumptionNames[key] ?? key} {Array.isArray(value) ? dimensions(value) : value}{key === 'batchSize' && ' 件'}</strong>
    <span>{reason} · {scope}</span>
  </li>)}</ul>;
}

function Parameters({ row }) {
  const labels = { diameterMm: '直径', lengthMm: '长度', stationMm: '位置', widthMm: '宽度', depthMm: '深度',
    radiusMm: '半径', bottomDiameterMm: '底径', bottomLengthMm: '底长', startMm: '起点', endMm: '终点',
    leftDiameterMm: '左侧直径', rightDiameterMm: '右侧直径', radialDepthMm: '径深' };
  const measures = Object.entries(row.parameters ?? {}).filter(([name, value]) => labels[name] && Number.isFinite(value));
  return measures.length ? measures.slice(0, 4).map(([name, value]) => labels[name] + ' ' + value).join(' · ') + ' mm' : '展开查看参数';
}

function FactTable({ data, columns }) {
  return <Table rowKey="id" size="small" dataSource={data} columns={columns}
    pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }} scroll={{ x: 560 }}
    expandable={{ expandedRowRender: row => <pre className="planning-record">{JSON.stringify(row, null, 2)}</pre> }} />;
}

function FactsDetails({ facts, initialTab }) {
  const { features, requirements, datums, relations, unresolved, partialRequirements = [], datumEvidence = [] } = facts;
  const name = id => features.find(item => item.id === id)?.name ?? id;
  const names = ids => ids?.map(name).join('、') || '—';
  return <Tabs defaultActiveKey={initialTab} items={[
    { key: 'features', label: '加工特征与组成 ' + features.length, children: <>
      <p>{countBy(features, row => row.name ?? row.code)}</p>
      <FactTable data={features} columns={[
        { title: '特征 / 编码', render: (_, row) => <>{row.name}<small>{row.code}</small></> },
        { title: '归属', width: 96, render: (_, row) => row.machiningRoot ? '加工主项' : '组成部分' },
        { title: '参数', render: (_, row) => <Parameters row={row} /> },
        { title: '面数', width: 64, render: (_, row) => row.faceIds?.length },
      ]} />
    </> },
    { key: 'requirements', label: '制造要求 ' + requirements.length, children: <>
      <p>{countBy(requirements, row => MANUFACTURING_KIND_LABELS[row.kind] ?? row.kind)}</p>
      <FactTable data={requirements} columns={[
        { title: '类型 / 编号', render: (_, row) => <>{MANUFACTURING_KIND_LABELS[row.kind] ?? row.kind}<small>{row.id}</small></> },
        { title: '结构化要求', render: (_, row) => requirementSummary(row) },
        { title: '适用范围', render: (_, row) => row.featureIds?.length ? names(row.featureIds) : scopes[row.scope] ?? row.scope },
      ]} />
    </> },
    { key: 'relations', label: '基准与关系', children: <>
      <h4>基准 {datums.length}</h4>
      <FactTable data={datums} columns={[
        { title: '代号', dataIndex: 'label' }, { title: '来源要求', dataIndex: 'requirementId' },
        { title: '关联特征', render: (_, row) => names(row.featureIds) },
      ]} />
      {datumEvidence.length > 0 && <>
        <h4>待核基准证据 · 不可用于定位</h4>
        <FactTable data={datumEvidence} columns={[
          { title: '代号', render: (_, row) => row.label ?? '未识别' }, { title: '证据', dataIndex: 'id' },
          { title: '待核原因', render: (_, row) => row.issues?.join('、') },
        ]} />
      </>}
      <h4>特征关系 {relations.length}</h4>
      <FactTable data={relations} columns={[
        { title: '关系', render: (_, row) => row.kind ?? row.type }, { title: '关联特征', render: (_, row) => names(row.featureIds) },
      ]} />
    </> },
    { key: 'unresolved', label: '待核 ' + unresolved.length, children: <>
      {partialRequirements.length > 0 && <>
        <h4>部分识别的要求 · 不参与路线推理</h4>
        <FactTable data={partialRequirements} columns={[
          { title: '编号', dataIndex: 'id' },
          { title: '待核原因', render: (_, row) => row.issues?.join('、') },
        ]} />
      </>}
      <h4>校验记录</h4>
      <FactTable
      data={unresolved.map((row, index) => ({ ...row, id: row.id ?? index }))} columns={[
        { title: '待核事项', render: (_, row) => issueText(row, row.code) },
        { title: '引用', render: (_, row) => row.ref ?? '整件' },
      ]} /></> },
  ]} />;
}

export function SourceOverview({ data }) {
  const [tab, setTab] = useState(null);
  const facts = data.facts ?? data;
  const { geometrySummary, features, requirements, relations, datums, unresolved } = facts;
  const { part = {}, counts = {} } = data;
  const source = data.source ?? data.planningSource;
  const technical = requirements.filter(row => ['heat_treatment', 'surface_treatment'].includes(row.kind));
  return <section className="planning-overview" aria-label="制造数据摘要">
    <header><strong>{part.partNumber} · {part.partName}</strong>
      <span>{source.kind === 'standard' ? '标准样本' : '导入文件'} · {source.version ? 'V' + source.version : '未注册'}</span></header>
    <Descriptions size="small" column={2} items={[
      { key: 'material', label: '材料', children: [part.material, part.materialStandard].filter(Boolean).join(' · ') || '待补充' },
      { key: 'state', label: '材料状态', children: part.materialState || '待核实' },
      { key: 'dimensions', label: '外形尺寸', children: formatCadDimensions(geometrySummary?.sizeMm) ?? '待补充' },
      { key: 'geometry', label: '几何信息', children: [counts.faces != null && counts.faces + ' 面',
        Array.isArray(geometrySummary?.mainAxis) && '主轴 [' + geometrySummary.mainAxis.join(', ') + ']'].filter(Boolean).join(' · ') || '待核实' },
      { key: 'technical', label: '热处理与表面处理', span: 2, children: technical.map(requirementSummary).join('、') || '待核实' },
    ]} />
    <div className="planning-metrics">
      {[
        ['features', '加工特征', features.filter(row => row.machiningRoot).length,
          '候选 ' + (counts.features ?? features.length) + ' · 辅助引用 ' + features.filter(row => !row.machiningRoot).length],
        ['requirements', '制造要求', requirements.length, '原始 ' + (counts.requirements ?? requirements.length) + ' · 冲突 ' + (counts.conflicts ?? '—')],
        ['relations', '关联关系', relations.length, '基准 ' + datums.length],
        ['unresolved', '待核事项', unresolved.length, '展开核对依据'],
      ].map(([key, label, count, note]) => <button key={key} type="button" onClick={() => setTab(key)}>
        {label}<strong>{count}</strong><small>{note}</small></button>)}
    </div>
    <p>PMI 标注 {counts.pmi ?? '—'} · 已结构化 {counts.structuredPmi ?? '—'} · 已关联 {counts.linkedPmi ?? '—'} ·
      已校核事实 {counts.verifiedFacts ?? '—'} · 正式校验阻断 {counts.blockingIssues ?? '—'}</p>
    <details><summary>来源与摘要</summary>
      <div>文件 {source.fileName}</div>
      <div>{source.id ? '基准' : '文件'} SHA-256 {source.sha256}</div>
      {source.sourceSha256 && <div>原始制造数据 SHA-256 {source.sourceSha256}</div>}
      {source.imported && <div>导入文件 {source.imported.fileName} · SHA-256 {source.imported.sha256}</div>}
    </details>
    <Drawer aria-label={'制造数据明细 · ' + part.partNumber} title={'制造数据明细 · ' + part.partNumber} width={820} open={Boolean(tab)} onClose={() => setTab(null)}>
      {tab && <div className="planning-details">
        <Alert showIcon type="info" message="展开记录可查看完整参数、几何面引用和来源依据。开发校核不替代人工审核。" />
        <FactsDetails facts={facts} initialTab={tab} /></div>}
    </Drawer>
  </section>;
}

function VersionDetails({ input }) {
  return <div className="planning-details">
        {input.change?.previousInputId && <p>上一版 {input.change.previousInputId} · 变更字段 {input.change.fields.join('、')}</p>}
        <SourceOverview data={input} />
        <h4>已采用的测试假设</h4>
        <TestAssumptions assumptions={input.assumptions} />
        <h4>版本与摘要</h4>
        <Descriptions size="small" column={1} items={[
          { key: 'input', label: '输入编号', children: input.inputId },
          { key: 'created', label: '创建记录', children: [input.createdBy, input.createdAt].filter(Boolean).join(' · ') },
          { key: 'hash', label: '输入 SHA-256', children: input.sha256 },
          { key: 'workflow', label: '工作流版本', children: [input.workflowVersionId, input.workflowSha256].join(' · ') },
          { key: 'ledger', label: '资源台账', children: input.resourceLedger
            ? '可用 ' + input.resourceLedger.eligible + ' / ' + input.resourceLedger.total + ' · ' + input.resourceLedger.sha256
            : '未绑定' },
          ...Object.entries(input.catalogVersions ?? {}).map(([key, hash]) => ({ key, label: catalogNames[key] ?? key, children: hash ?? '未绑定' })),
        ]} />
        <details><summary>生产条件与加工限制</summary>
          <pre className="planning-record">{JSON.stringify({ material: input.material, blank: input.blank,
            production: input.production, constraints: input.constraints }, null, 2)}</pre></details>
        <PlanningReadiness readiness={input.readiness} />
  </div>;
}

export function FrozenInput({ input, task, api }) {
  const [open, setOpen] = useState(false);
  const [selection, select] = useState(null);
  const historicId = selection !== input?.inputId ? selection : null;
  const historical = useResource(open && historicId ? endpoints.planningInput(task.id, historicId) : null, api);
  if (!input?.planningSource) return null;
  return <>
    <Button size="small" onClick={() => setOpen(true)}>查看冻结输入</Button>
    <Drawer aria-label="冻结输入" title="冻结输入" width={780} open={open} onClose={() => { setOpen(false); select(null); }}>
      {open && <div className="planning-details">
        <Alert type="warning" showIcon message="开发测试数据，仅供结构化试运行，禁止正式发布与下发。" />
        <Select style={{ marginTop: 12, minWidth: 160 }} aria-label="制造输入版本" value={selection ?? input.inputId} onChange={select}
          options={(task.planningVersions ?? [input]).map(row => ({ value: row.inputId, label: '制造输入 V' + row.inputVersion }))} />
        {historicId ? <Resource resource={historical}>{row => <VersionDetails input={row} />}</Resource> : <VersionDetails input={input} />}
      </div>}
    </Drawer>
  </>;
}
