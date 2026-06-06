import { describe, expect, it } from 'vitest';
import { htmlToMarkdown, normalizeMarkdown } from '../../src/convert/markdown.js';

describe('htmlToMarkdown', () => {
  it('标题与段落', () => {
    const md = htmlToMarkdown('<h2>Title</h2><p>hello <strong>world</strong></p>');
    expect(md).toContain('## Title');
    expect(md).toContain('hello **world**');
  });

  it('围栏代码块保留语言', () => {
    const md = htmlToMarkdown(
      '<pre><code class="language-ts">const a: number = 1;</code></pre>',
    );
    expect(md).toContain('```ts');
    expect(md).toContain('const a: number = 1;');
  });

  it('GFM 表格', () => {
    const html =
      '<table><thead><tr><th>A</th><th>B</th></tr></thead>' +
      '<tbody><tr><td>1</td><td>2</td></tr></tbody></table>';
    const md = htmlToMarkdown(html);
    expect(md).toContain('| A | B |');
    expect(md).toContain('| 1 | 2 |');
  });

  it('列表使用 - 标记', () => {
    const md = htmlToMarkdown('<ul><li>one</li><li>two</li></ul>');
    expect(md).toMatch(/^-\s+one$/m);
    expect(md).toMatch(/^-\s+two$/m);
  });
});

describe('normalizeMarkdown', () => {
  it('折叠 3+ 空行、统一换行、去首尾空白', () => {
    expect(normalizeMarkdown('a\r\n\r\n\r\n\r\nb\n\n')).toBe('a\n\nb');
  });
});
