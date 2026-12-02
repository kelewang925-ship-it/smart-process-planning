import { Button } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { endpoints } from '../../api/endpoints';
import { AgentResponse } from '../shared/AgentResponse';
import { AssistantConversation, AssistantIntro, AssistantTurn } from '../shared/AssistantConversation';
import { ChatInput } from '../shared/ChatControls';
import { useResource } from '../shared/business';
import { useConversationScroll } from '../shared/useConversationScroll';

const prompts = [
  '高亮全部已被使用的几何特征',
  '匹配相同的凹槽',
  '这个零件有哪些关键加工面？',
  '当前特征的参数是怎么得出的？',
];

function formatValue(value) {
  return Array.isArray(value) ? value.map(formatValue).join(' / ')
    : typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '—');
}

function actionStatus(operation) {
  if (operation.name === 'locate_manufacturing_feature') return `已定位加工特征 ${operation.featureId}`;
  if (operation.name === 'clear_highlight') return '已清除助手高亮';
  if (operation.name === 'highlight_similar_grooves') return `已高亮 ${operation.featureCount} 处同尺寸凹槽 · ${operation.faceIds.length} 个面`;
  if (operation.name === 'highlight_used_geometry') return `已高亮 ${operation.featureCount} 项已使用的几何特征 · ${operation.faceIds.length} 个面`;
  return `已高亮 ${operation.faceIds.length} 个面`;
}

export default function CadAssistantPanel({ active, reparsing, api, job, context, turns, setTurns, canReadLibrary, onApply, onPartUpdate, onShowMapping }) {
  const status = useResource(active ? endpoints.cadAssistantStatus : null, api);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const request = useRef(null);
  const log = useRef(null);
  const applyOperation = useRef(onApply);
  applyOperation.current = onApply;
  const applyPartUpdate = useRef(onPartUpdate);
  applyPartUpdate.current = onPartUpdate;
  const available = status.data?.available && !reparsing;
  const revision = useMemo(() => [busy, notice, turns], [busy, notice, turns]);
  const viewport = useConversationScroll(log, null, revision, active);

  useEffect(() => {
    return () => {
      const controller = request.current;
      request.current = null;
      controller?.abort();
    };
  }, []);

  function apply(operation) {
    setNotice(applyOperation.current(operation) ? actionStatus(operation) : '解析结果已更新，请重新提问以使用当前模型数据。');
  }

  async function send(value) {
    const question = value.trim();
    if (!available || !question || request.current) return;
    const controller = new window.AbortController();
    const history = turns.slice(-4).flatMap(turn => turn.reply ? [
      { role: 'user', text: turn.question }, { role: 'assistant', text: turn.reply.answer },
    ] : []);
    request.current = controller;
    setDraft('');
    setBusy(true);
    setNotice(null);
    viewport.jumpToLatest();
    setTurns(previous => [...previous, { question }]);
    try {
      const { partUpdate, ...reply } = await api(endpoints.askCadAssistant(job.jobId), {
        signal: controller.signal, stream: 'optional', data: { question, view: context.view, faceIds: context.faceIds,
          featureId: context.featureId, history },
      });
      if (controller.signal.aborted) throw new Error('已停止生成。');
      const partSummary = partUpdate && (partUpdate.customName ? '自定义特征 · 仅当前零件'
        : partUpdate.createdCount ? `已添加 ${partUpdate.createdCount} 项凹槽 · 仅当前零件` : '指定凹槽已纳入当前零件的加工特征');
      setTurns(previous => [...previous.slice(0, -1), { question, reply, partSummary }]);
      if (reply.operation) apply(reply.operation);
      if (partUpdate) applyPartUpdate.current(partUpdate);
    } catch (error) {
      if (request.current === controller) {
        setTurns(previous => [...previous.slice(0, -1), { question, error: controller.signal.aborted ? '已停止生成。' : error.message }]);
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  return <div className="cad-assistant" hidden={!active}>
    <AssistantConversation contextLabel="当前解析上下文" context={[
      ['模型', job.fileName], ['视图', context.view === 'geometry' ? '几何特征' : '加工特征'], ['当前', context.selection], ['阶段', context.stage],
    ]} label="解析助手对话" transcript={log} viewport={viewport} footer={<>
      <form onSubmit={event => { event.preventDefault(); void send(draft); }}>
        <ChatInput aria-label="向解析助手提问" placeholder="问加工面、参数来源，或让助手高亮…" rows={2} value={draft}
          disabled={!available || busy} onChange={event => setDraft(event.target.value)}
          sending={busy} sendLabel="发送" onStop={() => request.current?.abort()} />
      </form>
      <div className="cad-assistant-connection" data-available={Boolean(available)}>
        <span>{reparsing ? '正在重新解析，完成后可继续提问。' : status.loading ? '正在检查连接…' : status.error?.message ?? status.data?.reason ?? `${status.data?.agentName ?? '解析助手'} · 新增凹槽仅用于当前零件`}</span>
        {active && !reparsing && !status.loading && !available && <Button size="small" type="link" onClick={status.refresh}>刷新</Button>}
      </div>
    </>}>
      {!turns.length && <AssistantIntro prompts={prompts} disabled={!available || busy} onAsk={send}>
        可核对 <strong>{job.fileName}</strong> 的几何面、加工特征和参数，也可以在三维模型上高亮或定位几何面。
      </AssistantIntro>}
      {turns.map(({ question, reply, error, partSummary }, index) => <AssistantTurn key={index} question={question}>
        {reply && <>
          <AgentResponse text={reply.answer} />
          {reply.operation?.faces?.length > 0 && <section className="assistant-evidence cad-assistant-evidence">
            <header>关联几何面 <span>{reply.operation.faces.length} 个</span></header>
            {reply.operation.faces.map(face => <div className="cad-assistant-face" key={face.id}>
              <code>{face.id}</code><Button size="small" onClick={() => apply({ ...reply.operation, faceIds: [face.id], focus: true })}>定位</Button>
            </div>)}
          </section>}
          {reply.evidence?.map(item => <section className="assistant-evidence cad-assistant-evidence" key={item.id}>
            <header>{item.name} <code>{item.id}</code></header>
            {item.parameters.length > 0 && <dl className="cad-assistant-parameters">{item.parameters.map(parameter => <div key={parameter.key}>
              <dt>{parameter.label}</dt><dd>{formatValue(parameter.value)}{parameter.unit && ` ${parameter.unit}`}</dd>
            </div>)}</dl>}
            {item.definitionCode && <small className="cad-assistant-source">特征库 · {item.definitionCode}</small>}
          </section>)}
          {(reply.operation?.faceIds.length > 0 || reply.evidence?.length > 0) && <div className="assistant-actions">
            {reply.operation?.faceIds.length > 0 && <Button size="small" type="primary" onClick={() => apply(reply.operation)}>标到模型上</Button>}
            <Button size="small" onClick={onShowMapping}>看面映射表</Button>
            {canReadLibrary && <Link to="/feature-library">打开特征库</Link>}
          </div>}
          {reply.actionError && <p className="assistant-error">{reply.actionError}</p>}
        </>}
        {partSummary && <p className="assistant-notice" role="status">{partSummary}</p>}
        {error && <p className="assistant-error" role="status">{error}</p>}
      </AssistantTurn>)}
      {busy && <p className="assistant-waiting" role="status">解析助手正在查看作业结果…</p>}
      {notice && <p className="assistant-notice" role="status">{notice}</p>}
    </AssistantConversation>
  </div>;
}
