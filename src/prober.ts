/** 站点能力探测：llms.txt / llms-full.txt / 原生 .md 端点 / sitemap / robots.txt。 */
import type { FetchLike, NativeMdMode, SiteCapabilities } from './types.js';

export interface ProbeOptions {
  readonly fetchFn?: FetchLike;
  readonly timeoutMs?: number;
}

interface TextResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
}

const DEFAULT_TIMEOUT_MS = 15_000;

async function fetchText(
  url: string,
  fetchFn: FetchLike,
  timeoutMs: number,
  init?: RequestInit,
): Promise<TextResponse | null> {
  try {
    const res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    const text = await res.text();
    return { ok: res.ok, status: res.status, headers: res.headers, text };
  } catch {
    return null;
  }
}

/** 粗判响应体是否是整页 HTML（用于识别"假 200"兜底页）。 */
export function looksLikeHtml(text: string): boolean {
  const head = text.slice(0, 500).trimStart().toLowerCase();
  return head.startsWith('<!doctype') || head.startsWith('<html') || /<html[\s>]/.test(head);
}

function isMarkdownish(res: TextResponse): boolean {
  if (!res.ok) return false;
  if (res.text.trim().length === 0) return false;
  return !looksLikeHtml(res.text);
}

function extractSitemapsFromRobots(robotsTxt: string, origin: string): readonly string[] {
  return robotsTxt
    .split(/\r?\n/)
    .flatMap((line) => {
      const m = /^sitemap:\s*(\S+)/i.exec(line.trim());
      if (!m) return [];
      try {
        return [new URL(m[1], origin).toString()];
      } catch {
        return [];
      }
    });
}

/** 从 Link/X-Llms-Txt 响应头提取站点广播的 llms.txt 地址。 */
function llmsUrlsFromHeaders(headers: Headers | null, origin: string): readonly string[] {
  if (!headers) return [];
  const fromX = headers.get('x-llms-txt');
  const link = headers.get('link') ?? '';
  const fromLink = [...link.matchAll(/<([^>]+)>/g)]
    .map((m) => m[1])
    .filter((u) => u.includes('llms'));
  return [fromX, ...fromLink].flatMap((u) => {
    if (!u) return [];
    try {
      return [new URL(u, origin).toString()];
    } catch {
      return [];
    }
  });
}

/** 从页面 HTML 的 <link> 标签提取广播的 llms.txt 地址（如 rel="alternate"）。 */
function llmsUrlsFromHtml(html: string | undefined, origin: string): readonly string[] {
  if (!html) return [];
  return [...html.matchAll(/<link\b[^>]*href="([^"]*llms[^"]*)"[^>]*>/gi)].flatMap((m) => {
    try {
      return [new URL(m[1], origin).toString()];
    } catch {
      return [];
    }
  });
}

export async function probeSite(rootUrl: string, opts: ProbeOptions = {}): Promise<SiteCapabilities> {
  const fetchFn = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const u = new URL(rootUrl);
  const origin = u.origin;
  // 基路径（如 /docs）：子路径部署的文档站常在自己的路径下提供 llms.txt/sitemap.xml
  const basePath = u.pathname.replace(/\/+$/, '');
  const prefix = basePath ? `${origin}${basePath}` : origin;

  const rootRes = await fetchText(rootUrl, fetchFn, timeoutMs);
  const advertised = [
    ...llmsUrlsFromHeaders(rootRes?.headers ?? null, origin),
    ...llmsUrlsFromHtml(rootRes?.text, origin),
  ];

  // llms 文件可能很大（llms-full 数十 MB），探测时只取前 4KB 嗅探
  const partialInit: RequestInit = { headers: { range: 'bytes=0-4095' } };

  const llmsCandidates = [
    ...advertised.filter((c) => !c.includes('llms-full')),
    `${prefix}/llms.txt`,
    `${origin}/llms.txt`,
    `${origin}/.well-known/llms.txt`,
  ];
  const llmsFullCandidates = [
    ...advertised.filter((c) => c.includes('llms-full')),
    `${prefix}/llms-full.txt`,
    `${origin}/llms-full.txt`,
  ];

  let llmsTxtUrl: string | null = null;
  for (const candidate of [...new Set(llmsCandidates)]) {
    const res = await fetchText(candidate, fetchFn, timeoutMs, partialInit);
    if (res && isMarkdownish(res)) {
      llmsTxtUrl = candidate;
      break;
    }
  }

  let llmsFullTxtUrl: string | null = null;
  for (const candidate of [...new Set(llmsFullCandidates)]) {
    const res = await fetchText(candidate, fetchFn, timeoutMs, partialInit);
    if (res && isMarkdownish(res)) {
      llmsFullTxtUrl = candidate;
      break;
    }
  }

  const robotsRes = await fetchText(`${origin}/robots.txt`, fetchFn, timeoutMs);
  const robotsTxt =
    robotsRes && robotsRes.ok && !looksLikeHtml(robotsRes.text) ? robotsRes.text : null;

  const fromRobots = robotsTxt ? extractSitemapsFromRobots(robotsTxt, origin) : [];
  const sitemapUrls = [...fromRobots];
  // 基路径自己的 sitemap（如 /docs/sitemap.xml）补充收集——robots 通常只列 origin 级
  if (basePath) {
    for (const candidate of [`${prefix}/sitemap.xml`]) {
      if (sitemapUrls.includes(candidate)) continue;
      const res = await fetchText(candidate, fetchFn, timeoutMs);
      if (res && res.ok && /<\s*(urlset|sitemapindex)/i.test(res.text)) {
        sitemapUrls.push(candidate);
      }
    }
  }
  if (sitemapUrls.length === 0) {
    for (const candidate of [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`]) {
      const res = await fetchText(candidate, fetchFn, timeoutMs);
      if (res && res.ok && /<\s*(urlset|sitemapindex)/i.test(res.text)) {
        sitemapUrls.push(candidate);
        break;
      }
    }
  }

  return { baseUrl: origin, llmsTxtUrl, llmsFullTxtUrl, nativeMd: null, sitemapUrls, robotsTxt };
}

/** 页面 URL → 对应 .md 端点 URL（`/a/b` → `/a/b.md`，根路径 → `/index.md`）。 */
export function mdSuffixUrl(pageUrl: string): string {
  const u = new URL(pageUrl);
  const pathname = u.pathname.replace(/\/+$/, '');
  return pathname === '' ? `${u.origin}/index.md` : `${u.origin}${pathname}.md`;
}

/** 用一个样例页面探测原生 Markdown 支持方式（.md 后缀 / Accept 协商）。 */
export async function probeNativeMd(
  samplePageUrl: string,
  opts: ProbeOptions = {},
): Promise<NativeMdMode | null> {
  const fetchFn = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const suffixRes = await fetchText(mdSuffixUrl(samplePageUrl), fetchFn, timeoutMs);
  if (suffixRes && isMarkdownish(suffixRes)) return 'suffix';

  const acceptRes = await fetchText(samplePageUrl, fetchFn, timeoutMs, {
    headers: { accept: 'text/markdown' },
  });
  if (acceptRes && acceptRes.ok) {
    const contentType = acceptRes.headers.get('content-type') ?? '';
    if (contentType.includes('markdown')) return 'accept';
    if (!contentType.includes('html') && !looksLikeHtml(acceptRes.text)) return 'accept';
  }
  return null;
}
