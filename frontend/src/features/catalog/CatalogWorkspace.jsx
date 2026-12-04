import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Empty, Input, Tree } from 'antd';
import { LeftOutlined, RightOutlined } from '@ant-design/icons';
import { endpoints } from '../../api/endpoints';
import { readSseJson } from '../../api/sse';
import { AgentProcess, appendAgentActivity } from '../shared/AgentProcess';
import { AgentResponse } from '../shared/AgentResponse';
import { AssistantConversation, AssistantIntro, AssistantTurn } from '../shared/AssistantConversation';
import { ChatInput } from '../shared/ChatControls';
import { useConversationScroll } from '../shared/useConversationScroll';
import { StateTag, useCommand } from '../shared/business';

const ASSISTANTS = {
  knowledge: {
    name: '知识库助手', structure: '知识结构', root: '全部知识',
    intro: '可以查找相似工艺经验、知识条目和来源依据。',
    questions: ['精加工后要检验哪些项', '航空装配的路线怎么安排', '键槽加工用什么刀具'],
  },
  rules: {
    name: '规则助手', structure: '规则结构', root: '全部规则',
    intro: '可以按装配场景、要求程度和条款编号查找规则。',
    questions: ['航空装配有哪些强制规则', '键槽加工后有哪些要求', '粗加工余量怎么规定'],
  },
  resources: {
    name: '资源台账助手', structure: '资源结构', root: '资源台账',
    intro: '描述加工需求，查找设备、刀具、工装夹具和量具，并核对配套条件。',
    questions: ['键槽加工用什么立铣刀', '车削外圆用什么设备', '检验尺寸用什么量具'],
  },
};

function buildCatalogTree(rows, config, categories) {
  const root = { key: 'all', label: config.root, count: rows.length, filters: { categoryCode: undefined, typeCode: undefined } };
  const leaf = row => ({ key: `record:${row.id}`, label: `${row.id} ${row.title ?? row.name}`, row });
  const group = (key, label, matches, filters, children, description) => ({ key, label, count: matches.length, filters, children, description });
  const parents = categories.filter(item => !item.parentCode);
  const children = parents.map(parent => {
    const matches = rows.filter(row => row.categoryCode === parent.code);
    const filters = { categoryCode: parent.code, typeCode: undefined };
    const types = categories.filter(item => item.parentCode === parent.code);
    const nodes = types.flatMap(type => {
      const typed = matches.filter(row => row.typeCode === type.code);
      return type.enabled || typed.length ? [group(type.code, `${type.name}${type.enabled ? '' : '（停用）'}`, typed,
        { ...filters, typeCode: type.code }, typed.map(leaf), type.description)] : [];
    });
    const untyped = matches.filter(row => !row.typeCode);
    if (types.length && untyped.length) nodes.push(group(`${parent.code}-unclassified`, '二级类型待分类', untyped,
      { ...filters, typeCode: '' }, untyped.map(leaf)));
    return group(parent.code, types.length ? parent.name : `${parent.code} ${parent.name}`, matches, filters,
      types.length ? nodes : matches.map(leaf), parent.description);
  });
  const unclassified = rows.filter(row => !row.categoryCode);
  if (unclassified.length) children.push(group('unclassified', '未分类', unclassified, { categoryCode: '', typeCode: undefined }, unclassified.map(leaf)));
  return [{ ...root, children }];
}

function filterTree(nodes, query) {
  if (!query) return nodes;
  return nodes.flatMap(node => {
    if (node.label.toLowerCase().includes(query)) return [node];
    const children = filterTree(node.children ?? [], query);
    return children.length ? [{ ...node, children }] : [];
  });
}

function branchKeys(nodes) {
  return nodes.flatMap(node => node.children?.length ? [node.key, ...branchKeys(node.children)] : []);
}

