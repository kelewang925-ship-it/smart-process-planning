import { Button, Collapse, Input, Modal, Space, Table, Tag } from 'antd';
import { useState } from 'react';
import { isFeatureFusionConflict } from '../../api/cad/cadFeatureFusion';

const categories = {
  AGREEMENT: '可比证据一致',
  EXISTING_ONLY: '现有规则独有',
  EXTERNAL_ONLY: '影子引擎独有 · 待核',
  PARAMETER_CONFLICT: '参数冲突',
  OWNERSHIP_CONFLICT: '面归属冲突',
  TYPE_CONFLICT: '类型冲突',
  UNMAPPED: '未建立分类映射',
  ENGINE_REFUSAL: '引擎拒识',
  NOT_COMPARABLE: '证据不可比',
};
const statuses = {
  SUCCESS: '已完成', PARTIAL: '部分完成', TIMEOUT: '超时', UNAVAILABLE: '不可用', REFUSED: '拒识', ERROR: '执行异常',
  VERSION_MISMATCH: '版本不符', INPUT_MISMATCH: '输入摘要不符', INVALID_EVIDENCE: '证据校验失败', REPORT_LIMIT: '证据超限',
};
const mappingRelationLabels = { ONE_TO_MANY: '一对多', MANY_TO_ONE: '多对一', MANY_TO_MANY: '多对多' };

function MappingEvidence({ faceIndices, mappings }) {
  const touched = faceIndices.map(index => mappings?.[index]).filter(Boolean);
  const roots = [...new Set(touched.map(row => row.relationRootExternalIndex).filter(Number.isInteger))];
  const unresolved = [...new Set(touched.flatMap(row => row.unresolvedStepEntities ?? []))];
  if (!roots.length && !unresolved.length) return null;
  return <ul>
    {roots.map(index => {
      const group = mappings[index];
      return <li key={index}><Tag>{mappingRelationLabels[group.relation]} · 待核</Tag>
        <span>Quiddity 面索引 {group.relatedExternalIndices.join('、')} · 规范候选面 {group.relatedGeometryIds.join('、')}</span>
      </li>;
    })}
    {!!unresolved.length && <li>未定位 STEP 实体 {unresolved.map(entity => `#${entity}`).join('、')}</li>}
  </ul>;
}

export default function FeatureFusionReview({ fusion, faces, onLocate, onDraft, onResolve, saving }) {
  const [resolution, setResolution] = useState(null);
  const [reason, setReason] = useState('');
  const external = fusion.quiddity;
  const records = external?.raw?.recognition?.document?.records ?? [];
  const recordById = new Map(records.map(row => [row.id, row]));
  const known = new Set(faces.map(face => face.id));
  const valid = ids => [...new Set(ids ?? [])].filter(id => known.has(id));
  const uncovered = valid(fusion.uncoveredGeometryIds);
  const differences = (external?.differences ?? []).map((row, index) => ({ ...row, key: index }));
  const draftCategories = new Set(['AGREEMENT', 'EXISTING_ONLY', 'EXTERNAL_ONLY', 'PARAMETER_CONFLICT', 'OWNERSHIP_CONFLICT', 'TYPE_CONFLICT']);
  const columns = [
    { title: '差异', dataIndex: 'category', filters: Object.entries(categories).map(([value, text]) => ({ value, text })),
      onFilter: (value, row) => row.category === value, render: value => categories[value] ?? value },
    { title: 'Quiddity', dataIndex: 'externalId', render: (value, row) => value ?? row.reason ?? '—' },
    { title: '现有特征', dataIndex: 'existingIds', render: ids => ids?.join('、') || '—' },
    { title: '候选类型', dataIndex: 'candidateCodes', render: codes => codes?.join('、') || '—' },
    { title: '候选面', render: (_, row) => {
      const ids = valid(row.candidateGeometryIds);
      return <Space>
        {ids.length > 0 && <Button size="small" onClick={() => onLocate(ids)}>定位 {ids.length} 个面</Button>}
        {onDraft && draftCategories.has(row.category) && ids.length > 0 && ids.length <= 30 && (row.scope === 'face_set' || !row.externalId) &&
          <Button size="small" onClick={() => onDraft(ids)}>生成算法草稿</Button>}
        {onResolve && isFeatureFusionConflict(row) && <Button size="small" onClick={() => {
          setResolution(row);
          setReason('');
        }}>核对并保留现有判断</Button>}
      </Space>;
    } },
  ];
  return <Space direction="vertical" style={{ width: '100%' }}>
    <Space wrap>
      {external && <><Tag>Quiddity 影子识别 · {statuses[external.status] ?? external.status}</Tag>
        <span>{records.length} 条外部记录</span>
        <span>{external.externalUnexplainedIndices?.length ?? 0} 个外部未解释面</span>
      </>}
      {!!uncovered.length && <Button size="small" onClick={() => onLocate(uncovered)}>查看 {uncovered.length} 个现有算法未覆盖面</Button>}
    </Space>
    {differences.length > 0 && <Table size="small" rowKey="key" columns={columns} dataSource={differences}
      pagination={{ pageSize: 10 }} scroll={{ x: 800 }}
      expandable={{ rowExpandable: row => recordById.has(row.externalId), expandedRowRender: row => <>
        {!!row.parameterConflicts?.length && <ul>{row.parameterConflicts.map(item =>
          <li key={item.parameter}>{item.parameter} · 现有 {item.existing} / 影子 {item.external} {item.unit}</li>)}</ul>}
        <MappingEvidence faceIndices={recordById.get(row.externalId)?.faces ?? []} mappings={external?.mappings} />
        <pre>{JSON.stringify(recordById.get(row.externalId), null, 2)}</pre>
      </> }} />}
    {!!fusion.nativeCandidates?.length && <Collapse items={[{ key: 'native', label: 'CATIA 原生提示 · 复核线索',
      children: <Table size="small" rowKey={row => `${row.hintId}:${row.featureId}`} dataSource={fusion.nativeCandidates}
        pagination={{ pageSize: 10 }} columns={[
          { title: '提示', dataIndex: 'hintId' }, { title: '特征', dataIndex: 'featureId' }, { title: '候选类型', dataIndex: 'code' },
          { title: '证据', dataIndex: 'status', render: value => value === 'GEOMETRY_CORROBORATED' ? '原生面与特征相交' : '建议优先复核' },
        ]} /> }]} />}
    {!!fusion.nativeSearchCandidates?.length && <Table size="small" rowKey="candidateId"
      dataSource={fusion.nativeSearchCandidates} pagination={{ pageSize: 10 }} columns={[
        { title: 'CATIA 引导几何搜索', dataIndex: 'candidateId', render: id => `未归属过渡圆角 ${id}` },
        { title: '半径（mm）', dataIndex: 'radiusMm' },
        { title: '处理', render: (_, row) => {
          const ids = valid(row.geometryCandidateIds);
          return ids.length ? <Button size="small" onClick={() => onLocate(ids)}>定位候选面</Button> : null;
        } },
      ]} />}
    <Modal open={Boolean(resolution)} title="复核影子识别冲突" okText="保存复核" cancelText="取消"
      confirmLoading={saving} okButtonProps={{ disabled: !reason.trim() }} onCancel={() => setResolution(null)}
      onOk={async () => { if (await onResolve?.(resolution.key, reason)) setResolution(null); }}>
      <p>核对两侧面、类型及尺寸后，记录保留当前加工特征判断的依据。</p>
      <Input.TextArea aria-label="复核依据" value={reason} maxLength={400} onChange={event => setReason(event.target.value)} />
    </Modal>
  </Space>;
}
