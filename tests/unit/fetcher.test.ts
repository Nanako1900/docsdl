import { describe, expect, it } from 'vitest';
import { fetchPages } from '../../src/fetcher.js';
import { sha256 } from '../../src/state/manifest.js';
import type { Manifest, PageRecord, SiteCapabilities } from '../../src/types.js';
import { stubFetch, type RouteHandler } from '../helpers/stub-fetch.js';

const ORIGIN = 'https://x.com';
const LONG_TEXT = 'real content here. '.repeat(20);
const HTML_PAGE = `<!doctype html><html><body><main><h1>Page</h1><p>${LONG_TEXT}</p><a href="/docs/b">B</a></main></body></html>`;
const SPA_PAGE = '<!doctype html><html><body><div id="root"></div></body></html>';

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

function manifestWith(pages: readonly PageRecord[]): Manifest {
  return {
    version: 1,
    tool: 'docsdl@test',
    site: ORIGIN,
    capabilities: caps(),
    pages: Object.fromEntries(pages.map((p) => [p.url, p])),
    failures: [],
    updatedAt: '2026-06-01T00:00:00.000Z',
  };
}

describe('fetchPages', () => {
  it('原生 .md 后缀路径', async () => {
    const fetchFn = stubFetch({
      [`${ORIGIN}/docs/a.md`]: {
        body: '# Title A\n\ncontent',
        headers: { 'content-type': 'text/markdown', etag: '"e1"' },
      },
    });
    const [page] = await fetchPages([`${ORIGIN}/docs/a`], caps({ nativeMd: 'suffix' }), {
      fetchFn,
    });
    expect(page.status).toBe('fetched');
    expect(page.method).toBe('native-md');
    expect(page.markdown).toContain('# Title A');
    expect(page.title).toBe('Title A');
    expect(page.etag).toBe('"e1"');
  });

  it('Accept 协商路径', async () => {
    const fetchFn = stubFetch({
      [`${ORIGIN}/docs/a`]: (req) =>
        req.headers['accept'] === 'text/markdown'
          ? { body: '# Via Accept\n\ncontent', headers: { 'content-type': 'text/markdown' } }
          : { body: HTML_PAGE, headers: { 'content-type': 'text/html' } },
    });
    const [page] = await fetchPages([`${ORIGIN}/docs/a`], caps({ nativeMd: 'accept' }), {
      fetchFn,
    });
    expect(page.status).toBe('fetched');
    expect(page.markdown).toContain('# Via Accept');
  });

  it('条件请求命中 304 → not-modified', async () => {
    const prior: PageRecord = {
      url: `${ORIGIN}/docs/a`,
      path: 'docs/a.md',
      hash: sha256('old'),
      etag: '"e1"',
      lastModified: null,
      fetchedAt: '2026-06-01T00:00:00.000Z',
      method: 'native-md',
      title: 'A',
    };
    const fetchFn = stubFetch({
      [`${ORIGIN}/docs/a.md`]: (req) =>
        req.headers['if-none-match'] === '"e1"'
          ? { status: 304 }
          : { body: '# New', headers: { etag: '"e2"' } },
    });
    const [page] = await fetchPages([`${ORIGIN}/docs/a`], caps({ nativeMd: 'suffix' }), {
      fetchFn,
      manifest: manifestWith([prior]),
    });
    expect(page.status).toBe('not-modified');
  });

  it('503 后重试成功（尊重 Retry-After 缺省退避）', async () => {
    let calls = 0;
    const handler: RouteHandler = () => {
      calls += 1;
      return calls === 1
        ? { status: 503, headers: { 'retry-after': '0' } }
        : { body: HTML_PAGE, headers: { 'content-type': 'text/html' } };
    };
    const fetchFn = stubFetch({ [`${ORIGIN}/docs/a`]: handler });
    const [page] = await fetchPages([`${ORIGIN}/docs/a`], caps(), {
      fetchFn,
      strategy: 'html',
      retryDelaysMs: [1, 1],
    });
    expect(calls).toBe(2);
    expect(page.status).toBe('fetched');
    expect(page.method).toBe('html-converted');
  });

  it('重试耗尽 → failed', async () => {
    const fetchFn = stubFetch({ [`${ORIGIN}/docs/a`]: { status: 500 } });
    const [page] = await fetchPages([`${ORIGIN}/docs/a`], caps(), {
      fetchFn,
      strategy: 'html',
      retryDelaysMs: [1],
    });
    expect(page.status).toBe('failed');
    expect(page.reason).toBe('HTTP 500');
  });

  it('robots.txt 不允许 → failed 且不发请求', async () => {
    let called = false;
    const fetchFn = stubFetch({
      [`${ORIGIN}/private/x`]: () => {
        called = true;
        return { body: HTML_PAGE };
      },
    });
    const [page] = await fetchPages(
      [`${ORIGIN}/private/x`],
      caps({ robotsTxt: 'User-agent: *\nDisallow: /private/' }),
      { fetchFn, strategy: 'html' },
    );
    expect(page.status).toBe('failed');
    expect(page.reason).toContain('robots');
    expect(called).toBe(false);
  });

  it('SPA 空正文 → failed 并标记原因', async () => {
    const fetchFn = stubFetch({
      [`${ORIGIN}/app`]: { body: SPA_PAGE, headers: { 'content-type': 'text/html' } },
    });
    const [page] = await fetchPages([`${ORIGIN}/app`], caps(), { fetchFn, strategy: 'html' });
    expect(page.status).toBe('failed');
    expect(page.reason).toContain('spa-or-empty');
  });

  it('llms-full 策略直接取拆分内容', async () => {
    const fetchFn = stubFetch({});
    const llmsFullPages = new Map([
      [
        `${ORIGIN}/docs/a`,
        { url: `${ORIGIN}/docs/a`, title: 'A', markdown: '# A\n\nfrom llms-full' },
      ],
    ]);
    const [page, missing] = await fetchPages(
      [`${ORIGIN}/docs/a`, `${ORIGIN}/docs/zzz`],
      caps(),
      { fetchFn, strategy: 'llms', llmsFullPages },
    );
    expect(page.status).toBe('fetched');
    expect(page.method).toBe('llms-full');
    expect(page.markdown).toContain('from llms-full');
    expect(missing.status).toBe('failed');
  });

  it('strategy=llms 时缺页降级 html 转换而非硬失败', async () => {
    const fetchFn = stubFetch({
      [`${ORIGIN}/docs/extra`]: { body: HTML_PAGE, headers: { 'content-type': 'text/html' } },
    });
    const [page] = await fetchPages([`${ORIGIN}/docs/extra`], caps(), {
      fetchFn,
      strategy: 'llms',
      llmsFullPages: new Map(),
    });
    expect(page.status).toBe('fetched');
    expect(page.method).toBe('html-converted');
  });

  it('.md 端点兜底返回 HTML 时降级 html 转换', async () => {
    const fetchFn = stubFetch({
      [`${ORIGIN}/docs/a.md`]: { body: SPA_PAGE, headers: { 'content-type': 'text/html' } },
      [`${ORIGIN}/docs/a`]: { body: HTML_PAGE, headers: { 'content-type': 'text/html' } },
    });
    const [page] = await fetchPages([`${ORIGIN}/docs/a`], caps({ nativeMd: 'suffix' }), {
      fetchFn,
    });
    expect(page.status).toBe('fetched');
    expect(page.method).toBe('html-converted');
    expect(page.markdown).toContain('real content');
  });
});
