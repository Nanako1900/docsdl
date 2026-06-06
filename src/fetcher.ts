/** 获取调度：并发队列、重试退避、条件请求、按能力选择获取方法。 */
import PQueue from 'p-queue';
import robotsParserImport from 'robots-parser';
import { extractContent } from './convert/extract.js';
import { htmlToMarkdown, normalizeMarkdown } from './convert/markdown.js';
import type { LlmsFullPage } from './convert/llms-full.js';
import { looksLikeHtml, mdSuffixUrl } from './prober.js';
import type {
  FetchLike,
  FetchMethod,
  FetchedPage,
  Manifest,
  SiteCapabilities,
  Strategy,
} from './types.js';

export interface FetcherOptions {
  readonly concurrency?: number;
  readonly delayMs?: number;
  readonly timeoutMs?: number;
  readonly strategy?: Strategy;
  readonly fetchFn?: FetchLike;
  readonly retryDelaysMs?: readonly number[];
  readonly llmsFullPages?: ReadonlyMap<string, LlmsFullPage>;
  readonly manifest?: Manifest | null;
  readonly minContentChars?: number;
  readonly userAgent?: string;
  readonly onProgress?: (done: number, total: number, url: string) => void;
}

interface ResolvedOptions {
  readonly concurrency: number;
  readonly delayMs: number;
  readonly timeoutMs: number;
  readonly strategy: Strategy;
  readonly fetchFn: FetchLike;
  readonly retryDelaysMs: readonly number[];
  readonly llmsFullPages: ReadonlyMap<string, LlmsFullPage> | null;
  readonly manifest: Manifest | null;
  readonly minContentChars: number;
  readonly userAgent: string;
}

const ROBOTS_UA = 'docsdl';

interface RobotsChecker {
  isAllowed(url: string, ua?: string): boolean | undefined;
}
type RobotsParserFn = (url: string, robotsTxt: string) => RobotsChecker;
// robots-parser 是 CJS 包，NodeNext 下类型解析为命名空间，这里解包为可调用函数
const robotsParser: RobotsParserFn =
  ((robotsParserImport as unknown as { default?: RobotsParserFn }).default ??
    (robotsParserImport as unknown as RobotsParserFn));
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function resolveOptions(opts: FetcherOptions): ResolvedOptions {
  return {
    concurrency: opts.concurrency ?? 4,
    delayMs: opts.delayMs ?? 0,
    timeoutMs: opts.timeoutMs ?? 30_000,
    strategy: opts.strategy ?? 'auto',
    fetchFn: opts.fetchFn ?? fetch,
    retryDelaysMs: opts.retryDelaysMs ?? [1000, 2000, 4000],
    llmsFullPages: opts.llmsFullPages ?? null,
    manifest: opts.manifest ?? null,
    minContentChars: opts.minContentChars ?? 200,
    userAgent: opts.userAgent ?? 'docsdl/0.1',
  };
}

/** 对 429/5xx/网络错误指数退避重试；尊重 Retry-After。 */
async function fetchWithRetry(
  o: ResolvedOptions,
  url: string,
  init: RequestInit,
): Promise<Response> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= o.retryDelaysMs.length; attempt++) {
    try {
      const res = await o.fetchFn(url, { ...init, signal: AbortSignal.timeout(o.timeoutMs) });
      if ((res.status === 429 || res.status >= 500) && attempt < o.retryDelaysMs.length) {
        const retryAfter = Number(res.headers.get('retry-after'));
        const waitMs =
          Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : o.retryDelaysMs[attempt];
        await sleep(waitMs);
        continue;
      }
      return res;
    } catch (error) {
      lastError = error;
      if (attempt < o.retryDelaysMs.length) {
        await sleep(o.retryDelaysMs[attempt]);
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError ?? 'fetch failed'));
}

function resolveMethod(
  url: string,
  caps: SiteCapabilities,
  o: ResolvedOptions,
): FetchMethod {
  switch (o.strategy) {
    case 'native':
      return 'native-md';
    case 'llms':
      return 'llms-full';
    case 'html':
      return 'html-converted';
    default:
      if (caps.nativeMd) return 'native-md';
      if (o.llmsFullPages?.has(url)) return 'llms-full';
      return 'html-converted';
  }
}

function failedPage(url: string, reason: string): FetchedPage {
  return {
    url,
    status: 'failed',
    markdown: null,
    title: null,
    method: null,
    etag: null,
    lastModified: null,
    reason,
  };
}

