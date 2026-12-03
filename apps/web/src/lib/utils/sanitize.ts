import DOMPurify from 'dompurify';

/**
 * Task descriptions and comments are rich-text HTML authored by other users (and writable
 * directly through the API), so they must never be injected into the page raw: a crafted
 * `<img onerror=…>` in a comment would otherwise run script in every viewer's session. Only
 * a formatting-oriented allow-list survives; scripts, event handlers and `javascript:` URLs
 * are stripped, and links open in a new tab without leaking the opener.
 */
const ALLOWED_TAGS = [
  'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'code', 'pre', 'blockquote', 'ul', 'ol', 'li',
  'a', 'span', 'h1', 'h2', 'h3', 'h4', 'hr',
];
const ALLOWED_ATTR = ['href', 'target', 'rel', 'class', 'data-type', 'data-id', 'data-label'];

let hooked = false;
function ensureHook() {
  if (hooked) return;
  hooked = true;
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer nofollow');
    }
  });
}

export function sanitizeHtml(html: string | null | undefined): string {
  if (!html) return '';
  ensureHook();
  return DOMPurify.sanitize(html, { ALLOWED_TAGS, ALLOWED_ATTR, ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|tel:)/i });
}
