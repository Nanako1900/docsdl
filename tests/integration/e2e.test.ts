import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { access, mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runDocsdl } from '../../src/run.js';

interface SiteResponse {
  readonly status?: number;
  readonly body?: string;
  readonly headers?: Record<string, string>;
}

type SiteHandler = (pathname: string, headers: Record<string, string>) => SiteResponse | null;

interface Site {
  readonly base: string;
  readonly close: () => Promise<void>;
}

const servers: Server[] = [];

async function startSite(handler: SiteHandler): Promise<Site> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const out = handler(url.pathname, req.headers as Record<string, string>) ?? {
      status: 404,
      body: 'not found',
      headers: { 'content-type': 'text/plain' },
    };
    res.writeHead(out.status ?? 200, out.headers ?? {});
    res.end(out.body ?? '');
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((s) => new Promise<void>((resolve) => s.close(() => resolve()))),
  );
});

const etagOf = (content: string): string =>
  `"${createHash('sha256').update(content).digest('hex').slice(0, 16)}"`;

const exists = (p: string): Promise<boolean> =>
  access(p).then(
    () => true,
    () => false,
  );

const LONG = 'This is meaningful documentation content for testing purposes. '.repeat(8);

describe('e2e: 现代站（llms.txt + 原生 .md 端点）+ 增量 + 快照', () => {
  it('全生命周期：首抓 → 无变化 → 内容更新 → 页面下架', async () => {
    const pages = new Map<string, string>([
      ['a', '# Page A\n\nv1 content of a\n\nsee [B](/docs/b)'],
      ['b', '# Page B\n\nv1 content of b'],
    ]);
    let base = '';
    const site = await startSite((pathname, headers) => {
      if (pathname === '/llms.txt') {
        const links = [...pages.keys()].map((s) => `- [${s}](${base}/docs/${s})`).join('\n');
        return { body: `# Docs\n\n${links}`, headers: { 'content-type': 'text/plain' } };
      }
      const md = /^\/docs\/(\w+)\.md$/.exec(pathname);
      if (md && pages.has(md[1])) {
        const content = pages.get(md[1])!;
        const etag = etagOf(content);
        if (headers['if-none-match'] === etag) return { status: 304 };
        return { body: content, headers: { 'content-type': 'text/markdown', etag } };
      }
      if (pathname === '/') {
        return { body: '<!doctype html><html><body>home</body></html>', headers: { 'content-type': 'text/html' } };
      }
      return null;
    });
    base = site.base;
    const out = await mkdtemp(path.join(tmpdir(), 'docsdl-e2e-'));
    const runAt = (day: number) =>
      runDocsdl({
        url: base,
        outDir: out,
        now: () => new Date(`2026-06-0${day}T00:00:00.000Z`),
      });

    // 运行 1：全部新增，走原生 .md 路径
    const r1 = await runAt(1);
    expect(r1.summary).toEqual({ added: 2, updated: 0, removed: 0, skipped: 0, failed: 0 });
    const fileA = await readFile(path.join(out, 'docs/a.md'), 'utf8');
    expect(fileA).toContain('method: native-md');
    expect(fileA).toContain('v1 content of a');
    expect(fileA).toContain('[B](b.md)'); // 内链已改写为本地相对路径
    expect(await exists(path.join(out, '_index.md'))).toBe(true);
    const manifest1 = JSON.parse(await readFile(path.join(out, 'manifest.json'), 'utf8'));
    expect(Object.keys(manifest1.pages)).toHaveLength(2);

    // 运行 2：无变化 → 条件请求 304 全部跳过
    const r2 = await runAt(2);
    expect(r2.summary).toEqual({ added: 0, updated: 0, removed: 0, skipped: 2, failed: 0 });

    // 运行 3：a 更新 → 旧版进快照
    pages.set('a', '# Page A\n\nv2 content of a');
    const r3 = await runAt(3);
    expect(r3.summary).toEqual({ added: 0, updated: 1, removed: 0, skipped: 1, failed: 0 });
    expect(await readFile(path.join(out, 'docs/a.md'), 'utf8')).toContain('v2 content of a');
    const snaps3 = await readdir(path.join(out, '.snapshots'));
    expect(snaps3.some((d) => d.startsWith('2026-06-03'))).toBe(true);
    const snapA = await readFile(
      path.join(out, '.snapshots', snaps3.find((d) => d.startsWith('2026-06-03'))!, 'docs/a.md'),
      'utf8',
    );
    expect(snapA).toContain('v1 content of a');

    // 运行 4：b 下架 → 本地删除并快照留档
    pages.delete('b');
    const r4 = await runAt(4);
    expect(r4.summary.removed).toBe(1);
    expect(await exists(path.join(out, 'docs/b.md'))).toBe(false);
    const snaps4 = await readdir(path.join(out, '.snapshots'));
    const day4 = snaps4.find((d) => d.startsWith('2026-06-04'))!;
    expect(await exists(path.join(out, '.snapshots', day4, 'docs/b.md'))).toBe(true);
    const manifest4 = JSON.parse(await readFile(path.join(out, 'manifest.json'), 'utf8'));
    expect(Object.keys(manifest4.pages)).toHaveLength(1);
  });
});

