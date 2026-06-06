/** 端到端编排：探测 → 发现 → 获取 → 归类 → 快照 → 写入 → 报告。 */
import { discoverUrls, filterByGlobs } from './discoverer.js';
import { sameHost } from './urls.js';
import { fetchPages } from './fetcher.js';
import { probeNativeMd, probeSite } from './prober.js';
import { fenceBareJsonBlocks } from './convert/fence-json.js';
import { splitLlmsFull, type LlmsFullPage } from './convert/llms-full.js';
import { commonDirSegments, trimOpenApiPage } from './convert/openapi-trim.js';
import {
  buildManifest,
  classifyPage,
  loadManifest,
  saveManifest,
  summarize,
} from './state/manifest.js';
import { snapshotFiles } from './state/snapshot.js';
import { composeDocument } from './writer/frontmatter.js';
import { renderIndex } from './writer/index-file.js';
import { assignRelPaths, deletePage, urlToRelPath, writePage } from './writer/layout.js';
import { rewriteLinks } from './writer/links.js';
import type {
  FailureRecord,
  FetchLike,
  RunSummary,
  SiteCapabilities,
  Strategy,
} from './types.js';

export interface RunOptions {
  readonly url: string;
  readonly outDir: string;
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
  readonly concurrency?: number;
  readonly delayMs?: number;
  readonly timeoutMs?: number;
  readonly maxPages?: number;
  readonly strategy?: Strategy;
  readonly force?: boolean;
  readonly dryRun?: boolean;
  readonly snapshot?: boolean;
  readonly fetchFn?: FetchLike;
  readonly now?: () => Date;
  readonly retryDelaysMs?: readonly number[];
  readonly minContentChars?: number;
  readonly log?: (msg: string) => void;
}

export interface RunResult {
  readonly summary: RunSummary;
  readonly failures: readonly FailureRecord[];
  readonly spaSuspect: boolean;
}

const TOOL_ID = 'docsdl@0.1.0';

function validateOptions(o: RunOptions): void {
  try {
    void new URL(o.url);
  } catch {
    throw new Error(`无效的 URL: ${o.url}`);
  }
  if (!o.outDir) throw new Error('必须指定输出目录');
  if (o.concurrency !== undefined && (!Number.isInteger(o.concurrency) || o.concurrency < 1)) {
    throw new Error('concurrency 必须是 ≥1 的整数');
  }
  if (o.maxPages !== undefined && (!Number.isInteger(o.maxPages) || o.maxPages < 1)) {
    throw new Error('maxPages 必须是 ≥1 的整数');
  }
  const strategies: readonly string[] = ['auto', 'native', 'llms', 'html'];
  if (o.strategy !== undefined && !strategies.includes(o.strategy)) {
    throw new Error(`无效的 strategy: ${o.strategy}（可选 auto|native|llms|html）`);
  }
}

interface LlmsFullData {
  readonly pages: ReadonlyMap<string, LlmsFullPage>;
  /** API 参考页按端点裁剪后另存的完整 OpenAPI spec */
  readonly openApi: { readonly specJson: string; readonly relPath: string } | null;
}

/** 对拆分出的页面预处理：裸 JSON 围栏 + OpenAPI 按端点裁剪（spec 另存共享文件）。 */
function preprocessLlmsFullPages(
  pages: readonly LlmsFullPage[],
  log: (msg: string) => void,
): LlmsFullData {
  const trimmedUrls: string[] = [];
  const processed = pages.map((page) => {
    const fenced = fenceBareJsonBlocks(page.markdown);
    const slug = new URL(page.url).pathname.split('/').filter(Boolean).at(-1) ?? '';
    const trimmed = slug ? trimOpenApiPage(fenced, slug) : null;
    if (!trimmed) return { page: { ...page, markdown: fenced }, fullSpecJson: null };
    trimmedUrls.push(page.url);
    return { page: { ...page, markdown: trimmed.markdown }, fullSpecJson: trimmed.fullSpecJson };
  });

  const firstSpec = processed.find((p) => p.fullSpecJson !== null)?.fullSpecJson ?? null;
  const openApi =
    firstSpec && trimmedUrls.length > 0
      ? {
          specJson: firstSpec,
          relPath: [...commonDirSegments(trimmedUrls), 'openapi.json'].join('/'),
        }
      : null;
  if (openApi) {
    log(`API 参考页已按端点裁剪 ${trimmedUrls.length} 页，完整 spec 另存 ${openApi.relPath}`);
  }
  return { pages: new Map(processed.map((p) => [p.page.url, p.page])), openApi };
}

