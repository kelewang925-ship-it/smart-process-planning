import { useEffect, useRef, useState } from 'react';
import { Button, Empty, Input, Space, Tree } from 'antd';
import { LeftOutlined, RightOutlined } from '@ant-design/icons';
import { localDataMode } from '../../api/business';
import { endpoints } from '../../api/endpoints';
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

function CatalogAssistant({ area, api, filters, count, onReset, onLocate, onOpen, onIntake, onCollapse }) {
  const config = ASSISTANTS[area];
  const [input, setInput] = useState('');
  const [turns, setTurns] = useState([]);
  const transcript = useRef(null);
  const { run, busy } = useCommand();
  const scope = Object.values(filters).filter(value => value != null && value !== '').join(' · ')
    || (Object.values(filters).includes('') ? '未分类' : config.root);

  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [turns]);

  function send(value) {
    const question = value.trim();
    if (busy || !question) return;
    run(async () => {
      const result = await api(endpoints.searchCatalog(area, question, filters));
      setInput('');
      setTurns(previous => [...previous, { question, scope, items: result.items ?? [], total: result.total ?? 0 }]);
    });
  }

  return <aside className="catalog-panel catalog-assistant" aria-label={config.name}>
    <header className="catalog-panel-heading">
      <div><h3>{config.name}</h3><span className="muted">{localDataMode ? '本地库内检索' : '库内检索'}</span></div>
      <Button type="text" icon={<LeftOutlined />} aria-label="收起对话" onClick={onCollapse} />
    </header>
    <div className="catalog-assistant-scope">
      <div><span className="muted">检索范围</span><strong>{scope}</strong><span className="muted">{count} 条</span></div>
      <Button type="link" size="small" onClick={onReset}>重置</Button>
    </div>
    <div ref={transcript} className="catalog-turns" role="log" aria-live="polite">
      {turns.length === 0 && <p className="catalog-answer">{config.intro}</p>}
      {turns.map(({ question, scope: turnScope, items, total }, index) => <div className="catalog-turn" key={index}>
        <p className="catalog-question">{question}</p>
        <div className="catalog-answer">
          <div className="catalog-answer-heading">{total ? `命中 ${total} 条${total > items.length ? `，显示前 ${items.length} 条` : ''}` : '当前范围没有直接匹配的条目'}</div>
          <small className="muted">{turnScope}</small>
          {items.length > 0 && <ul className="catalog-citations">{items.map(item => <li key={item.id}>
            <Button type="link" onClick={() => onOpen(item.id)}>{item.title ?? item.name}</Button>
            <div className="catalog-citation-meta"><span>{item.id}</span>{item.status && <StateTag value={item.status} />}</div>
            <p>{item.content ?? item.excerpt ?? item.capability ?? item.condition ?? item.spec}</p>
            {(item.source ?? item.sourceClause) && <small className="muted">{item.source ?? item.sourceClause}</small>}
          </li>)}</ul>}
          <Space wrap size={4}>
            {items.length > 0 && <Button size="small" onClick={() => onLocate(items.map(item => item.id))}>定位这些条目</Button>}
            {onIntake && <Button size="small" onClick={() => onIntake(question)}>转为录入草稿</Button>}
          </Space>
        </div>
      </div>)}
      {busy && <p className="muted" role="status">正在检索…</p>}
    </div>
    {turns.length === 0 && <Space className="catalog-quick-questions" wrap size={[6, 6]}>
      {config.questions.map(question => <Button key={question} size="small" disabled={busy} onClick={() => send(question)}>{question}</Button>)}
    </Space>}
    <form className="catalog-compose" onSubmit={event => { event.preventDefault(); send(input); }}>
      <Input.TextArea aria-label="向助手提问" placeholder={config.questions[0]} rows={2}
        value={input} onChange={event => setInput(event.target.value)} disabled={busy}
        onPressEnter={event => {
          if (event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          send(input);
        }} />
      <Button type="primary" htmlType="submit" loading={busy} disabled={!input.trim()}>发送</Button>
    </form>
  </aside>;
}

export default function CatalogWorkspace({ area, api, rows, scopedRows, filters, selection, onSelect, onReset, onLocate, onOpen, onIntake, children }) {
  const [collapsed, setCollapsed] = useState(false);
  return <div className={`catalog-workspace${collapsed ? ' catalog-assistant-collapsed' : ''}`}>
    <div className="catalog-assistant-area" hidden={collapsed}>
      <CatalogAssistant area={area} api={api} filters={filters} count={scopedRows.length}
        onCollapse={() => setCollapsed(true)} onReset={onReset} onLocate={onLocate} onOpen={onOpen} onIntake={onIntake} />
    </div>
    {collapsed && <Button className="catalog-assistant-rail" icon={<RightOutlined />} onClick={() => setCollapsed(false)}>展开对话</Button>}
    <CatalogTree area={area} rows={rows} selection={selection} onSelect={onSelect} />
    {children}
  </div>;
}
