import { AppstoreOutlined, FileOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Checkbox, Empty, Input, Pagination, Progress, Tag } from 'antd';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { publicationPercent, requirementCompletionText } from '../../api/cad/cadPublication';
import CadArchiveIntake from './CadArchiveIntake';
import { formatCadDimensions } from './formatCadDimensions';
import './cad-archives.css';

const ModelPreview = lazy(() => import('./CadArchivePreview'));
const pageSize = 6;
const initialFilters = { query: '', status: '', format: '', sort: 'recent', latestOnly: true };
const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
const recent = (a, b) => (Date.parse(b.updatedAt ?? b.createdAt) || 0) - (Date.parse(a.updatedAt ?? a.createdAt) || 0);
const comparators = {
  recent,
  coverage: (a, b) => (b.preview?.areaCoverage ?? -1) - (a.preview?.areaCoverage ?? -1) || recent(a, b),
  faces: (a, b) => (b.preview?.faceCount ?? -1) - (a.preview?.faceCount ?? -1) || recent(a, b),
  name: (a, b) => archiveName(a).localeCompare(archiveName(b), 'zh-CN') || recent(a, b),
};
const savedAt = value => Number.isFinite(Date.parse(value)) ? dateTime.format(new Date(value)) : '—';
const hasCoverage = value => Number.isFinite(value) && value >= 0 && value <= 1;
const needsReview = row => row.status !== 'published' && Boolean(row.pendingRequirements || row.blockingRequirements || row.blockingIssueCount);
const archiveStatuses = {
  pending_analysis: { label: '待解析', tone: 'pending', hint: '文件已上传，等待开始解析' },
  analyzing: { label: '解析中', tone: 'saved', hint: '正在生成三维模型与加工特征' },
  analysis_failed: { label: '解析失败', tone: 'failed', hint: '打开解析页查看失败原因' },
  ready_to_archive: { label: '待归档', tone: 'review', hint: '核对解析结果后保存到档案' },
  review: { label: '待核对', tone: 'review' },
  saved: { label: '已保存', tone: 'saved' },
  published: { label: '已发布', tone: 'published' },
};
const displayStatus = row => needsReview(row) ? 'review' : row.status;

function archiveName(row) {
  return row.preview?.partName || row.partNumber || row.fileName || row.id;
}

function sourceFormat(row) {
  if (row.preview?.format === 'CATIA_FOLDER') return 'CATIA 识别包';
  const format = row.preview?.format ?? row.fileName?.split('.').at(-1);
  if (/^catpart$/i.test(format)) return 'CATPart';
  if (/^(step|stp)$/i.test(format)) return 'STEP';
  return row.preview?.format ?? '';
}

function PreviewMessage({ children, file = false }) {
  return <div className="cad-archive-preview-message" role="status">
    {file ? <FileOutlined aria-hidden="true" /> : <AppstoreOutlined aria-hidden="true" />}{children}
  </div>;
}

function ArchivePreview({ row, api }) {
  const area = useRef(null);
  const [visible, setVisible] = useState(!window.IntersectionObserver);
  const { jobId, preview } = row;
  const status = archiveStatuses[displayStatus(row)] ?? archiveStatuses.saved;
  const modelJobId = !row.analysisTask || row.status === 'ready_to_archive' ? jobId : null;
  const format = sourceFormat(row);

  useEffect(() => {
    if (visible || !modelJobId) return;
    const observer = new window.IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setVisible(true);
    }, { rootMargin: '120px' });
    observer.observe(area.current);
    return () => observer.disconnect();
  }, [visible, modelJobId]);

  const loading = <PreviewMessage>正在加载模型</PreviewMessage>;
  return <div className="cad-archive-preview" ref={area}>
    {modelJobId ? visible ? <Suspense fallback={loading}>
      <ModelPreview api={api} jobId={modelJobId} label={`${archiveName(row)}三维模型`} />
    </Suspense> : loading : <PreviewMessage file={row.analysisTask}>{status.hint ?? '暂无模型预览'}</PreviewMessage>}
    <div className="cad-archive-preview-badges">
      <div className="cad-archive-preview-source">
        {format && <span>{format}</span>}{preview?.engine && <span>{preview.engine}</span>}
      </div>
      <Tag className={`is-${status.tone}`}>{status.label}</Tag>
    </div>
  </div>;
}

