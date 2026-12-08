import { Children, createContext, isValidElement, useContext, useEffect, useRef, useState, type ComponentProps, type ComponentType, type ContextType, type ReactNode } from 'react';
import type { Element, Root, RootContent } from 'hast';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { decodeId } from './doc-model.js';
import { markdownHighlights, type QuestionHighlight } from './markdown-highlights.js';
import { passageComponents, QuestionReferenceContext } from './question-reference.js';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';

declare const MERMAID_FRAME_JS: string;

const schema = {
  ...defaultSchema,
  tagNames: [...defaultSchema.tagNames!, 'details', 'summary'],
  attributes: { ...defaultSchema.attributes, details: ['open'] },
};

// Only document-level headings define sections; headings in quotes or examples do not.
function collapsibleHeadings() {
  return (tree: Root) => {
    const children: RootContent[] = [];
    const stack: { level: number; section: Element }[] = [];
    for (const node of tree.children) {
      if (node.type === 'doctype') { children.push(node); continue; }
      if (node.type === 'element' && /^h[1-6]$/.test(node.tagName)) {
        const level = Number(node.tagName[1]);
        while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
        const section: Element = {
          type: 'element', tagName: 'details', properties: { className: ['markdown-section'] },
          children: [{ type: 'element', tagName: 'summary', properties: {}, children: [node] }],
        };
        (stack[stack.length - 1]?.section.children ?? children).push(section);
        stack.push({ level, section });
      } else {
        (stack[stack.length - 1]?.section.children ?? children).push(node);
      }
    }
    tree.children = children;
  };
}

export function mermaidFrameDocument(source: string): string {
  // Authored text is data, never executable markup. The renderer cannot access the review token.
  const data = JSON.stringify(source).replaceAll('<', '\\u003c');
  const runtime = typeof MERMAID_FRAME_JS === 'undefined' ? '' : MERMAID_FRAME_JS.replace(/<\/script/gi, '<\\/script');
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:"><style>body{margin:8px;font:14px system-ui}svg{display:block;max-width:100%;height:auto;margin:0 auto}#diagram{overflow:auto}</style></head><body><div id="diagram" role="img" aria-label="Mermaid diagram">Rendering diagram...</div><script id="source" type="application/json">${data}</script><script>${runtime}</script></body></html>`;
}

// The frame's reported height, clamped so a hostile or broken frame cannot size the page.
export function mermaidHeight(data: unknown): number | undefined {
  const value = (data as { mermaidHeight?: unknown } | null)?.mermaidHeight;
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(4000, Math.max(80, Math.ceil(value))) : undefined;
}

export function MermaidDiagram({ source }: { source: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [visible, setVisible] = useState(false);
  const [height, setHeight] = useState<number>();
  useEffect(() => {
    // Only this frame's own window may size it, and only within sane bounds.
    const receive = (event: MessageEvent) => {
      const value = mermaidHeight(event.data);
      if (event.source === frame.current?.contentWindow && value !== undefined) setHeight(value);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, []);
  useEffect(() => {
    // Mermaid measures SVG text incorrectly while an ancestor disclosure is closed.
    const observer = new ResizeObserver(entries => {
      if (entries.some(entry => entry.contentRect.width > 0)) {
        setVisible(true);
        observer.disconnect();
      }
    });
    if (frame.current) observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  return <div className="mermaid-diagram">
    {source.length <= 50_000 ? <iframe ref={frame} title="Mermaid diagram" sandbox="allow-scripts" referrerPolicy="no-referrer" style={height ? { height } : undefined} srcDoc={visible ? mermaidFrameDocument(source) : undefined} /> : <><p role="alert">Mermaid diagram exceeds the 50,000-character rendering limit.</p><details><summary>Diagram source</summary><pre><code>{source}</code></pre></details></>}
  </div>;
}

function MarkdownTable({ children }: ComponentProps<'table'>) {
  const navigation = useContext(QuestionReferenceContext);
  return <div className={`markdown-table${navigation ? ' question-table' : ''}`} role="region" aria-label="Scrollable table" tabIndex={0}><table>{children}</table></div>;
}

function MarkdownPre({ children }: ComponentProps<'pre'>) {
  const child = Children.toArray(children)[0];
  if (isValidElement<{ className?: string; children?: string }>(child) && child.props.className === 'language-mermaid') return <MermaidDiagram source={String(child.props.children ?? '').trimEnd()} />;
  return <pre>{children}</pre>;
}
const noImage = () => null;

/** Renders in-app links: `[text](#id)` in prose. The app provides it; without it the anchor stays plain. */
export const HashLinkContext = createContext<ComponentType<{ id: string; children?: ReactNode }> | null>(null);
function MarkdownLink({ href, children, node: _node, ...props }: ComponentProps<'a'> & { node?: unknown }) {
  const HashLink = useContext(HashLinkContext);
  if (HashLink && href?.startsWith('#') && href.length > 1) return <HashLink id={decodeId(href.slice(1))}>{Children.count(children) ? children : undefined}</HashLink>;
  return <a href={href} {...props}>{children}</a>;
}

export function SidebarMarkdown({ children, hideImages = false, foldHeadings = false, highlights = [], navigation = null }: { children: string; hideImages?: boolean; foldHeadings?: boolean; highlights?: QuestionHighlight[]; navigation?: ContextType<typeof QuestionReferenceContext> }) {
  return <QuestionReferenceContext.Provider value={navigation}><Markdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw, [rehypeSanitize, schema], [markdownHighlights, { source: children, highlights }], ...(foldHeadings ? [collapsibleHeadings] : [])]} components={{
    ...passageComponents, ...(hideImages ? { img: noImage } : {}), table: MarkdownTable, pre: MarkdownPre, a: MarkdownLink,
  }}>{children}</Markdown></QuestionReferenceContext.Provider>;
}
