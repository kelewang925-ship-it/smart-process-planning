import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Empty, Input, Space, Tree } from 'antd';
import { LeftOutlined, RightOutlined } from '@ant-design/icons';
import { endpoints } from '../../api/endpoints';
import { readSseJson } from '../../api/sse';
import { AgentProcess, appendAgentActivity } from '../shared/AgentProcess';
import { AgentResponse } from '../shared/AgentResponse';
import { ChatInput, LatestReplyButton } from '../shared/ChatControls';
import { useConversationScroll } from '../shared/useConversationScroll';
import { StateTag, useCommand } from '../shared/business';

const ASSISTANTS = {
  knowledge: {
    name: '知识库助手', structure: '知识结构', root: '全部知识', groupBy: ['table'],
    intro: '可以查找相似工艺经验、知识条目和来源依据。',
    questions: ['精加工后要检验哪些项', '航空装配的路线怎么安排', '键槽加工用什么刀具'],
  },
  rules: {
    name: '规则助手', structure: '规则结构', root: '全部规则', groupBy: ['scope'],
    intro: '可以按装配场景、要求程度和条款编号查找规则。',
    questions: ['航空装配有哪些强制规则', '键槽加工后有哪些要求', '粗加工余量怎么规定'],
  },
  resources: {
    name: '资源助手', structure: '资源结构', root: '资源台账', groupBy: ['kind'],
    intro: '描述加工需求，查找设备、刀具、工装夹具和量具，并核对配套条件。',
    questions: ['键槽加工用什么立铣刀', '车削外圆用什么设备', '检验尺寸用什么量具'],
  },
};

