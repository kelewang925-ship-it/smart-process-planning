import { useEffect, useState } from 'react';
import { Alert, Button, Drawer, Empty, Form, Input, Modal, Select, Space, Tabs } from 'antd';
import { DataTable, Resource, StateTag, useCommand, useResource } from '../shared/business';
import { pendingConflictSamples } from '../../api/cad/featureTrialEvidence.js';

const root = '/feature-governance';
const encode = encodeURIComponent;
const json = value => JSON.stringify(value, null, 2);
const modes = [
  { value: 'AUTO', label: '自动识别' },
  { value: 'EVIDENCE_REQUIRED', label: '证据核对' },
  { value: 'MANUAL_REFERENCE', label: '图纸或人工核对' },
];
const statuses = { VALIDATED: '已校验', TESTED: '已测试', MIGRATION_ACCEPTED: '切换验收通过',
  SUBMITTED: '待审核', PASSED: '通过', DISABLED: '已停用', INTERRUPTED: '已中断' };
const state = row => <StateTag value={row.status} label={statuses[row.status]} />;
const editableStates = new Set(['DRAFT', 'VALIDATED', 'TESTED', 'MIGRATION_ACCEPTED', 'REJECTED']);
const runningStates = new Set(['RUNNING', 'QUEUED']);
const emptyDefinition = {
  code: '', name: '', type: '', family: '', recognitionMode: 'AUTO', roles: [], outputs: [],
  config: {}, execution: {}, ownership: {}, algorithm: { source: '' },
};