describe('e2e: 传统站（仅 sitemap + HTML）', () => {
  it('HTML 转换兜底，代码块语言与内链保留', async () => {
    let base = '';
    const htmlPage = (title: string, extra: string) =>
      `<!doctype html><html><head><title>${title}</title></head><body>` +
      `<nav><a href="/">home</a></nav>` +
      `<main><h1>${title}</h1><p>${LONG}</p>${extra}</main>` +
      `<footer>foot</footer></body></html>`;
    const site = await startSite((pathname) => {
      if (pathname === '/sitemap.xml') {
        return {
          body:
            '<?xml version="1.0"?><urlset>' +
            `<url><loc>${base}/one</loc></url><url><loc>${base}/two</loc></url>` +
            '</urlset>',
          headers: { 'content-type': 'application/xml' },
        };
      }
      if (pathname === '/one') {
        return {
          body: htmlPage(
            'One',
            '<pre><code class="language-js">const x = 1;</code></pre><a href="/two">Two</a>',
          ),
          headers: { 'content-type': 'text/html' },
        };
      }
      if (pathname === '/two') {
        return { body: htmlPage('Two', ''), headers: { 'content-type': 'text/html' } };
      }
      if (pathname === '/') {
        return { body: htmlPage('Home', ''), headers: { 'content-type': 'text/html' } };
      }
      return null;
    });
    base = site.base;
    const out = await mkdtemp(path.join(tmpdir(), 'docsdl-e2e-'));

    const r = await runDocsdl({ url: base, outDir: out });
    expect(r.summary.added).toBe(2);
    expect(r.summary.failed).toBe(0);

    const one = await readFile(path.join(out, 'one.md'), 'utf8');
    expect(one).toContain('method: html-converted');
    expect(one).toContain('# One');
    expect(one).toContain('```js');
    expect(one).toContain('[Two](two.md)');
    expect(one).not.toContain('foot'); // footer 噪音被剥离
  });
});

describe('e2e: SPA 站', () => {
  it('明确标记失败并给出站级提示', async () => {
    let base = '';
    const spa =
      '<!doctype html><html><body><div id="root"></div><script src="/app.js"></script></body></html>';
    const site = await startSite((pathname) => {
      if (pathname === '/sitemap.xml') {
        return {
          body:
            '<?xml version="1.0"?><urlset>' +
            `<url><loc>${base}/app/a</loc></url><url><loc>${base}/app/b</loc></url>` +
            '</urlset>',
          headers: { 'content-type': 'application/xml' },
        };
      }
      if (pathname.startsWith('/app/') && !pathname.endsWith('.md')) {
        return { body: spa, headers: { 'content-type': 'text/html' } };
      }
      if (pathname === '/') return { body: spa, headers: { 'content-type': 'text/html' } };
      return null;
    });
    base = site.base;
    const out = await mkdtemp(path.join(tmpdir(), 'docsdl-e2e-'));

    const r = await runDocsdl({ url: base, outDir: out });
    expect(r.summary.failed).toBe(2);
    expect(r.spaSuspect).toBe(true);
    expect(r.failures.every((f) => f.reason.includes('spa-or-empty'))).toBe(true);
  });
});

describe('e2e: VitePress 子路径站（llms-full 兜底客户端渲染页 + 基路径 sitemap + 范围限定）', () => {
  it('SPA 页从 llms-full 取内容；api-ref 从子路径 sitemap 发现；站外路径被默认范围排除', async () => {
    let base = '';
    const spa =
      '<!doctype html><html><body><div id="root"></div><script src="/app.js"></script></body></html>';
    const site = await startSite((pathname) => {
      if (pathname === '/docs/llms.txt') {
        return {
          body: '# Docs\n\n- [Umami](/services/umami)', // VitePress 路由路径，无 /docs 前缀
          headers: { 'content-type': 'text/plain' },
        };
      }
      if (pathname === '/docs/llms-full.txt') {
        return {
          body:
            `# Umami (/docs/services/umami)\n\numami content here\n\n` +
            `# CreateToken (/docs/api-reference/create-token)\n\ntoken docs here\n`,
          headers: { 'content-type': 'text/plain' },
        };
      }
      if (pathname === '/docs/sitemap.xml') {
        return {
          body:
            '<?xml version="1.0"?><urlset>' +
            `<url><loc>${base}/docs/api-reference/create-token</loc></url>` +
            '</urlset>',
          headers: { 'content-type': 'application/xml' },
        };
      }
      if (pathname === '/sitemap.xml') {
        return {
          body: `<?xml version="1.0"?><urlset><url><loc>${base}/discord</loc></url></urlset>`,
          headers: { 'content-type': 'application/xml' },
        };
      }
      return { body: spa, headers: { 'content-type': 'text/html' } };
    });
    base = site.base;
    const out = await mkdtemp(path.join(tmpdir(), 'docsdl-e2e-'));

    const r = await runDocsdl({ url: `${base}/docs`, outDir: out });
    expect(r.summary.failed).toBe(0);
    expect(r.summary.added).toBe(2);

    const umami = await readFile(path.join(out, 'docs/services/umami.md'), 'utf8');
    expect(umami).toContain('method: llms-full');
    expect(umami).toContain('umami content here');

    const token = await readFile(path.join(out, 'docs/api-reference/create-token.md'), 'utf8');
    expect(token).toContain('token docs here');

    expect(await exists(path.join(out, 'discord.md'))).toBe(false);
  });
});

describe('e2e: dry-run', () => {
  it('只报告不写文件', async () => {
    let base = '';
    const site = await startSite((pathname) => {
      if (pathname === '/llms.txt') {
        return { body: `- [a](${base}/docs/a)`, headers: { 'content-type': 'text/plain' } };
      }
      if (pathname === '/docs/a.md') {
        return { body: '# A\n\ncontent', headers: { 'content-type': 'text/markdown' } };
      }
      return null;
    });
    base = site.base;
    const out = await mkdtemp(path.join(tmpdir(), 'docsdl-e2e-'));

    const r = await runDocsdl({ url: base, outDir: out, dryRun: true });
    expect(r.summary.added).toBe(1);
    expect(await exists(path.join(out, 'manifest.json'))).toBe(false);
    expect(await exists(path.join(out, 'docs/a.md'))).toBe(false);
  });
});
