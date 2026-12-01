import { endpoints } from '../../api/endpoints';
import { useState } from 'react';
import { Alert, Button, Checkbox, Descriptions, Drawer, Form, Input, Modal, Select, Space, Tabs, Tag } from 'antd';
import RecordForm, { fieldDef } from '../shared/RecordForm';
import { DataTable, fields, listOf, PageCard, Resource, selectOptions, StateTag, useBusiness, useCommand, useResource } from '../shared/business';

const SKILL_DRAWER_WIDTH = 'min(860px, 100vw)';
const SKILL_EDIT_FORM_ID = 'skill-edit-form';

function ValidatorTags({ validators }) {
  return <Space wrap>{validators?.length ? validators.map(item => <Tag key={item.key} title={item.note}
    color={item.enabled ? 'blue' : undefined}>{item.name}{item.enabled ? '' : ' · 关'}</Tag>) : '—'}</Space>;
}

const TYPES = {
  tools: {
    title: '工具', permission: 'tool.write',
    columns: fields(['工具编号', 'id'], ['工具名称', 'name'], ['类型', 'kind'], ['地址或实现', 'endpoint'], ['状态', 'status', value => <StateTag value={value} />], ['更新于', 'updatedAt']),
    form: [fieldDef('工具名称', 'name'), fieldDef('类型', 'kind', { options: ['平台能力', '外部 API', '自定义脚本'] }),
      fieldDef('地址或实现', 'endpoint'), fieldDef('输入结构（JSON）', 'inputSchema', { multiline: true }),
      fieldDef('输出结构（JSON）', 'outputSchema', { multiline: true }),
      fieldDef('状态', 'status', { options: ['可用', '未绑定', '待联调', '停用'] })],
  },
  skills: {
    title: '技能', permission: 'skill.write',
    columns: fields(['技能编号', 'id'], ['技能名称', 'name'], ['用途', 'purpose'], ['输入要求', 'inputRequirement'], ['输出格式', 'outputFormat'], ['更新时间', 'updatedAt']),
    form: [
      fieldDef('技能名称', 'name'),
      fieldDef('用途', 'purpose', { required: false, multiline: true, rows: 1, placeholder: '一句话说明解决什么问题' }),
      fieldDef('分析方法 / 判断指引', 'method', {
        required: false, multiline: true, rows: 6,
        placeholder: '1. 读取特征与技术要求\n2. 按场景取回适用规则\n3. 输出候选结果并标注依据',
      }),
      fieldDef('输入要求', 'inputRequirement', { required: false, multiline: true, rows: 1, className: 'skill-form-half' }),
      fieldDef('输出格式', 'outputFormat', { required: false, multiline: true, rows: 1, className: 'skill-form-half' }),
    ],
  },
  scenes: {
    title: '装配场景', permission: 'scene.write',
    columns: fields(['场景编码', 'code'], ['场景名称', 'name'], ['描述', 'description'], ['状态', 'status', value => <StateTag value={value} />],
      ['绑定校验器', 'validators', value => <ValidatorTags validators={value} />]),
    form: [fieldDef('场景编码', 'code'), fieldDef('场景名称', 'name'), fieldDef('描述', 'description', { multiline: true }),
      fieldDef('状态', 'status', { options: ['启用', '停用'] })],
  },
  'part-types': {
    title: '零件类型', permission: 'scene.write',
    columns: fields(['零件编码', 'code'], ['零件类型', 'name'], ['说明', 'description'], ['状态', 'status', value => <StateTag value={value} />]),
    form: [fieldDef('零件编码', 'code'), fieldDef('零件类型', 'name'), fieldDef('说明', 'description', { multiline: true }),
      fieldDef('状态', 'status', { options: ['启用', '停用'] })],
  },
};

function Trial({ row, api }) {
  const { run, busy } = useCommand();
  const [result, setResult] = useState(null);
  return <Form layout="vertical" className="business-form" initialValues={{ sample: '{}' }} onFinish={values => run(async () => {
    let input;
    try { input = JSON.parse(values.sample); } catch { throw new Error('试跑输入必须是有效 JSON'); }
    setResult(await api(endpoints.toolTrial(row.id), { data: { input } }));
  })}>
    <Form.Item label="样例输入（JSON）" name="sample" rules={[{ required: true }]}><Input.TextArea rows={5} /></Form.Item>
    <Button htmlType="submit" loading={busy}>运行样例</Button>
    {result && <pre className="business-code">{JSON.stringify(result, null, 2)}</pre>}
  </Form>;
}