function CatalogTree({ area, rows, categories, selection, onSelect }) {
  const config = ASSISTANTS[area];
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState(['all']);
  const query = search.trim().toLowerCase();
  const tree = filterTree(buildCatalogTree(rows, config, categories), query);

  return <aside className="catalog-panel catalog-structure" aria-label={config.structure}>
    <header className="catalog-panel-heading"><h3>{config.structure}</h3><span className="muted">{rows.length} 条</span></header>
    <div className="catalog-tree-search">
      <Input allowClear value={search} onChange={event => setSearch(event.target.value)}
        aria-label="筛选目录" placeholder="筛选分类或条目" />
    </div>
    <div className="catalog-tree-content">
      {tree.length > 0 ? <Tree blockNode treeData={tree}
        expandedKeys={query ? branchKeys(tree) : expanded} onExpand={setExpanded}
        selectedKeys={[selection]} onSelect={(_, { node }) => onSelect(node)}
        titleRender={node => <span className="catalog-tree-label" title={node.description}><span>{node.label}</span>
          {node.count !== undefined && <span className="muted">{node.count}</span>}
        </span>} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未找到目录项" />}
    </div>
  </aside>;
}

function restoreTurns(key) {
  try {
    const content = JSON.parse(window.sessionStorage.getItem(key) ?? '[]');
    return Array.isArray(content) ? content.map(turn => turn.pending
      ? { ...turn, pending: false, answerError: '页面已刷新，请重新发送以获取回复。' } : turn) : [];
  } catch {
    return [];
  }
}

function precedingQuestions(turns, index) {
  return turns.slice(0, index).filter(turn => !turn.pending).slice(-4).map(turn => turn.question);
}

function CatalogMatches({ items, onOpen, onLocate, onUpdate, canModify, question, matchReasons }) {
  return <>
    <ul className="catalog-citations">{items.map(item => <li key={item.id}>
      <Button type="link" onClick={() => onOpen(item.id)}>{item.title ?? item.name}</Button>
      <div className="catalog-citation-meta"><span>{item.id}</span>{item.status && <StateTag value={item.status} />}</div>
      {matchReasons?.[item.id] && <small className="muted">命中理由 {matchReasons[item.id]}</small>}
      <p>{item.content ?? item.excerpt ?? item.capability ?? item.condition ?? item.spec}</p>
      {(item.source ?? item.sourceClause) && <small className="muted">{item.source ?? item.sourceClause}</small>}
      {canModify(item) && <div><Button size="small" type="link" onClick={() => onUpdate(item, question)}>生成修改预览</Button></div>}
    </li>)}</ul>
    <div className="catalog-citation-actions">
      <Button size="small" onClick={() => onLocate(items.map(item => item.id))}>定位这些条目</Button>
    </div>
  </>;
}

function CatalogAssistant({ area, historyKey, api, rows, filters, count, onReset, onLocate, onOpen, onIntake, intakeBusy, onUpdate, canModify, onCollapse }) {
  const config = ASSISTANTS[area];
  const [input, setInput] = useState('');
  const [turns, setTurns] = useState(() => restoreTurns(historyKey));
  const [historyError, setHistoryError] = useState(false);
  const [activity, setActivity] = useState(null);
  const transcript = useRef(null);
  const request = useRef(null);
  const revision = useMemo(() => [activity, turns], [activity, turns]);
  const viewport = useConversationScroll(transcript, null, revision);
  const { run, busy } = useCommand();
  const scope = Object.values(filters).filter(value => value != null && value !== '').join(' · ')
    || (Object.values(filters).includes('') ? '未分类' : config.root);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    try {
      window.sessionStorage.setItem(historyKey, JSON.stringify(turns));
      setHistoryError(false);
    } catch {
      setHistoryError(true);
    }
  }, [historyKey, turns]);

  function send(value, retry) {
    const question = value.trim();
    if (busy || !question) return;
    run(async () => {
      const id = retry?.id ?? window.crypto.randomUUID();
      const previousQuestions = precedingQuestions(turns, retry ? turns.indexOf(retry) : turns.length);
      const requestFilters = retry?.filters ?? filters;
      const entry = { id, question, filters: requestFilters, scope: retry?.scope ?? scope, pending: true, itemIds: [], total: 0 };
      if (!retry) {
        setInput('');
        viewport.jumpToLatest();
      }
      setTurns(previous => retry ? previous.map(turn => turn.id === id ? entry : turn) : [...previous.slice(-19), entry]);
      const update = patch => setTurns(previous => previous.map(turn => turn.id === id ? { ...turn, ...patch } : turn));
      const controller = new window.AbortController();
      request.current = controller;
      const applyResult = ({ items = [], answer, answerError, agentName, source, total, excludedCount }) => {
        update({ itemIds: items.map(item => item.id), matchReasons: Object.fromEntries(items.map(item => [item.id, item.matchReason])), excludedCount, total, answer, answerError, agentName, source, pending: false });
      };
      try {
        const response = await api(endpoints.catalogAssistant(area), {
          data: { question, filters: requestFilters, previousQuestions }, signal: controller.signal,
          stream: 'optional', headers: { Accept: 'text/event-stream' },
        });
        if (!response?.getReader) {
          applyResult(response);
          return;
        }
        let answer = '';
        let finished = false;
        for await (const event of readSseJson(response)) {
          if (controller.signal.aborted) break;
          if (event.type === 'references') update({ itemIds: event.items.map(item => item.id), total: event.total, agentName: event.agentName });
          if (event.type === 'process') setActivity(previous => ({ id, ...appendAgentActivity(previous, event) }));
          if (event.type === 'delta' || event.type === 'final') {
            answer = event.type === 'final' ? event.text : answer + event.text;
            update({ answer });
          }
          if (event.type === 'result') {
            finished = true;
            applyResult(event);
          }
        }
        if (!finished) throw new Error('对话连接已中断，请重试。');
      } catch (error) {
        update({ answerError: controller.signal.aborted ? '已停止生成。' : error.message, pending: false });
      } finally {
        request.current = null;
        setActivity(null);
      }
    });
  }

  return <aside className="catalog-panel catalog-assistant" aria-label={config.name}>
    <header className="catalog-panel-heading">
      <div><h3>{config.name}</h3><span className="muted">库内检索与智能体问答</span></div>
      <Button type="text" icon={<LeftOutlined />} aria-label="收起对话" onClick={onCollapse} />
    </header>
    <AssistantConversation contextLabel="当前检索上下文" context={[
      ['检索范围', scope], ['条目', `${count} 条`],
    ]} contextAction={<Button type="link" size="small" onClick={onReset}>重置</Button>}
      label={`${config.name}对话`} transcript={transcript} viewport={viewport} footer={
        <form onSubmit={event => { event.preventDefault(); send(input); }}>
          <ChatInput aria-label="向助手提问" placeholder={config.questions[0]} rows={2}
            value={input} onChange={event => setInput(event.target.value)} disabled={busy}
            sending={busy} sendLabel="发送" onStop={() => request.current?.abort()} />
        </form>
      }>
      {turns.length === 0 && <AssistantIntro prompts={config.questions} disabled={busy} onAsk={send}>{config.intro}</AssistantIntro>}
      {turns.map((turn, index) => {
        const { id, question, scope: turnScope, itemIds, pending, total, source, answer, answerError, agentName, matchReasons, excludedCount } = turn;
        const items = pending ? [] : (itemIds ?? []).map(itemId => rows.find(row => row.id === itemId)).filter(Boolean);
        const mentionedIds = new Set(answer?.toUpperCase().match(/[A-Z0-9_-]+/g) ?? []);
        const cited = source === 'AGENT'
          ? items.filter(item => item.scope !== '个人级' && mentionedIds.has(item.id.toUpperCase())) : [];
        const candidates = items.filter(item => !cited.includes(item));
        const matchActions = { onOpen, onLocate, onUpdate, canModify, question, matchReasons };
        return <AssistantTurn key={id} question={question}>
          {pending && <AgentProcess activity={activity?.id === id ? activity : null} waiting={!answer} />}
          {answer && <>
            <small className="muted">{source === 'COUNT' ? '库内统计' : agentName ?? '智能体回复'}</small>
            <AgentResponse text={answer} />
          </>}
          {answerError && <p className="assistant-error" role="status">智能体回复失败。{answerError}</p>}
          {source === 'SEARCH' && !answerError && <p className="muted">当前库未绑定智能体，已返回库内检索结果。</p>}
          {!pending && source === 'SEARCH' && !total && <strong>当前范围没有直接匹配的条目</strong>}
          <small className="muted">{turnScope}{excludedCount > 0 && ` · 排除 ${excludedCount} 条已失效或未生效知识`}</small>
          {cited.length > 0 && <details className="assistant-evidence">
            <summary>查看回复引用 · {cited.length} 条</summary>
            <CatalogMatches items={cited} {...matchActions} />
          </details>}
          {candidates.length > 0 && <details className="assistant-evidence">
            <summary>查看检索候选 · {candidates.length} 条</summary>
            <CatalogMatches items={candidates} {...matchActions} />
          </details>}
          {(answerError || (!pending && onIntake)) && <div className="assistant-actions">
            {answerError && <Button size="small" disabled={busy} onClick={() => send(question, turn)}>重试</Button>}
            {!pending && onIntake && <Button size="small" disabled={intakeBusy}
              onClick={() => onIntake(question, precedingQuestions(turns, index))}>转为录入草稿</Button>}
          </div>}
        </AssistantTurn>;
      })}
      {intakeBusy && <p className="muted" role="status">正在生成录入草稿…</p>}
      {historyError && <p className="muted" role="status">浏览器暂时无法保存对话历史。</p>}
    </AssistantConversation>
  </aside>;
}

export default function CatalogWorkspace({ area, historyKey, api, rows, categories, scopedRows, filters, selection, onSelect, onReset, onLocate,
  onOpen, onIntake, intakeBusy, onUpdate, canModify, children }) {
  const [collapsed, setCollapsed] = useState(false);
  return <div className={`catalog-workspace${collapsed ? ' catalog-assistant-collapsed' : ''}`}>
    <div className="catalog-assistant-area" hidden={collapsed}>
      <CatalogAssistant area={area} historyKey={historyKey} api={api} rows={rows} filters={filters} count={scopedRows.length}
        onCollapse={() => setCollapsed(true)} onReset={onReset} onLocate={onLocate} onOpen={onOpen} onIntake={onIntake} intakeBusy={intakeBusy}
        onUpdate={onUpdate} canModify={canModify} />
    </div>
    {collapsed && <Button className="catalog-assistant-rail" icon={<RightOutlined />} onClick={() => setCollapsed(false)}>展开对话</Button>}
    <CatalogTree area={area} rows={rows} categories={categories} selection={selection} onSelect={onSelect} />
    {children}
  </div>;
}
