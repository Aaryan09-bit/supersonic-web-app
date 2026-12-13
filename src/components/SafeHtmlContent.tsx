import React, { useMemo } from 'react';

const ALLOWED_TAGS = new Set([
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'sup',
  'sub',
  'span',
  'div',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'code',
  'pre',
  'blockquote',
  'img',
  'hr',
]);

function isSafeClientImageSrc(src: string | null): boolean {
  if (!src) return false;
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (/^(?:javascript|vbscript|file):/i.test(trimmed)) return false;
  if (/^data:/i.test(trimmed)) {
    return /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(
      trimmed
    );
  }
  if (trimmed.startsWith('/api/') || trimmed.startsWith('/assets/')) {
    return !trimmed.includes('..');
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function renderSafeNode(node: ChildNode, key: string): React.ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  // Never render dangerous tags or their children
  if (
    ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'form', 'input', 'link', 'meta'].includes(
      tag
    )
  ) {
    return null;
  }

  const children = Array.from(el.childNodes).map((child, idx) =>
    renderSafeNode(child, `${key}-${idx}`)
  );

  if (!ALLOWED_TAGS.has(tag)) {
    return <React.Fragment key={key}>{children}</React.Fragment>;
  }

  if (tag === 'br') return <br key={key} />;
  if (tag === 'hr') {
    return <hr key={key} className="my-2 border-[#DCE8F8] dark:border-slate-700" />;
  }

  if (tag === 'img') {
    const src = el.getAttribute('src');
    if (!isSafeClientImageSrc(src)) return null;
    const alt = el.getAttribute('alt') || 'Question diagram';
    return (
      <img
        key={key}
        src={src!}
        alt={alt}
        loading="lazy"
        className="max-w-full max-h-72 rounded-lg border border-[#DCE8F8] dark:border-slate-700 my-2 object-contain bg-white"
      />
    );
  }

  if (tag === 'table') {
    return (
      <div key={key} className="overflow-x-auto my-2">
        <table className="min-w-full text-xs border-collapse border border-[#CBDDF5] dark:border-slate-700">
          {children}
        </table>
      </div>
    );
  }

  if (tag === 'th') {
    const colSpan = Number(el.getAttribute('colspan') || 0) || undefined;
    const rowSpan = Number(el.getAttribute('rowspan') || 0) || undefined;
    return (
      <th
        key={key}
        colSpan={colSpan}
        rowSpan={rowSpan}
        className="border border-[#CBDDF5] dark:border-slate-700 bg-[#F3F8FF] dark:bg-slate-800 px-2.5 py-1.5 text-left font-semibold"
      >
        {children}
      </th>
    );
  }

  if (tag === 'td') {
    const colSpan = Number(el.getAttribute('colspan') || 0) || undefined;
    const rowSpan = Number(el.getAttribute('rowspan') || 0) || undefined;
    return (
      <td
        key={key}
        colSpan={colSpan}
        rowSpan={rowSpan}
        className="border border-[#CBDDF5] dark:border-slate-700 px-2.5 py-1.5"
      >
        {children}
      </td>
    );
  }

  if (tag === 'pre') {
    return (
      <pre
        key={key}
        className="my-2 p-3 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-mono overflow-x-auto"
      >
        {children}
      </pre>
    );
  }

  if (tag === 'code') {
    return (
      <code
        key={key}
        className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[0.9em]"
      >
        {children}
      </code>
    );
  }

  if (tag === 'ul') {
    return (
      <ul key={key} className="list-disc pl-5 my-1.5 space-y-1">
        {children}
      </ul>
    );
  }

  if (tag === 'ol') {
    return (
      <ol key={key} className="list-decimal pl-5 my-1.5 space-y-1">
        {children}
      </ol>
    );
  }

  return React.createElement(tag, { key }, children);
}

interface SafeHtmlContentProps {
  html?: string;
  fallbackText: string;
  imageUrl?: string;
  className?: string;
}

/**
 * Renders rich question HTML (tables, superscripts/subscripts, formatting, safe images)
 * using DOMParser -> allowlisted React elements (ZERO dangerouslySetInnerHTML).
 */
export function SafeHtmlContent({
  html,
  fallbackText,
  imageUrl,
  className = '',
}: SafeHtmlContentProps) {
  const hasRichMarkup = Boolean(
    html && /<(?:table|sup|sub|strong|em|b|i|u|code|pre|ul|ol|img|br)\b/i.test(html)
  );

  const renderedNodes = useMemo(() => {
    if (!hasRichMarkup || !html || typeof DOMParser === 'undefined') return null;
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, 'text/html');
      return Array.from(doc.body.childNodes).map((node, idx) =>
        renderSafeNode(node, `safe-${idx}`)
      );
    } catch {
      return null;
    }
  }, [hasRichMarkup, html]);

  const showStandaloneImage =
    Boolean(imageUrl) &&
    isSafeClientImageSrc(imageUrl || null) &&
    !(html && html.includes(imageUrl!));

  return (
    <div className={`space-y-2 ${className}`}>
      {renderedNodes ? (
        <div className="leading-relaxed">{renderedNodes}</div>
      ) : (
        <div className="leading-relaxed whitespace-pre-wrap">{fallbackText}</div>
      )}
      {showStandaloneImage && (
        <img
          src={imageUrl}
          alt="Question figure"
          loading="lazy"
          className="max-w-full max-h-72 rounded-lg border border-[#DCE8F8] dark:border-slate-700 object-contain bg-white"
        />
      )}
    </div>
  );
}