function SkillDetail({ skill }) {
  const references = skill.refNodes ?? [];

  return <article className="skill-detail">
    <header>
      <h2>{skill.name}</h2>
      <div className="skill-detail-meta muted">
        <span>{skill.id}</span>
        {skill.updatedAt && <span>更新于 {skill.updatedAt}</span>}
      </div>
      {skill.purpose?.trim() && <p>{skill.purpose}</p>}
    </header>
    <section>
      <h3>分析方法 / 判断指引</h3>
      <p className={`skill-detail-method${skill.method?.trim() ? '' : ' muted'}`}>
        {skill.method?.trim() ? skill.method : '尚未填写分析方法'}
      </p>
    </section>
    <div className="skill-detail-io">
      <section>
        <h3>输入要求</h3>
        {skill.inputRequirement?.trim() ? <p>{skill.inputRequirement}</p> : <p className="muted">尚未填写输入要求</p>}
      </section>
      <section>
        <h3>输出格式</h3>
        {skill.outputFormat?.trim() ? <p>{skill.outputFormat}</p> : <p className="muted">尚未填写输出格式</p>}
      </section>
    </div>
    <section>
      <h3>引用节点</h3>
      {references.length ? <div className="skill-detail-references">
        {references.map(key => <Tag key={key}>{skill.refNodeLabels?.[key] || key}</Tag>)}
      </div> : <p className="muted">当前未被任何节点引用</p>}
    </section>
  </article>;
}

