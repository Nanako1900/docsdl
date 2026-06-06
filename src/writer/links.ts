/** Markdown 内链改写：站内链接 → 本地相对 .md 路径；站外/未收录 → 绝对 URL。 */
import path from 'node:path';
import { normalizeUrl } from '../urls.js';

const LINK_RE = /(!?)\[([^\]]*)\]\(([^()\s]+)((?:\s+"[^"]*")?)\)/g;
const FENCE_RE = /^\s*(`{3,}|~{3,})/;

function splitFragment(href: string): { clean: string; fragment: string } {
  const idx = href.indexOf('#');
  if (idx === -1) return { clean: href, fragment: '' };
  return { clean: href.slice(0, idx), fragment: href.slice(idx) };
}

function rewriteOne(
  bang: string,
  text: string,
  href: string,
  titlePart: string,
  pageUrl: string,
  urlToPath: ReadonlyMap<string, string>,
  selfDir: string,
): string {
  if (href.startsWith('#')) return `${bang}[${text}](${href}${titlePart})`;
  const { clean, fragment } = splitFragment(href);
  let absolute: string;
  try {
    absolute = new URL(clean, pageUrl).toString();
  } catch {
    return `${bang}[${text}](${href}${titlePart})`;
  }
  // 图片不下载，统一改为绝对 URL 引用
  if (bang === '!') return `![${text}](${absolute}${fragment}${titlePart})`;
  const normalized = normalizeUrl(absolute);
  const target = normalized ? urlToPath.get(normalized) : undefined;
  if (target !== undefined) {
    const rel = path.posix.relative(selfDir, target) || path.posix.basename(target);
    return `[${text}](${rel}${fragment}${titlePart})`;
  }
  return `[${text}](${absolute}${fragment}${titlePart})`;
}

/**
 * 改写 markdown 中的链接。跳过围栏代码块内部内容。
 * @param urlToPath 规范化 URL → 输出相对路径 的映射
 * @param selfRelPath 当前页面自身的输出相对路径
 */
export function rewriteLinks(
  markdown: string,
  pageUrl: string,
  urlToPath: ReadonlyMap<string, string>,
  selfRelPath: string,
): string {
  const selfDir = path.posix.dirname(selfRelPath);
  let inFence = false;
  let fenceMarker = '';
  const lines = markdown.split('\n').map((line) => {
    const fence = FENCE_RE.exec(line);
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceMarker = fence[1][0];
      } else if (fence[1][0] === fenceMarker) {
        inFence = false;
      }
      return line;
    }
    if (inFence) return line;
    return line.replace(LINK_RE, (_m, bang, text, href, titlePart) =>
      rewriteOne(bang, text, href, titlePart, pageUrl, urlToPath, selfDir),
    );
  });
  return lines.join('\n');
}