function readJson(value, label, array = false) {
  let parsed;
  try { parsed = JSON.parse(value); }
  catch { throw new Error(`${label} JSON 格式无效。`); }
  if (array ? !Array.isArray(parsed) : !parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label}须为${array ? '数组' : '对象'}。`);
  }
  return parsed;
}

function Summary({ definition }) {
  return <><strong>{definition.name}</strong> <code>{definition.code}</code></>;
}

function DraftEditor({ draft, imported, script, onSave, onClose, busy }) {
  const definition = draft?.definition ?? imported ?? emptyDefinition;
  const [form] = Form.useForm();
  const mode = Form.useWatch('recognitionMode', form) ?? definition.recognitionMode;
  const [formatError, setFormatError] = useState(null);
  const jsonFields = [
    ['roles', '几何角色', true], ['outputs', '输出参数', true], ['config', '识别参数'],
    ['execution', '依赖与执行'], ['ownership', '面归属与冲突'],
  ];
  const initial = { ...definition, source: definition.algorithm?.source ?? '' };
  for (const [key, , array] of jsonFields) initial[key] = json(definition[key] ?? (array ? [] : {}));

  function save(values) {
    try {
      const { source = '', ...fields } = values;
      const data = { ...definition, ...fields };
      if (source.trim() || mode === 'AUTO') data.algorithm = { ...definition.algorithm, source };
      else delete data.algorithm;
      for (const [key, label, array] of jsonFields) data[key] = readJson(values[key], label, array);
      setFormatError(null);
      onSave(draft, data, script);
    } catch (error) {
      setFormatError(error.message);
    }
  }

  return <Form form={form} layout="vertical" initialValues={initial} onFinish={save}>
    <h3>{draft || script ? '编辑识别脚本草稿' : '新建加工特征'}</h3>
    {formatError && <Alert showIcon type="error" message={formatError} />}
    <div className="feature-governance-field-grid">
      <Form.Item name="code" label="特征编码" rules={[{ required: true }, { pattern: /^[A-Z][A-Z0-9_]{0,79}$/, message: '以大写字母开头，仅包含大写字母、数字和下划线' }]}>
        <Input readOnly={Boolean(draft || script)} maxLength={80} />
      </Form.Item>
      <Form.Item name="name" label="特征名称" rules={[{ required: true, whitespace: true }]}><Input maxLength={80} /></Form.Item>
      <Form.Item name="type" label="结果类型" rules={[{ required: true }, { pattern: /^[a-z][a-z0-9_]{0,79}$/, message: '以小写字母开头，仅包含小写字母、数字和下划线' }]}>
        <Input maxLength={80} />
      </Form.Item>
      <Form.Item name="family" label="适用零件族" rules={[{ required: true, whitespace: true }]}><Input maxLength={80} /></Form.Item>
    </div>
    <Form.Item name="recognitionMode" label="识别方式" rules={[{ required: true }]}><Select options={modes} /></Form.Item>
    <Form.Item name="source" label="JavaScript 算法"
      extra="入口函数为 recognize(ctx, config)。接口和数据类型见几何 API。"
      rules={mode === 'AUTO' ? [{ required: true, whitespace: true }] : []}>
      <Input.TextArea rows={10} spellCheck={false} className="feature-governance-code" />
    </Form.Item>
    <div className="feature-governance-field-grid">
      {jsonFields.map(([name, label]) => <Form.Item key={name} name={name} label={`${label} JSON`} rules={[{ required: true }]}>
        <Input.TextArea rows={5} spellCheck={false} className="feature-governance-code" />
      </Form.Item>)}
    </div>
    <Space wrap><Button type="primary" loading={busy} htmlType="submit">保存草稿</Button>
      <Button disabled={busy} onClick={onClose}>取消编辑</Button></Space>
  </Form>;
}

function SampleEditor({ code, busy, onSave }) {
  const [error, setError] = useState(null);
  return <Form layout="vertical" initialValues={{ code, polarity: 'POSITIVE', expected: '[]' }}
    onFinish={({ expected, ...fields }) => {
      try {
        const value = readJson(expected, '预期结果', true);
        setError(null);
        onSave({ ...fields, expected: value });
      } catch (failure) { setError(failure.message); }
    }}>
    {error && <Alert showIcon type="error" message={error} />}
    <div className="feature-governance-field-grid">
      <Form.Item name="code" label="特征编码" rules={[{ required: true }]}><Input /></Form.Item>
      <Form.Item name="jobId" label="解析作业编号" rules={[{ required: true }]}><Input /></Form.Item>
      <Form.Item name="polarity" label="样件结论" rules={[{ required: true }]}>
        <Select options={[{ value: 'POSITIVE', label: '正例 · 预期命中' }, { value: 'NEGATIVE', label: '反例 · 预期无命中' }]} />
      </Form.Item>
      <Form.Item name="assignedDraftId" label="授权选面草稿编号（可选）"><Input /></Form.Item>
    </div>
    <Form.Item name="expected" label="预期结果 JSON"
      extra="数组每项包含 faceRoles 和 parameters。反例使用空数组。请按该作业的实际几何面核对。"
      rules={[{ required: true }]}>
      <Input.TextArea rows={5} spellCheck={false} className="feature-governance-code" />
    </Form.Item>
    <Button type="primary" htmlType="submit" loading={busy}>确认并登记样件</Button>
  </Form>;
}

function identicalLines(left, right) {
  const matched = [new Set(), new Set()];
  let start = 0;
  let leftEnd = left.length;
  let rightEnd = right.length;
  function link(a, b) {
    matched[0].add(a);
    matched[1].add(b);
  }
  while (start < leftEnd && start < rightEnd && left[start] === right[start]) {
    link(start, start);
    start += 1;
  }
  while (leftEnd > start && rightEnd > start && left[leftEnd - 1] === right[rightEnd - 1]) {
    link(--leftEnd, --rightEnd);
  }
  const height = leftEnd - start + 1;
  const width = rightEnd - start + 1;
  if (height * width > 500_000) return matched;
  const common = new Uint32Array(height * width);
  for (let i = height - 2; i >= 0; i -= 1) {
    for (let j = width - 2; j >= 0; j -= 1) {
      const point = i * width + j;
      common[point] = left[start + i] === right[start + j] ? 1 + common[point + width + 1]
        : Math.max(common[point + width], common[point + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < height - 1 && j < width - 1) {
    if (left[start + i] === right[start + j]) {
      link(start + i, start + j);
      i += 1;
      j += 1;
    } else if (common[(i + 1) * width + j] >= common[i * width + j + 1]) i += 1;
    else j += 1;
  }
  return matched;
}

function DiffView({ base, target }) {
  const a = base?.algorithm?.source ?? '';
  const b = target?.algorithm?.source ?? '';
  const aLines = a.split('\n');
  const bLines = b.split('\n');
  const [matchedA, matchedB] = identicalLines(aLines, bLines);
  const keys = [...new Set([...Object.keys(base ?? {}), ...Object.keys(target ?? {})])];
  const changed = keys.filter(key => key !== 'algorithm' && json(base?.[key]) !== json(target?.[key]));
  const settings = (label, definition, lines, matched) => <div>
    <h4>{label}</h4>
    <pre className="feature-governance-diff-code">
      {lines.map((line, index) => <span key={index} data-changed={Boolean(base) && !matched.has(index)}>
        <span className="feature-governance-line-number">{index + 1}</span>{line || ' '}
      </span>)}
    </pre>
    {changed.length > 0 && <pre className="feature-governance-json">{json(Object.fromEntries(
      changed.map(key => [key, definition?.[key] ?? null]),
    ))}</pre>}
  </div>;
  return <div className={base ? 'feature-governance-diff' : undefined}>
    {base && settings('在办草稿', base, aLines, matchedA)}
    {settings('当前发布', target, bLines, matchedB)}
  </div>;
}

function TestReport({ report }) {
  return <section aria-label="测试报告">
    <h4>测试报告 {state(report)}</h4>
    {report.results?.length ? <DataTable rows={report.results} rowKey="sampleId" columns={[
      { title: '样件', dataIndex: 'sampleId', render: id => <code>{id}</code> },
      { title: '类别', render: (_, row) => ({ POSITIVE: '正例', NEGATIVE: '反例', SELECTION: '原作业选面' })[row.polarity] ?? '—' },
      { title: '判定', render: (_, row) => {
        if (row.error) return row.error;
        if (row.conflictCount) return `面归属冲突 ${row.conflictCount} 条，待复核`;
        if (row.reviewRequired || row.execution?.status === 'REQUIRE_REVIEW') return '试识别待复核';
        return row.passed ? '与人工预期一致' : '与人工预期有差异';
      } },
      { title: '执行耗时', render: (_, row) => Number.isFinite(row.execution?.elapsedMs) ? `${row.execution.elapsedMs} ms` : '—' },
    ]} /> : <p>{runningStates.has(report.status) ? '测试正在执行，完成后自动刷新。' : '当前记录无样件结果。'}</p>}
    <details><summary>查看预期、实际结果与诊断</summary>
      <pre className="feature-governance-json">{json(report.results ?? report)}</pre>
    </details>
  </section>;
}

function ApiReference({ api, selected }) {
  const resource = useResource(selected ? `GET ${root}/schema` : null, api);
  if (!selected) return null;
  return <Resource resource={resource}>{schema => <pre className="feature-governance-json">{json(schema)}</pre>}</Resource>;
}

function GovernanceWorkspace({ data, api, refresh, initial, capabilities }) {
  const { editable, creator = editable, runner = editable, submitter = editable, reviewer,
    approver = reviewer, releaser, disabler = releaser, sampleConfirmer, userId, assistantAuthor } = capabilities;
  const { drafts = [], versions = [], reviews = [], samples = [], tests = [], acceptances = [], releases = {} } = data;
  const [tab, setTab] = useState('drafts');
  const [editor, setEditor] = useState(initial?.editor ?? null);
  const [selectedId, setSelectedId] = useState(initial?.draftId ?? null);
  const [sampleIds, setSampleIds] = useState([]);
  const [acceptanceForm, setAcceptanceForm] = useState(false);
  const [acceptanceJobs, setAcceptanceJobs] = useState('');
  const [sampleForm, setSampleForm] = useState(false);
  const [activeReport, setActiveReport] = useState(null);
  const [compared, setCompared] = useState(null);
  const [action, setAction] = useState(null);
  const [note, setNote] = useState('');
  const { run, busy, error, clearError } = useCommand({ inlineErrors: true });
  const selected = drafts.find(row => row.id === selectedId);
  const ownsSelected = selected && (!selected.ownerId || selected.ownerId === userId);
  const origin = selected?.assistantOrigin;
  const canAuthorSelection = Boolean(assistantAuthor && origin);
  const currentTests = tests.filter(row => row.draftId === selectedId && row.revision === selected?.revision);
  const selectionPassed = currentTests.findLast(row => row.kind === 'SELECTION')?.status === 'PASSED';
  const pendingSamples = selected ? pendingConflictSamples(tests, selected) : new Set();
  const canSubmit = selected?.migrationPreview ? selected?.status === 'MIGRATION_ACCEPTED'
    : (selected?.definition.recognitionMode === 'AUTO'
      ? selected?.status === 'TESTED' && !pendingSamples.size && (!origin || selectionPassed)
      : selected?.status === 'VALIDATED');
  const canRunTests = ['VALIDATED', 'TESTED', 'MIGRATION_ACCEPTED'].includes(selected?.status);
  const currentAcceptance = acceptances.find(row => row.draftId === selectedId && row.revision === selected?.revision);
  const hasRunning = tests.some(row => runningStates.has(row.status));
  const report = tests.find(row => row.id === activeReport) ?? currentTests.at(-1);

  useEffect(() => {
    if (!hasRunning) return;
    const timer = window.setInterval(refresh, 2000);
    return () => window.clearInterval(timer);
  }, [hasRunning, refresh]);

  function submitRequest(method, path, payload, onSettled) {
    return run(async () => {
      const response = await api(`${method} ${root}${path}`, { data: payload });
      onSettled?.(response);
      refresh();
    });
  }

  function selectDraft(row) {
    setSelectedId(row.id);
    setEditor(null);
    setSampleIds([]);
    setActiveReport(null);
    clearError();
  }

  function saveDraft(draft, definition, script) {
    const payload = draft ? { definition, expectedRevision: draft.revision }
      : script ? { definition, currentHash: script.currentHash } : { definition };
    const path = draft ? `/drafts/${encode(draft.id)}` : script ? `/scripts/${encode(script.code)}` : '/drafts';
    submitRequest(draft ? 'PATCH' : 'POST', path, payload, row => {
      setEditor(null);
      if (row?.id) selectDraft(row);
    });
  }

  function draftAction(name, payload = {}, done) {
    if (!selected) return;
    submitRequest('POST', `/drafts/${encode(selected.id)}/${name}`,
      { expectedRevision: selected.revision, ...payload }, done);
  }

  function confirmAction(value) {
    setNote('');
    clearError();
    setAction(value);
  }

  const draftColumns = [
    { title: '定义', render: (_, row) => <Summary definition={row.definition} /> },
    { title: '修订', dataIndex: 'revision' },
    { title: '状态', render: (_, row) => state(row) },
    { title: '操作', render: (_, row) => <Button size="small" onClick={() => selectDraft(row)}>打开草稿</Button> },
  ];
  const reviewColumns = [
    { title: '定义', render: (_, row) => {
      const definition = drafts.find(draft => draft.id === row.draftId)?.definition ?? row.definition;
      return definition ? <Summary definition={definition} /> : <code>{row.code ?? row.draftId}</code>;
    } },
    { title: '提交人', dataIndex: 'submittedBy' },
    { title: '状态', render: (_, row) => state(row) },
    { title: '操作', render: (_, row) => {
      const draft = drafts.find(item => item.id === row.draftId);
      const canDecide = reviewer && ['PENDING', 'SUBMITTED'].includes(row.status) && row.submittedBy !== userId;
      return <Space wrap>{draft && <Button size="small" onClick={() => { selectDraft(draft); setTab('drafts'); }}>查看提交内容</Button>}
        {canDecide && [...(approver ? [['approve', '批准并发布']] : []), ['reject', '退回草稿']]
          .map(([verb, label]) => <Button key={verb}
        size="small" onClick={() => confirmAction({
          label, path: `/reviews/${encode(row.id)}/${verb}`, payload: { expectedRevision: row.revision },
        })}>{label}</Button>)}</Space>;
    } },
  ];
  const currentScripts = versions.filter(row => releases[row.code] ? releases[row.code].version === row.version : row.active);
  const scriptColumns = [
    { title: '定义', render: (_, row) => <Summary definition={row.definition} /> },
    { title: '状态', render: (_, row) => row.active ? '当前启用' : '当前停用' },
    { title: '操作', render: (_, row) => {
      const working = drafts.find(item => item.definition.code === row.code && item.ownerId === userId
        && !['PUBLISHED', 'REJECTED'].includes(item.status));
      return <Space wrap>
        <Button size="small" onClick={() => setCompared({ target: row.definition, base: working?.definition })}>查看定义</Button>
        {creator && editable && <Button size="small" onClick={() => {
          if (working?.status === 'SUBMITTED') selectDraft(working);
          else setEditor(working ? { draft: working } : { imported: row.definition,
            script: { code: row.code, currentHash: row.snapshotHash ?? row.contentHash } });
          setTab('drafts');
        }}>编辑脚本</Button>}
        {disabler && row.active && <Button size="small" onClick={() => confirmAction({
          label: `停用 ${row.code}`, path: `/versions/${encode(row.code)}/disable`,
          payload: { expectedVersion: row.version },
        })}>停用</Button>}
      </Space>;
    } },
  ];
  const draftTab = <>
    {!editor && <>
      {creator && <Button type="primary" className="feature-governance-toolbar"
        onClick={() => { setEditor({}); clearError(); }}>新建特征</Button>}
      <DataTable rows={drafts} columns={draftColumns} />
    </>}
    {editor && <section className="feature-governance-section">
      <DraftEditor key={editor.draft ? `${editor.draft.id}:${editor.draft.revision}` : editor.script?.code ?? 'new'}
        {...editor} onSave={saveDraft} onClose={() => setEditor(null)} busy={busy} />
    </section>}
    {selected && !editor && <section className="feature-governance-section">
      <h3><Summary definition={selected.definition} /></h3>
      <p>{state(selected)}</p>
      {selected.migrationPreview && <Alert showIcon type={currentAcceptance?.status === 'PASSED' ? 'success' : 'info'}
        message={currentAcceptance ? `切换验收：${currentAcceptance.status}` : '迁移试验脚本'}
        description={currentAcceptance
          ? '验收会在同一模型上分别运行兼容识别器与当前脚本，并要求其余特征完全不变。审核通过后该编码的兼容识别器停止参与正式识别，回滚到上一版本即可恢复。'
          : '可以保存、校验和试运行。正式切换须先通过既有编码的迁移验收。'} />}
      {currentAcceptance && <details><summary>查看切换验收明细</summary>
        <pre className="feature-governance-json">{json(currentAcceptance)}</pre>
      </details>}
      {origin && <details><summary>查看解析助手来源与选面预期</summary>
        <p>草稿编号 <code>{selected.id}</code></p>
        <pre className="feature-governance-json">{json(origin)}</pre>
      </details>}
      {ownsSelected && editableStates.has(selected.status) && <Space wrap className="feature-governance-toolbar">
        {(editable || canAuthorSelection) && <><Button disabled={busy} onClick={() => setEditor({ draft: selected })}>编辑草稿</Button>
          <Button disabled={busy || selected.status === 'REJECTED'} onClick={() => draftAction('validate')}>校验草稿</Button></>}
        {selected.migrationPreview && (editable || runner) && <Button disabled={busy || selected.status === 'REJECTED'}
          onClick={() => setAcceptanceForm(true)}>运行切换验收</Button>}
        {(submitter || canAuthorSelection) && <Button type="primary" disabled={busy || !canSubmit} onClick={() =>
          origin ? confirmAction({ label: '提交审核', path: `/drafts/${encode(selected.id)}/submit`,
            payload: { expectedRevision: selected.revision } }) : draftAction('submit')}>提交审核</Button>}
      </Space>}
      {acceptanceForm && <Modal open title="运行切换验收" confirmLoading={busy} okText="开始验收"
        onCancel={() => setAcceptanceForm(false)}
        onOk={() => submitRequest('POST', '/acceptances', { draftId: selected.id, expectedRevision: selected.revision,
          ...(acceptanceJobs.trim()
            ? { jobIds: acceptanceJobs.split(/[\s,]+/).filter(Boolean) }
            : { sampleIds }) }, () => { setAcceptanceForm(false); setAcceptanceJobs(''); })}>
        <p>验收会用同一模型分别运行兼容识别器与当前脚本，只有该特征结果一致、其余特征完全不变时才判定通过。
          至少需要两个不同模型的已解析作业；作业编号可在三维模型解析页面获取。</p>
        <Input.TextArea rows={4} value={acceptanceJobs} onChange={event => setAcceptanceJobs(event.target.value)}
          placeholder="作业编号，每行一个。留空则使用已确认样件。" />
      </Modal>}
      <pre className="feature-governance-json">{selected.definition.algorithm?.source || json(selected.definition)}</pre>
      {selected.definition.algorithm?.source && <details><summary>查看几何角色、参数和依赖</summary>
        <pre className="feature-governance-json">{json(Object.fromEntries(
          Object.entries(selected.definition).filter(([key]) => key !== 'algorithm'),
        ))}</pre>
      </details>}
      {selected.definition.recognitionMode === 'AUTO' && <>
        <h4>样件测试</h4>
        {origin && <Space wrap className="feature-governance-toolbar">
          <span>原模型选面试运行核对面和角色，正反例回归核对完整输出参数及额外命中。</span>
          {(runner || canAuthorSelection) && ownsSelected && editableStates.has(selected.status) && <Button
            disabled={busy || !canRunTests || currentTests.some(row => runningStates.has(row.status))}
            onClick={() => draftAction('selection-test', {}, row => setActiveReport(row?.id ?? null))}>
            运行原模型选面测试
          </Button>}
        </Space>}
        {pendingSamples.size > 0 && <Alert type="warning" showIcon
          message={`还有 ${pendingSamples.size} 件样件的面归属待复核，请在当前修订中重跑标记的样件。`} />}
        <Space wrap>
          <Select mode="multiple" aria-label="选择测试样件" value={sampleIds} onChange={setSampleIds}
            placeholder="选择已确认样件" className="feature-governance-sample-select"
            options={samples.filter(row => row.code === selected.definition.code).map(row => ({
              value: row.id, label: `${pendingSamples.has(row.id) ? '待复核 · ' : ''}${row.polarity === 'POSITIVE' ? '正例' : '反例'} · ${row.jobId}`,
            }))} />
          {(runner || canAuthorSelection) && ownsSelected && editableStates.has(selected.status) && <Button
            disabled={busy || !canRunTests || !sampleIds.length || currentTests.some(row => runningStates.has(row.status))}
            onClick={() => draftAction('tests', { sampleIds }, row => setActiveReport(row?.id ?? null))}>
            {sampleIds.length > 1 ? '运行批量回归' : '运行单模型测试'}
          </Button>}
          {sampleConfirmer && <Button onClick={() => { setSampleForm(true); setTab('samples'); }}>登记已核对样件</Button>}
        </Space>
      </>}
      {currentTests.length > 0 && <DataTable rows={currentTests} columns={[
        { title: '测试编号', dataIndex: 'id' }, { title: '状态', render: (_, row) => state(row) },
        { title: '范围', render: (_, row) => row.kind === 'SELECTION' ? '原模型选面' : '已确认样件' },
        { title: '报告', render: (_, row) => <Button size="small" onClick={() => setActiveReport(row.id)}>查看结果</Button> },
      ]} />}
      {report && <TestReport report={report} />}
    </section>}
  </>;

  return <>
    {error && !action && <Alert showIcon type="error" message={error} />}
    <Tabs activeKey={tab} onChange={key => { setTab(key); clearError(); }} items={[
      { key: 'drafts', label: '草稿与测试', children: draftTab },
      { key: 'samples', label: '验证样件', children: <>
        {sampleConfirmer && !sampleForm && <Button className="feature-governance-toolbar" onClick={() => setSampleForm(true)}>登记已核对样件</Button>}
        {sampleConfirmer && sampleForm && <SampleEditor key={selected?.definition.code ?? 'new'} code={selected?.definition.code} busy={busy}
          onSave={payload => submitRequest('POST', '/samples', payload, () => setSampleForm(false))} />}
        <DataTable rows={samples} columns={[
          { title: '特征编码', dataIndex: 'code' }, { title: '解析作业', dataIndex: 'jobId' },
          { title: '类别', render: (_, row) => row.polarity === 'POSITIVE' ? '正例' : '反例' },
          { title: '预期命中', render: (_, row) => row.expected?.length ?? '—' },
        ]} />
      </> },
      { key: 'reviews', label: '审核', children: <DataTable rows={reviews} columns={reviewColumns} /> },
      { key: 'scripts', label: '已发布脚本', children: <>
        <DataTable rows={currentScripts} columns={scriptColumns} rowKey="code" />
        {compared && <section className="feature-governance-section">
          <h3>当前发布内容</h3><DiffView {...compared} />
        </section>}
      </> },
      { key: 'schema', label: '几何 API', children: <ApiReference api={api} selected={tab === 'schema'} /> },
    ]} />
    {action && <Modal open title={action.label} confirmLoading={busy} okText="确认操作" cancelText="取消"
      okButtonProps={{ disabled: !note.trim() }}
      onCancel={() => { if (!busy) { setAction(null); clearError(); } }} onOk={() => submitRequest('POST', action.path,
        { ...action.payload, note: note.trim() }, () => setAction(null))}>
      {error && <Alert showIcon type="error" message={error} />}
      <Form layout="vertical"><Form.Item label="操作理由" required>
        <Input.TextArea aria-label="操作理由" value={note} onChange={event => setNote(event.target.value)} rows={3} maxLength={1000} />
      </Form.Item></Form>
    </Modal>}
  </>;
}

export default function DynamicFeatureGovernance({ api, initial, capabilities, onClose }) {
  const resource = useResource(`GET ${root}`, api, { keepDataOnRefresh: true });
  return <Drawer open title="算法与审核" width="min(1120px, 100vw)" onClose={onClose}
    extra={<Button size="small" onClick={resource.refresh}>刷新记录</Button>}>
    <Resource resource={resource}>{data => data ?
      <GovernanceWorkspace data={data} api={api} refresh={resource.refresh} initial={initial} capabilities={capabilities} />
      : <Empty description="暂无特征治理数据" />}</Resource>
  </Drawer>;
}