function ManagementTable({ area }) {
  const type = TYPES[area];
  const { api, can } = useBusiness();
  const resource = useResource(endpoints.records(area), api);
  const workflows = useResource(area === 'scenes' || area === 'part-types' ? endpoints.workflows : null, api);
  const rows = listOf(resource);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState();
  const [status, setStatus] = useState();
  const [drawer, setDrawer] = useState(null);
  const { run, busy } = useCommand();
  const row = drawer?.row;
  const creating = drawer?.mode === 'edit' && !row;
  const Dialog = creating ? Modal : Drawer;
  const isSkill = area === 'skills';
  const editingSkill = isSkill && drawer?.mode === 'edit' && Boolean(row);
  const skillReferences = row?.refNodes?.map(key => row.refNodeLabels?.[key] || key).join('、') || '当前未被任何节点引用';
  const close = () => setDrawer(null);
  const writable = can(type.permission);
  const visible = rows.filter(item => (!kind || item.kind === kind) && (!status || item.status === status)
    && [item.name, item.kind, item.code, item.id].some(value => value?.toLowerCase().includes(search.trim().toLowerCase())));
  const openDetail = item => setDrawer({ row: item, mode: 'read' });
  const edit = () => setDrawer({ row, mode: 'edit' });
  const cancelSkillEdit = () => {
    if (!busy) openDetail(row);
  };
  const references = useResource(area === 'tools' && row && drawer.mode === 'read'
    ? endpoints.toolReferences(row.id) : null, api);
  const workflowIds = area === 'scenes' || area === 'part-types';
  const workflowOptions = listOf(workflows).map(item => ({ label: item.name, value: item.id }));
  for (const id of row?.workflowIds ?? []) {
    if (!workflowOptions.some(item => item.value === id)) workflowOptions.push({ label: id, value: id });
  }
  const form = workflowIds ? [...type.form, fieldDef('关联工作流', 'workflowIds', {
    required: false, multiple: true, options: workflowOptions,
  })] : type.form;

  const validators = area === 'scenes' ? [...new Map([...rows.flatMap(item => item.validators ?? []),
    ...(row?.validators ?? [])].map(item => [item.key, item])).values()] : [];

  function save(values) {
    run(async () => {
      if (area === 'tools') {
        for (const key of ['inputSchema', 'outputSchema']) {
          try { JSON.parse(values[key]); } catch { throw new Error('工具的输入输出结构必须是有效 JSON'); }
        }
      }
      const { enabledValidators, ...record } = values;
      const data = workflowIds ? { ...record, workflowIds: record.workflowIds ?? [] } : record;
      if (area === 'scenes') data.validators = validators.map(item => ({ ...item, enabled: (enabledValidators ?? []).includes(item.key) }));
      const saved = await api(endpoints.saveRecord(area, row?.id), { data });
      if (editingSkill) {
        setDrawer(current => current === drawer ? { row: { ...row, ...data, ...saved }, mode: 'read' } : current);
      } else {
        setDrawer(null);
      }
      resource.refresh();
    }, `${type.title}已保存`);
  }

  return <Resource resource={resource}>{() => <>
    <PageCard title={`${type.title}列表`} actions={writable && <Button type="primary" onClick={() => setDrawer({ mode: 'edit' })}>新建{type.title}</Button>}>
      <Space className="business-filters" wrap>
        <Input placeholder={`搜索${type.title}名称或编号`} aria-label={`搜索${type.title}`} allowClear
          value={search} onChange={event => setSearch(event.target.value)} />
        {area === 'tools' && <>
          <Select aria-label="筛选工具类型" allowClear placeholder="全部类型" value={kind}
            options={selectOptions(rows.map(item => item.kind))} onChange={setKind} />
          <Select aria-label="筛选工具状态" allowClear placeholder="全部状态" value={status}
            options={selectOptions(rows.map(item => item.status))} onChange={setStatus} />
        </>}
      </Space>
      <DataTable rows={visible} onRow={isSkill ? item => ({
        className: 'skill-list-row',
        onClick: () => openDetail(item),
      }) : undefined} columns={[
        ...type.columns,
        ...(workflowIds ? fields(['关联工作流', 'workflowIds', value => value?.map(id =>
          listOf(workflows).find(item => item.id === id)?.name ?? id).join('、') || '—']) : []),
        { title: '操作', render: (_, item) => <Space><Button type="link" onClick={event => {
          event.stopPropagation();
          openDetail(item);
        }}>查看</Button>
          {area === 'scenes' && writable && <Button type="link" onClick={() => setDrawer({ row: item, mode: 'edit' })}>编辑</Button>}</Space> },
      ]} />
    </PageCard>
    <Dialog title={drawer?.mode === 'edit' ? `${row ? '编辑' : '新建'}${type.title}` : isSkill ? '技能详情' : row?.name} open={Boolean(drawer)}
      {...(creating ? { onCancel: close, footer: null, width: isSkill ? 720 : undefined }
        : {
            onClose: editingSkill ? cancelSkillEdit : close,
            width: isSkill ? SKILL_DRAWER_WIDTH : 'min(520px, 100vw)',
            footer: isSkill && row && <div className="skill-drawer-actions">
              {editingSkill ? <>
                <Button key="cancel" onClick={cancelSkillEdit} disabled={busy}>取消</Button>
                <Button key="save" type="primary" htmlType="submit" form={SKILL_EDIT_FORM_ID} loading={busy}>保存</Button>
              </> : <>
                <Button key="close" onClick={close}>关闭</Button>
                {writable && <Button key="edit" type="primary" onClick={edit}>编辑</Button>}
              </>}
            </div>,
          })} destroyOnHidden>
      {drawer?.mode === 'edit' && <RecordForm definition={form} busy={busy}
        id={editingSkill ? SKILL_EDIT_FORM_ID : undefined} submit={editingSkill ? false : undefined}
        className={isSkill ? 'skill-editor-form' : undefined}
        initialValues={{ ...(row ?? { status: area === 'tools' ? '待联调' : '启用' }),
          enabledValidators: row?.validators?.filter(item => item.enabled).map(item => item.key) }} onSave={save}>
        {area === 'scenes' && <Form.Item name="enabledValidators" label="绑定校验器">
          <Checkbox.Group options={validators.map(item => ({ label: `${item.name}（${item.algo}）`, value: item.key }))} />
        </Form.Item>}
        {isSkill && <div className="skill-form-info">
          <dl><dt>引用节点</dt><dd>{skillReferences}</dd></dl>
          <Alert type="info" message="生效方式" description="保存后可在工作流节点中引用此技能。" />
        </div>}
      </RecordForm>}
      {drawer?.mode === 'read' && row && (isSkill ? <SkillDetail skill={row} /> : <>
        <Descriptions bordered column={1} size="small" items={[
          ...type.form.map(item => ({ key: item.name, label: item.label, children: row[item.name] ?? '—' })),
          ...(area === 'scenes' ? [{ key: 'validators', label: '校验器', children: <ValidatorTags validators={row.validators} /> }] : []),
          ...(workflowIds ? [{ key: 'workflowIds', label: '关联工作流', children: row.workflowIds?.join('、') || '—' }] : []),
        ]} />
        {area === 'tools' && <Resource resource={references}>{data => <p className="business-form">
          引用节点：{(Array.isArray(data) ? data : data?.items ?? []).map(item => typeof item === 'string' ? item : item.label ?? item.key).join('、') || '暂无'}
        </p>}</Resource>}
        {writable && <Button className="business-form" type="primary" onClick={edit}>编辑</Button>}
        {area === 'tools' && writable && <Trial row={row} api={api} />}
      </>)}
    </Dialog>
  </>}</Resource>;
}

export const Tools = () => <ManagementTable area="tools" />;
export const Skills = () => <ManagementTable area="skills" />;

export function Scenes() {
  return <Tabs items={[
    { key: 'scenes', label: '装配场景', children: <ManagementTable area="scenes" /> },
    { key: 'part-types', label: '零件类型', children: <ManagementTable area="part-types" /> },
  ]} />;
}

