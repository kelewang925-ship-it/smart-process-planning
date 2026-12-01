import { useState } from 'react';
import { Button, Drawer, Space } from 'antd';
import { endpoints } from '../../api/endpoints';
import RecordForm, { fieldDef } from '../shared/RecordForm';
import { DataTable, fields, PageCard, Resource, StateTag, useCommand, useResource } from '../shared/business';

const sections = { margin: '余量修正系数', check: '校核阈值', quota: '工时与成本参数', validators: '校验器开关' };

export default function AlgorithmSettings({ api, editable }) {
  const resource = useResource(endpoints.algorithms, api);
  const [selected, setSelected] = useState(null);
  const { run, busy } = useCommand();
  return <Resource resource={resource}>{groups => <>
    <Space direction="vertical" className="business-stack">
      {Object.entries(sections).map(([key, title]) => <PageCard key={key} title={title}>
        <DataTable rows={groups[key] ?? []} rowKey="key" columns={[
          ...fields(['参数', 'name'], ['当前值', 'value'], [key === 'validators' ? '算法' : '可调范围', key === 'validators' ? 'algo' : 'range'],
            ['依据', 'basis'], ['状态', 'status', value => <StateTag value={value} />]),
          ...(editable ? [{ title: '操作', render: (_, row) => <Button type="link" onClick={() => setSelected(row)}>调整</Button> }] : []),
        ]} />
      </PageCard>)}
    </Space>
    <Drawer title={selected?.name ?? '调整参数'} open={Boolean(selected)} onClose={() => setSelected(null)} width="min(440px, 100vw)" destroyOnHidden>
      {selected && <>
        <p>{selected.basis}{selected.range && selected.range !== '—' ? ` · 可调范围 ${selected.range}` : ''}</p>
        <RecordForm initialValues={selected} definition={[fieldDef('参数值', 'value', selected.algo ? { options: ['开启', '关闭'] } : {})]}
          busy={busy} onSave={values => run(async () => {
            await api(endpoints.saveAlgorithm(selected.key), { data: values });
            setSelected(null);
            resource.refresh();
          }, '参数已更新')} />
      </>}
    </Drawer>
  </>}</Resource>;
}
