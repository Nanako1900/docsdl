/** HTML 正文提取：启发式选择主内容区，剥离导航/侧栏/脚本等噪音。 */
import { parseHTML } from 'linkedom';

const CONTENT_SELECTORS = [
  'main article',
  'article',
  'main',
  '[role="main"]',
  '#content',
  '.content',
  '.markdown-body',
  '.docs-content',
] as const;

const STRIP_SELECTORS = [
  'script',
  'style',
  'noscript',
  'iframe',
  'nav',
  'header',
  'footer',
  'aside',
  'button',
  '.sidebar',
  '.toc',
  '.breadcrumb',
  '.edit-page',
] as const;

export interface ExtractedContent {
  readonly title: string | null;
  readonly contentHtml: string;
  readonly textLength: number;
}

/** 从整页 HTML 提取主内容（HTML 片段）与标题。 */
export function extractContent(html: string): ExtractedContent {
  const { document } = parseHTML(html);
  const body = document.body ?? document.documentElement;

  const root =
    CONTENT_SELECTORS.map((sel) => document.querySelector(sel)).find((el) => el != null) ?? body;

  for (const sel of STRIP_SELECTORS) {
    for (const el of [...root.querySelectorAll(sel)]) el.remove();
  }

  const h1 = root.querySelector('h1')?.textContent?.trim();
  const docTitle = document.querySelector('title')?.textContent?.trim();
  const title = h1 || docTitle || null;

  const contentHtml = root.innerHTML ?? '';
  const textLength = (root.textContent ?? '').trim().length;
  return { title, contentHtml, textLength };
}
