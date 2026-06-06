/** HTML → Markdown 转换（turndown + GFM 表格/删除线等）与规范化。 */
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

function createService(): TurndownService {
  const td = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '*',
  });
  td.use(gfm);
  return td;
}

/** 折叠 3+ 连续空行为 2，统一换行符，去首尾空白。 */
export function normalizeMarkdown(md: string): string {
  return md.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function htmlToMarkdown(html: string): string {
  return normalizeMarkdown(createService().turndown(html));
}
