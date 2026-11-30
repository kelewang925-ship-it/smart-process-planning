import './agent-process.css';

export function AgentProcess({ activity, waiting }) {
  const label = activity?.phase === 'thinking' ? '正在思考'
    : activity?.phase === 'tool' ? '正在调用工具' : '等待智能体回复';
  if (!waiting && !activity?.text) return null;
  return activity?.text ? (
    <details className="agent-process" open={waiting}>
      <summary>{waiting ? label : '思考过程'}</summary>
      <div className="agent-process-text">{activity.text}</div>
    </details>
  ) : <p className="agent-process" role="status">{label}…</p>;
}

export function appendAgentActivity(previous, event) {
  return { phase: event.phase, text: (previous?.text ?? '') + (event.text ?? '') };
}
