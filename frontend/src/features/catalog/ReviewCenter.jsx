import { endpoints } from '../../api/endpoints';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Descriptions, Form, Input, Radio, Segmented, Space, Table, Tabs, Tag } from 'antd';
import { Link } from 'react-router-dom';
import Modal from '../shared/ViewportModal';
import { fields, listOf, useBusiness, useCommand, useResource } from '../shared/business';
import './review-center.css';

const KINDS = ['设备', '刀具', '工装夹具', '量具'];
const KIND_CODE = { 设备: 'EQ', 刀具: 'CT', 工装夹具: 'FX', 量具: 'MG' };
const ALL_GROUP = '全部';
const PAGE_SIZE = 20;
const CLAIM_TTL = 24 * 60 * 60 * 1000;
const CLAIM_KEY = 'reviewCenterClaims';

const knowledgeFields = { title: '知识名称', table: '知识表', scope: '适用范围', scene: '场景', source: '来源', content: '内容' };
const resourceStates = {
  pending: ['待审核', 'warning'], approved: ['已审核', 'success'], rejected: ['已退回', 'error'], draft: ['草稿', 'default'],
};
const resourceState = value => resourceStates[value] ?? [value ?? '—', 'default'];

function readClaims() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(CLAIM_KEY) ?? '{}');
    const now = Date.now();
    return Object.fromEntries(Object.entries(saved).filter(([, time]) => Number(time) > now));
  } catch { return {}; }
}

function waitDays(text) {
  if (!text) return 0;
  const normalized = /^\d{2}-\d{2} \d{2}:\d{2}$/.test(text) ? `${new Date().getFullYear()}-${text}:00` : text;
  const time = Date.parse(normalized);
  return Number.isFinite(time) ? Math.max(0, Math.floor((Date.now() - time) / 86_400_000)) : 0;
}

function pendingReview(row) {
  return row.status === 'PENDING' || row.status === '待审核';
}

function ReviewStateTag({ value }) {
  const [label, color] = resourceState(value);
  return <Tag color={color}>{label}</Tag>;
}

function NameCell({ title, meta }) {
  return <div className="rc-name"><strong>{title}</strong>{meta && <small title={meta}>{meta}</small>}</div>;
}

