import { endpoints } from '../../api/endpoints';
import { catalogPartTypes, filterCatalogRows, knowledgeValidity } from '../../api/catalogSearch';
import { actionTypes, availabilityLabels, defaultCatalogCategories, resourceTemplate, reviewLabels } from '../../api/catalogSchema';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Button, Descriptions, Form, Input, Popconfirm, Select, Space, Steps, Tag } from 'antd';
import Modal from '../shared/ViewportModal';
import { DownloadOutlined, PlusOutlined } from '@ant-design/icons';
import { DataTable, fields, listOf, Resource, selectOptions, StateTag, useBusiness, useCommand, useResource } from '../shared/business';
import RecordForm, { fieldDef } from '../shared/RecordForm';
import CatalogDetails, { catalogFormFields } from './CatalogDetails';
import CatalogWorkspace from './CatalogWorkspace';
import ResourceImport, { exportResources } from './ResourceImport';
import ResourceCategories from './ResourceCategories';
import { parseJsonField, ResourceRecordDetails, ResourceRecordForm } from './ResourceRecord';
import './catalog.css';

const SCOPES = ['企业级', '场景级', '个人级'];
const KINDS = ['设备', '刀具', '工装夹具', '量具'];
const KNOWLEDGE_TYPES = ['检验与质量', '工艺路线', '特征分析', '资源选用', '场景要求'];

const CATALOG = {
  knowledge: {
    name: '知识库', permission: 'knowledge.write', title: 'title',
    description: '按制造知识分类浏览经验与案例，核对适用范围和来源依据。',
    listFields: ['title', 'table', 'scope', 'status'],
    columns: fields(['知识名称', 'title'], ['知识表', 'table'], ['适用范围', 'scope'], ['场景', 'scene'], ['来源', 'source'], ['状态', 'status', value => <StateTag value={value} />], ['引用次数', 'usedCount']),
    definition: [
      fieldDef('知识名称', 'title'), fieldDef('知识表', 'table', { options: KNOWLEDGE_TYPES }),
      fieldDef('适用范围', 'scope', { options: SCOPES }),
      fieldDef('场景', 'scene', { required: false }), fieldDef('来源', 'source'), fieldDef('内容', 'content', { multiline: true }),
    ],
  },
  rules: {
    name: '规则库', permission: 'rule.write', title: 'title',
    description: '按范围、装配场景和要求程度检索规则，查阅规则原文与引用记录。',
    listFields: ['id', 'title', 'scope', 'requirementLevel', 'status'],
    columns: fields(['规则编号', 'id'], ['规则名称', 'title'], ['范围', 'scope'], ['装配场景', 'scene'],
      ['适用零件', 'partType', (_, row) => catalogPartTypes(row).join('、') || '—'],
      ['要求程度', 'requirementLevel', value => value ? <Tag color={value === '强制' ? 'orange' : undefined}>{value}</Tag> : '—'],
      ['状态', 'status', value => <StateTag value={value} />], ['适用条件', 'condition'], ['厂内依据', 'sourceClause']),
    definition: [
      fieldDef('规则名称', 'title'), fieldDef('范围', 'scope', { options: SCOPES.slice(0, 2) }),
      fieldDef('场景', 'scene', { required: false }), fieldDef('零件类型', 'partType'),
      fieldDef('要求程度', 'requirementLevel', { options: ['强制', '建议', '参考'] }),
      fieldDef('适用条件', 'condition', { multiline: true }), fieldDef('厂内依据', 'sourceClause'),
    ],
  },
  resources: {
    name: '资源台账', permission: 'resource.write', title: 'name',
    description: '按设备、刀具、工装夹具和量具浏览台账，核对能力与配套条件。',
    listFields: ['id', 'name', 'kind', 'status'],
    columns: fields(['资源编号', 'id'], ['名称', 'name'], ['类别', 'kind'], ['型号规格', 'spec'], ['加工能力', 'capability'], ['配套条件', 'compatibility'],
      ['状态', 'status', (value, row) => <StateTag value={availabilityLabels[row.availabilityStatus] ?? value} />]),
    definition: [
      fieldDef('名称', 'name'), fieldDef('类别', 'kind', { options: KINDS }),
      fieldDef('型号规格', 'spec'), fieldDef('加工能力', 'capability', { multiline: true, required: false }),
      fieldDef('配套条件', 'compatibility', { required: false }),
    ],
  },
};

