import { Alert, Button, Input, Space, Table, Tag } from 'antd';
import { useState } from 'react';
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
const glyphIssueMessages = {
  DATUM_REFERENCE_UNRESOLVED: '待核对基准几何引用',
  DATUM_LABEL_CONFLICT: '不同方向的基准字母读数冲突',
  DATUM_LABEL_UNRESOLVED: '未取得可靠的基准字母',
  SURFACE_TEXTURE_INTERPRETATION_UNCONFIRMED: '待核对粗糙度参数、单位及适用标准',
};
const toleranceNames = {
  Flatness: '平面度', Straightness: '直线度', Roundness: '圆度', Cylindricity: '圆柱度', Circularity: '圆度',
  Parallelism: '平行度', Perpendicularity: '垂直度', Angularity: '倾斜度', Position: '位置度',
  Concentricity: '同心度', Coaxiality: '同轴度', CircularRunout: '圆跳动', TotalRunout: '全跳动',
  ProfileOfLine: '线轮廓度', ProfileOfSurface: '面轮廓度', Symmetry: '对称度',
};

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

export default function StepPmiDetails({ pmi, picked, onLocate, onViewGraphic }) {
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const rows = query ? pmi.annotations.filter(row => [
    categories[row.annotationType], valueLabel(row), row.presentation?.sourceCategory, row.semanticName, row.annotationId, ...exactStepPmiFaceIds(row),
  ].some(value => value?.toLowerCase().includes(query))) : pmi.annotations;
  const frameCandidates = new Map((pmi.manufacturingCandidates ?? [])
    .filter(candidate => candidate.layout && candidate.stepSha256 === pmi.stepSha256)
    .map(candidate => [candidate.annotationId, candidate]));
  const glyphCandidates = new Map((pmi.manufacturingCandidates ?? [])
    .filter(candidate => candidate.symbols?.length && candidate.stepSha256 === pmi.stepSha256)
    .map(candidate => [candidate.annotationId, candidate]));
  const columns = [
    { title: '类型', dataIndex: 'annotationType', filters: Object.entries(categories).map(([value, text]) => ({ value, text })),
      onFilter: (value, row) => row.annotationType === value, render: value => categories[value] },
    { title: '标注', render: (_, row) => valueLabel(row) },
    { title: '读取状态', dataIndex: 'parseStatus', render: status => <Tag>{statuses[status]}</Tag> },
    { title: '表现', dataIndex: 'representationTypes', render: (types, row) => row.presentation?.polylines?.length
      ? <Button type="link" size="small" onClick={() => onViewGraphic(row.annotationId)}>查看原始图形</Button>
      : row.presentation?.status === 'partial' ? '原始图形不完整'
      : types.map(type => type === 'semantic' ? '语义' : '图形').join(' / ') || '—' },
    { title: '几何引用', render: (_, row) => {
      const ids = exactStepPmiFaceIds(row);
      return ids.length ? <Button type="link" size="small" onClick={() => onLocate(ids)}>
        定位 {ids.length} 个面{row.mappingStatus === 'partial' ? '（部分匹配）' : ''}
      </Button> : row.references.some(reference => reference.mappingStatus === 'ambiguous') ? '面引用有歧义'
        : row.references.length ? '引用暂不能定位到面' : '未取得引用';
    } },
  ];
  return <Space direction="vertical" size="middle" style={{ width: '100%' }}>
    {messages[pmi.status] && <Alert showIcon type={pmi.status === 'failed' ? 'warning' : 'info'}
      message={messages[pmi.status]} description={issueMessages[pmi.issue] ?? graphicRecognitionMessages[pmi.graphicRecognition?.status]} />}
    {pmi.annotations.length > 0 && <Input allowClear aria-label="搜索 STEP PMI" placeholder="搜索标注、类型或面号"
      value={search} onChange={event => setSearch(event.target.value)} />}
    <Table size="small" rowKey="annotationId" columns={columns} dataSource={rows} pagination={{ pageSize: 10 }}
      rowClassName={row => exactStepPmiFaceIds(row).some(face => picked.includes(face)) ? 'ant-table-row-selected' : ''}
      expandable={{ expandedRowRender: row => {
        const { polylines, ...presentation } = row.presentation ?? {};
        const details = polylines ? { ...row, presentation: { ...presentation, polylineCount: polylines.length } } : row;
        const frame = frameCandidates.get(row.annotationId);
        const glyph = glyphCandidates.get(row.annotationId);
        const issue = pmi.graphicRecognition?.frameIssues?.[row.annotationId];
        return <>
          {frame && <section>
            <h4>矢量公差框 · 待核对</h4>
            <table><thead><tr><th>格</th><th>类型</th><th>工程符号</th><th>OCR 原文</th><th>源曲线</th></tr></thead>
              <tbody>{frame.layout.rows.flat().map(cell => <tr key={cell.cellId}>
                <td>{cell.cellId}</td><td>{{ type: '公差类型', value: '公差数值', datum: '基准' }[cell.role] ?? '待核对'}</td>
                <td>{cell.symbol?.symbolId ?? '—'}</td><td>{cell.readings?.map(reading => reading.text).join(' / ') || '—'}</td>
                <td>{cell.sourceStrokeIds.join('、') || '—'}</td>
              </tr>)}</tbody></table>
            <p>{frame.issues.join('、')}</p>
            <details><summary>字段与坐标证据</summary><pre className="cad-analysis-json">{JSON.stringify(frame, null, 2)}</pre></details>
          </section>}
          {issue && <p>公差框待核对 · {issue}</p>}
          {glyph && <section>
            <h4>矢量符号 · 待核对</h4>
            <ul>{glyph.symbols.map(symbol => <li key={symbol.symbolId}>
              {symbol.symbolId} · 源曲线 {symbol.sourceStrokeIds.join('、')}
            </li>)}</ul>
            {glyph.readings?.some(reading => reading.text) && <p>
              OCR 原文 {glyph.readings.map(reading => reading.text).filter(Boolean).join(' / ')}
            </p>}
            {!!glyph.issues?.length && <p>{glyph.issues.map(code => glyphIssueMessages[code] ?? code).join('、')}</p>}
            <details><summary>字段与坐标证据</summary><pre className="cad-analysis-json">{JSON.stringify(glyph, null, 2)}</pre></details>
          </section>}
          <pre className="cad-analysis-json">{JSON.stringify(details, null, 2)}</pre>
        </>;
      } }}
      locale={{ emptyText: query ? '没有匹配的 STEP 标注' : '本次无可列出的 STEP 标注' }} scroll={{ x: 650 }} />
  </Space>;
}
