import { describe, expect, it } from 'vitest';
import { extractContent } from '../../src/convert/extract.js';

const FULL_PAGE = `<!doctype html><html><head><title>Doc | Site</title></head><body>
<nav><a href="/">Home</a><a href="/docs">Docs</a></nav>
<aside class="sidebar">sidebar junk</aside>
<main><h1>Real Title</h1><p>The actual content body that matters.</p>
<script>tracking();</script></main>
<footer>copyright junk</footer>
</body></html>`;

describe('extractContent', () => {
  it('选中 main 区域，剥离 nav/aside/footer/script', () => {
    const { contentHtml, textLength } = extractContent(FULL_PAGE);
    expect(contentHtml).toContain('The actual content body');
    expect(contentHtml).not.toContain('sidebar junk');
    expect(contentHtml).not.toContain('tracking()');
    expect(contentHtml).not.toContain('Home');
    expect(textLength).toBeGreaterThan(20);
  });

  it('标题优先取正文 h1', () => {
    expect(extractContent(FULL_PAGE).title).toBe('Real Title');
  });

  it('无 h1 时回退 <title>', () => {
    const html = '<html><head><title>Only Title</title></head><body><main><p>x</p></main></body></html>';
    expect(extractContent(html).title).toBe('Only Title');
  });

  it('无 main/article 时回退 body', () => {
    const html = '<html><body><p>plain body content here</p></body></html>';
    expect(extractContent(html).contentHtml).toContain('plain body content');
  });

  it('SPA 空壳页 textLength 极小', () => {
    const html = '<html><body><div id="root"></div><script src="/app.js"></script></body></html>';
    expect(extractContent(html).textLength).toBeLessThan(10);
  });
});