function ArchiveCard({ row, api, path, actions }) {
  const { preview, fileName, partNumber, confirmedFeatures, version, owner } = row;
  const savedTime = row.updatedAt ?? row.createdAt;
  const name = archiveName(row);
  const coverage = preview?.areaCoverage;
  const coverageText = publicationPercent(coverage, 0.7);
  const requirements = row.publicationMetrics?.requirements;
  const taskHelp = row.analysisError ?? (row.status === 'ready_to_archive' ? archiveStatuses.ready_to_archive.hint : null);
  const details = [fileName !== name && fileName, preview?.material, formatCadDimensions(preview?.sizeMm)].filter(Boolean);
  return <article className="cad-archive-card">
    <ArchivePreview row={row} api={api} />
    <div className="cad-archive-body">
      <div className="cad-archive-title">
        <h2 title={name}>{name}</h2>
        {partNumber && partNumber !== name && <span>{partNumber}</span>}
      </div>
      {!!details.length && <div className="cad-archive-meta" title={details.join(' · ')}>{details.join(' · ')}</div>}
      {row.analysisTask ? taskHelp && <p className="cad-archive-task-help">{taskHelp}</p> : <>
        <dl className="cad-archive-facts">
          <div><dt>几何面</dt><dd>{preview?.faceCount ?? '—'}</dd></div>
          <div><dt>已确认特征</dt><dd>{confirmedFeatures ?? '—'}</dd></div>
          <div><dt>档案版本</dt><dd>{version != null ? `V${version}` : '—'}</dd></div>
        </dl>
        <div className="cad-archive-coverage">
          <div><span>面覆盖率（面积加权）</span><strong>{coverageText}</strong></div>
          {hasCoverage(coverage) && <Progress percent={coverage * 100} showInfo={false} size="small" aria-label="面覆盖率" />}
        </div>
        {requirements && <div className="cad-archive-coverage">
          <div><span>必核制造要求完成率</span>
            <strong>{requirements.total ? `${requirementCompletionText(requirements)}（${requirements.completed}/${requirements.total}）` : '无必核项'}</strong></div>
        </div>}
        {row.pendingRequirements > 0 && <div className="cad-archive-review">
          <span>{row.pendingRequirements} 项待核制造要求</span>
          {row.blockingRequirements > 0 && <Tag color="warning">{row.blockingRequirements} 项必核待处理</Tag>}
        </div>}
      </>}
    </div>
    <footer className="cad-archive-footer">
      <div className="cad-archive-saved">{owner && <span>{owner}</span>}
        <time dateTime={savedTime}>{savedAt(savedTime)}</time></div>
      <div className="cad-archive-card-actions">
        {!row.analysisTask && <Link className="cad-archive-link" to={path}>打开档案</Link>}{actions}
      </div>
    </footer>
  </article>;
}