function convertHtmlPage(
  url: string,
  html: string,
  etag: string | null,
  lastModified: string | null,
  o: ResolvedOptions,
): FetchedPage {
  const { title, contentHtml, textLength } = extractContent(html);
  if (textLength < o.minContentChars) {
    return failedPage(url, 'spa-or-empty: 提取正文过短，站点可能是纯前端渲染（v1 不支持）');
  }
  return {
    url,
    status: 'fetched',
    markdown: htmlToMarkdown(contentHtml),
    title,
    method: 'html-converted',
    etag,
    lastModified,
    reason: null,
  };
}

async function fetchOne(
  url: string,
  caps: SiteCapabilities,
  o: ResolvedOptions,
): Promise<FetchedPage> {
  if (caps.robotsTxt) {
    const robots = robotsParser(`${caps.baseUrl}/robots.txt`, caps.robotsTxt);
    if (robots.isAllowed(url, ROBOTS_UA) === false) {
      return failedPage(url, 'robots.txt 不允许抓取');
    }
  }

  const method = resolveMethod(url, caps, o);

  if (method === 'llms-full') {
    const page = o.llmsFullPages?.get(url);
    if (!page) return failedPage(url, 'llms-full.txt 中未找到该页');
    return {
      url,
      status: 'fetched',
      markdown: normalizeMarkdown(page.markdown),
      title: page.title,
      method,
      etag: null,
      lastModified: null,
      reason: null,
    };
  }

  const prior = o.manifest?.pages[url] ?? null;
  const conditional: Record<string, string> =
    prior && prior.method === method
      ? {
          ...(prior.etag ? { 'if-none-match': prior.etag } : {}),
          ...(prior.lastModified ? { 'if-modified-since': prior.lastModified } : {}),
        }
      : {};

  const useAccept = method === 'native-md' && caps.nativeMd === 'accept';
  const requestUrl = method === 'native-md' && !useAccept ? mdSuffixUrl(url) : url;
  const headers: Record<string, string> = {
    'user-agent': o.userAgent,
    ...conditional,
    ...(useAccept ? { accept: 'text/markdown' } : {}),
  };

  let res: Response;
  try {
    res = await fetchWithRetry(o, requestUrl, { headers });
  } catch (error) {
    return failedPage(url, error instanceof Error ? error.message : String(error));
  }

  if (res.status === 304) {
    return {
      url,
      status: 'not-modified',
      markdown: null,
      title: null,
      method,
      etag: prior?.etag ?? null,
      lastModified: prior?.lastModified ?? null,
      reason: null,
    };
  }
  if (!res.ok) return failedPage(url, `HTTP ${res.status}`);

  const text = await res.text();
  const etag = res.headers.get('etag');
  const lastModified = res.headers.get('last-modified');

  if (method === 'native-md') {
    if (!looksLikeHtml(text)) {
      const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? null;
      return {
        url,
        status: 'fetched',
        markdown: normalizeMarkdown(text),
        title,
        method,
        etag,
        lastModified,
        reason: null,
      };
    }
    // .md 端点返回了 HTML（兜底页）——降级为 HTML 抓取转换
    let htmlRes: Response;
    try {
      htmlRes = await fetchWithRetry(o, url, { headers: { 'user-agent': o.userAgent } });
    } catch (error) {
      return failedPage(url, error instanceof Error ? error.message : String(error));
    }
    if (!htmlRes.ok) return failedPage(url, `HTTP ${htmlRes.status}`);
    return convertHtmlPage(
      url,
      await htmlRes.text(),
      htmlRes.headers.get('etag'),
      htmlRes.headers.get('last-modified'),
      o,
    );
  }

  return convertHtmlPage(url, text, etag, lastModified, o);
}

/** 并发抓取全部页面，返回与输入顺序一致的结果数组。 */
export async function fetchPages(
  urls: readonly string[],
  caps: SiteCapabilities,
  opts: FetcherOptions = {},
): Promise<readonly FetchedPage[]> {
  const o = resolveOptions(opts);
  const queue = new PQueue({
    concurrency: o.concurrency,
    ...(o.delayMs > 0 ? { interval: o.delayMs, intervalCap: 1 } : {}),
  });
  let done = 0;
  const tasks = urls.map((url) =>
    queue.add(async () => {
      const page = await fetchOne(url, caps, o);
      done += 1;
      opts.onProgress?.(done, urls.length, url);
      return page;
    }),
  );
  const results = await Promise.all(tasks);
  return results as FetchedPage[];
}
