import { Button, Checkbox, Form, Input, Modal, Select, Space, Table, Tag } from 'antd';
import { requirementLabels } from '../../api/cad/cadRequirements';

const states = { pending: ['待核对', 'orange'], confirmed: ['已确认', 'green'], not_applicable: ['不适用', 'default'] };

export function RequirementTable({ rows, canReview, onReview, onView }) {
  return <Table size="small" rowKey="id" dataSource={rows} pagination={{ pageSize: 10 }} scroll={{ x: 720 }}
    locale={{ emptyText: '未读取到制造要求。可以在加工特征详情中补录。' }} columns={[
      { title: '制造要求', render: (_, row) => <>{row.name}<br /><span className="muted">{requirementLabels[row.kind]} · {row.source}</span></> },
      { title: '关联加工特征', render: (_, row) => row.featureIds.join('、') || '待关联或零件级' },
      { title: '状态', render: (_, row) => <Space wrap><Tag color={states[row.status][1]}>{states[row.status][0]}</Tag>
        {row.required && <Tag color="orange">发布前必核</Tag>}</Space> },
      { title: '已确认内容', render: (_, row) => row.value ?? '—' },
      { title: '操作', render: (_, row) => <Space wrap>
        {row.preview && <Button size="small" type="link" onClick={() => onView(row.id)}>查看原始图形</Button>}
        {canReview && <Button size="small" type="link" onClick={() => onReview(row)}>核对</Button>}
      </Space> },
    ]} />;
}

export function RequirementDialog({ row, busy, onClose, onSave }) {
  const [form] = Form.useForm();
  const status = Form.useWatch('status', form) ?? row.status;
  return <Modal title={`${requirementLabels[row.kind]}核对`} open onCancel={onClose} onOk={form.submit}
    okText="保存核对" confirmLoading={busy}>
    <p>{row.name} · {row.source}</p>
    <Form form={form} layout="vertical" initialValues={{ status: row.status, required: row.required ?? false,
      value: row.value ?? row.enteredValue, reason: row.reason }}
      onFinish={values => onSave({ requirementId: row.id, ...values })}>
      <Form.Item name="status" label="核对结果" rules={[{ required: true }]}>
        <Select options={Object.entries(states).map(([value, [label]]) => ({ value, label }))} />
      </Form.Item>
      {status === 'confirmed' && <Form.Item name="value" label="确认值或原文" rules={[{ required: true, whitespace: true }]}>
        <Input maxLength={120} placeholder="例如 Ra 1.6 μm" />
      </Form.Item>}
      {status !== 'not_applicable' && <Form.Item name="required" valuePropName="checked"><Checkbox>发布前必核</Checkbox></Form.Item>}
      <Form.Item name="reason" label="核对依据" rules={[{ required: status !== 'pending', whitespace: true }]}>
        <Input.TextArea rows={3} maxLength={400} placeholder="例如 CATIA 原始标注或图纸条款" />
      </Form.Item>
    </Form>
  </Modal>;
}
