import { describe, expect, it } from 'vitest';
import { looksLikeHtml, mdSuffixUrl, probeNativeMd, probeSite } from '../../src/prober.js';
import { stubFetch } from '../helpers/stub-fetch.js';

const ORIGIN = 'https://x.com';
const HTML_PAGE = '<!doctype html><html><body><main>page</main></body></html>';

describe('looksLikeHtml', () => {
  it('识别整页 HTML 与 markdown', () => {
    expect(looksLikeHtml(HTML_PAGE)).toBe(true);
    expect(looksLikeHtml('# Title\n\ncontent')).toBe(false);
  });
});

describe('mdSuffixUrl', () => {
  it('普通页加 .md 后缀，根路径用 /index.md', () => {
    expect(mdSuffixUrl('https://x.com/docs/a')).toBe('https://x.com/docs/a.md');
    expect(mdSuffixUrl('https://x.com/docs/a/')).toBe('https://x.com/docs/a.md');
    expect(mdSuffixUrl('https://x.com/')).toBe('https://x.com/index.md');
  });
});

describe('probeSite', () => {
  it('现代站：llms.txt + llms-full.txt + robots 的 Sitemap 行', async () => {
    const fetchFn = stubFetch({
      [`${ORIGIN}/`]: { body: HTML_PAGE, headers: { 'content-type': 'text/html' } },
      [`${ORIGIN}/llms.txt`]: {
        body: '# Docs\n\n- [A](https://x.com/docs/a)',
        headers: { 'content-type': 'text/plain' },
      },
      [`${ORIGIN}/llms-full.txt`]: {
        body: '# A\nSource: https://x.com/docs/a\n\ncontent',
        headers: { 'content-type': 'text/plain' },
      },
      [`${ORIGIN}/robots.txt`]: {
        body: 'User-agent: *\nAllow: /\nSitemap: https://x.com/sitemap.xml',
        headers: { 'content-type': 'text/plain' },
      },
    });
    const caps = await probeSite(`${ORIGIN}/`, { fetchFn });
    expect(caps.baseUrl).toBe(ORIGIN);
    expect(caps.llmsTxtUrl).toBe(`${ORIGIN}/llms.txt`);
    expect(caps.llmsFullTxtUrl).toBe(`${ORIGIN}/llms-full.txt`);
    expect(caps.sitemapUrls).toEqual([`${ORIGIN}/sitemap.xml`]);
    expect(caps.robotsTxt).toContain('User-agent');
  });

  it('传统站：只有 sitemap.xml，llms 探测被 HTML 兜底页拒绝', async () => {
    const fetchFn = stubFetch({
      [`${ORIGIN}/`]: { body: HTML_PAGE, headers: { 'content-type': 'text/html' } },
      [`${ORIGIN}/llms.txt`]: { body: HTML_PAGE, headers: { 'content-type': 'text/html' } },
      [`${ORIGIN}/sitemap.xml`]: {
        body: '<?xml version="1.0"?><urlset><url><loc>https://x.com/a</loc></url></urlset>',
        headers: { 'content-type': 'application/xml' },
      },
    });
    const caps = await probeSite(ORIGIN, { fetchFn });
    expect(caps.llmsTxtUrl).toBeNull();
    expect(caps.llmsFullTxtUrl).toBeNull();
    expect(caps.sitemapUrls).toEqual([`${ORIGIN}/sitemap.xml`]);
  });

  it('子路径部署：基路径下的 llms.txt / llms-full.txt / sitemap.xml 被发现', async () => {
    const fetchFn = stubFetch({
      'https://x.com/docs': { body: HTML_PAGE, headers: { 'content-type': 'text/html' } },
      'https://x.com/docs/llms.txt': {
        body: '- [A](/a)',
        headers: { 'content-type': 'text/plain' },
      },
      'https://x.com/docs/llms-full.txt': {
        body: '# A (/docs/a)\n\ncontent',
        headers: { 'content-type': 'text/plain' },
      },
      'https://x.com/docs/sitemap.xml': {
        body: '<urlset><url><loc>https://x.com/docs/a</loc></url></urlset>',
        headers: { 'content-type': 'application/xml' },
      },
    });
    const caps = await probeSite('https://x.com/docs', { fetchFn });
    expect(caps.llmsTxtUrl).toBe('https://x.com/docs/llms.txt');
    expect(caps.llmsFullTxtUrl).toBe('https://x.com/docs/llms-full.txt');
    expect(caps.sitemapUrls).toContain('https://x.com/docs/sitemap.xml');
  });

  it('什么都没有的站', async () => {
    const fetchFn = stubFetch({
      [`${ORIGIN}/`]: { body: HTML_PAGE, headers: { 'content-type': 'text/html' } },
    });
    const caps = await probeSite(ORIGIN, { fetchFn });
    expect(caps.llmsTxtUrl).toBeNull();
    expect(caps.sitemapUrls).toEqual([]);
    expect(caps.robotsTxt).toBeNull();
  });
});

describe('probeNativeMd', () => {
  it('.md 后缀返回 markdown → suffix', async () => {
    const fetchFn = stubFetch({
      'https://x.com/docs/a.md': { body: '# A\n\ncontent', headers: { 'content-type': 'text/markdown' } },
    });
    expect(await probeNativeMd('https://x.com/docs/a', { fetchFn })).toBe('suffix');
  });

  it('.md 兜底 HTML 但 Accept 协商可用 → accept', async () => {
    const fetchFn = stubFetch({
      'https://x.com/docs/a.md': { body: HTML_PAGE, headers: { 'content-type': 'text/html' } },
      'https://x.com/docs/a': (req) =>
        req.headers['accept'] === 'text/markdown'
          ? { body: '# A\n\ncontent', headers: { 'content-type': 'text/markdown' } }
          : { body: HTML_PAGE, headers: { 'content-type': 'text/html' } },
    });
    expect(await probeNativeMd('https://x.com/docs/a', { fetchFn })).toBe('accept');
  });

  it('都不支持 → null', async () => {
    const fetchFn = stubFetch({
      'https://x.com/docs/a': { body: HTML_PAGE, headers: { 'content-type': 'text/html' } },
    });
    expect(await probeNativeMd('https://x.com/docs/a', { fetchFn })).toBeNull();
  });
});
