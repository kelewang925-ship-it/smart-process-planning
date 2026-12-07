import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Empty, Radio, Space, Tag } from 'antd';
import { endpoints } from '../../api/endpoints';
import { issueText } from '../../api/issueText';
import { readSseJson } from '../../api/sse';
import { AgentProcess, appendAgentActivity } from '../shared/AgentProcess';
import { AgentResponse } from '../shared/AgentResponse';
import { ChatInput, LatestReplyButton } from '../shared/ChatControls';
import { useConversationScroll } from '../shared/useConversationScroll';
import { PageCard, Resource, useResource } from '../shared/business';

function Conversation({ taskId, scope, nodeKey, nodeLabel, api, readOnly, quickPrompts, children, sidebar, routeAdjustment }) {
  const history = useResource(endpoints.agentConversation(taskId, scope, nodeKey), api);
  const [message, setMessage] = useState('');
  const [recent, setRecent] = useState([]);
  const [reply, setReply] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [pendingMessage, setPendingMessage] = useState('');
  const [failedSubmission, setFailedSubmission] = useState(null);
  const [activity, setActivity] = useState(null);
  const [adjustingRoute, setAdjustingRoute] = useState(false);
  const request = useRef(null);
  const timeline = useRef(null);
  const stream = useRef(null);
  const revision = useMemo(() => [history.data, recent, reply, activity, pendingMessage], [history.data, recent, reply, activity, pendingMessage]);
  const viewport = useConversationScroll(stream, timeline, revision,
    !children || Boolean(pendingMessage || recent.length || reply || activity));

  useEffect(() => {
    setMessage('');
    setRecent([]);
    setReply('');
    setError('');
    setSending(false);
    setPendingMessage('');
    setFailedSubmission(null);
    setActivity(null);
    setAdjustingRoute(false);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [taskId, scope, nodeKey]);
  async function send(text, adjustment = adjustingRoute && routeAdjustment ? { instruction: text.trim() } : null) {
    text = text.trim();
    if (!text || request.current || !history.data?.available || !history.data?.canSend) return;
    const controller = new window.AbortController();
    request.current = controller;
    setSending(true);
    setError('');
    setReply('');
    setActivity(null);
    setFailedSubmission(null);
    setMessage('');
    setPendingMessage(text);
    viewport.jumpToLatest();
    let accepted = false;
    try {
      if (adjustment && routeAdjustment) {
        const result = await routeAdjustment(adjustment, controller.signal);
        setRecent(items => [...items, ...result.messages]);
        accepted = true;
        return;
      }
      const stream = await api(endpoints.sendAgentMessage(taskId), {
        data: { scope, nodeKey, message: text }, stream: true, signal: controller.signal,
      });
      let completed = false;
      for await (const result of readSseJson(stream)) {
        if (controller.signal.aborted) break;
        if (result.type === 'accepted' || result.type === 'saved') {
          setRecent(items => [...items, result.message]);
          if (result.type === 'accepted') {
            accepted = true;
            setPendingMessage('');
          }
          else setReply('');
        } else if (result.type === 'process') {
          setActivity(previous => appendAgentActivity(previous, result));
        } else if (result.type === 'delta') {
          setReply(current => current + result.text);
        } else if (result.type === 'final') {
          setReply(result.text);
        } else if (result.type === 'error') {
          setError(issueText(result, '工艺助手未能完成回复，请重试。'));
        } else if (result.type === 'done') {
          completed = true;
        }
      }
      if (!completed && !controller.signal.aborted) setError('对话连接中断，请重新打开会话查看已保存的消息。');
    } catch (failure) {
      if (!controller.signal.aborted) setError(issueText(failure, '工艺助手未能完成回复，请重试。'));
    } finally {
      if (request.current === controller) {
        if (controller.signal.aborted) setError('已停止生成。');
        if (!accepted) setFailedSubmission({ text, adjustment });
        setPendingMessage('');
        setSending(false);
        request.current = null;
      }
    }
  }

  const data = history.data;
  // Sidebar mode renders the same framed scroller as the embedded stream, without node content.
  const framed = Boolean(children) || sidebar;
  return <div className={framed ? 'workbench-chat-body' : undefined}>
    <div className="chat-scroll-frame">
    <div className={framed ? 'workbench-stream' : undefined} ref={framed ? stream : undefined}
      onScroll={framed ? viewport.onScroll : undefined}>
      {children}
      <Resource resource={history}>{data => {
    const messages = [...new Map([...(data.messages ?? []), ...recent].map(item => [item.id, item])).values()];
    const appliedSuggestions = new Set(messages.map(item => item.routeSuggestionId).filter(Boolean));
    return <Space direction="vertical" className="business-stack">
      {!children && nodeKey && <span className="muted">作用范围：{nodeLabel ?? nodeKey}</span>}
      {!children && data.agentName && <Tag color="blue">{data.agentName}</Tag>}
      {!data.available && <Alert type="info" showIcon message="当前会话未连接智能体"
        description="请检查本地开发服务，或在工作流中绑定工艺推理智能体。" />}
      <div className="agent-timeline" ref={timeline} role="log" aria-label="会话历史" onScroll={!children ? viewport.onScroll : undefined}>
        {!children && !messages.length && !reply && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无会话消息" />}
        {messages.map(item => <article key={item.id} className={`agent-message agent-message-${item.role}`}>
          <strong>{item.role === 'user' ? '工艺员' : '智能体'}</strong>
          {item.status === 'interrupted' && <Tag color="orange">回复中断</Tag>}
          {item.role === 'user' ? <p>{item.text}</p> : <AgentResponse text={item.text} />}
          {!readOnly && routeAdjustment && item.role === 'assistant' && item.status === 'complete' && !item.routeSuggestionId
            && /^\s*\|.+\|\s*$/m.test(item.text) && (appliedSuggestions.has(item.id) ? <Tag color="green">已应用到候选路线</Tag>
              : <Button size="small" disabled={!data.canSend || !data.available || sending}
                onClick={() => send('将这条建议应用到候选路线', { suggestionId: item.id })}>应用到候选路线</Button>)}
        </article>)}
        {(pendingMessage || failedSubmission) && <article className="agent-message agent-message-user">
          <strong>工艺员</strong>{failedSubmission && <Tag color="orange">未确认发送</Tag>}<p>{pendingMessage || failedSubmission?.text}</p>
        </article>}
        <AgentProcess activity={activity} waiting={sending && !reply} />
        {reply && <article className="agent-message agent-message-assistant"><strong>智能体</strong><AgentResponse text={reply} /></article>}
      </div>
      {error && <Alert type="error" showIcon message="工艺推理对话提示" description={error}
        action={failedSubmission && !readOnly && <Button size="small" onClick={() => send(failedSubmission.text, failedSubmission.adjustment)}>重试</Button>} />}
    </Space>;
  }}</Resource>
    </div>
      {viewport.showLatest && <LatestReplyButton onClick={viewport.jumpToLatest} />}
    </div>
      {!readOnly && <form className="workbench-composer" onSubmit={event => { event.preventDefault(); send(message); }}>
        {routeAdjustment && <Space wrap>
          <Button size="small" type={adjustingRoute ? 'primary' : 'default'} aria-pressed={adjustingRoute} disabled={sending}
            onClick={() => setAdjustingRoute(value => !value)}>用对话调整路线</Button>
        </Space>}
        {quickPrompts?.length > 0 && <div className="workbench-quick-prompts">
          {quickPrompts.map(prompt => <Button key={prompt} size="small" shape="round" disabled={!data?.canSend || !data.available || sending}
            onClick={() => setMessage(prompt)}>{prompt}</Button>)}
        </div>}
        <ChatInput aria-label="智能体消息" value={message} autoSize={{ minRows: 1, maxRows: 5 }}
          placeholder={adjustingRoute && routeAdjustment ? '描述要调整的加工阶段或顺序' : '描述要核对的工艺问题'}
          onChange={event => setMessage(event.target.value)} disabled={!data?.canSend || !data.available || sending}
          sending={sending} sendLabel="发送消息" onStop={() => request.current?.abort()} />
        <span className="muted workbench-composer-hint">{data && !data.canSend
          ? '发送消息需要任务创建人权限。' : 'Enter 发送 · Shift + Enter 换行'}</span>
      </form>}
  </div>;
}

export default function AgentConversation({ taskId, nodeKey, nodeLabel, api, readOnly = false, actions, subtitle,
  quickPrompts, children, variant, routeAdjustment }) {
  const [scope, setScope] = useState(nodeKey ? 'node' : 'task');
  const selected = scope === 'node' && nodeKey ? 'node' : 'task';
  const sidebar = variant === 'sidebar' && !children;
  const title = children ? <div className="workbench-stream-heading"><strong>当前推理展示</strong>
    {subtitle && <small className="muted">{subtitle}</small>}</div> : sidebar ? '工艺推理对话' : '节点会话历史';
  return <PageCard title={title}
    actions={!readOnly && <>{actions}<Radio.Group aria-label="对话范围"
      value={selected} onChange={event => setScope(event.target.value)}
      size="small" optionType="button" options={[
        { label: '整个任务', value: 'task' }, { label: '当前节点', value: 'node', disabled: !nodeKey },
      ]} /></>}>
    <Conversation taskId={taskId} scope={selected} sidebar={sidebar}
      nodeKey={selected === 'node' ? nodeKey : undefined} api={api} readOnly={readOnly} nodeLabel={nodeLabel} quickPrompts={quickPrompts}
      routeAdjustment={selected === 'node' ? routeAdjustment : undefined}>
      {children}
    </Conversation>
  </PageCard>;
}

