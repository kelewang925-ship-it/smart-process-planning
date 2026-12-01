import { useState } from 'react';
import { Alert, Button, Descriptions, Input, Space, Tag } from 'antd';
import { Link, useSearchParams } from 'react-router-dom';
import { endpoints } from '../../api/endpoints';
import { DataTable, fields, listOf, Resource, useBusiness, useResource } from '../shared/business';
import './process.css';

const credibility = {
  已回填: ['green', '已收到生产反馈，可优先参考'],
  已发送: ['blue', '工艺系统已接收，暂无执行反馈'],
  待验证: ['orange', '未经生产验证'],
};
const badge = value => <Tag color={credibility[value]?.[0]}>{value}</Tag>;

function InstanceDetail({ row, can }) {
  if (!row) return <p className="muted">暂无匹配实例。实例随任务完成并成功发送后生成。</p>;
  return <>
    <Alert showIcon type={row.credibility === '待验证' ? 'warning' : 'info'} message={credibility[row.credibility]?.[1] ?? row.credibility} />
    <Descriptions className="business-form" size="small" bordered column={1} items={[
      ['id', '实例编号'], ['sourceTask', '来源任务'], ['part', '零件类型'], ['material', '材料'], ['scene', '工艺场景'],
      ['confirmedBy', '确认人'], ['totalHours', '定额工时 (min)'],
    ].map(([key, label]) => ({ key, label, children: row[key] ?? '—' }))} />
    <h4>路线快照</h4>
    <DataTable rowKey="code" rows={row.route ?? []} columns={fields(['序号', 'code'], ['工序', 'name'], ['设备', 'device'], ['刀具', 'tool'], ['工装', 'fixture'], ['参数', 'parameters'],
      ['工步', 'steps', steps => steps?.map(step => typeof step === 'string' ? step : step.name ?? step.label ?? step.description).filter(Boolean).join('、') || '—'])} size="small" />
    <h4>偏离记录</h4>
    {row.deviations?.length ? <ul>{row.deviations.map((item, index) => <li key={index}>
      <strong>{item.operation}</strong> {item.original} → {item.actual}
      <div>{item.reason} · {item.outcome}</div><small>{item.by} {item.at}</small>
    </li>)}</ul> : <p className="muted">暂无偏离记录</p>}
    {row.credibility === '已回填' && <>
      <h4>执行结果</h4>
      <p>实际工时 {row.actualHours ?? '—'} min · 首件合格率 {row.firstPassYield == null ? '—' : `${row.firstPassYield}%`}</p>
      {row.reworkReason && <p>返修原因 {row.reworkReason}</p>}
    </>}
    <h4>引用依据</h4>
    <Space wrap>{row.refs?.length ? row.refs.map(ref => {
      const path = ref.startsWith('K-') && can('knowledge.read') ? '/knowledge' : ref.startsWith('R-') && can('rule.read') ? '/rules' : null;
      return path ? <Link key={ref} to={`${path}?record=${encodeURIComponent(ref)}`}>{ref}</Link> : <Tag key={ref}>{ref}</Tag>;
    }) : '暂无引用'}</Space>
    {can('task.create') && can('task.read') && <p><Link to={`/tasks?reference=${encodeURIComponent(row.id)}`}>作为参考新建任务</Link></p>}
  </>;
}

export default function Instances() {
  const { api, can } = useBusiness();
  const resource = useResource(endpoints.instances, api);
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const rows = listOf(resource);
  const requestedGroup = params.get('group');
  const group = ['part', 'scene', 'credibility'].includes(requestedGroup) ? requestedGroup : null;
  const filter = params.get('value');
  const similarPart = params.get('part');
  const similarScene = params.get('scene');
  const similar = Boolean(similarPart);
  const filtered = rows.filter(row => !similar || (row.part === similarPart && (!similarScene || row.scene === similarScene)
    && row.credibility !== '待验证' && row.sourceTask !== params.get('exclude')));
  if (similar) filtered.sort((left, right) => Number(right.credibility === '已回填') - Number(left.credibility === '已回填'));
  const visible = filtered.filter(row => (!group || row[group] === filter) && [row.id, row.sourceTask, row.part, row.material, row.scene]
    .some(value => value?.toLowerCase().includes(search.trim().toLowerCase())));
  const selected = visible.find(row => row.id === selectedId) ?? visible[0];
  const selectGroup = (key, value) => setParams(current => {
    const next = new URLSearchParams(current);
    if (key) { next.set('group', key); next.set('value', value); }
    else { next.delete('group'); next.delete('value'); }
    return next;
  });
  return <Resource resource={resource}>{() => <div className="process-grid">
    <nav className="process-box process-nav" aria-label="实例目录">
      <Button type={group ? 'text' : 'primary'} onClick={() => selectGroup()}>全部实例 · {filtered.length}</Button>
      {[['part', '零件类型'], ['scene', '工艺场景'], ['credibility', '可信度']].map(([key, label]) => <div className="process-nav" key={key}>
        <strong>{label}</strong>
        {[...new Set(filtered.map(row => row[key]).filter(Boolean))].map(value => <Button key={value}
          type={group === key && filter === value ? 'primary' : 'text'} onClick={() => selectGroup(key, value)}>
          {value} · {filtered.filter(row => row[key] === value).length}
        </Button>)}
      </div>)}
    </nav>
    <section className="process-box">
      <div className="process-heading"><h3>{similar ? '相似工艺实例' : '实例列表'} <small>{visible.length} 条</small></h3>
        {similar && <Button onClick={() => setParams({})}>查看全部实例</Button>}
      </div>
      <Input className="process-filters" allowClear aria-label="搜索实例" placeholder="搜索编号、任务、零件或材料" value={search}
        onChange={event => setSearch(event.target.value)} />
      <DataTable rows={visible} columns={fields(
        ['实例编号', 'id', id => <Button type="link" aria-current={selected?.id === id} onClick={() => setSelectedId(id)}>{id}</Button>],
        ['来源任务', 'sourceTask'], ['零件', 'part'], ['材料', 'material'], ['工序数', 'opCount'], ['定额工时 (min)', 'totalHours'],
        ['可信度', 'credibility', badge], ['创建时间', 'createdAt'],
      )} />
    </section>
    <section className="process-box process-details"><h3>实例详情</h3><InstanceDetail row={selected} can={can} /></section>
  </div>}</Resource>;
}
