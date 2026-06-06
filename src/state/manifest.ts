/** manifest.json 读写、内容哈希、增量归类与汇总。 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type {
  FailureRecord,
  FetchedPage,
  Manifest,
  OutcomeKind,
  PageOutcome,
  PageRecord,
  RunSummary,
  SiteCapabilities,
} from '../types.js';

export const MANIFEST_FILE = 'manifest.json';

export function sha256(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

/** 不存在返回 null；损坏/版本不符则抛出明确错误（用户可删除后全量重抓）。 */
export async function loadManifest(outDir: string): Promise<Manifest | null> {
  const file = path.join(outDir, MANIFEST_FILE);
  let raw: string;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`manifest.json 已损坏（JSON 解析失败）：${file}，可删除该文件后全量重抓`);
  }
  const m = parsed as Manifest;
  if (m.version !== 1 || typeof m.pages !== 'object' || m.pages === null) {
    throw new Error(`manifest.json 版本或结构不受支持：${file}`);
  }
  return m;
}

export async function saveManifest(outDir: string, manifest: Manifest): Promise<void> {
  await fs.mkdir(outDir, { recursive: true });
  const file = path.join(outDir, MANIFEST_FILE);
  await fs.writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

/**
 * 把单页抓取结果归类为 added/updated/skipped/failed。
 * 失败页若有历史记录则保留（磁盘上仍是上次成功的版本）。
 */
export function classifyPage(
  prev: Manifest | null,
  page: FetchedPage,
  relPath: string,
  now: string,
): PageOutcome {
  const prior = prev?.pages[page.url] ?? null;

  if (page.status === 'failed') {
    return { kind: 'failed', url: page.url, record: prior, prior, reason: page.reason ?? 'unknown' };
  }
  if (page.status === 'not-modified') {
    if (!prior) {
      return { kind: 'failed', url: page.url, record: null, prior: null, reason: '304 但无历史记录' };
    }
    return { kind: 'skipped', url: page.url, record: prior, prior };
  }

  const hash = sha256(page.markdown ?? '');
  if (prior && prior.hash === hash) {
    const refreshed: PageRecord = {
      ...prior,
      etag: page.etag ?? prior.etag,
      lastModified: page.lastModified ?? prior.lastModified,
    };
    return { kind: 'skipped', url: page.url, record: refreshed, prior };
  }

  const record: PageRecord = {
    url: page.url,
    path: relPath,
    hash,
    etag: page.etag,
    lastModified: page.lastModified,
    fetchedAt: now,
    method: page.method ?? 'html-converted',
    title: page.title,
  };
  return { kind: prior ? 'updated' : 'added', url: page.url, record, prior };
}

export function summarize(outcomes: readonly PageOutcome[], removed: number): RunSummary {
  const count = (k: OutcomeKind): number => outcomes.filter((o) => o.kind === k).length;
  return {
    added: count('added'),
    updated: count('updated'),
    skipped: count('skipped'),
    failed: count('failed'),
    removed,
  };
}

export interface BuildManifestArgs {
  readonly site: string;
  readonly capabilities: SiteCapabilities;
  readonly outcomes: readonly PageOutcome[];
  readonly now: string;
  readonly tool: string;
}

export function buildManifest(args: BuildManifestArgs): Manifest {
  const pages = Object.fromEntries(
    args.outcomes.flatMap((o) => (o.record ? [[o.url, o.record] as const] : [])),
  );
  const failures: FailureRecord[] = args.outcomes
    .filter((o) => o.kind === 'failed')
    .map((o) => ({ url: o.url, reason: o.reason ?? 'unknown', at: args.now }));
  return {
    version: 1,
    tool: args.tool,
    site: args.site,
    capabilities: args.capabilities,
    pages,
    failures,
    updatedAt: args.now,
  };
}
