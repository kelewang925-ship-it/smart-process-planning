import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Empty, Input, Radio, Space, Tag } from 'antd';
import { endpoints } from '../../api/endpoints';
import { readSseJson } from '../../api/sse';
import { PageCard, Resource, useResource } from '../shared/business';

function Conversation({ taskId, scope, nodeKey, api }) {
  const history = useResource(endpoints.agentConversation(taskId, scope, nodeKey), api);
  const [message, setMessage] = useState('');
  const [recent, setRecent] = useState([]);
  const [reply, setReply] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const request = useRef(null);
  const timeline = useRef(null);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (timeline.current) timeline.current.scrollTop = timeline.current.scrollHeight;
  }, [history.data, recent, reply]);

  async function send(event) {
    event.preventDefault();
    const text = message.trim();
    if (!text || request.current || !history.data?.available || !history.data?.canSend) return;
    const controller = new window.AbortController();
    request.current = controller;
    setSending(true);
    setError('');
    setReply('');
    try {
      const stream = await api(endpoints.sendAgentMessage(taskId), {
        data: { scope, nodeKey, message: text }, stream: true, signal: controller.signal,
      });
      let completed = false;
      for await (const result of readSseJson(stream)) {
        if (controller.signal.aborted) break;
        if (result.type === 'accepted' || result.type === 'saved') {
          setRecent(items => [...items, result.message]);
          if (result.type === 'accepted') setMessage('');
          else setReply('');
        } else if (result.type === 'delta') {
          setReply(current => current + result.text);
        } else if (result.type === 'final') {
          setReply(result.text);
        } else if (result.type === 'error') {
          setError(result.message);
        } else if (result.type === 'done') {
          completed = true;
        }
      }
      if (!completed && !controller.signal.aborted) setError('对话连接中断，请重新打开会话查看已保存的消息。');
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message);
    } finally {
      if (!controller.signal.aborted) setSending(false);
      request.current = null;
    }
  }

  return <Resource resource={history}>{data => {
    const messages = [...data.messages, ...recent];
    return <Space direction="vertical" className="business-stack">
      {data.agentName && <Tag color="blue">{data.agentName}</Tag>}
      {!data.available && <Alert type="info" showIcon message="当前会话未连接智能体"
        description="请检查本地开发服务，或在工作流中绑定工艺推理智能体。" />}
      <div className="agent-timeline" ref={timeline} role="log" aria-label="会话历史">
        {!messages.length && !reply && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无会话消息" />}
        {messages.map(item => <article key={item.id} className={`agent-message agent-message-${item.role}`}>
          <strong>{item.role === 'user' ? '工艺员' : '智能体'}</strong>
          {item.status === 'interrupted' && <Tag color="orange">回复中断</Tag>}
          <p>{item.text}</p>
        </article>)}
        {reply && <article className="agent-message agent-message-assistant"><strong>智能体</strong><p>{reply}</p></article>}
      </div>
      {error && <Alert type="error" showIcon message={error} />}
      {data.canSend ? <form onSubmit={send}>
        <Input.TextArea aria-label="智能体消息" value={message} maxLength={4000} autoSize={{ minRows: 2, maxRows: 6 }}
          placeholder="输入要核对的工艺问题" onChange={event => setMessage(event.target.value)} disabled={!data.available || sending} />
        <Button type="primary" htmlType="submit" className="business-form" loading={sending}
          disabled={!message.trim() || !data.available}>发送消息</Button>
      </form> : <span className="muted">当前账号可查看对话记录。发送消息需要任务创建人权限。</span>}
    </Space>;
  }}</Resource>;
}

export default function AgentConversation({ taskId, nodeKey, nodeLabel, api }) {
  const [scope, setScope] = useState('task');
  const selected = scope === 'node' && nodeKey ? 'node' : 'task';
  return <PageCard title="工艺推理对话" actions={<Radio.Group value={selected} onChange={event => setScope(event.target.value)}
    size="small" optionType="button" options={[
      { label: '整个任务', value: 'task' }, { label: '当前节点', value: 'node', disabled: !nodeKey },
    ]} />}>
    {selected === 'node' && <p className="muted">作用范围：{nodeLabel ?? nodeKey}</p>}
    <Conversation key={`${taskId}:${selected}:${selected === 'node' ? nodeKey : ''}`} taskId={taskId} scope={selected}
      nodeKey={selected === 'node' ? nodeKey : undefined} api={api} />
  </PageCard>;
}