export default function CadArchiveList({ rows: allRows, api, resultPath, renderActions, onCreate, onExport }) {
  const [filters, setFilters] = useState(initialFilters);
  const [page, setPage] = useState(1);
  const [intakeOpen, setIntakeOpen] = useState(false);
  const rows = filters.latestOnly ? allRows.filter(row => row.isLatestVersion !== false) : allRows;
  const formats = [...new Set(rows.map(sourceFormat).filter(Boolean))].sort();
  const coverage = rows.map(row => row.preview?.areaCoverage).filter(hasCoverage);
  const latest = rows.reduce((newest, row) => !row.analysisTask && (!newest || recent(newest, row) > 0) ? row : newest, null);
  const publishedCount = rows.filter(row => row.status === 'published').length;
  const reviewCount = rows.filter(needsReview).length;
  const tasks = rows.filter(row => row.analysisTask);
  const pendingCount = tasks.filter(row => row.status === 'pending_analysis').length;
  const query = filters.query.trim().toLowerCase();
  const filtered = rows.filter(row => {
    const status = displayStatus(row);
    return (!filters.status || filters.status === status) && (!filters.format || filters.format === sourceFormat(row))
      && [archiveName(row), row.partNumber, row.fileName, row.id].some(value => String(value ?? '').toLowerCase().includes(query));
  }).sort(comparators[filters.sort]);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const visibleRows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const exportRows = filtered.filter(row => !row.analysisTask);
  const update = (name, value) => { setFilters({ ...filters, [name]: value }); setPage(1); };
  const reset = () => { setFilters(initialFilters); setPage(1); };
  function closeIntake() {
    setIntakeOpen(false);
  }
  async function createIntake(data) {
    await onCreate(data);
    setFilters(current => ({ ...initialFilters, status: 'pending_analysis', latestOnly: current.latestOnly }));
    setPage(1);
    closeIntake();
  }
  const metrics = [
    ['档案总数', rows.length - tasks.length, pendingCount ? `另有 ${pendingCount} 份待解析` : `最近保存 ${savedAt(latest?.updatedAt ?? latest?.createdAt)}`, 'total'],
    ['已发布', publishedCount, '已关联工艺任务', 'published'],
    ['待核对', reviewCount, '存在待核制造要求或发布阻断项', 'review'],
    ['平均面覆盖率', coverage.length ? percent.format(coverage.reduce((sum, value) => sum + value, 0) / coverage.length) : '—',
      `按有面积数据的 ${coverage.length} 份档案统计`, 'coverage'],
  ];

  return <section className="cad-archives" aria-labelledby="cad-archives-heading">
    <header className="cad-archives-heading">
      <div><h1 id="cad-archives-heading">零件解析档案</h1>
        <p>默认显示每个零件的最新档案。</p></div>
      <div className="cad-archives-actions">
        {onCreate && <Button type="primary" icon={<PlusOutlined />} aria-haspopup="dialog" aria-expanded={intakeOpen}
          aria-controls={intakeOpen ? 'cad-archive-intake' : undefined} onClick={() => setIntakeOpen(true)}>新建解析任务</Button>}
        <Button disabled={!exportRows.length} onClick={() => onExport(exportRows)}>导出档案清单</Button>
      </div>
    </header>
    {onCreate && <CadArchiveIntake open={intakeOpen} onCreate={createIntake} onCancel={closeIntake} />}
    <dl className="cad-archive-metrics">
      {metrics.map(([label, value, hint, tone]) => <div className={`cad-archive-metric is-${tone}`} key={label}>
        <dt>{label}</dt><dd><strong>{value}</strong><span>{hint}</span></dd>
      </div>)}
    </dl>
    <section className="cad-archive-panel" aria-label="档案列表">
      <div className="cad-archive-filters">
        <div className="cad-archive-filter cad-archive-search">
          <label htmlFor="cad-archive-search">搜索</label>
          <Input id="cad-archive-search" type="search" placeholder="零件名称 / 编号 / 文件名"
            value={filters.query} onChange={event => update('query', event.target.value)} />
        </div>
        <div className="cad-archive-filter">
          <label htmlFor="cad-archive-status">状态</label>
          <select id="cad-archive-status" value={filters.status} onChange={event => update('status', event.target.value)}>
            <option value="">全部状态</option>{Object.entries(archiveStatuses).map(([value, { label }]) =>
              <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="cad-archive-filter">
          <label htmlFor="cad-archive-format">来源格式</label>
          <select id="cad-archive-format" value={filters.format} onChange={event => update('format', event.target.value)}>
            <option value="">全部格式</option>{formats.map(format => <option key={format}>{format}</option>)}
          </select>
        </div>
        <div className="cad-archive-filter">
          <label htmlFor="cad-archive-sort">排序</label>
          <select id="cad-archive-sort" value={filters.sort} onChange={event => update('sort', event.target.value)}>
            <option value="recent">最近保存</option><option value="coverage">面覆盖率</option>
            <option value="faces">几何面数量</option><option value="name">零件名称</option>
          </select>
        </div>
        <Button onClick={reset} disabled={filters === initialFilters}>重置</Button>
        <div className="cad-archive-filter-summary">
          <Checkbox checked={filters.latestOnly} onChange={event => update('latestOnly', event.target.checked)}>仅显示最新版本</Checkbox>
          <span className="cad-archive-count" role="status">{filtered.length === rows.length
            ? `共 ${rows.length} 条记录` : `筛选出 ${filtered.length} / ${rows.length} 条记录`}</span>
        </div>
      </div>
      {visibleRows.length ? <div className="cad-archive-grid">{visibleRows.map(row =>
        <ArchiveCard key={row.id} row={row} api={api} path={resultPath(row.id)} actions={renderActions(row)} />)}
      </div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={rows.length ? '没有符合筛选条件的档案' : '暂无零件解析档案'} />}
      {filtered.length > pageSize && <Pagination className="cad-archive-pages" current={currentPage} pageSize={pageSize}
        showSizeChanger={false} total={filtered.length} onChange={setPage} />}
    </section>
  </section>;
}
