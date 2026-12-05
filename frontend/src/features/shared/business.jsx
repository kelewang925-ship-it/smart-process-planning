import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Card, Space, Spin, Table, Tag } from 'antd';
import { useOutletContext } from 'react-router-dom';
import { businessRequest, itemsOf } from '../../api/business';
import { issueText } from '../../api/issueText';

const STATES = {
  QUEUED: ['排队中', 'default'], RUNNING: ['运行中', 'processing'],
  WAITING_INPUT: ['等待补录', 'warning'], WAITING_ROUTE_REVIEW: ['路线待复核', 'warning'],
  WAITING_FINAL_CONFIRMATION: ['待最终确认', 'processing'], FAILED: ['失败', 'error'],
  COMPLETED: ['已完成', 'success'], TRIAL_CONFIRMED: ['试验已确认', 'success'], PUBLISHED: ['已发布', 'success'], DRAFT: ['草稿', 'default'],
  SENT: ['已发送', 'success'], NOT_SENT: ['未发送', 'default'], SENDING: ['发送中', 'processing'],
  UNKNOWN: ['待核对', 'warning'], SUCCEEDED: ['成功', 'success'],
  PENDING: ['待审核', 'warning'], APPROVED: ['已通过', 'success'], REJECTED: ['已退回', 'error'],
  启用: ['启用', 'success'], 停用: ['停用', 'default'], 可用: ['可用', 'success'],
  未绑定: ['未绑定', 'default'], 待联调: ['待联调', 'warning'], 待补录: ['待补录', 'warning'],
  待核对: ['待核对', 'warning'], 已连接: ['已连接', 'success'],
  生效: ['生效', 'success'], 待审核: ['待审核', 'warning'], 已通过: ['已通过', 'success'], 已退回: ['已退回', 'error'],
};

export function stateLabel(value) {
  return STATES[value]?.[0] ?? value ?? '—';
}

export function StateTag({ value, label = stateLabel(value), className }) {
  return <Tag color={STATES[value]?.[1]} className={className}>{label}</Tag>;
}

export function useBusiness() {
  const { user, role, refreshIdentity } = useOutletContext();
  const api = useCallback((path, options) => businessRequest(path, { role, ...options }), [role]);
  const can = (...actions) => actions.some(action => user.allowedActions.includes(action));
  return { user, role, api, can, refreshIdentity };
}

export function useResource(path, api, { keepDataOnRefresh = false } = {}) {
  const [reload, setReload] = useState(0);
  const [state, setState] = useState({ path: null, loading: true });
  const refresh = useCallback(() => setReload(value => value + 1), []);
  useEffect(() => {
    if (!path) return;
    const abort = new window.AbortController();
    setState(previous => keepDataOnRefresh && previous.path === path && previous.api === api && previous.data !== undefined
      ? previous : { path, api, loading: true });
    api(path, { signal: abort.signal }).then(
      data => { if (!abort.signal.aborted) setState({ path, api, data, loading: false }); },
      error => { if (!abort.signal.aborted) setState({ path, api, error, loading: false }); },
    );
    return () => abort.abort();
  }, [api, path, reload, keepDataOnRefresh]);
  return {
    ...(path === state.path && api === state.api ? state : { loading: Boolean(path) }),
    refresh,
  };
}

export function Resource({ resource, children }) {
  if (resource.loading) return <Card><Spin tip="正在加载"><div className="loading-space" /></Spin></Card>;
  if (resource.error) {
    return <Alert showIcon type="error" message="业务数据加载失败" description={issueText(resource.error)}
      action={<Button onClick={resource.refresh}>重试</Button>} />;
  }
  return children(resource.data);
}

export function DataTable({ rows, columns, rowKey = 'id', ...props }) {
  return <Table rowKey={rowKey} dataSource={rows} columns={columns} size="middle" scroll={{ x: 'max-content' }}
    pagination={rows.length > 10 ? { pageSize: 10 } : false} locale={{ emptyText: '暂无记录' }} {...props} />;
}

export function fields(...definitions) {
  return definitions.map(([title, key, render]) => ({ title, dataIndex: key, render: render ?? (value => value ?? '—') }));
}

export function listOf(resource) {
  return itemsOf(resource.data);
}

export function selectOptions(values) {
  return [...new Set(values.filter(Boolean))].map(value => ({ value, label: value }));
}

export function PageCard({ title, actions, children }) {
  return <Card title={title} extra={actions && <Space wrap>{actions}</Space>} className="business-card">{children}</Card>;
}

export function useCommand({ inlineErrors = false } = {}) {
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const inFlight = useRef(false);
  const clearError = () => setError(null);
  async function run(operation, success) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    clearError();
    try {
      await operation();
      if (success) message.success(success);
    } catch (failure) {
      const text = issueText(failure);
      if (inlineErrors) setError(text);
      else message.error(text);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return { run, busy, error, clearError };
}

export const segment = encodeURIComponent;

