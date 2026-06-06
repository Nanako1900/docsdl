import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildManifest,
  classifyPage,
  loadManifest,
  saveManifest,
  sha256,
  summarize,
} from '../../src/state/manifest.js';
import type { FetchedPage, Manifest, PageRecord, SiteCapabilities } from '../../src/types.js';

const CAPS: SiteCapabilities = {
  baseUrl: 'https://x.com',
  llmsTxtUrl: null,
  llmsFullTxtUrl: null,
  nativeMd: 'suffix',
  sitemapUrls: [],
  robotsTxt: null,
};

const NOW = '2026-06-06T00:00:00.000Z';

function fetched(url: string, markdown: string): FetchedPage {
  return {
    url,
    status: 'fetched',
    markdown,
    title: 'T',
    method: 'native-md',
    etag: '"e1"',
    lastModified: null,
    reason: null,
  };
}

function record(url: string, markdown: string): PageRecord {
  return {
    url,
    path: 'docs/a.md',
    hash: sha256(markdown),
    etag: '"e0"',
    lastModified: null,
    fetchedAt: '2026-06-01T00:00:00.000Z',
    method: 'native-md',
    title: 'T',
  };
}

function manifestWith(pages: readonly PageRecord[]): Manifest {
  return {
    version: 1,
    tool: 'docsdl@test',
    site: 'https://x.com',
    capabilities: CAPS,
    pages: Object.fromEntries(pages.map((p) => [p.url, p])),
    failures: [],
    updatedAt: NOW,
  };
}

describe('sha256', () => {
  it('确定性哈希且带前缀', () => {
    expect(sha256('abc')).toBe(sha256('abc'));
    expect(sha256('abc')).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(sha256('abc')).not.toBe(sha256('abd'));
  });
});

describe('loadManifest / saveManifest', () => {
  it('不存在返回 null', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'docsdl-'));
    expect(await loadManifest(dir)).toBeNull();
  });

  it('保存后可读回', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'docsdl-'));
    const m = manifestWith([record('https://x.com/docs/a', 'body')]);
    await saveManifest(dir, m);
    const loaded = await loadManifest(dir);
    expect(loaded).toEqual(m);
  });

  it('损坏的 JSON 抛出明确错误', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'docsdl-'));
    await writeFile(path.join(dir, 'manifest.json'), '{ not json', 'utf8');
    await expect(loadManifest(dir)).rejects.toThrow(/损坏/);
  });

  it('版本不符抛出错误', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'docsdl-'));
    await writeFile(path.join(dir, 'manifest.json'), '{"version":99,"pages":{}}', 'utf8');
    await expect(loadManifest(dir)).rejects.toThrow(/版本/);
  });
});

describe('classifyPage', () => {
  const url = 'https://x.com/docs/a';

  it('无历史 → added', () => {
    const oc = classifyPage(null, fetched(url, 'v1'), 'docs/a.md', NOW);
    expect(oc.kind).toBe('added');
    expect(oc.record?.hash).toBe(sha256('v1'));
    expect(oc.record?.fetchedAt).toBe(NOW);
  });

  it('内容变化 → updated，保留 prior 供快照', () => {
    const prev = manifestWith([record(url, 'v1')]);
    const oc = classifyPage(prev, fetched(url, 'v2'), 'docs/a.md', NOW);
    expect(oc.kind).toBe('updated');
    expect(oc.prior?.hash).toBe(sha256('v1'));
  });

  it('内容相同 → skipped 且刷新 etag', () => {
    const prev = manifestWith([record(url, 'v1')]);
    const oc = classifyPage(prev, fetched(url, 'v1'), 'docs/a.md', NOW);
    expect(oc.kind).toBe('skipped');
    expect(oc.record?.etag).toBe('"e1"');
    expect(oc.record?.fetchedAt).toBe('2026-06-01T00:00:00.000Z');
  });

  it('304 → skipped 沿用历史记录', () => {
    const prev = manifestWith([record(url, 'v1')]);
    const page: FetchedPage = {
      url,
      status: 'not-modified',
      markdown: null,
      title: null,
      method: 'native-md',
      etag: '"e0"',
      lastModified: null,
      reason: null,
    };
    const oc = classifyPage(prev, page, 'docs/a.md', NOW);
    expect(oc.kind).toBe('skipped');
    expect(oc.record).toEqual(prev.pages[url]);
  });

  it('失败但有历史 → failed 且保留旧记录（磁盘文件不丢）', () => {
    const prev = manifestWith([record(url, 'v1')]);
    const page: FetchedPage = {
      url,
      status: 'failed',
      markdown: null,
      title: null,
      method: null,
      etag: null,
      lastModified: null,
      reason: 'HTTP 500',
    };
    const oc = classifyPage(prev, page, 'docs/a.md', NOW);
    expect(oc.kind).toBe('failed');
    expect(oc.record?.hash).toBe(sha256('v1'));
    expect(oc.reason).toBe('HTTP 500');
  });
});

describe('summarize / buildManifest', () => {
  it('统计各类结果', () => {
    const url = 'https://x.com/docs/a';
    const outcomes = [
      classifyPage(null, fetched(url, 'v1'), 'docs/a.md', NOW),
      classifyPage(null, fetched('https://x.com/docs/b', 'v1'), 'docs/b.md', NOW),
      {
        kind: 'failed' as const,
        url: 'https://x.com/docs/c',
        record: null,
        prior: null,
        reason: 'HTTP 404',
      },
    ];
    const s = summarize(outcomes, 1);
    expect(s).toEqual({ added: 2, updated: 0, skipped: 0, failed: 1, removed: 1 });

    const m = buildManifest({
      site: 'https://x.com',
      capabilities: CAPS,
      outcomes,
      now: NOW,
      tool: 'docsdl@test',
    });
    expect(Object.keys(m.pages)).toHaveLength(2);
    expect(m.failures).toEqual([{ url: 'https://x.com/docs/c', reason: 'HTTP 404', at: NOW }]);
  });
});
