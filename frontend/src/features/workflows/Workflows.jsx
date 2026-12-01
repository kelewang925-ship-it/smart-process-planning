import { endpoints } from '../../api/endpoints';
import { useState } from 'react';
import { Button, Input, Select, Space } from 'antd';
import Modal from '../shared/ViewportModal';
import { Link, useNavigate } from 'react-router-dom';
import RecordForm, { fieldDef } from '../shared/RecordForm';
import { DataTable, fields, listOf, PageCard, Resource, segment, selectOptions, StateTag, useBusiness, useCommand, useResource } from '../shared/business';

const versionLink = (workflowId, versionId) => `/workflows/${segment(workflowId)}/versions/${segment(versionId)}`;

export default function Workflows() {
  const { api, can } = useBusiness();
  const workflows = useResource(endpoints.workflows, api);
  const parts = useResource(endpoints.partTypes, api);
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [partType, setPartType] = useState();
  const [release, setRelease] = useState();
  const [selected, setSelected] = useState(null);
  const [editor, setEditor] = useState(null);
  const { busy, run } = useCommand();
  const rows = listOf(workflows);
  const visible = rows.filter(row => (!partType || row.partType === partType)
    && (!release || release === (row.publishedVersion ? '已发布' : row.draftVersion ? '仅草稿' : '未发布'))
    && [row.name, row.code, row.partType].some(value => value?.includes(search.trim())));
  const columns = fields(['工作流', 'name'], ['编码', 'code'], ['适用零件', 'partType'],
    ['发布版本', 'publishedVersion'], ['草稿', 'draftVersion'], ['节点', 'nodeCount'], ['维护人', 'maintainer'], ['更新于', 'updatedAt']);
  const canEdit = can('workflow.edit');
  const save = values => run(async () => {
    const endpoint = editor === 'create' ? endpoints.createWorkflow : endpoints.newWorkflowVersion(selected.id);
    const response = await api(endpoint, { data: values });
    setEditor(null);
    if (editor === 'draft') {
      setSelected(null);
      navigate(versionLink(selected.id, response.id ?? response.versionId));
    } else workflows.refresh();
  }, editor === 'create' ? '工作流已创建' : '草稿已创建');
  return <Resource resource={workflows}>{() => <>
    <PageCard title="工作流列表" actions={canEdit && <Button type="primary" onClick={() => setEditor('create')}>新建工作流</Button>}>
      <Space className="business-filters" wrap>
        <Input allowClear aria-label="搜索工作流" placeholder="搜索名称、编码或零件"
          value={search} onChange={event => setSearch(event.target.value)} />
        <Select allowClear aria-label="筛选适用零件类型" placeholder="全部零件类型" value={partType}
          options={selectOptions(rows.map(row => row.partType))} onChange={setPartType} />
        <Select allowClear aria-label="筛选发布状态" placeholder="全部发布状态" value={release}
          options={selectOptions(['已发布', '仅草稿', '未发布'])} onChange={setRelease} />
        <Button onClick={() => { setSearch(''); setPartType(undefined); setRelease(undefined); }}>重置</Button>
      </Space>
      <DataTable rows={visible} columns={[...columns, {
        title: '操作', render: (_, row) => <Button type="link" onClick={() => setSelected(row)}>查看版本</Button>,
      }]} />
    </PageCard>
    <Modal title={selected ? `${selected.name} · 版本` : '版本'} width={640} open={Boolean(selected)} onCancel={() => setSelected(null)}
      footer={canEdit ? <Button type="primary" onClick={() => setEditor('draft')}>新建草稿</Button> : null}>
      {selected && <DataTable rows={selected.versions ?? []} columns={[
        ...fields(['版本', 'version'], ['状态', 'status', value => <StateTag value={value} />], ['节点数', 'nodeCount'], ['创建人', 'createdBy']),
        { title: '操作', render: (_, row) => <Link to={versionLink(selected.id, row.id ?? row.versionId)}>进入编排</Link> },
      ]} rowKey={row => row.id ?? row.versionId} />}
    </Modal>
    <Modal title={editor === 'create' ? '新建工作流' : '创建版本草稿'} open={Boolean(editor)} onCancel={() => setEditor(null)}
      footer={null} destroyOnHidden>
      {editor && <RecordForm key={editor} busy={busy} onSave={save} definition={editor === 'create' ? [
        fieldDef('工作流名称', 'name'), fieldDef('编码', 'code'),
        fieldDef('零件类型', 'partType', { options: listOf(parts).map(item => item.name) }),
        fieldDef('描述', 'description', { multiline: true }),
      ] : [
        fieldDef('版本号', 'version'),
        fieldDef('引用版本（可选）', 'sourceVersionId', { required: false, options: (selected?.versions ?? []).map(item => ({
          value: item.id ?? item.versionId, label: item.version,
        })) }),
      ]} />}
    </Modal>
  </>}</Resource>;
}

