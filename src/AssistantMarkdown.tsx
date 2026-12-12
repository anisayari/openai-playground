import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

// Generated Markdown must not silently fetch third-party resources. Let the
// reader choose which links to open and avoid sending the local page URL.
export default memo(function AssistantMarkdown({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        a: ({ href, children }) => (
          <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>
        ),
        img: ({ src, alt }) =>
          typeof src === "string" && /^https?:\/\//i.test(src) ? (
            <a href={src} target="_blank" rel="noreferrer noopener">
              {alt || "Open linked image"}
            </a>
          ) : <span>{alt}</span>,
      }}
    >
      {text}
    </ReactMarkdown>
  );
});
