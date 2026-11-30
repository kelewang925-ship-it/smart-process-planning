import { endpoints } from '../../api/endpoints';
import { useState } from 'react';
import { Button, Descriptions, Drawer, Form, Input, Radio, Tabs } from 'antd';
import { DataTable, fields, listOf, PageCard, Resource, StateTag, stateLabel, useBusiness, useCommand, useResource } from '../shared/business';

const knowledgeFields = { title: '知识名称', table: '知识表', scope: '适用范围', scene: '场景', source: '来源', content: '内容' };

export default function KnowledgeReviews() {
  const { api, can } = useBusiness();
  const reviews = useResource(endpoints.knowledgeReviews, api);
  const [status, setStatus] = useState('待审核');
  const [selected, setSelected] = useState(null);
  const { run, busy } = useCommand();
  const rows = listOf(reviews);
  const label = row => stateLabel(row.status);
  const items = ['待审核', '已通过', '已退回'].map(key => ({
    key, label: `${key}（${rows.filter(row => label(row) === key).length}）`,
  }));
  return <Resource resource={reviews}>{() => <>
    <PageCard title="共享知识审核">
      <Tabs activeKey={status} items={items} onChange={setStatus} />
      <DataTable rows={rows.filter(row => label(row) === status)} columns={[
        ...fields(['申请编号', 'id'], ['知识名称', 'title'], ['共享范围', 'scope'], ['场景', 'scene'], ['来源任务', 'taskId'],
          ['提交人', 'submittedBy'], ['提交时间', 'submittedAt'], ['状态', 'status', value => <StateTag value={value} />]),
        { title: '操作', render: (_, row) => <Button type="link" onClick={() => setSelected(row)}>{status === '待审核' ? '审核' : '查看'}</Button> },
      ]} />
    </PageCard>
    <Drawer title={selected?.title ?? '审核详情'} open={Boolean(selected)} width="min(560px, 100vw)" destroyOnHidden onClose={() => setSelected(null)}>
      {selected && <>
        <Descriptions column={1} size="small" bordered items={fields(
          ['申请范围', 'scope'], ['来源任务', 'taskId'], ['节点', 'nodeKey'], ['知识内容', 'content'], ['相似知识', 'similar'], ['审核意见', 'memo'],
        ).map(column => ({ key: column.dataIndex, label: column.title, children: selected[column.dataIndex] ?? '—' }))} />
        {selected.catalogChange && <div className="business-form">
          <h3>修改记录 {selected.catalogChange.recordId}</h3>
          <Descriptions column={1} size="small" bordered items={Object.entries(selected.catalogChange.patch).map(([key, value]) => ({
            key, label: knowledgeFields[key] ?? key,
            children: <><div>原值：{selected.catalogChange.before?.[key] || '—'}</div><div>拟改为：{value || '—'}</div></>,
          }))} />
        </div>}
        {label(selected) === '待审核' && can('knowledge.review') && <Form layout="vertical" className="business-form" initialValues={{ decision: 'APPROVED' }}
          onFinish={values => run(async () => {
            await api(endpoints.reviewKnowledge(selected.id), { data: values });
            setStatus(values.decision === 'APPROVED' ? '已通过' : '已退回');
            setSelected(null);
            reviews.refresh();
          }, '审核结论已保存')}>
          <Form.Item label="审核结果" name="decision">
            <Radio.Group options={[{ label: '通过并生效', value: 'APPROVED' }, { label: '退回补充', value: 'REJECTED' }]} />
          </Form.Item>
          <Form.Item noStyle dependencies={['decision']}>
            {({ getFieldValue }) => <Form.Item label="审核理由" name="reason"
              rules={getFieldValue('decision') === 'REJECTED' ? [{ required: true, whitespace: true }] : []}><Input.TextArea rows={3} /></Form.Item>}
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>提交审核</Button>
        </Form>}
      </>}
    </Drawer>
  </>}</Resource>;
}

