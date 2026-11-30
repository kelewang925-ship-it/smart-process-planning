import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const components = {
  img: ({ alt }) => alt ? <span>{alt}</span> : null,
};

export function AgentResponse({ text }) {
  return <div className="agent-response">
    <Markdown skipHtml remarkPlugins={[remarkGfm]} components={components}>{text}</Markdown>
  </div>;
}
