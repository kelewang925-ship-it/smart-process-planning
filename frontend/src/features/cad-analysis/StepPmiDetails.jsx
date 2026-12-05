import { Alert, Button, Input, Modal, Space, Table, Tag } from 'antd';
import { RotateLeftOutlined, RotateRightOutlined } from '@ant-design/icons';
import { useEffect, useState } from 'react';
import { stepPmiBatchPlan } from '../../api/cad/cadRequirements';
import { GEOMETRIC_TOLERANCE_LABELS as toleranceNames, recoverFrameMagnitude } from '../../api/cad/manufacturingValues';
import { issueText } from '../../api/issueText';
import { RequirementEditor } from './RequirementReview';
import { exactStepPmiFaceIds } from './stepPmiSummary';

const categories = { dimension: '尺寸', geometric_tolerance: '形位公差', datum: '基准', graphic: '图形标注' };
const statuses = { parsed: '已读取', partial: '部分读取', graphic_only: '仅图形', failed: '读取失败' };
const messages = {
  failed: 'STEP PMI 读取失败，本次结果仍可用于查看几何。',
  unknown: '未从当前 STEP 读到 PMI，源文件标注状态未确认。',
  unsupported: 'STEP 中检测到 PMI 实体，当前读取器未提取到可展示的标注。',
  graphic_only: 'STEP 中读到了图形标注。可查看已提取的原始图形及其来源。',
  partial: '部分标注字段或图形尚未导出，可检查下方的来源、状态与引用。',
};
const issueMessages = {
  PMI_EXTERNAL_REFERENCES: '当前解析仅支持独立文件，已跳过带外部引用的 STEP 的 PMI 导入。',
  PMI_TRANSFER_FAILED: 'XDE 转移失败，已使用基础几何导入。',
  PMI_READ_FAILED: 'XDE 未能完成标注读取。',
  PMI_MIXED_GRAPHICS_UNVERIFIED: '文件混用两种图形标注表达，尚未核实旧版图形能否与已读标注合并。',
  PMI_LEGACY_GRAPHIC_READ_FAILED: '旧版图形标注读取失败，仍可查看已取得的其他结果。',
};
const graphicRecognitionMessages = {
  not_configured: '当前解析环境未配置本地图形 PMI OCR。',
  no_supported_graphics: '本次未取得可供 OCR 的单标注图形。',
  unavailable: '本次图形 PMI OCR 未完成，仍可查看原始标注。',
};
const recognitionMethods = {
  OCR: 'OCR', VECTOR_MATCH: '矢量匹配', GPMI_RULE: '规则识别', AI_ASSISTED_RULE: 'AI 辅助规则',
  AI_SELECTED_TEXT: 'AI 辅助选读', ocr: 'OCR 原文', source_text: '源标注文字',
};
const symbolLabels = { ROUGHNESS_BASIC: '粗糙度基本符号', ROUGHNESS_REMOVAL: '要求去除材料', ROUGHNESS_NO_REMOVAL: '不允许去除材料' };
const previewIssues = {
  SOURCE_PLANE_UNVERIFIED: '未取得可靠的标注平面', NON_COPLANAR_CURVES: '标注含非共面曲线',
  SOURCE_CURVES_INCOMPLETE: '原始图形不完整', PREVIEW_SIZE_LIMIT: '图形超出预览大小',
};
const graphicAvailable = row => Boolean(row.presentation?.polylines?.length);
const needsFields = row => row?.status === 'confirmed' && row.review?.candidateId && !row.normalizedValue;

function candidateLabel(candidate) {
  if (candidate.rawText) return candidate.rawText;
  const fields = candidate.normalizedValue ?? candidate.recognizedFields ?? {};
  const types = fields.toleranceTypeCandidates ?? (fields.toleranceType ? [fields.toleranceType] : []);
  const value = [types.map(type => toleranceNames[type] ?? type).join(' / '), fields.parameter, fields.value ?? fields.nominalValue ?? recoverFrameMagnitude(candidate),
    fields.unit === 'um' ? 'μm' : fields.unit, fields.label, ...(fields.datumReferences ?? []).map(ref => ref.label)].filter(part => part != null && part !== '');
  return value.join(' · ') || candidate.symbols?.map(symbol => symbolLabels[symbol.symbolId] ?? symbol.symbolId).join(' / ') || '待补字段';
}