function Intake({ initialTarget, initialDescription, initialDraft, previousQuestions, initialRecord, api, can, onSaved }) {
  const [draft, setDraft] = useState(initialDraft ?? null);
  const [review, setReview] = useState(null);
  const [confirmationId, setConfirmationId] = useState(null);
  const { run, busy } = useCommand();
  const targets = Object.entries(CATALOG).filter(([, config]) => can(config.permission)).map(([value, config]) => ({ value, label: config.name }));
  const config = CATALOG[draft?.target ?? initialTarget];
  const update = Boolean(initialRecord);
  const definition = update && initialTarget === 'knowledge'
    ? config.definition.map(item => item.name === 'scope' ? { ...item, readOnly: true } : item)
    : config.definition;
  const regenerate = values => run(async () => {
    const data = { ...values, ...(update && { target: initialTarget, recordId: initialRecord.id }),
      ...(values.target === initialTarget && previousQuestions?.length && { previousQuestions }),
      ...(initialDraft && { fromConversation: true }) };
    setDraft(await api(endpoints.createIntake, { data }));
    setReview(null);
    setConfirmationId(null);
  });
  return <Space direction="vertical" className="business-stack" size="large">
    <Steps size="small" current={review ? 2 : draft ? 1 : 0} items={[{ title: '描述' }, { title: '核对字段' }, { title: '确认' }]} />
    {!draft ? <Form layout="vertical" initialValues={{ target: initialTarget, description: initialDescription }} onFinish={regenerate}>
      {update ? <p>{config.name} · {initialRecord.id} · {initialRecord[config.title]}</p>
        : <Form.Item name="target" label="目标库" rules={[{ required: true }]}><Select options={targets} /></Form.Item>}
      <Form.Item name="description" label={update ? '描述希望如何修改' : '描述要新增的内容'}
        extra={update ? 'Enter 生成预览 · Shift + Enter 换行' : 'Enter 生成草稿 · Shift + Enter 换行'}
        rules={[{ required: true, whitespace: true }]}>
        <Input.TextArea rows={5} maxLength={4000} onPressEnter={event => {
          if (event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }} />
      </Form.Item>
      <Button type="primary" htmlType="submit" loading={busy}>{update ? '生成修改预览' : '生成草稿'}</Button>
    </Form> : review ? <>
      <Descriptions size="small" bordered column={1} items={definition
        .filter(item => !update || (review[item.name] ?? '') !== (draft.before?.[item.name] ?? ''))
        .map(item => ({
        key: item.name, label: item.label, children: update
          ? <><div>原值：{draft.before?.[item.name] || '—'}</div><div>拟改为：{review[item.name] || '—'}</div></>
          : review[item.name] || '—',
      }))} />
      <Space>
        <Button onClick={() => {
          setDraft(previous => ({ ...previous, fields: review }));
          setReview(null);
          setConfirmationId(null);
        }} disabled={busy}>返回编辑</Button>
        <Button type="primary" loading={busy} onClick={() => run(async () => {
          const id = draft.id ?? draft.draftId;
          await api(endpoints.commitIntake(id), { data: draft.approvalRequired ? { confirmationId } : { fields: review } });
          onSaved();
        }, draft.target === 'knowledge' && review.scope !== '个人级' ? '已提交共享审核' : '记录已保存')}>
          {update ? '确认修改' : '确认录入'}
        </Button>
      </Space>
    </> : <>
      <Alert type="info" showIcon message={`目标库：${config.name}。请核对提取值、依据和必填项。`}
        description={draft.source === 'AGENT' ? `草稿来源：${draft.agentName ?? '智能录入智能体'}`
          : draft.source === 'SIMULATED' ? update ? '已加载原记录，请填写需要修改的字段。' : '草稿来源：本地样例规则' : undefined} />
      {!initialDraft && draft.description && <div className="catalog-question">{draft.description}</div>}
      {!!draft.references?.length && <div>
        <strong>检索参考</strong>
        <ul>{draft.references.map(item => <li key={item.id}>{item.id} · {item.name}</li>)}</ul>
      </div>}
      <RecordForm definition={definition} initialValues={draft.fields} submit="核对并继续" onSave={values => {
        if (values.scope === '场景级' && !values.scene?.trim()) return run(async () => { throw new Error('场景级记录须填写装配场景'); });
        if (update && !definition.some(item => (values[item.name]?.trim() ?? '') !== (draft.before?.[item.name] ?? ''))) {
          return run(async () => { throw new Error('请至少修改一项字段'); });
        }
        if (draft.approvalRequired) return run(async () => {
          const preview = await api(endpoints.saveIntake(draft.id), { data: { fields: values } });
          setReview(preview.fields);
          setConfirmationId(preview.confirmationId);
        });
        setReview(values);
      }} />
      <Button disabled={busy} onClick={() => {
        if (!draft.approvalRequired) return setDraft(null);
        return run(async () => {
          await api(endpoints.cancelIntake(draft.id));
          setDraft(null);
          setConfirmationId(null);
        });
      }}>重新描述或改选目标</Button>
    </>}
  </Space>;
}

function CatalogPage({ area, business }) {
  const config = CATALOG[area];
  const { api, user, can } = business;
  const resource = useResource(endpoints.records(area), api);
  const categoryResource = useResource(endpoints.catalogCategories(area), api);
  const authorization = useResource(endpoints.catalogAssistantCapabilities(area), api);
  const { run, busy } = useCommand();
  const { run: runIntake, busy: intakeBusy } = useCommand();
  const [filter, setFilter] = useState({});
  const [selection, setSelection] = useState('all');
  const [pinned, setPinned] = useState(null);
  const [drawerState, setDrawer] = useState(null);
  const [params, setParams] = useSearchParams();
  const rows = listOf(resource);
  const categories = categoryResource.data ?? defaultCatalogCategories[area];
  const categoryName = code => categories.find(item => item.code === code)?.name ?? '待分类';
  const selectedCategory = categories.find(item => item.code === filter.categoryCode && !item.parentCode);
  const selectedType = categories.find(item => item.code === filter.typeCode && item.parentCode);
  const referenced = rows.find(item => item.id === params.get('record'));
  const drawer = drawerState ?? (referenced && { type: 'details', row: referenced });
  const scopedRows = filterCatalogRows(area, rows, filter);
  const visible = pinned ? rows.filter(row => pinned.includes(row.id)) : scopedRows;
  const setField = (key, value) => setFilter(filter => ({ ...filter, [key]: value }));
  const writable = can(config.permission);
  const capabilities = authorization.data?.capabilities ?? [];
  const canCreate = writable && capabilities.includes('create');
  const canEdit = item => writable && (area !== 'knowledge'
    || (item.scope === '个人级' ? (item.owner ?? '林工') === user.person.name : can('knowledge.review')));
  const canModify = item => canEdit(item) && capabilities.includes('update');
  const invalidCount = area === 'knowledge' ? visible.filter(item => knowledgeValidity(item) === '已失效').length : 0;
  const orderCount = area === 'rules' ? visible.filter(item => item.ruleType === 'order').length : 0;
  const shareable = area === 'knowledge' && can('knowledge.submit')
    ? rows.filter(item => item.scope === '个人级' && (item.owner ?? '林工') === user.person.name) : [];
  const row = drawer?.row;
  const creating = ['intake', 'import', 'share'].includes(drawer?.type) || (drawer?.type === 'edit' && !row);
  const close = () => {
    setDrawer(null);
    if (params.has('record')) setParams(previous => {
      const next = new URLSearchParams(previous);
      next.delete('record');
      return next;
    }, { replace: true });
  };
  const saved = () => { close(); resource.refresh(); };
  const openIntake = (description, previousQuestions) => runIntake(async () => {
    const draft = await api(endpoints.createIntake, {
      data: { target: area, description, previousQuestions, fromConversation: true },
    });
    setDrawer({ type: 'intake', description, previousQuestions, draft });
  });
  const openUpdate = (row, description) => setDrawer({ type: 'intake', row, description });
  const openDetail = item => setDrawer({ type: 'details', row: item });
  const openCitation = id => {
    const item = rows.find(record => record.id === id);
    if (item) openDetail(item);
  };
  function reset() {
    setFilter({});
    setSelection('all');
    setPinned(null);
  }
  function selectTree(node) {
    setSelection(node.key);
    if (node.row) {
      setPinned([node.row.id]);
      openDetail(node.row);
    } else {
      setPinned(null);
      setFilter(previous => ({ ...previous, ...node.filters }));
    }
  }
  function changeFilter(key, value) {
    if (key === 'scope' || key === 'scene') setSelection('all');
    setPinned(null);
    setField(key, value);
  }

  const listColumns = config.columns.filter(column => config.listFields.includes(column.dataIndex)).map(column => {
    if (area === 'knowledge' && column.dataIndex === 'status') return { ...column, render: (_, record) => <StateTag value={knowledgeValidity(record)} /> };
    if (column.dataIndex !== config.title) return column;
    return area === 'resources' ? {
      ...column, title: '名称 / 规格',
      render: (value, item) => <div className="catalog-record-name"><strong>{value}</strong>
        {(item.model || item.spec || item.specification) && <small className="muted">{item.model || item.spec || item.specification}</small>}</div>,
    } : {
      ...column,
      render: (value, item) => <div className="catalog-record-name"><strong>{value}</strong>
        {area === 'knowledge' && <small className="muted">{item.id}{item.counterExample && ' · 含反例'}</small>}
        {item.ruleType === 'order' && <><Tag color="purple">顺序约束</Tag><small>{item.order?.before} → {item.order?.after}</small></>}</div>,
    };
  });
  listColumns.splice(2, 0, ...fields([area === 'resources' ? '二级类型' : '分类', area === 'resources' ? 'typeCode' : 'categoryCode',
    value => value ? `${value} ${categoryName(value)}` : '待分类']));
  if (area === 'resources') {
    const template = resourceTemplate(categories, selectedCategory?.code, selectedType?.code);
    const preferred = { EQ: 'maxMachiningDiameterMm', CT: 'diameterMm', FX: 'clampDiameterMm', MG: 'rangeMm' };
    const field = template.find(item => item.key === (selectedType?.code === 'MG-ROUGHNESS' ? 'roughnessRangeUm' : preferred[selectedCategory?.code]));
    if (field) listColumns.push({ title: `${field.label}（${field.unit}）`, key: field.key, render: (_, item) => {
      const value = item.attributes?.[field.key];
      return value == null ? '待核' : typeof value === 'object' ? `${value.min ?? '待核'} – ${value.max ?? '待核'}` : value;
    } });
  }
  const editFields = area === 'resources' ? [] : [
    fieldDef('分类', 'categoryCode', { options: categories.map(item => ({ value: item.code, label: `${item.code} ${item.name}` })) }),
    ...config.definition.filter(field => field.name !== 'table')
      .map(field => row && area === 'knowledge' && field.name === 'scope' ? { ...field, readOnly: true } : field), ...catalogFormFields(area),
    ...(area === 'knowledge' ? [fieldDef('适用特征编码', 'applicableFeatureCodes', { required: false, placeholder: '例如 T01，多个值以逗号分隔' }),
      fieldDef('候选加工方法', 'candidateMethods', { required: false, placeholder: '多个值以逗号分隔' })] : [
      fieldDef('规则优先级', 'priority', { required: false, placeholder: '非负整数' }),
      fieldDef('执行条件', 'conditions', { required: false, multiline: true, placeholder: '{"all":[{"field":"feature.featureCode","operator":"eq","value":"T01"}]}' }),
      fieldDef('执行行为', 'actions', { required: false, multiline: true, placeholder: '[{"type":"REQUIRE_CAPABILITY_CHECK"}]' }),
      fieldDef('审核状态', 'reviewStatus', { required: false, options: Object.entries(reviewLabels)
        .filter(([value]) => value !== 'approved' || can('settings.write') || row?.reviewStatus === value)
        .map(([value, label]) => ({ value, label, disabled: value === 'approved' && !can('settings.write') })) }),
      fieldDef('执行状态', 'enabled', { required: false, options: [{ value: 'off', label: '停用' }, { value: 'on', label: '启用' }] }),
    ]),
  ];
  const initial = { categoryCode: selectedCategory?.code,
    ...(area === 'knowledge' ? { scope: '个人级' } : { reviewStatus: 'draft', enabled: false }), ...row,
    ...(area === 'knowledge' ? { applicableFeatureCodes: row?.applicableFeatureCodes?.join('，'), candidateMethods: row?.candidateMethods?.join('，') }
      : { conditions: row?.conditions ? JSON.stringify(row.conditions, null, 2) : undefined,
        actions: row?.actions ? JSON.stringify(row.actions, null, 2) : undefined, enabled: row?.enabled ? 'on' : 'off' }),
  };

  return <>
    <header className="catalog-page-heading">
      <div><h2>{config.name}</h2><p className="muted">{config.description}</p></div>
      <Space wrap>
        {shareable.length > 0 && <Button onClick={() => setDrawer({ type: 'share' })}>提交共享申请</Button>}
        {area === 'resources' && can('settings.write') && <Button onClick={() => setDrawer({ type: 'categories' })}>维护分类模板</Button>}
        {area === 'resources' && <Button icon={<DownloadOutlined />} disabled={!visible.length}
          onClick={() => exportResources(visible, categories)}>导出当前列表</Button>}
        {writable && <>
          {area === 'resources' && <Button onClick={() => setDrawer({ type: 'import' })}>导入台账</Button>}
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setDrawer({ type: 'edit' })}>{area === 'resources' ? '补录资源' : '新增记录'}</Button>
        </>}
      </Space>
    </header>
    <CatalogWorkspace area={area}
      historyKey={JSON.stringify(['catalog-assistant', area, user.person.id ?? user.person.name, business.role])}
      api={api} rows={rows} categories={categories} scopedRows={scopedRows} filters={filter}
      selection={selection} onSelect={selectTree} onReset={reset} onLocate={setPinned} onOpen={openCitation}
      onIntake={canCreate ? openIntake : undefined} intakeBusy={intakeBusy} onUpdate={openUpdate} canModify={canModify}>
      <section className="catalog-panel catalog-records" aria-label={`${config.name}条目`}>
        <header className="catalog-panel-heading"><h3>条目列表</h3><span className="muted">共 {visible.length} 条</span></header>
        <Space className="catalog-list-filters" wrap>
          <Input allowClear aria-label="搜索记录" placeholder="搜索名称、编号或内容" value={filter.search ?? ''}
            onChange={event => changeFilter('search', event.target.value || undefined)} />
          {area !== 'resources' && <Select aria-label="筛选范围" allowClear placeholder="全部范围" value={filter.scope}
            options={selectOptions(area === 'rules' ? SCOPES.slice(0, 2) : SCOPES)} onChange={value => {
              if (area === 'rules') setSelection('all');
              setPinned(null);
              setFilter(previous => ({ ...previous, scope: value, scene: undefined }));
            }} />}
          {area === 'rules' && <>
            <Select aria-label="筛选规则装配场景" allowClear placeholder="全部装配场景" value={filter.scene}
              options={selectOptions(rows.map(row => row.scene))} onChange={value => changeFilter('scene', value)} />
            <Select aria-label="筛选规则要求程度" allowClear placeholder="全部要求程度" value={filter.requirementLevel}
              options={selectOptions(['强制', '建议', '参考'])} onChange={value => changeFilter('requirementLevel', value)} />
            <Select aria-label="筛选规则适用零件" allowClear placeholder="全部零件" value={filter.partType}
              options={selectOptions(rows.flatMap(row => catalogPartTypes(row)))} onChange={value => changeFilter('partType', value)} />
          </>}
          {area === 'resources' && <Select aria-label="筛选资源状态" allowClear placeholder="全部状态" value={filter.availabilityStatus}
            options={Object.entries(availabilityLabels).map(([value, label]) => ({ label, value }))}
            onChange={value => changeFilter('availabilityStatus', value)} />}
          <Button onClick={reset}>重置筛选</Button>
        </Space>
        {pinned && <div className="catalog-pin">
          <span>已定位 {visible.length} 条，清除后恢复筛选</span>
          <Button type="link" size="small" onClick={() => {
            if (selection.startsWith('record:')) setSelection('all');
            setPinned(null);
          }}>清除定位</Button>
        </div>}
        <div className="catalog-table"><Resource resource={resource}>{() =>
          <DataTable rows={visible} size="small" onRow={item => ({
            className: area === 'knowledge' && knowledgeValidity(item) === '已失效' ? 'catalog-clickable-row catalog-record-inactive' : 'catalog-clickable-row', onClick: () => openDetail(item),
          })} columns={[...listColumns, {
            title: '操作', render: (_, item) => <Button size="small" type="link" onClick={event => {
              event.stopPropagation();
              openDetail(item);
            }}>查看</Button>,
          }]} />}
        </Resource></div>
        {invalidCount > 0 && <div className="catalog-records-footer muted">含 {invalidCount} 条已失效知识，检索时排除。</div>}
        {orderCount > 0 && <div className="catalog-records-footer muted">顺序约束 {orderCount} 条</div>}
      </section>
    </CatalogWorkspace>
    <Modal width={creating ? 640 : 760} title={drawer?.type === 'intake' ? row ? '智能修改' : '智能录入' : drawer?.type === 'import' ? '资源台账导入'
      : drawer?.type === 'categories' ? '资源分类模板维护'
      : drawer?.type === 'share' ? '申请共享' : drawer?.type === 'edit' ? row ? '编辑记录' : '新增记录' : row?.[config.title]}
      open={Boolean(drawer)} onCancel={close} footer={null} destroyOnHidden>
      {drawer?.type === 'intake' && <Intake initialTarget={area} initialDescription={drawer.description}
        initialDraft={drawer.draft} previousQuestions={drawer.previousQuestions} initialRecord={row}
        api={api} can={can} onSaved={saved} />}
      {drawer?.type === 'import' && <ResourceImport api={api} onSaved={saved} categories={categories} initialType={selectedType?.code} />}
      {drawer?.type === 'categories' && <ResourceCategories api={api} categories={categories} onSaved={() => { close(); categoryResource.refresh(); }} />}
      {drawer?.type === 'details' && row && <>
        {area === 'resources' ? <ResourceRecordDetails key={row.id} row={row} api={api} categories={categories} onOpen={openCitation} /> : <>
          <Descriptions bordered size="small" column={1} items={[
          { key: 'categoryCode', label: '分类', children: `${row.categoryCode ?? ''} ${categoryName(row.categoryCode)}`.trim() },
          ...config.columns.map(column => ({ key: column.dataIndex, label: column.title, children: column.render(row[column.dataIndex], row) })),
          ...[['content', '完整内容'], ['excerpt', '条款原文'], ['refs', '来源引用'], ['applicableOperations', '适用工序'],
            ['usageCount', '引用次数'], ['updatedAt', '更新时间']].filter(([key]) => row[key] !== undefined && row[key] !== null)
            .map(([key, label]) => ({ key, label, children: <span className="catalog-detail-text">
              {Array.isArray(row[key]) ? row[key].join('、') : row[key]}
            </span> })),
        ]} />
          <CatalogDetails area={area} row={row} onOpen={openCitation} />
        </>}
        {shareable.some(item => item.id === row.id) &&
          <Button className="business-form" type="primary" onClick={() => setDrawer({ type: 'share', row })}>申请共享</Button>}
        <Space wrap className="business-form">
          {canEdit(row) && <Button onClick={() => setDrawer({ type: 'edit', row })}>编辑记录</Button>}
          {canModify(row) && <Button onClick={() => openUpdate(row)}>智能修改</Button>}
          {area === 'resources' && canEdit(row) && row.availabilityStatus !== 'unavailable' && <Popconfirm title="确认停用这项资源？" description="当前及历史引用仍可查看。" okText="停用" cancelText="取消"
            onConfirm={() => run(async () => {
              await api(endpoints.deleteRecord(area, row.id));
              saved();
            }, '资源已停用')}><Button danger loading={busy}>停用</Button></Popconfirm>}
          {area !== 'resources' && canEdit(row) && <Popconfirm title="确认删除这条记录？" description="删除后无法恢复。" okText="删除" cancelText="取消"
            onConfirm={() => run(async () => {
              await api(endpoints.deleteRecord(area, row.id));
              saved();
            }, '记录已删除')}>
            <Button danger loading={busy}>删除</Button>
          </Popconfirm>}
        </Space>
      </>}
      {drawer?.type === 'share' && <RecordForm busy={busy} definition={[
        ...(!row ? [fieldDef('个人知识', 'knowledgeId', { options: shareable.map(item => ({ value: item.id, label: item.title })) })] : []),
        fieldDef('共享范围', 'scope', { options: SCOPES.slice(0, 2) }), fieldDef('装配场景', 'scene', { required: false }),
      ]} submit="提交审核" onSave={({ knowledgeId, ...values }) => run(async () => {
        if (values.scope === '场景级' && !values.scene?.trim()) throw new Error('请选择装配场景');
        await api(endpoints.requestKnowledgeReview(row?.id ?? knowledgeId), { data: values });
        saved();
      }, '共享申请已提交')} />}
      {drawer?.type === 'edit' && (area === 'resources' ? <ResourceRecordForm row={row} api={api} onSaved={saved} categories={categories}
        initialCategory={selectedCategory?.code} initialType={selectedType?.enabled ? selectedType.code : undefined} canReview={can('settings.write')} />
        : <RecordForm initialValues={initial} busy={busy} definition={editFields} onSave={values => run(async () => {
          if (area === 'knowledge') {
            for (const key of ['applicableFeatureCodes', 'candidateMethods']) values[key] = values[key]?.split(/[,，、]/).map(value => value.trim()).filter(Boolean) ?? [];
          } else {
            values.conditions = parseJsonField(values.conditions, '执行条件', null);
            values.actions = parseJsonField(values.actions, '执行行为', []);
            values.enabled = values.enabled === 'on';
            if (row && values.enabled === row.enabled) delete values.enabled;
            if (values.priority !== '' && values.priority != null) values.priority = Number(values.priority);
            else delete values.priority;
            if (values.reviewStatus === 'approved' && row?.reviewStatus === 'approved') delete values.reviewStatus;
          }
          await api(endpoints.saveRecord(area, row?.id), { data: values });
          saved();
        }, area === 'knowledge' && !row ? '知识录入结果已保存' : '记录已保存')}>
          {area === 'rules' && <details className="business-form"><summary>可用执行行为</summary><p>{actionTypes.join('、')}</p></details>}
        </RecordForm>)}
    </Modal>
  </>;
}

function CatalogRoute({ area }) {
  const business = useBusiness();
  return <CatalogPage key={`${area}:${business.user.person.id}:${business.role}`} area={area} business={business} />;
}

export const Knowledge = () => <CatalogRoute area="knowledge" />;
export const Rules = () => <CatalogRoute area="rules" />;
export const Resources = () => <CatalogRoute area="resources" />;

