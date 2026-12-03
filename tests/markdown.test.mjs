import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown } from '../lib/markdown.mjs';

test('Markdown supports task lists, nested lists, tables, code, emphasis and links', () => {
  const html = renderMarkdown('### 操作\n- [x] **完成**\n- [ ] 检查 `IMU`\n  - 子步骤\n\n1. 开机\n2. 配网\n\n> 注意方向\n\n```sh\nrobotctl <status>\n```\n\n| 关节 | ID |\n| --- | --- |\n| 头部 | 1 |\n\n[文档](docs/start.md)\n\n![照片](https://example.test/duck.png)', 'https://github.com/alice/duck/issues/1');
  assert.match(html, /<h3>操作<\/h3>/);
  assert.match(html, /<input checked="" disabled="" type="checkbox">/);
  assert.match(html, /<input disabled="" type="checkbox">/);
  assert.match(html, /<strong>完成<\/strong>/);
  assert.match(html, /<code>IMU<\/code>/);
  assert.match(html, /<ol>/);
  assert.match(html, /<blockquote>/);
  assert.match(html, /robotctl &lt;status&gt;/);
  assert.match(html, /class="markdown-table"><table>/);
  assert.match(html, /href="https:\/\/github.com\/alice\/duck\/blob\/main\/docs\/start.md"/);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /<img src="https:\/\/example.test\/duck.png" alt="照片" loading="lazy">/);
});

test('user HTML and unsafe URLs cannot inject executable content', () => {
  const html = renderMarkdown('<!-- hidden initialization -->\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n<svg onload=alert(1)>\n\n[bad](javascript:alert%281%29)\n\n[bad2](data:text/html,test)\n\n![bad](data:image/svg+xml,test)\n\n[quoted](https://example.test "a\\\" onclick=evil")\n\n`<img onerror=evil>`\n\n```html\n<script>evil</script>\n```');
  assert.doesNotMatch(html, /<script|<svg|<img\s|href="javascript:|href="data:|src="data:|" onclick=/i);
  assert.doesNotMatch(html, /hidden initialization/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /<code>&lt;img onerror=evil&gt;<\/code>/);
});
