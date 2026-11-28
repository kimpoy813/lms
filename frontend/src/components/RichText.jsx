// Displays rich text written by teachers (and AI drafts). The server already sanitises what it
// stores; sanitising again in the browser means a mistake in either place is not enough for a
// script to run.
import DOMPurify from 'dompurify';
import { useMemo } from 'react';
import { cn } from './ui.jsx';

const EMBEDS = /^https:\/\/(www\.youtube-nocookie\.com|www\.youtube\.com|player\.vimeo\.com)\//;

DOMPurify.addHook('uponSanitizeElement', (node, data) => {
  if (data.tagName === 'iframe' && !EMBEDS.test(node.getAttribute?.('src') ?? '')) node.remove();
});
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer nofollow');
  }
  if (node.tagName === 'IMG') node.setAttribute('loading', 'lazy');
  if (node.tagName === 'IFRAME') {
    node.setAttribute('loading', 'lazy');
    node.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    node.setAttribute('title', 'Embedded video');
  }
});

export const sanitizeHtml = (html) =>
  DOMPurify.sanitize(html ?? '', {
    ADD_TAGS: ['iframe'],
    ADD_ATTR: ['allowfullscreen', 'frameborder', 'target'],
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'object', 'embed'],
    FORBID_ATTR: ['style', 'id', 'name'],
  });

// Every table gets a wrapper, and the wrapper is a scrollable region by default: in a flowing page
// that is what it is. In the paginated book the wrapper can be a fitted table with nothing to scroll,
// and `fitBookTables` (in ModuleView) takes the region away once it has measured the table — a
// screen reader must not be offered "scroll horizontally" for a table that fits. It also names the
// wrapper from the table's caption.
function makeTablesScrollable(html) {
  if (!/<table\b/i.test(html ?? '') || typeof document === 'undefined') return html;
  const template = document.createElement('template');
  template.innerHTML = html;
  for (const table of template.content.querySelectorAll('table')) {
    let wrapper = table.parentElement;
    if (!wrapper?.classList.contains('tableWrapper') && !wrapper?.classList.contains('rich-table-scroll')) {
      wrapper = document.createElement('div');
      wrapper.className = 'rich-table-scroll';
      table.before(wrapper);
      wrapper.append(table);
    } else {
      wrapper.classList.add('rich-table-scroll');
    }
    const caption = table.querySelector('caption')?.textContent?.trim();
    if (caption) wrapper.dataset.tableLabel = caption;
    wrapper.dataset.scrollable = 'true';
    wrapper.setAttribute('role', 'region');
    wrapper.setAttribute('tabindex', '0');
    wrapper.setAttribute('aria-label', caption
      ? `Scrollable table: ${caption}`
      : 'Scrollable table. Scroll horizontally to view all columns.');
  }
  return template.innerHTML;
}

/** True when the HTML has no visible content ("<p></p>"). */
export const isEmptyHtml = (html) => !html || html.replace(/<(?!img|iframe)[^>]*>/gi, '').replace(/&nbsp;/g, ' ').trim() === '';

// `ref` is the element the rich text is drawn in, so a caller can mark up the words it holds (the
// reader's highlights). It adds nothing to the page: the reader's own layout must not change.
export default function RichText({ html, className, empty = null, ref, ...rest }) {
  const clean = useMemo(() => makeTablesScrollable(sanitizeHtml(html)), [html]);
  if (isEmptyHtml(clean)) return empty;
  return <div ref={ref} className={cn('rich', className)} dangerouslySetInnerHTML={{ __html: clean }} {...rest} />;
}
