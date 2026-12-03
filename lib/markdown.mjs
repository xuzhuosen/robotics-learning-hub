import { Marked, Renderer } from './vendor/marked/marked.esm.mjs';
import { escapeHtml } from './core.mjs';

// Render only parser-generated HTML. User HTML is always displayed as text.
export function renderMarkdown(source = '', issueUrl = '') {
  const repository = String(issueUrl).match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/\d+/)?.[1];
  const base = repository ? `https://github.com/${repository}/blob/main/` : 'https://github.com/';
  const resolve = (href, image = false) => {
    try {
      const url = new URL(href, String(href).startsWith('#') && issueUrl ? issueUrl : base);
      return (image ? ['https:', 'http:'] : ['https:', 'http:', 'mailto:']).includes(url.protocol) ? url.href : '';
    } catch { return ''; }
  };
  const renderer = new Renderer();
  renderer.html = ({ text }) => escapeHtml(text);
  renderer.link = function ({ href, title, tokens }) {
    const text = this.parser.parseInline(tokens);
    const url = resolve(href);
    return url ? `<a href="${escapeHtml(url)}"${title ? ` title="${escapeHtml(title)}"` : ''} target="_blank" rel="noopener noreferrer">${text}</a>` : text;
  };
  renderer.image = ({ href, title, text }) => {
    const url = resolve(href, true);
    return url ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(text)}"${title ? ` title="${escapeHtml(title)}"` : ''} loading="lazy">` : escapeHtml(text);
  };
  renderer.table = function (token) {
    return `<div class="markdown-table">${Renderer.prototype.table.call(this, token)}</div>`;
  };
  const parser = new Marked({ gfm: true, renderer });
  return parser.parse(String(source).replace(/<!--[\s\S]*?-->/g, '').trim());
}