export default function ReviewCenter() {
  const { api, can } = useBusiness();
  const canReview = can('knowledge.review');
  const canApproveResource = can('resource.write') && can('settings.write');
  const [tab, setTab] = useState('all');
  // 规则、分类与特征算法体量大，按页签首次访问再取，避免首屏被串行拖慢。
  const [visited, setVisited] = useState([]);
  const opened = value => visited.includes(value);
  const reviews = useResource(canReview ? endpoints.knowledgeReviews : null, api);
  const resources = useResource(can('resource.read') ? endpoints.records('resources') : null, api);
  const rules = useResource(can('rule.read') && opened('rules') ? endpoints.records('rules') : null, api);
  const categories = useResource(can('resource.read') && opened('resources') ? endpoints.catalogCategories('resources') : null, api);
  const features = useResource(can('master-data.read') && opened('features') ? 'GET /feature-governance' : null, api);
  const { run, busy } = useCommand();

  useEffect(() => {
    setVisited(list => (list.includes(tab) ? list : [...list, tab]));
  }, [tab]);
  // 首屏先出知识 + 资源，其余页签在首屏渲染后补取。
  useEffect(() => {
    const timer = window.setTimeout(() => setVisited(list => [...new Set([...list, 'rules', 'features'])]), 900);
    return () => window.clearTimeout(timer);
  }, []);

  const [kind, setKind] = useState(null);
  const [group, setGroup] = useState(ALL_GROUP);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState([]);
  const [claims, setClaims] = useState(readClaims);
  const [knowledgeStatus, setKnowledgeStatus] = useState('待审核');
  const [reviewing, setReviewing] = useState(null);
  const [detail, setDetail] = useState(null);

  const knowledgeRows = listOf(reviews);
  const resourceRows = listOf(resources);
  const ruleRows = listOf(rules);
  const categoryRows = listOf(categories);
  const featureRows = useMemo(() => {
    const payload = features.data;
    return Array.isArray(payload) ? payload : payload?.drafts ?? [];
  }, [features.data]);

  const pendingKnowledge = useMemo(() => knowledgeRows.filter(pendingReview), [knowledgeRows]);
  const pendingResources = useMemo(() => resourceRows.filter(row => row.reviewStatus === 'pending'), [resourceRows]);
  const typeNames = useMemo(() => Object.fromEntries(categoryRows.map(item => [item.code, item.name])), [categoryRows]);

  const pendingIn = useCallback(
    value => pendingResources.filter(row => row.kind === value).length,
    [pendingResources],
  );

  // 未手动选择时，默认落在待审核最多的分类上。
  const autoKind = useMemo(() => KINDS.reduce((best, value) => (pendingIn(value) > pendingIn(best) ? value : best), KINDS[0]), [pendingIn]);
  const activeKind = kind ?? autoKind;
  const claimed = claims[activeKind] > Date.now();

  const typeOptions = useMemo(() => (categoryRows.length ? categoryRows : [])
    .filter(item => item.parentCode === KIND_CODE[activeKind])
    .map(item => ({ code: item.code, name: item.name, count: pendingResources.filter(row => row.typeCode === item.code && row.kind === activeKind).length }))
    .filter(item => item.count > 0)
    .sort((left, right) => right.count - left.count), [categoryRows, activeKind, pendingResources]);

  const kindRows = useMemo(() => pendingResources
    .filter(row => row.kind === activeKind && (group === ALL_GROUP || row.typeCode === group)), [pendingResources, activeKind, group]);

  const visibleRows = kindRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const selectedHere = selected.filter(id => kindRows.some(row => row.id === id));

  useEffect(() => { setGroup(ALL_GROUP); setPage(1); setSelected([]); }, [activeKind]);
  useEffect(() => { setPage(1); }, [group]);

  function claim(value) {
    const next = { ...claims, [value]: Date.now() + CLAIM_TTL };
    setClaims(next);
    sessionStorage.setItem(CLAIM_KEY, JSON.stringify(next));
  }

  function release(value) {
    const next = { ...claims };
    delete next[value];
    setClaims(next);
    sessionStorage.setItem(CLAIM_KEY, JSON.stringify(next));
  }

  function approve(ids) {
    return run(async () => {
      for (const id of ids) {
        await api(endpoints.saveRecord('resources', id), { data: { reviewStatus: 'approved' } });
      }
      setSelected([]);
      setDetail(null);
      resources.refresh();
    }, `${ids.length} 项资源已通过审核`);
  }

  const rulePending = rules.data === undefined ? null : ruleRows.filter(row => row.reviewStatus === 'pending').length;
  const featurePending = features.data === undefined ? null
    : featureRows.filter(row => ['SUBMITTED', 'UNDER_REVIEW', 'PENDING'].includes(row.status)).length;
  const totalPending = pendingKnowledge.length + pendingResources.length + (rulePending ?? 0) + (featurePending ?? 0);
  const claimedCount = KINDS.filter(value => claims[value] > Date.now()).length;
  const maxWait = Math.max(0,
    ...pendingKnowledge.map(row => waitDays(row.submittedAt)),
    ...pendingResources.map(row => waitDays(row.updatedAt)));

  const knowledgeTabs = ['待审核', '已通过', '已退回'].map(value => ({
    value, label: `${value} ${knowledgeRows.filter(row => (row.status ?? '待审核') === value).length}`,
  }));

  const tabs = [
    { key: 'all', label: `全部 ${totalPending}` },
    { key: 'knowledge', label: `知识 ${pendingKnowledge.length}` },
    { key: 'rules', label: rulePending === null ? '规则' : `规则 ${rulePending}` },
    { key: 'resources', label: `资源 ${pendingResources.length}` },
    { key: 'features', label: featurePending === null ? '特征算法' : `特征算法 ${featurePending}` },
  ];

  const conflicts = reviewing?.conflicts ?? [];
  const canApproveKnowledge = can('knowledge.write') && (!conflicts.some(item => item.id.startsWith('R-')) || can('rule.write'));

  const allColumns = [
    { title: '类型', dataIndex: 'type', width: 78, render: value => <Tag>{value}</Tag> },
    { title: '事项', dataIndex: 'title', render: (value, row) => <NameCell title={value} meta={row.meta} /> },
    { title: '分类', dataIndex: 'group', width: 140, render: value => value || '—' },
    { title: '状态', dataIndex: 'state', width: 96, render: value => <ReviewStateTag value={value} /> },
    { title: '', dataIndex: 'action', width: 76, render: (value, row) => (row.go
      ? <Button type="link" size="small" onClick={row.go}>{value}</Button> : <span className="rc-muted">{value ?? '—'}</span>) },
  ];

  const allData = [
    ...pendingKnowledge.map(row => ({
      key: `k-${row.id}`, type: '知识', title: row.title, meta: `${row.id} · ${row.scope ?? '—'}${row.conflicts?.length ? ` · 与 ${row.conflicts.map(item => item.id).join('、')} 冲突` : ''}`,
      group: row.scene ?? '—', state: '待审核', action: '审核', go: () => setReviewing(row),
    })),
    ...KINDS.filter(value => pendingIn(value) > 0).map(value => ({
      key: `r-${value}`, type: '资源', title: `${value}台账`,
      meta: `${pendingIn(value)} 项待审核 · ${claims[value] > Date.now() ? '我认领' : '未认领'}`,
      group: value, state: '待审核', action: '进入', go: () => { setKind(value); setTab('resources'); },
    })),
    ...(ruleRows.length && rulePending ? [{
      key: 'rules', type: '规则', title: '规则条款', meta: `${rulePending} 条待审核`,
      group: '规则库', state: 'pending', action: '查看', go: () => setTab('rules'),
    }] : []),
    ...(featureRows.length && featurePending ? [{
      key: 'features', type: '特征', title: '特征算法', meta: `${featurePending} 条待审核`,
      group: '加工特征库', state: 'pending', action: '查看', go: () => setTab('features'),
    }] : []),
  ];

  const knowledgeView = (
    <div className="rc-panel">
      <div className="rc-panel-head">
        <div>
          <h3>共享知识</h3>
          <p className="rc-muted">场景沉淀后提交审核，通过后进入推理可检索范围。</p>
        </div>
        <Segmented size="small" options={knowledgeTabs} value={knowledgeStatus}
          onChange={setKnowledgeStatus} />
      </div>
      <Table rowKey="id" size="small" loading={reviews.loading} dataSource={knowledgeRows.filter(row => (row.status ?? '待审核') === knowledgeStatus)}
        pagination={{ pageSize: 10, hideOnSinglePage: true }} locale={{ emptyText: '该状态下暂无条目' }} columns={[
          { title: '知识名称', dataIndex: 'title', render: (value, row) => <NameCell title={value} meta={`${row.id} · ${row.submittedBy ?? '—'}`} /> },
          { title: '共享范围', dataIndex: 'scope', width: 110 },
          { title: '场景', dataIndex: 'scene', width: 130 },
          { title: '来源任务', dataIndex: 'taskId', width: 130 },
          { title: '提交时间', dataIndex: 'submittedAt', width: 120, render: value => value ?? '—' },
          { title: '状态', dataIndex: 'status', width: 92, render: value => <ReviewStateTag value={value === '已通过' ? 'approved' : value === '已退回' ? 'rejected' : 'pending'} /> },
          { title: '', width: 72, render: (_, row) => <Button type="link" size="small" onClick={() => setReviewing(row)}>{knowledgeStatus === '待审核' ? '审核' : '查看'}</Button> },
        ]} />
      <p className="rc-foot">审核人需具备 knowledge.review；条目涉及规则冲突时还需 rule.write。</p>
    </div>
  );

  const resourceView = (
    <div className="rc-panel rc-resources">
      <div className="rc-kinds">
        <p className="rc-kinds-title">按分类审核</p>
        {KINDS.map(value => {
          const count = pendingIn(value);
          return (
            <button key={value} type="button" className={`rc-kind${activeKind === value ? ' on' : ''}`} onClick={() => setKind(value)}>
              <span>{value}{claims[value] > Date.now() && <em className="rc-mine">我</em>}</span>
              <span className={`n${count === 0 ? ' done' : ''}`}>{count === 0 ? '已核' : count}</span>
            </button>
          );
        })}
        <p className="rc-kinds-note">认领后他人只读，24 小时自动释放。</p>
      </div>
      <div className="rc-main">
        <div className="rc-main-head">
          <div>
            <h3>{activeKind}台账</h3>
            <p className="rc-main-meta">
              <span>待审核 <b>{pendingIn(activeKind)}</b></span>
              <span>已审核 <b>{resourceRows.filter(row => row.kind === activeKind && row.reviewStatus === 'approved').length}</b></span>
              <span>{group === ALL_GROUP ? `共 ${kindRows.length} 项` : `${typeNames[group] ?? group} ${kindRows.length} 项`}</span>
            </p>
          </div>
          <Space size={8} wrap>
            {claimed
              ? <><Tag color="processing">我认领 · 24h 后释放</Tag><Button size="small" onClick={() => release(activeKind)}>释放</Button></>
              : <Button size="small" disabled={!canApproveResource || pendingIn(activeKind) === 0} onClick={() => claim(activeKind)}>认领本批</Button>}
            <Button type="primary" size="small" loading={busy} disabled={!claimed || selectedHere.length === 0}
              title={claimed ? undefined : '请先认领本分类后再批量处理'}
              onClick={() => approve(selectedHere)}>批量通过{selectedHere.length ? ` ${selectedHere.length}` : ''}</Button>
          </Space>
        </div>
        <div className="rc-chips">
          <button type="button" className={`rc-chip${group === ALL_GROUP ? ' on' : ''}`} onClick={() => setGroup(ALL_GROUP)}>
            {ALL_GROUP}<span className="c">{pendingIn(activeKind)}</span>
          </button>
          {typeOptions.map(item => (
            <button key={item.code} type="button" className={`rc-chip${group === item.code ? ' on' : ''}`} onClick={() => setGroup(item.code)}>
              {item.name}<span className="c">{item.count}</span>
            </button>
          ))}
        </div>
        <Table rowKey="id" size="small" loading={resources.loading} dataSource={visibleRows} pagination={false} locale={{ emptyText: '该分组暂无待审核条目' }}
          rowSelection={{
            selectedRowKeys: selectedHere,
            onChange: keys => setSelected(keys),
            getCheckboxProps: row => ({ disabled: row.reviewStatus !== 'pending' }),
          }}
          columns={[
            { title: '名称与规格', dataIndex: 'name', render: (value, row) => <NameCell title={value} meta={`${row.spec ?? '—'} · ${row.id}`} /> },
            { title: '类型', dataIndex: 'typeCode', width: 130, render: value => typeNames[value] ?? value ?? '—' },
            { title: '状态', dataIndex: 'reviewStatus', width: 92, render: value => <ReviewStateTag value={value} /> },
            { title: '', width: 72, render: (_, row) => <Button type="link" size="small" onClick={() => setDetail(row)}>{row.reviewStatus === 'pending' ? '核对' : '查看'}</Button> },
          ]} />
        <div className="rc-foot rc-foot-split">
          <span>已选 {selectedHere.length} 项 · 通过前请核对规格与来源依据</span>
          <Space size={4}>
            <Button size="small" disabled={page === 1} onClick={() => setPage(value => value - 1)}>上一页</Button>
            <span className="rc-muted">{page} / {Math.max(1, Math.ceil(kindRows.length / PAGE_SIZE))}</span>
            <Button size="small" disabled={page >= Math.ceil(kindRows.length / PAGE_SIZE)} onClick={() => setPage(value => value + 1)}>下一页</Button>
          </Space>
        </div>
        <Alert type="warning" showIcon className="rc-alert"
          message="通过审核只代表规格数据核对无误，不会改变记录层级与实物可用状态；进入工艺交付仍需完成实物验证。" />
      </div>
    </div>
  );

  const rulesView = (
    <div className="rc-panel">
      <div className="rc-panel-head">
        <div>
          <h3>规则条款</h3>
          <p className="rc-muted">规则审核挂在规则库编辑流程，生效判据为审核状态。</p>
        </div>
        <Tag color="success">{ruleRows.length} 条已通过</Tag>
      </div>
      {ruleRows.some(row => row.sourceState === '待审核') && <Alert type="info" showIcon className="rc-alert"
        message={`${ruleRows.filter(row => row.sourceState === '待审核').length} 条规则来源状态为「待审核」，属导入遗留痕迹；审核状态已为「已通过」，不影响推理生效。`} />}
      <Table rowKey="id" size="small" loading={rules.loading} dataSource={ruleRows} pagination={{ pageSize: 10, hideOnSinglePage: true }}
        columns={[
          { title: '条款', dataIndex: 'title', render: (value, row) => <NameCell title={value} meta={`${row.id} · ${row.categoryCode ?? '—'}`} /> },
          { title: '要求等级', dataIndex: 'requirementLevel', width: 100 },
          { title: '适用范围', dataIndex: 'scope', width: 110 },
          { title: '审核状态', dataIndex: 'reviewStatus', width: 100, render: value => <ReviewStateTag value={value} /> },
          { title: '更新时间', dataIndex: 'updatedAt', width: 160, render: value => (value ?? '').slice(0, 10) || '—' },
        ]} />
    </div>
  );

  const featureView = (
    <div className="rc-panel">
      <div className="rc-panel-head">
        <div>
          <h3>特征算法</h3>
          <p className="rc-muted">已发布版本用于解析链路；自审会被接口拒绝，聚合页不绕开该校验。</p>
        </div>
        <Tag color="success">{featureRows.filter(row => row.status === 'PUBLISHED').length} 条已发布</Tag>
      </div>
      {features.error
        ? <Alert type="error" showIcon className="rc-alert" message="特征算法数据不可用" description="当前账号没有查看特征治理记录的权限，请到加工特征库处理。" />
        : <Table rowKey="id" size="small" loading={features.loading} dataSource={featureRows} pagination={{ pageSize: 10, hideOnSinglePage: true }}
          columns={[
            { title: '算法', dataIndex: 'id', render: (value, row) => <NameCell title={row.definition?.name ?? value} meta={`${row.definition?.code ?? value} · 所有人 ${row.ownerId ?? '—'}`} /> },
            { title: '状态', dataIndex: 'status', width: 120, render: value => <Tag color={value === 'PUBLISHED' ? 'success' : 'warning'}>{value === 'PUBLISHED' ? '已发布' : value}</Tag> },
            { title: '修订', dataIndex: 'revision', width: 80 },
            { title: '更新时间', dataIndex: 'updatedAt', width: 160, render: value => (value ?? '').slice(0, 10) || '—' },
          ]} />}
      <p className="rc-foot">特征草案在「加工特征库」提交与验收，此处仅做待办归集。</p>
    </div>
  );

  return (
    <div className="review-center">
      <div className="catalog-page-heading">
        <div>
          <h2>审核中心</h2>
          <p className="muted">覆盖 知识 · 规则 · 资源 · 特征算法；资源按分类认领后批量处理。</p>
        </div>
        <Space>
          <Button onClick={() => { reviews.refresh(); resources.refresh(); rules.refresh(); features.refresh(); }}>刷新</Button>
        </Space>
      </div>

      <div className="rc-stats">
        <div className="rc-stat"><span>待审核总数</span><strong>{totalPending}<small>项</small></strong></div>
        <div className="rc-stat"><span>已认领分类</span><strong>{claimedCount}<small>/ {KINDS.length}</small></strong></div>
        <div className="rc-stat"><span>最长等待</span><strong>{maxWait || '—'}<small>天</small></strong></div>
      </div>

      <Tabs activeKey={tab} onChange={setTab} items={tabs} />

      {tab === 'all' && (
        <div className="rc-panel">
          <div className="rc-panel-head">
            <div>
              <h3>全部待处理</h3>
              <p className="rc-muted">知识逐条审核，资源按分类进入后批量通过。</p>
            </div>
            <span className="rc-muted">共 {totalPending} 项</span>
          </div>
          <Table rowKey="key" size="small" loading={busy || resources.loading || reviews.loading} dataSource={allData} pagination={false} columns={allColumns}
            locale={{ emptyText: '暂无待处理事项' }} />
          <p className="rc-foot">知识冲突需同时具备规则写权限才能通过；资源认领后由本人在 24 小时内处理。</p>
        </div>
      )}
      {tab === 'knowledge' && knowledgeView}
      {tab === 'rules' && rulesView}
      {tab === 'resources' && resourceView}
      {tab === 'features' && featureView}

      <Modal title={detail?.name ?? '资源核对'} open={Boolean(detail)} width={640} footer={null} destroyOnHidden onCancel={() => setDetail(null)}>
        {detail && <>
          <Descriptions column={1} size="small" bordered className="rc-kv" items={[
            ['资源编号', detail.id], ['类别 / 类型', `${detail.kind} / ${typeNames[detail.typeCode] ?? detail.typeCode ?? '未分类'}`],
            ['记录层级', detail.recordLevel === 'asset' ? '单台／单件' : detail.recordLevel === 'stock' ? '库存规格' : '型号／规格'],
            ['规格', detail.spec], ['能力', detail.capability], ['配套', detail.compatibility],
            ['来源依据', (detail.sourceRefs ?? []).map(ref => ref.title ?? ref.id ?? ref).join('；') || '—'],
            ['最近更新', (detail.updatedAt ?? '').slice(0, 16).replace('T', ' ') || '—'],
          ].map(([label, value]) => ({ key: label, label, children: value || '—' }))} />
          <Alert type="warning" showIcon className="rc-alert"
            message="通过审核仅确认数据核对无误，记录层级与可用状态需在资源台账中单独维护。" />
          <Space className="rc-modal-actions">
            {detail.reviewStatus === 'pending' && (
              <Button type="primary" loading={busy} disabled={!canApproveResource} onClick={() => approve([detail.id])}>通过审核</Button>
            )}
            <Link to={`/resources?record=${encodeURIComponent(detail.id)}`}><Button>去资源台账查看</Button></Link>
          </Space>
        </>}
      </Modal>

      <Modal footer={null} title={reviewing?.title ?? '审核详情'} open={Boolean(reviewing)} width={560} destroyOnHidden onCancel={() => setReviewing(null)}>
        {reviewing && <>
          <Descriptions column={1} size="small" bordered className="rc-kv" items={fields(
            ['申请范围', 'scope'], ['来源任务', 'taskId'], ['节点', 'nodeKey'], ['知识内容', 'content'], ['相似知识', 'similar'], ['审核意见', 'memo'],
          ).map(column => ({ key: column.dataIndex, label: column.title, children: reviewing[column.dataIndex] ?? '—' }))} />
          {reviewing.catalogChange && <div className="business-form">
            <h3>修改记录 {reviewing.catalogChange.recordId}</h3>
            <Descriptions column={1} size="small" bordered items={Object.entries(reviewing.catalogChange.patch).map(([key, value]) => ({
              key, label: knowledgeFields[key] ?? key,
              children: <><div>原值：{reviewing.catalogChange.before?.[key] || '—'}</div><div>拟改为：{value || '—'}</div></>,
            }))} />
          </div>}
          {conflicts.length > 0 && <Alert type="error" showIcon className="business-form" message="检测到冲突条款"
            description={<><ul className="rc-conflicts">{conflicts.map(item => {
              const isRule = item.id.startsWith('R-');
              const path = isRule ? '/rules' : '/knowledge';
              return <li key={item.id}><strong>{item.id} · {item.title} · {item.type}</strong><div>{item.point}</div>
                {can(isRule ? 'rule.read' : 'knowledge.read') && <Link to={`${path}?record=${encodeURIComponent(item.id)}`}>查看既有条目</Link>}
              </li>;
            })}</ul>{reviewing.cfDecision && <p>冲突结论 {reviewing.cfDecision}</p>}</>} />}
          {(reviewing.status ?? '待审核') === '待审核' && canReview && <Form layout="vertical" className="business-form"
            initialValues={{ decision: canApproveKnowledge ? 'APPROVED' : 'REJECTED' }}
            onFinish={values => run(async () => {
              await api(endpoints.reviewKnowledge(reviewing.id), { data: values });
              setKnowledgeStatus(values.decision === 'APPROVED' ? '已通过' : '已退回');
              setReviewing(null);
              reviews.refresh();
            }, '审核结论已保存')}>
            <Form.Item label="审核结果" name="decision">
              <Radio.Group options={[
                { label: conflicts.length ? '通过并替代既有条款' : '通过并生效', value: 'APPROVED', disabled: !canApproveKnowledge },
                { label: '退回补充', value: 'REJECTED' },
              ]} />
            </Form.Item>
            <Form.Item noStyle dependencies={['decision']}>
              {({ getFieldValue }) => <>
                {conflicts.length > 0 && getFieldValue('decision') === 'APPROVED' && <Form.Item label="冲突处理方式" name="cfDecision"
                  rules={[{ required: true, message: '请确认替代既有冲突条款' }]}>
                  <Radio.Group options={[{ label: '确认替代既有条款', value: 'replace' }]} />
                </Form.Item>}
                <Form.Item label="审核理由" name="reason"
                  rules={getFieldValue('decision') === 'REJECTED' ? [{ required: true, whitespace: true }] : []}><Input.TextArea rows={3} /></Form.Item>
              </>}
            </Form.Item>
            <Button type="primary" htmlType="submit" loading={busy}>提交审核</Button>
          </Form>}
        </>}
      </Modal>
    </div>
  );
}
