/** llms-full.txt 拆分：按 `# 标题` + `Source: URL` 页边界切分为单页。 */
import { normalizeUrl } from '../urls.js';

export interface LlmsFullPage {
  readonly url: string;
  readonly title: string;
  readonly markdown: string;
}

interface PageStart {
  readonly index: number;
  readonly title: string;
  readonly url: string;
  readonly sourceLine: number;
}

const H1_RE = /^#[ \t]+(.+)$/;
const SOURCE_RE = /^(?:Source|URL):\s*(\S+)/i;

function findStarts(lines: readonly string[]): readonly PageStart[] {
  const starts: PageStart[] = [];
  for (let i = 0; i < lines.length; i++) {
    const h1 = H1_RE.exec(lines[i]);
    if (!h1) continue;
    // H1 之后最多看 3 行内的首个非空行，必须是 Source: 才算页边界
    for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
      const line = lines[j].trim();
      if (line === '') continue;
      const src = SOURCE_RE.exec(line);
      if (src) starts.push({ index: i, title: h1[1].trim(), url: src[1], sourceLine: j });
      break;
    }
  }
  return starts;
}

/**
 * 拆分 llms-full.txt。格式不含 `Source:` 标记时返回空数组（调用方降级为逐页抓取）。
 */
export function splitLlmsFull(text: string): readonly LlmsFullPage[] {
  const lines = text.split(/\r?\n/);
  const starts = findStarts(lines);
  if (starts.length === 0) return [];

  return starts.map((start, k) => {
    const end = k + 1 < starts.length ? starts[k + 1].index : lines.length;
    const body = lines
      .slice(start.index, end)
      .filter((_, idx) => idx + start.index !== start.sourceLine);
    return {
      url: normalizeUrl(start.url) ?? start.url,
      title: start.title,
      markdown: body.join('\n').trim(),
    };
  });
}
