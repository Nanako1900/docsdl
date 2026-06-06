/** docsdl 共享类型定义。 */

export type FetchMethod = 'native-md' | 'llms-full' | 'html-converted';
export type NativeMdMode = 'suffix' | 'accept';
export type Strategy = 'auto' | 'native' | 'llms' | 'html';

/** 站点能力探测结果（可序列化，存入 manifest）。 */
export interface SiteCapabilities {
  readonly baseUrl: string;
  readonly llmsTxtUrl: string | null;
  readonly llmsFullTxtUrl: string | null;
  readonly nativeMd: NativeMdMode | null;
  readonly sitemapUrls: readonly string[];
  readonly robotsTxt: string | null;
}

/** manifest 中单页记录。 */
export interface PageRecord {
  readonly url: string;
  readonly path: string;
  readonly hash: string;
  readonly etag: string | null;
  readonly lastModified: string | null;
  readonly fetchedAt: string;
  readonly method: FetchMethod;
  readonly title: string | null;
}

export interface FailureRecord {
  readonly url: string;
  readonly reason: string;
  readonly at: string;
}

export interface Manifest {
  readonly version: 1;
  readonly tool: string;
  readonly site: string;
  readonly capabilities: SiteCapabilities;
  readonly pages: Readonly<Record<string, PageRecord>>;
  readonly failures: readonly FailureRecord[];
  readonly updatedAt: string;
}

/** Fetcher 对单页的抓取结果。 */
export interface FetchedPage {
  readonly url: string;
  readonly status: 'fetched' | 'not-modified' | 'failed';
  readonly markdown: string | null;
  readonly title: string | null;
  readonly method: FetchMethod | null;
  readonly etag: string | null;
  readonly lastModified: string | null;
  readonly reason: string | null;
}

export type OutcomeKind = 'added' | 'updated' | 'skipped' | 'failed';

/** 单页在本次运行中的归类结果。 */
export interface PageOutcome {
  readonly kind: OutcomeKind;
  readonly url: string;
  readonly record: PageRecord | null;
  readonly prior: PageRecord | null;
  readonly reason?: string;
}

export interface RunSummary {
  readonly added: number;
  readonly updated: number;
  readonly removed: number;
  readonly skipped: number;
  readonly failed: number;
}

export type FetchLike = typeof fetch;