function RecognitionEntries({ entries, requirement, compact = false }) {
  if (!entries.length && !requirement) return <span className="muted">暂无识别结果</span>;
  const shown = compact ? entries.slice(0, 2) : entries;
  const status = requirement?.status ?? 'pending';
  const [statusLabel, statusColor] = { confirmed: ['已确认', 'green'], not_applicable: ['不适用'], pending: ['待核对'] }[status];
  return <div className="cad-pmi-recognition">
    <div><Tag color={statusColor}>{statusLabel}</Tag>{requirement?.conflict && <Tag color="warning">有冲突</Tag>}
      {needsFields(requirement) && <Tag color="orange">待补字段</Tag>}</div>
    {status === 'confirmed' && <div className="cad-pmi-recognition-entry"><strong>{requirement.value}</strong><small>确认值</small></div>}
    {shown.map(({ id, label, method }) => <div className="cad-pmi-recognition-entry" key={id}>
      <strong>{label}</strong><small>{recognitionMethods[method] ?? method}</small>
    </div>)}
    {shown.length < entries.length && <small className="muted">另有 {entries.length - shown.length} 条，展开核对</small>}
  </div>;
}

export function valueLabel(row) {
  const dimension = row.dimension;
  if (dimension) {
    const { type, unit, nominalValue, lowerLimit, upperLimit, lowerDeviation, upperDeviation } = dimension;
    const symbol = type.includes('Diameter') ? '⌀' : type.includes('Radius') ? 'R' : '';
    const signed = value => value == null ? '—' : `${value >= 0 ? '+' : ''}${value}`;
    const deviation = lowerDeviation != null || upperDeviation != null ? ` (${signed(lowerDeviation)} / ${signed(upperDeviation)})` : '';
    if (lowerLimit != null || upperLimit != null) return `${symbol}${lowerLimit ?? '—'} ～ ${upperLimit ?? '—'} ${unit}`;
    return nominalValue == null ? '数值未读出' : `${symbol}${nominalValue}${deviation} ${unit === 'deg' ? '°' : unit}`;
  }
  const tolerance = row.geometricTolerance;
  if (tolerance) {
    const datums = tolerance.datumSystem.map(item => item.label).filter(Boolean);
    const name = toleranceNames[tolerance.type] ?? tolerance.type;
    return [name, tolerance.value == null ? '数值未读出' : `${tolerance.value} ${tolerance.unit}`, ...datums].join(' · ');
  }
  const texture = row.surfaceTexture;
  if (Number.isFinite(texture?.value)) return [texture.parameter, texture.value, texture.unit].filter(value => value != null).join(' ');
  return row.datum?.label ?? row.presentation?.name ?? row.semanticName ?? '—';
}

