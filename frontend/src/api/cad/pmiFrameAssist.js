import { randomBytes } from 'node:crypto';

function frameObservations(layout) {
  const observations = [];
  for (const cell of layout.rows.flat().slice(0, 24)) {
    const symbols = cell.symbols ?? (cell.symbol ? [cell.symbol] : []);
    for (const type of symbols.flatMap(symbol => symbol.types ?? [])) {
      if (/^[A-Za-z]{1,40}$/.test(type)) observations.push({ cellId: cell.cellId, type });
    }
    for (const { fields } of cell.readings ?? []) {
      if (Number.isFinite(fields?.value) && fields.value >= 0) {
        observations.push({ cellId: cell.cellId, value: fields.value,
          ...(['mm', 'deg'].includes(fields.unit) && { unit: fields.unit }) });
      } else if (typeof fields?.label === 'string' && /^[A-Z](?:-[A-Z]){0,4}$/.test(fields.label)) {
        observations.push({ cellId: cell.cellId, label: fields.label });
      }
    }
  }
  return [...new Map(observations.map(item => [JSON.stringify(item), item])).values()]
    .slice(0, 32).map((item, index) => ({ ...item, evidenceId: 'E' + (index + 1) }));
}

async function suggest(gateway, definitionId, candidate, evidence) {
  const annotationId = candidate.annotationId;
  const response = { annotationId, candidateId: candidate.candidateId, channel: 'text', selections: [] };
  if (!evidence.length) return { ...response, status: 'no_usable_evidence' };
  const sessionId = randomBytes(12).toString('hex');
  const signal = AbortSignal.timeout(20_000);
  const prompt = [
    '只审阅以下一条制造标注的结构化文本证据。未提供图片。不要调用工具，不推定数值、单位、公差类型或适用标准。',
    '只返回 JSON 对象 {"selections":["E1"]}，不确定时使用空数组。只引用实际支持的证据 ID。',
    JSON.stringify({ issues: candidate.issues.filter(issue => /^[A-Z_]{1,64}$/.test(issue)), evidence }),
  ].join('\n');
  try {
    let text = '';
    for await (const event of gateway.execute({ definitionId, sessionId, signal, prompt })) {
      if (event.type === 'process' && event.phase === 'tool') return { ...response, status: 'unexpected_tool_call' };
      if (event.type === 'delta') text += event.text;
      if (event.type === 'final') text = event.text;
      if (text.length > 1024) return { ...response, status: 'invalid_response' };
    }
    let value;
    try { value = JSON.parse(text.trim()); } catch { return { ...response, status: 'invalid_response' }; }
    if (value == null || Object.keys(value).join(',') !== 'selections' || !Array.isArray(value.selections)
      || value.selections.length > 8 || !value.selections.every(id => evidence.some(entry => entry.evidenceId === id))) {
      return { ...response, status: 'invalid_response' };
    }
    const selections = [...new Set(value.selections)];
    return { ...response, status: selections.length ? 'validated' : 'uncertain', selections,
      evidence: evidence.filter(item => selections.includes(item.evidenceId)) };
  } catch {
    return { ...response, status: signal.aborted ? 'timeout' : 'unavailable' };
  }
}

export function reviewPmiFrames(pmi, jobId, gateway, definitionId) {
  if (!pmi?.stepSha256 || !gateway?.ready || !definitionId?.trim()) return Promise.resolve([]);
  const candidates = (pmi.manufacturingCandidates ?? []).filter(candidate =>
    candidate.sourceJobId === jobId && candidate.stepSha256 === pmi.stepSha256
    && candidate.layout && candidate.issues?.length);
  return Promise.all(candidates.slice(0, 2).map(candidate =>
    suggest(gateway, definitionId, candidate, frameObservations(candidate.layout))));
}
