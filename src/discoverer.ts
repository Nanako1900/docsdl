/** URL 发现：llms.txt 链接清单 > sitemap.xml（含 index 递归） > 同域链接爬取兜底。 */
import { XMLParser } from 'fast-xml-parser';
import picomatch from 'picomatch';
import { parseHTML } from 'linkedom';
import { createRobotsChecker, isUrlAllowed, type RobotsChecker } from './robots.js';
import { looksLikeAssetUrl, normalizeUrl, sameHost } from './urls.js';
import type { FetchLike, SiteCapabilities } from './types.js';

export interface DiscoverOptions {
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
  readonly maxPages?: number;
  readonly fetchFn?: FetchLike;
  readonly timeoutMs?: number;
  readonly log?: (msg: string) => void;
}

const DEFAULT_MAX_PAGES = 5000;
const DEFAULT_TIMEOUT_MS = 15_000;
const SITEMAP_MAX_DEPTH = 3;

async function fetchBody(
  url: string,
  fetchFn: FetchLike,
  timeoutMs: number,
  log?: (msg: string) => void,
): Promise<string | null> {
  try {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) {
      log?.(`发现阶段抓取失败 ${url}: HTTP ${res.status}`);
      return null;
    }
    return await res.text();
  } catch (error) {
    log?.(`发现阶段抓取失败 ${url}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/**
 * 从 llms.txt（markdown 链接清单）提取同域页面 URL。
 * @param llmsTxtUrl llms.txt 自身 URL。子路径部署（如 /docs/llms.txt）的清单常用
 *   站点内路由路径（/get-started/x 实际是 /docs/get-started/x），对未带基路径前缀的
 *   绝对路径链接自动补全前缀。
 */
export function parseLlmsTxtLinks(text: string, llmsTxtUrl: string): readonly string[] {
  const base = new URL(llmsTxtUrl);
  const docBase = base.pathname.replace(/\/[^/]*$/, '').replace(/\/+$/, ''); // '/docs' 或 ''
  const urls = [...text.matchAll(/\]\(([^()\s]+)\)/g)].flatMap((m) => {
    const href = m[1];
    const needsPrefix =
      docBase !== '' &&
      href.startsWith('/') &&
      href !== docBase &&
      !href.startsWith(`${docBase}/`);
    const normalized = needsPrefix
      ? normalizeUrl(`${base.origin}${docBase}${href}`)
      : normalizeUrl(href, llmsTxtUrl);
    return normalized && sameHost(normalized, llmsTxtUrl) && !looksLikeAssetUrl(normalized)
      ? [normalized]
      : [];
  });
  return [...new Set(urls)];
}

export interface ParsedSitemap {
  readonly pageUrls: readonly string[];
  readonly childSitemaps: readonly string[];
}

export function parseSitemap(xml: string): ParsedSitemap {
  const parser = new XMLParser({ ignoreAttributes: true });
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(xml) as Record<string, unknown>;
  } catch {
    return { pageUrls: [], childSitemaps: [] };
  }
  const toArray = (x: unknown): unknown[] => (x == null ? [] : Array.isArray(x) ? x : [x]);
  const locOf = (entry: unknown): string | null => {
    if (typeof entry === 'string') return entry;
    if (entry && typeof entry === 'object' && 'loc' in entry) {
      const loc = (entry as { loc: unknown }).loc;
      return typeof loc === 'string' || typeof loc === 'number' ? String(loc) : null;
    }
    return null;
  };
  const urlset = doc.urlset as { url?: unknown } | undefined;
  const sitemapindex = doc.sitemapindex as { sitemap?: unknown } | undefined;
  return {
    pageUrls: toArray(urlset?.url).flatMap((u) => (locOf(u) ? [locOf(u)!] : [])),
    childSitemaps: toArray(sitemapindex?.sitemap).flatMap((s) => (locOf(s) ? [locOf(s)!] : [])),
  };
}

/** include/exclude glob（匹配 URL pathname；exclude 优先）。 */
export function filterByGlobs(
  urls: readonly string[],
  include?: readonly string[],
  exclude?: readonly string[],
): readonly string[] {
  const inc = include?.length ? picomatch([...include], { dot: true }) : null;
  const exc = exclude?.length ? picomatch([...exclude], { dot: true }) : null;
  return urls.filter((u) => {
    const pathname = new URL(u).pathname;
    if (exc?.(pathname)) return false;
    return inc ? inc(pathname) : true;
  });
}

async function crawlSite(
  baseUrl: string,
  fetchFn: FetchLike,
  timeoutMs: number,
  maxPages: number,
  robots: RobotsChecker | null,
  log?: (msg: string) => void,
): Promise<readonly string[]> {
  const root = normalizeUrl(baseUrl);
  if (!root) return [];
  const seen = new Set<string>([root]);
  const queue = [root];
  const found: string[] = [];
  while (queue.length > 0 && found.length < maxPages) {
    const current = queue.shift()!;
    // robots.txt 禁止的路径：不发请求、不跟链接；仍列出以便 fetcher 标记并在报告中可见
    if (!isUrlAllowed(robots, current)) {
      found.push(current);
      continue;
    }
    const body = await fetchBody(current, fetchFn, timeoutMs, log);
    if (body == null) continue;
    found.push(current);
    const { document } = parseHTML(body);
    for (const a of document.querySelectorAll('a[href]')) {
      const normalized = normalizeUrl(a.getAttribute('href') ?? '', current);
      if (
        normalized &&
        sameHost(normalized, root) &&
        !looksLikeAssetUrl(normalized) &&
        !seen.has(normalized)
      ) {
        seen.add(normalized);
        queue.push(normalized);
      }
    }
  }
  return found;
}

export async function discoverUrls(
  caps: SiteCapabilities,
  opts: DiscoverOptions = {},
): Promise<readonly string[]> {
  const fetchFn = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxPages = opts.maxPages ?? DEFAULT_MAX_PAGES;
  const log = opts.log;
  const robots = caps.robotsTxt ? createRobotsChecker(caps.baseUrl, caps.robotsTxt) : null;
  const collected = new Set<string>();

  if (caps.llmsTxtUrl) {
    const text = await fetchBody(caps.llmsTxtUrl, fetchFn, timeoutMs, log);
    if (text) for (const u of parseLlmsTxtLinks(text, caps.llmsTxtUrl)) collected.add(u);
  }

  const queue = [...caps.sitemapUrls];
  for (let depth = 0; depth <= SITEMAP_MAX_DEPTH && queue.length > 0; depth++) {
    const batch = queue.splice(0, queue.length);
    for (const sitemapUrl of batch) {
      const xml = await fetchBody(sitemapUrl, fetchFn, timeoutMs, log);
      if (!xml) continue;
      const { pageUrls, childSitemaps } = parseSitemap(xml);
      for (const raw of pageUrls) {
        const normalized = normalizeUrl(raw);
        if (normalized && sameHost(normalized, caps.baseUrl) && !looksLikeAssetUrl(normalized)) {
          collected.add(normalized);
        }
      }
      queue.push(...childSitemaps);
    }
  }

  if (collected.size === 0) {
    const crawled = await crawlSite(caps.baseUrl, fetchFn, timeoutMs, maxPages, robots, log);
    for (const u of crawled) collected.add(u);
  }

  return filterByGlobs([...collected], opts.include, opts.exclude).slice(0, maxPages);
}