function buildCatalogTree(rows, config, area) {
  const dimensions = area === 'rules' ? ['scope', 'scene'] : config.groupBy;
  const root = { key: 'all', label: config.root, count: rows.length, filters: Object.fromEntries(dimensions.map(key => [key, undefined])) };
  const leaf = row => ({ key: `record:${row.id}`, label: `${row.id} ${row.title ?? row.name}`, row });

  function groups(entries, fields, parent = root) {
    const [field, ...rest] = fields;
    if (!field) return entries.map(leaf);
    const grouped = new Map();
    for (const row of entries) {
      const key = row[field] ?? '';
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(row);
    }
    return [...grouped].map(([value, matches]) => {
      const node = {
        key: `${parent.key}/${encodeURIComponent(value)}`, label: value || '未分类',
        count: matches.length, filters: { ...parent.filters, [field]: value },
      };
      const nextFields = area === 'rules' && field === 'scope' && value === '场景级' ? ['scene'] : rest;
      return { ...node, children: groups(matches, nextFields, node) };
    });
  }

  return [{ ...root, children: groups(rows, config.groupBy) }];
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

function CatalogTree({ area, rows, selection, onSelect }) {
  const config = ASSISTANTS[area];
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState(['all']);
  const query = search.trim().toLowerCase();
  const tree = filterTree(buildCatalogTree(rows, config, area), query);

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
        titleRender={node => <span className="catalog-tree-label"><span>{node.label}</span>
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
    <Button size="small" onClick={() => onLocate(items.map(item => item.id))}>定位这些条目</Button>
  </>;
}

function CatalogAssistant({ area, historyKey, api, rows, filters, count, onReset, onLocate, onOpen, onIntake, onUpdate, canModify, onCollapse }) {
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
      const requestFilters = retry?.filters ?? filters;
      const entry = { id, question, filters: requestFilters, scope: retry?.scope ?? scope, pending: true, itemIds: [], total: 0 };
      if (!retry) {
        setInput('');
        viewport.jumpToLatest();
      }
      setActivity(null);
      setTurns(previous => retry ? previous.map(turn => turn.id === id ? entry : turn) : [...previous.slice(-19), entry]);
      const update = patch => setTurns(previous => previous.map(turn => turn.id === id ? { ...turn, ...patch } : turn));
      const controller = new window.AbortController();
      request.current = controller;
      const applyResult = ({ items = [], answer, answerError, agentName, source, total, excludedCount }) => {
        update({ itemIds: items.map(item => item.id), matchReasons: Object.fromEntries(items.map(item => [item.id, item.matchReason])), excludedCount, total, answer, answerError, agentName, source, pending: false });
      };
      try {
        const response = await api(endpoints.catalogAssistant(area), {
          data: { question, filters: requestFilters }, signal: controller.signal,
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
      }
    });
  }

  return <aside className="catalog-panel catalog-assistant" aria-label={config.name}>
    <header className="catalog-panel-heading">
      <div><h3>{config.name}</h3><span className="muted">库内检索与智能体问答</span></div>
      <Button type="text" icon={<LeftOutlined />} aria-label="收起对话" onClick={onCollapse} />
    </header>
    <div className="catalog-assistant-scope">
      <div><span className="muted">检索范围</span><strong>{scope}</strong><span className="muted">{count} 条</span></div>
      <Button type="link" size="small" onClick={onReset}>重置</Button>
    </div>
    <div className="chat-scroll-frame catalog-chat-frame">
    <div ref={transcript} className="catalog-turns" role="log" aria-live="polite" onScroll={viewport.onScroll}>
      {turns.length === 0 && <>
        <p className="catalog-answer">{config.intro}</p>
        <Space className="catalog-quick-questions" wrap size={[6, 6]}>
          {config.questions.map(question => <Button key={question} size="small" disabled={busy} onClick={() => send(question)}>{question}</Button>)}
        </Space>
      </>}
      {turns.map(turn => {
        const { id, question, scope: turnScope, itemIds, pending, total, source, answer, answerError, agentName, matchReasons, excludedCount } = turn;
        const items = pending ? [] : (itemIds ?? []).map(itemId => rows.find(row => row.id === itemId)).filter(Boolean);
        const mentionedIds = new Set(answer?.toUpperCase().match(/[A-Z0-9_-]+/g) ?? []);
        const cited = source === 'AGENT'
          ? items.filter(item => item.scope !== '个人级' && mentionedIds.has(item.id.toUpperCase())) : [];
        const candidates = items.filter(item => !cited.includes(item));
        const matchActions = { onOpen, onLocate, onUpdate, canModify, question, matchReasons };
        return <div className="catalog-turn" key={id}>
        <p className="catalog-question">{question}</p>
        <div className="catalog-answer">
          <AgentProcess activity={activity?.id === id ? activity : null} waiting={pending && !answer} />
          {answer && <><strong>{source === 'COUNT' ? '库内统计' : agentName ?? '智能体回复'}</strong><div className="catalog-agent-answer"><AgentResponse text={answer} /></div></>}
          {answerError && <p className="catalog-agent-answer" role="status">智能体回复失败。{answerError}</p>}
          {source === 'SEARCH' && !answerError && <p className="catalog-agent-answer muted">当前库未绑定智能体，已返回库内检索结果。</p>}
          {!pending && source === 'SEARCH' && !total && <div className="catalog-answer-heading">当前范围没有直接匹配的条目</div>}
          <small className="muted">{turnScope}{excludedCount > 0 && ` · 排除 ${excludedCount} 条已失效或未生效知识`}</small>
          {cited.length > 0 && <details className="catalog-match-group">
            <summary>查看回复引用 · {cited.length} 条</summary>
            <CatalogMatches items={cited} {...matchActions} />
          </details>}
          {candidates.length > 0 && <details className="catalog-match-group">
            <summary>查看检索候选 · {candidates.length} 条</summary>
            <CatalogMatches items={candidates} {...matchActions} />
          </details>}
          <Space wrap size={4}>
            {answerError && <Button size="small" disabled={busy} onClick={() => send(question, turn)}>重试</Button>}
            {!pending && onIntake && <Button size="small" onClick={() => onIntake(question)}>转为录入草稿</Button>}
          </Space>
        </div>
      </div>})}
      {historyError && <p className="muted" role="status">浏览器暂时无法保存对话历史。</p>}
    </div>
    {viewport.showLatest && <LatestReplyButton onClick={viewport.jumpToLatest} />}
    </div>
    <form className="catalog-compose" onSubmit={event => { event.preventDefault(); send(input); }}>
      <ChatInput aria-label="向助手提问" placeholder={config.questions[0]} rows={2}
        value={input} onChange={event => setInput(event.target.value)} disabled={busy}
        sending={busy} sendLabel="发送" onStop={() => request.current?.abort()} />
    </form>
  </aside>;
}

export default function CatalogWorkspace({ area, historyKey, api, rows, scopedRows, filters, selection, onSelect, onReset, onLocate,
  onOpen, onIntake, onUpdate, canModify, children }) {
  const [collapsed, setCollapsed] = useState(false);
  return <div className={`catalog-workspace${collapsed ? ' catalog-assistant-collapsed' : ''}`}>
    <div className="catalog-assistant-area" hidden={collapsed}>
      <CatalogAssistant area={area} historyKey={historyKey} api={api} rows={rows} filters={filters} count={scopedRows.length}
        onCollapse={() => setCollapsed(true)} onReset={onReset} onLocate={onLocate} onOpen={onOpen} onIntake={onIntake}
        onUpdate={onUpdate} canModify={canModify} />
    </div>
    {collapsed && <Button className="catalog-assistant-rail" icon={<RightOutlined />} onClick={() => setCollapsed(false)}>展开对话</Button>}
    <CatalogTree area={area} rows={rows} selection={selection} onSelect={onSelect} />
    {children}
  </div>;
}
