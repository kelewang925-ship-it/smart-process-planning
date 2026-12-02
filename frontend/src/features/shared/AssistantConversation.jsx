import { Button } from 'antd';
import { LatestReplyButton } from './ChatControls';
import './assistant-conversation.css';

export function AssistantConversation({ contextLabel, context, contextAction, label, transcript, viewport, footer, children }) {
  return <div className="assistant-conversation">
    <div className="assistant-context" aria-label={contextLabel}>
      {context.map(([name, value]) => <span key={name} title={value}><small>{name}</small>{value}</span>)}
      {contextAction}
    </div>
    <div className="chat-scroll-frame assistant-transcript">
      <div className="assistant-log" ref={transcript} role="log" aria-label={label} onScroll={viewport.onScroll}>{children}</div>
      {viewport.showLatest && <LatestReplyButton onClick={viewport.jumpToLatest} />}
    </div>
    <footer className="assistant-footer">{footer}</footer>
  </div>;
}

export function AssistantIntro({ prompts, disabled, onAsk, children }) {
  return <div className="assistant-intro">
    <p>{children}</p>
    {prompts.map(prompt => <Button key={prompt} block disabled={disabled} onClick={() => onAsk(prompt)}>{prompt}</Button>)}
  </div>;
}

export function AssistantTurn({ question, children }) {
  return <div className="assistant-turn">
    <p className="assistant-question">{question}</p>
    <div className="assistant-reply">{children}</div>
  </div>;
}