async function loadLlmsFullPages(
  caps: SiteCapabilities,
  strategy: Strategy,
  o: RunOptions,
  log: (msg: string) => void,
): Promise<LlmsFullData | undefined> {
  const wanted = strategy === 'llms' || (strategy === 'auto' && !caps.nativeMd);
  if (!wanted || !caps.llmsFullTxtUrl) return undefined;
  try {
    const fetchFn = o.fetchFn ?? fetch;
    const res = await fetchFn(caps.llmsFullTxtUrl, {
      signal: AbortSignal.timeout(o.timeoutMs ?? 30_000),
    });
    if (!res.ok) {
      log(`llms-full.txt 获取失败（HTTP ${res.status}），降级逐页抓取`);
      return undefined;
    }
    const pages = splitLlmsFull(await res.text(), caps.llmsFullTxtUrl);
    if (pages.length === 0) {
      log('llms-full.txt 拆分为 0 页（格式不规范），降级逐页抓取');
      return undefined;
    }
    return preprocessLlmsFullPages(pages, log);
  } catch (error) {
    log(`llms-full.txt 获取异常（${error instanceof Error ? error.message : String(error)}），降级逐页抓取`);
    return undefined;
  }
}

export async function runDocsdl(o: RunOptions): Promise<RunResult> {
  const log = o.log ?? ((): void => {});
  const nowIso = (o.now ?? ((): Date => new Date()))().toISOString();
  validateOptions(o);
  const strategy = o.strategy ?? 'auto';

  log(`探测站点能力: ${o.url}`);
  const baseCaps = await probeSite(o.url, { fetchFn: o.fetchFn, timeoutMs: o.timeoutMs });

  // 给定 URL 带路径前缀（如 /docs）时，默认把发现范围限定在该前缀下，可用 --include 覆盖
  const rootPath = new URL(o.url).pathname.replace(/\/+$/, '');
  const effectiveInclude =
    o.include?.length ? o.include : rootPath ? [rootPath, `${rootPath}/**`] : undefined;
  if (!o.include?.length && rootPath) {
    log(`默认限定发现范围: ${rootPath}/**（传 --include 可覆盖）`);
  }

  const urls = await discoverUrls(baseCaps, {
    include: effectiveInclude,
    exclude: o.exclude,
    maxPages: o.maxPages,
    fetchFn: o.fetchFn,
    timeoutMs: o.timeoutMs,
    log,
  });
  if (urls.length === 0) {
    throw new Error('未发现任何文档页面（llms.txt / sitemap / 链接爬取均为空）');
  }
  log(`发现 ${urls.length} 个页面`);

  const nativeMd =
    strategy === 'auto' || strategy === 'native'
      ? await probeNativeMd(urls[0], { fetchFn: o.fetchFn, timeoutMs: o.timeoutMs })
      : null;
  const caps: SiteCapabilities = { ...baseCaps, nativeMd };
  if (nativeMd) log(`原生 Markdown 可用（${nativeMd === 'suffix' ? 'URL+.md' : 'Accept 协商'}）`);

  const llmsFullData = await loadLlmsFullPages(caps, strategy, o, log);
  const llmsFullPages = llmsFullData?.pages;
  if (llmsFullPages) log(`llms-full.txt 已拆分为 ${llmsFullPages.size} 页`);

  // llms-full.txt 作为补充发现源：纳入 sitemap/llms.txt 没列出的页面（如客户端渲染的 API 参考页）
  const pageUrls = (() => {
    if (!llmsFullPages) return urls;
    const known = new Set(urls);
    const extra = filterByGlobs(
      [...llmsFullPages.keys()].filter((k) => !known.has(k) && sameHost(k, caps.baseUrl)),
      effectiveInclude,
      o.exclude,
    );
    if (extra.length === 0) return urls;
    log(`llms-full.txt 补充发现 ${extra.length} 页`);
    return [...urls, ...extra].slice(0, o.maxPages ?? 5000);
  })();

  const manifest = o.force ? null : await loadManifest(o.outDir);

  const results = await fetchPages(pageUrls, caps, {
    concurrency: o.concurrency,
    delayMs: o.delayMs,
    timeoutMs: o.timeoutMs,
    strategy,
    fetchFn: o.fetchFn,
    retryDelaysMs: o.retryDelaysMs,
    llmsFullPages,
    manifest,
    minContentChars: o.minContentChars,
    onProgress: (done, total, url) => log(`[${done}/${total}] ${url}`),
  });

  // 集中分配路径：目录页 → <dir>/index.md，碰撞 → 哈希后缀，避免静默覆盖
  const relPaths = assignRelPaths(pageUrls);
  const outcomes = results.map((page) =>
    classifyPage(manifest, page, relPaths.get(page.url) ?? urlToRelPath(page.url), nowIso),
  );

  const discovered = new Set(pageUrls);
  const removedRecords = manifest
    ? Object.values(manifest.pages).filter((p) => !discovered.has(p.url))
    : [];

  const summary = summarize(outcomes, removedRecords.length);
  const failures: FailureRecord[] = outcomes
    .filter((oc) => oc.kind === 'failed')
    .map((oc) => ({ url: oc.url, reason: oc.reason ?? 'unknown', at: nowIso }));
  const spaCount = failures.filter((f) => f.reason.startsWith('spa-or-empty')).length;
  const spaSuspect = spaCount / pageUrls.length > 0.5;

  if (o.dryRun) return { summary, failures, spaSuspect };

  // 快照：先保存将被覆盖/删除的旧版（仅增量运行且确有变化时）
  const toSnapshot = [
    ...outcomes.flatMap((oc) => (oc.kind === 'updated' && oc.prior ? [oc.prior.path] : [])),
    ...removedRecords.map((p) => p.path),
  ];
  if (manifest && o.snapshot !== false && toSnapshot.length > 0) {
    const copied = await snapshotFiles(o.outDir, nowIso, toSnapshot);
    log(`已快照 ${copied} 个旧版文件 → .snapshots/`);
  }

  const records = outcomes.flatMap((oc) => (oc.record ? [oc.record] : []));
  const urlToPath = new Map(records.map((r) => [r.url, r.path]));

  for (let i = 0; i < outcomes.length; i++) {
    const oc = outcomes[i];
    if ((oc.kind !== 'added' && oc.kind !== 'updated') || !oc.record) continue;
    const rewritten = rewriteLinks(results[i].markdown ?? '', oc.url, urlToPath, oc.record.path);
    const doc = composeDocument(
      {
        source: oc.url,
        title: oc.record.title,
        fetchedAt: oc.record.fetchedAt,
        method: oc.record.method,
        hash: oc.record.hash,
      },
      rewritten,
    );
    await writePage(o.outDir, oc.record.path, doc);
  }

  for (const removed of removedRecords) await deletePage(o.outDir, removed.path);

  if (llmsFullData?.openApi) {
    await writePage(o.outDir, llmsFullData.openApi.relPath, llmsFullData.openApi.specJson);
  }

  await writePage(o.outDir, '_index.md', renderIndex(caps.baseUrl, records, nowIso));
  await saveManifest(
    o.outDir,
    buildManifest({ site: caps.baseUrl, capabilities: caps, outcomes, now: nowIso, tool: TOOL_ID }),
  );

  return { summary, failures, spaSuspect };
}
