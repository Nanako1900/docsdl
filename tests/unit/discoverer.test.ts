import { describe, expect, it } from 'vitest';
import {
  discoverUrls,
  filterByGlobs,
  parseLlmsTxtLinks,
  parseSitemap,
} from '../../src/discoverer.js';
import type { SiteCapabilities } from '../../src/types.js';
import { stubFetch } from '../helpers/stub-fetch.js';

const ORIGIN = 'https://x.com';

function caps(partial: Partial<SiteCapabilities> = {}): SiteCapabilities {
  return {
    baseUrl: ORIGIN,
    llmsTxtUrl: null,
    llmsFullTxtUrl: null,
    nativeMd: null,
    sitemapUrls: [],
    robotsTxt: null,
    ...partial,
  };
}

describe('parseLlmsTxtLinks', () => {
  it('提取同域链接、规范化并去重', () => {
    const text = `# Docs

- [A](https://x.com/docs/a): intro
- [A again](https://x.com/docs/a/)
- [Ext](https://other.com/b)
- [Img](https://x.com/logo.png)
`;
    expect(parseLlmsTxtLinks(text, ORIGIN)).toEqual(['https://x.com/docs/a']);
  });

  it('子路径 llms.txt：未带基路径前缀的绝对链接自动补全（VitePress 路由路径）', () => {
    const text = '- [Intro](/get-started/introduction)\n- [Abs](/docs/other)\n- [Root](/)';
    expect(parseLlmsTxtLinks(text, 'https://x.com/docs/llms.txt')).toEqual([
      'https://x.com/docs/get-started/introduction',
      'https://x.com/docs/other',
      'https://x.com/docs',
    ]);
  });
});

describe('parseSitemap', () => {
  it('解析 urlset（单条与多条）', () => {
    const single = '<urlset><url><loc>https://x.com/a</loc></url></urlset>';
    expect(parseSitemap(single).pageUrls).toEqual(['https://x.com/a']);
    const multi =
      '<urlset><url><loc>https://x.com/a</loc></url><url><loc>https://x.com/b</loc></url></urlset>';
    expect(parseSitemap(multi).pageUrls).toEqual(['https://x.com/a', 'https://x.com/b']);
  });

  it('解析 sitemapindex', () => {
    const xml =
      '<sitemapindex><sitemap><loc>https://x.com/sm1.xml</loc></sitemap></sitemapindex>';
    expect(parseSitemap(xml).childSitemaps).toEqual(['https://x.com/sm1.xml']);
  });

  it('非法 XML 返回空', () => {
    expect(parseSitemap('<<<')).toEqual({ pageUrls: [], childSitemaps: [] });
  });
});

describe('filterByGlobs', () => {
  const urls = ['https://x.com/docs/a', 'https://x.com/blog/b', 'https://x.com/docs/internal/c'];

  it('include 只保留匹配项', () => {
    expect(filterByGlobs(urls, ['/docs/**'])).toEqual([
      'https://x.com/docs/a',
      'https://x.com/docs/internal/c',
    ]);
  });

  it('exclude 优先于 include', () => {
    expect(filterByGlobs(urls, ['/docs/**'], ['/docs/internal/**'])).toEqual([
      'https://x.com/docs/a',
    ]);
  });
});

describe('discoverUrls', () => {
  it('llms.txt 与 sitemap 合并去重', async () => {
    const fetchFn = stubFetch({
      [`${ORIGIN}/llms.txt`]: {
        body: '- [A](https://x.com/docs/a)\n- [B](https://x.com/docs/b)',
      },
      [`${ORIGIN}/sitemap.xml`]: {
        body:
          '<urlset><url><loc>https://x.com/docs/b</loc></url>' +
          '<url><loc>https://x.com/docs/c</loc></url></urlset>',
      },
    });
    const urls = await discoverUrls(
      caps({ llmsTxtUrl: `${ORIGIN}/llms.txt`, sitemapUrls: [`${ORIGIN}/sitemap.xml`] }),
      { fetchFn },
    );
    expect([...urls].sort()).toEqual([
      'https://x.com/docs/a',
      'https://x.com/docs/b',
      'https://x.com/docs/c',
    ]);
  });

  it('sitemapindex 递归展开', async () => {
    const fetchFn = stubFetch({
      [`${ORIGIN}/sitemap.xml`]: {
        body: '<sitemapindex><sitemap><loc>https://x.com/sm1.xml</loc></sitemap></sitemapindex>',
      },
      [`${ORIGIN}/sm1.xml`]: {
        body: '<urlset><url><loc>https://x.com/docs/a</loc></url></urlset>',
      },
    });
    const urls = await discoverUrls(caps({ sitemapUrls: [`${ORIGIN}/sitemap.xml`] }), { fetchFn });
    expect(urls).toEqual(['https://x.com/docs/a']);
  });

  it('都没有时回退同域链接爬取', async () => {
    const fetchFn = stubFetch({
      [`${ORIGIN}/`]: {
        body: '<html><body><a href="/docs/a">A</a><a href="https://other.com/x">ext</a></body></html>',
        headers: { 'content-type': 'text/html' },
      },
      [`${ORIGIN}/docs/a`]: {
        body: '<html><body><a href="/">home</a></body></html>',
        headers: { 'content-type': 'text/html' },
      },
    });
    const urls = await discoverUrls(caps(), { fetchFn });
    expect([...urls].sort()).toEqual(['https://x.com/', 'https://x.com/docs/a']);
  });

  it('爬取兜底阶段尊重 robots.txt（不抓取被禁路径，但仍列出供报告）', async () => {
    let fetchedPrivate = false;
    const fetchFn = stubFetch({
      [`${ORIGIN}/`]: {
        body:
          '<html><body><a href="/docs/a">A</a><a href="/private/x">P</a></body></html>',
        headers: { 'content-type': 'text/html' },
      },
      [`${ORIGIN}/docs/a`]: {
        body: '<html><body>a</body></html>',
        headers: { 'content-type': 'text/html' },
      },
      [`${ORIGIN}/private/x`]: () => {
        fetchedPrivate = true;
        return { body: '<html><body>p</body></html>', headers: { 'content-type': 'text/html' } };
      },
    });
    const urls = await discoverUrls(
      caps({ robotsTxt: 'User-agent: *\nDisallow: /private/' }),
      { fetchFn },
    );
    expect(fetchedPrivate).toBe(false);
    expect(urls).toContain(`${ORIGIN}/private/x`);
  });

  it('maxPages 截断', async () => {
    const fetchFn = stubFetch({
      [`${ORIGIN}/sitemap.xml`]: {
        body:
          '<urlset>' +
          ['a', 'b', 'c', 'd']
            .map((s) => `<url><loc>https://x.com/docs/${s}</loc></url>`)
            .join('') +
          '</urlset>',
      },
    });
    const urls = await discoverUrls(caps({ sitemapUrls: [`${ORIGIN}/sitemap.xml`] }), {
      fetchFn,
      maxPages: 2,
    });
    expect(urls).toHaveLength(2);
  });
});
