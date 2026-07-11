import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/** Chat-bubble markdown. Links open in new tabs; raw HTML is never rendered
 * (react-markdown default — §10 output encoding). */
export function Markdown({ children }: { children: string }) {
  return (
    <div className="prose-chat text-sm">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: (props) => (
            <a {...props} target="_blank" rel="noopener noreferrer" />
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
