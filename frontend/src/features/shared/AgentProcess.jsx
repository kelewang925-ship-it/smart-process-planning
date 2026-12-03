import { useLayoutEffect, useRef } from 'react';
import './agent-process.css';

function scrollToLatest(element) {
  if (element) element.scrollTop = element.scrollHeight;
}

export function AgentProcess({ activity, waiting }) {
  const text = activity?.text;
  const textViewport = useRef(null);
  useLayoutEffect(() => {
    if (waiting) scrollToLatest(textViewport.current);
  }, [text, waiting]);

  const label = activity?.phase === 'thinking' ? '正在思考'
    : activity?.phase === 'tool' ? '正在调用工具' : '等待智能体回复';
  if (!waiting && !text) return null;
  return text ? (
    <details className="agent-process" open={waiting} onToggle={event => {
      if (event.currentTarget.open) scrollToLatest(textViewport.current);
    }}>
      <summary>{waiting ? label : '思考过程'}</summary>
      <div className="agent-process-text" ref={textViewport} tabIndex={0}>{text}</div>
    </details>
  ) : <p className="agent-process" role="status">{label}…</p>;
}

export function appendAgentActivity(previous, event) {
  return { phase: event.phase, text: (previous?.text ?? '') + (event.text ?? '') };
}
