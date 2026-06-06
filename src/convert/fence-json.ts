/**
 * 裸 JSON 块自动围栏：llms-full.txt 中常见把 OpenAPI spec 等整段 JSON 以纯文本嵌入，
 * Markdown 查看器会把其中的 $ref/$$ 误判为数学公式（KaTeX）渲染成乱码。
 * 检测到合法 JSON 块时包上 ```json 围栏。
 */

const FENCE_RE = /^\s*(`{3,}|~{3,})/;

/** 从 start 行开始做字符级括号配对（正确处理字符串与转义），返回块结束行号。 */
function findJsonEnd(lines: readonly string[], start: number): number | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < lines.length; i++) {
    for (const ch of lines[i]) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (inString) {
        if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{' || ch === '[') depth += 1;
      else if (ch === '}' || ch === ']') {
        depth -= 1;
        if (depth === 0) return i;
      }
    }
    inString = false; // JSON 字符串不跨行
    escaped = false;
  }
  return null;
}

/** 给 markdown 中未围栏的合法 JSON 块包上 ```json 围栏；已有围栏内的内容不动。 */
export function fenceBareJsonBlocks(markdown: string): string {
  const lines = markdown.split('\n');
  const out: string[] = [];
  let inFence = false;
  let fenceMarker = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = FENCE_RE.exec(line);
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceMarker = fence[1][0];
      } else if (fence[1][0] === fenceMarker) {
        inFence = false;
      }
      out.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (!inFence && (trimmed === '{' || trimmed === '[')) {
      const end = findJsonEnd(lines, i);
      if (end !== null) {
        const block = lines.slice(i, end + 1).join('\n');
        let valid = false;
        try {
          JSON.parse(block);
          valid = true;
        } catch {
          valid = false;
        }
        if (valid) {
          out.push('```json', ...lines.slice(i, end + 1), '```');
          i = end;
          continue;
        }
      }
    }
    out.push(line);
  }
  return out.join('\n');
}