export default function StepPmiDetails({ pmi, jobId, review, requirements = [], loadPreviews, picked, onLocate, onViewGraphic,
  onReview, onSaveReview, onConfirmAll, reviewBusy, reviewError, clearReviewError }) {
  const [search, setSearch] = useState('');
  const [reviewFilter, setReviewFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [selectedPreview, setSelectedPreview] = useState(null);
  const [previewReviewAction, setPreviewReviewAction] = useState(null);
  const [confirmAllOpen, setConfirmAllOpen] = useState(false);
  const [previewAngle, setPreviewAngle] = useState(0);
  const [previews, setPreviews] = useState(null);
  const hasGraphics = pmi.annotations.some(graphicAvailable);
  useEffect(() => {
    if (!hasGraphics || !loadPreviews) return;
    const controller = new AbortController();
    loadPreviews(controller.signal).then(result => {
      if (!controller.signal.aborted) setPreviews(new Map((result?.previews ?? []).map(item => [item.annotationId, {
        ...item, src: item.svg ? `data:image/svg+xml,${encodeURIComponent(item.svg)}` : null,
      }])));
    }).catch(() => {
      if (!controller.signal.aborted) setPreviews(new Map());
    });
    return () => controller.abort();
  }, [hasGraphics, loadPreviews]);

  const sameSource = item => Boolean(pmi.stepSha256 && item.stepSha256 === pmi.stepSha256
    && (!jobId || !item.sourceJobId || item.sourceJobId === jobId));
  const attempts = new Map([...(pmi.recognition ?? []), ...(review?.pmiRecognition ?? [])].filter(sameSource)
    .map(item => [item.annotationId, item]));
  const candidates = (pmi.manufacturingCandidates ?? []).filter(sameSource);
  const entriesById = new Map();
  function addEntry(annotationId, label, method) {
    const list = entriesById.get(annotationId) ?? [];
    if (!list.some(entry => entry.label === label && entry.method === method)) {
      list.push({ id: `${list.length}:${method}`, label, method });
      entriesById.set(annotationId, list);
    }
  }
  for (const candidate of [...candidates, ...[...attempts.values()].flatMap(attempt => attempt.candidates ?? [])]) {
    addEntry(candidate.annotationId, candidateLabel(candidate), candidate.recognitionMethod ?? '图形识别');
  }
  for (const attempt of attempts.values()) {
    if (attempt.selectedText) addEntry(attempt.annotationId, attempt.selectedText, 'AI_SELECTED_TEXT');
    for (const entry of attempt.texts ?? []) {
      if (entry.text?.trim()) addEntry(attempt.annotationId, entry.text, /^ocr$/i.test(entry.source) ? 'ocr' : entry.source);
    }
  }
  const requirementsById = new Map(requirements.map(row => [row.id, row]));
  const { eligible, pendingCount } = onConfirmAll ? stepPmiBatchPlan(requirements) : { eligible: [], pendingCount: 0 };
  const recognition = (id, compact) => <RecognitionEntries entries={entriesById.get(id) ?? []}
    requirement={requirementsById.get(id)} compact={compact} />;
  const query = search.trim().toLowerCase();
  const rows = pmi.annotations.filter(row => {
    const requirement = requirementsById.get(row.annotationId);
    if (reviewFilter === 'pending' && (requirement?.status ?? 'pending') !== 'pending') return false;
    if (reviewFilter === 'incomplete' && !needsFields(requirement)) return false;
    return !query || [
      categories[row.annotationType], valueLabel(row), row.presentation?.sourceCategory, row.semanticName, row.annotationId, ...exactStepPmiFaceIds(row),
      requirement?.value, ...(entriesById.get(row.annotationId) ?? []).map(entry => entry.label),
    ].some(value => value?.toLowerCase().includes(query));
  });
  const frameCandidates = new Map(candidates.filter(candidate => candidate.layout)
    .map(candidate => [candidate.annotationId, candidate]));
  const glyphCandidates = new Map(candidates.filter(candidate => candidate.symbols?.length)
    .map(candidate => [candidate.annotationId, candidate]));
  const showInModel = id => <Button type="link" size="small" onClick={() => onViewGraphic(id)}>在三维中查看</Button>;
  function openPreview(annotationId) {
    setPreviewAngle(0);
    setPreviewReviewAction(null);
    setSelectedPreview(annotationId);
  }
  const rotatePreview = degrees => setPreviewAngle(angle => (angle + degrees) % 360);
  const previewRequirement = requirementsById.get(selectedPreview);
  const editingPreview = Boolean(previewRequirement && previewReviewAction && onSaveReview);
  async function savePreviewReview(values) {
    if (await onSaveReview(values)) setPreviewReviewAction(null);
  }
  function toggleReviewFilter(filter) {
    setReviewFilter(current => current === filter ? 'all' : filter);
    setPage(1);
  }
  function reviewActions(annotationId, fromPreview = false) {
    const requirement = requirementsById.get(annotationId);
    if (!requirement) return '—';
    if (!onReview && !onSaveReview) return <span className="muted">仅查看</span>;
    function start(intent) {
      clearReviewError?.();
      if (onSaveReview && (fromPreview || previews?.get(annotationId)?.src)) {
        if (!fromPreview) openPreview(annotationId);
        setPreviewReviewAction(intent);
        return;
      }
      if (fromPreview) setSelectedPreview(null);
      onReview?.(requirement, intent);
    }
    return <Space wrap size={fromPreview ? 8 : 4}>
      {requirement.status === 'pending' && <Button size="small" type={fromPreview ? 'primary' : 'link'}
        autoInsertSpace={false} disabled={reviewBusy} onClick={() => start('confirm')}>确认</Button>}
      <Button size="small" type={fromPreview ? 'default' : 'link'} autoInsertSpace={false} disabled={reviewBusy} onClick={() => start('edit')}>
        {needsFields(requirement) ? '补全' : '修改'}</Button>
    </Space>;
  }
  const columns = [
    { title: '类型', dataIndex: 'annotationType', filters: Object.entries(categories).map(([value, text]) => ({ value, text })),
      onFilter: (value, row) => row.annotationType === value, render: value => categories[value] },
    { title: '标注', render: (_, row) => valueLabel(row) },
    { title: '读取状态', dataIndex: 'parseStatus', render: status => <Tag>{statuses[status]}</Tag> },
    { title: '原始图形', width: 182, render: (_, row) => {
      if (!graphicAvailable(row)) return row.presentation?.status === 'partial' ? '原始图形不完整' : '无图形';
      const preview = previews?.get(row.annotationId);
      return <div className="cad-pmi-original">
        {preview?.src ? <button type="button" className="cad-pmi-thumbnail" aria-label={`放大原始图形 ${row.annotationId}`}
          onClick={() => openPreview(row.annotationId)}><img src={preview.src} alt="" /></button>
          : <small className="muted">{!previews && loadPreviews ? '正在生成二维预览' : previewIssues[preview?.issue] ?? '无可用二维预览'}</small>}
        {showInModel(row.annotationId)}
      </div>;
    } },
    { title: '识别结果', width: 235, render: (_, row) => recognition(row.annotationId, true) },
    { title: '几何引用', render: (_, row) => {
      const ids = exactStepPmiFaceIds(row);
      return ids.length ? <Button type="link" size="small" onClick={() => onLocate(ids)}>
        定位 {ids.length} 个面{row.mappingStatus === 'partial' ? '（部分匹配）' : ''}
      </Button> : row.references.some(reference => reference.mappingStatus === 'ambiguous') ? '面引用有歧义'
        : row.references.length ? '引用暂不能定位到面' : '未取得引用';
    } },
    { title: '操作', width: 116, render: (_, row) => reviewActions(row.annotationId) },
  ];
  return <Space direction="vertical" size="middle" style={{ width: '100%' }}>
    {messages[pmi.status] && <Alert showIcon type={pmi.status === 'failed' ? 'warning' : 'info'}
      message={messages[pmi.status]} description={issueMessages[pmi.issue] ?? graphicRecognitionMessages[pmi.graphicRecognition?.status]} />}
    {pmi.annotations.length > 0 && <div className="cad-pmi-table-controls">
      <Input allowClear aria-label="搜索 STEP PMI" placeholder="搜索标注、类型或面号"
        value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} />
      <Button type={reviewFilter === 'pending' ? 'primary' : 'default'} aria-pressed={reviewFilter === 'pending'}
        onClick={() => toggleReviewFilter('pending')}>仅看未确认</Button>
      <Button type={reviewFilter === 'incomplete' ? 'primary' : 'default'} aria-pressed={reviewFilter === 'incomplete'}
        onClick={() => toggleReviewFilter('incomplete')}>待补字段</Button>
      {onConfirmAll && <Button disabled={reviewBusy || !eligible.length && !pendingCount}
        onClick={() => { clearReviewError?.(); setConfirmAllOpen(true); }}>全部确认</Button>}
    </div>}
    <Table size="small" rowKey="annotationId" columns={columns} dataSource={rows}
      pagination={{ current: page, pageSize: 10, onChange: setPage }}
      rowClassName={row => exactStepPmiFaceIds(row).some(face => picked.includes(face)) ? 'ant-table-row-selected' : ''}
      expandable={{ expandedRowRender: row => {
        const { polylines, ...presentation } = row.presentation ?? {};
        const details = polylines ? { ...row, presentation: { ...presentation, polylineCount: polylines.length } } : row;
        const frame = frameCandidates.get(row.annotationId);
        const glyph = glyphCandidates.get(row.annotationId);
        const issue = pmi.graphicRecognition?.frameIssues?.[row.annotationId];
        return <>
          {entriesById.has(row.annotationId) && <section className="cad-pmi-evidence">
            <h4>识别证据</h4>{recognition(row.annotationId, false)}
          </section>}
          {frame && <section>
            <h4>矢量公差框 · 待核对</h4>
            <table><thead><tr><th>格</th><th>类型</th><th>工程符号</th><th>OCR 原文</th><th>源曲线</th></tr></thead>
              <tbody>{frame.layout.rows.flat().map(cell => <tr key={cell.cellId}>
                <td>{cell.cellId}</td><td>{{ type: '公差类型', value: '公差数值', datum: '基准' }[cell.role] ?? '待核对'}</td>
                <td>{cell.symbols?.map(symbol => symbol.symbolId).join(' / ') || cell.symbol?.symbolId || '—'}</td>
                <td>{cell.readings?.map(reading => reading.text).join(' / ') || '—'}</td>
                <td>{cell.sourceStrokeIds.join('、') || '—'}</td>
              </tr>)}</tbody></table>
            {!!frame.issues.length && <ul>{frame.issues.map(code => <li key={code}>{issueText(code)}</li>)}</ul>}
            <details><summary>字段与坐标证据</summary><pre className="cad-analysis-json">{JSON.stringify(frame, null, 2)}</pre></details>
          </section>}
          {issue && <p>{issueText(issue, '公差框需按原图人工核对。')}</p>}
          {glyph && <section>
            <h4>矢量符号 · 待核对</h4>
            <ul>{glyph.symbols.map(symbol => <li key={symbol.symbolId}>
              {symbol.symbolId} · 源曲线 {symbol.sourceStrokeIds.join('、')}
            </li>)}</ul>
            {glyph.readings?.some(reading => reading.text) && <p>
              OCR 原文 {glyph.readings.map(reading => reading.text).filter(Boolean).join(' / ')}
            </p>}
            {!!glyph.issues?.length && <ul>{glyph.issues.map(code => <li key={code}>{issueText(code)}</li>)}</ul>}
            <details><summary>字段与坐标证据</summary><pre className="cad-analysis-json">{JSON.stringify(glyph, null, 2)}</pre></details>
          </section>}
          <pre className="cad-analysis-json">{JSON.stringify(details, null, 2)}</pre>
        </>;
      } }}
      locale={{ emptyText: query ? '没有匹配的 STEP 标注' : {
        pending: '没有待核对的 STEP 标注', incomplete: '没有待补字段的 STEP 标注', all: '本次无可列出的 STEP 标注',
      }[reviewFilter] }}
      scroll={{ x: 916 }} />
    <Modal open={confirmAllOpen} title="全部确认 STEP PMI" okText="确认可采用项" cancelText="取消"
      okButtonProps={{ disabled: !eligible.length }} confirmLoading={reviewBusy}
      onCancel={() => { if (!reviewBusy) { clearReviewError?.(); setConfirmAllOpen(false); } }}
      onOk={async () => { if (await onConfirmAll()) setConfirmAllOpen(false); }}>
      {reviewError && <Alert type="error" showIcon message="批量确认未完成" description={reviewError} />}
      <p>当前作业共 {eligible.length} 条可确认，{pendingCount} 条需要逐条核对。批量确认涵盖全部页面。</p>
      {!!eligible.length && <ul className="cad-pmi-batch-list" aria-label="可确认的标注">
        {eligible.map(({ row, displayValue, reason, structured }) => <li key={row.id}>
          <span>{row.name} · {row.id} · {reason}{!structured && ' · 确认原文，待补字段'}</span><strong>{displayValue}</strong>
        </li>)}
      </ul>}
      {pendingCount > 0 && <p className="muted">候选不完整、有冲突或适用范围未核实的条目会保留待核对。</p>}
    </Modal>
    <Modal open={Boolean(selectedPreview)} title={selectedPreview ? `原始图形 · ${selectedPreview}` : '原始图形'}
      onCancel={() => { if (!reviewBusy) { clearReviewError?.(); setSelectedPreview(null); } }} footer={null} width={editingPreview ? 980 : 860}>
      {selectedPreview && <div className="cad-pmi-compare" data-editing={editingPreview}>
        <div className="cad-pmi-compare-graphic">
          <Space size={8} role="group" aria-label="原始图形旋转">
            <Button size="small" icon={<RotateLeftOutlined aria-hidden="true" />} onClick={() => rotatePreview(-90)}>左旋转</Button>
            <Button size="small" icon={<RotateRightOutlined aria-hidden="true" />} onClick={() => rotatePreview(90)}>右旋转</Button>
          </Space>
          <div className="cad-pmi-compare-image" data-sideways={previewAngle % 180 !== 0}>
            <img src={previews?.get(selectedPreview)?.src} alt={`STEP PMI 原始图形 ${selectedPreview}`}
              style={{ transform: `rotate(${previewAngle}deg)` }} />
          </div>
        </div>
        <section className="cad-pmi-compare-review"><h4>识别结果</h4>{recognition(selectedPreview, editingPreview)}
          {editingPreview ? <RequirementEditor key={`${selectedPreview}:${previewReviewAction}`} row={{ ...previewRequirement, pmiReviewAction: previewReviewAction }}
            inline hasOriginalGraphic={Boolean(previews?.get(selectedPreview)?.src)}
            busy={reviewBusy} saveError={reviewError} onClearSaveError={clearReviewError}
            onClose={() => { clearReviewError?.(); setPreviewReviewAction(null); }} onSave={savePreviewReview} />
            : <Space className="cad-pmi-compare-actions" wrap size={8}>
              {reviewActions(selectedPreview, true)}
              <Button type="link" size="small" onClick={() => { setSelectedPreview(null); onViewGraphic(selectedPreview); }}>在三维中查看</Button>
            </Space>}
        </section>
      </div>}
    </Modal>
  </Space>;
}
