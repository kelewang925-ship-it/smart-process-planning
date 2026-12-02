import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import './agent-response.css';

const components = {
  img: ({ alt }) => alt ? <span>{alt}</span> : null,
  table: ({ children }) => <div className="agent-response-table" role="region" aria-label="回复表格" tabIndex={0}>
    <table>{children}</table>
  </div>,
};

export function AgentResponse({ text }) {
  return <div className="agent-response">
    <Markdown skipHtml remarkPlugins={[remarkGfm]} components={components}>{text}</Markdown>
  </div>;
}
