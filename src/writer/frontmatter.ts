/** 页面 YAML frontmatter 生成。 */
import type { FetchMethod } from '../types.js';

export interface PageMeta {
  readonly source: string;
  readonly title: string | null;
  readonly fetchedAt: string;
  readonly method: FetchMethod;
  readonly hash: string;
}

/** 生成 YAML frontmatter 块（字符串字段用 JSON 引号转义，保证 YAML 合法）。 */
export function renderFrontmatter(meta: PageMeta): string {
  return [
    '---',
    `source: ${JSON.stringify(meta.source)}`,
    `title: ${JSON.stringify(meta.title ?? '')}`,
    `fetched_at: ${meta.fetchedAt}`,
    `method: ${meta.method}`,
    `hash: ${meta.hash}`,
    '---',
  ].join('\n');
}

/** frontmatter + 正文组合为最终文档。 */
export function composeDocument(meta: PageMeta, markdown: string): string {
  return `${renderFrontmatter(meta)}\n\n${markdown.trim()}\n`;
}
