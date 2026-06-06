/** URL → 镜像目录树相对路径映射，以及页面写入。 */
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

// 文件系统非法/危险字符（Windows 保留字符）；控制字符按字符码判断
const INVALID_FS_CHARS = '<>:"|?*\\';
const CONTROL_CHAR_MAX = 31;

function sanitizeSegment(segment: string): string {
  // 防路径穿越：%2e%2e%2f 等编码形式解码后可能出现 '..' 段
  if (segment === '..' || segment === '.') return '_';
  return [...segment]
    .map((ch) => (ch.charCodeAt(0) <= CONTROL_CHAR_MAX || INVALID_FS_CHARS.includes(ch) ? '_' : ch))
    .join('');
}

/** URL → 不带扩展名的基础相对路径（根路径 → 空串）。 */
function urlToBase(url: string): string {
  const u = new URL(url);
  // 先按解码后的 '/' 重新分段（%2f 解码会引入新分隔符），再逐段消毒
  const pathname = decodeURIComponent(u.pathname).replace(/\/+$/, '');
  const segments = pathname.split('/').filter(Boolean).map(sanitizeSegment);
  if (segments.length === 0) return '';
  const stem = (segments.at(-1) ?? '').replace(/\.(html?|md)$/i, '') || 'index';
  return [...segments.slice(0, -1), stem].join('/');
}

/**
 * 将页面 URL 映射为输出目录内的相对 .md 路径。
 * 规则：`/a/b` → `a/b.md`；`/a/b.html` → `a/b.md`；根路径 → `index.md`。
 */
export function urlToRelPath(url: string): string {
  const base = urlToBase(url);
  return base === '' ? 'index.md' : `${base}.md`;
}

/**
 * 为一组 URL 集中分配输出路径（按 URL 排序保证跨次运行确定性）：
 * - 目录页（是其它页面的祖先路径）写为 `<dir>/index.md`
 * - 不同 URL 映射到同一路径时，后到者追加 URL 哈希后缀消歧，避免静默覆盖
 */
export function assignRelPaths(urls: readonly string[]): ReadonlyMap<string, string> {
  const sorted = [...urls].sort();
  const bases = new Map(sorted.map((url) => [url, urlToBase(url)]));

  const dirPrefixes = new Set<string>();
  for (const base of bases.values()) {
    const segs = base.split('/');
    for (let k = 1; k < segs.length; k++) dirPrefixes.add(segs.slice(0, k).join('/'));
  }

  const used = new Set<string>();
  const assigned = new Map<string, string>();
  for (const url of sorted) {
    const base = bases.get(url) ?? '';
    const natural =
      base === '' ? 'index.md' : dirPrefixes.has(base) ? `${base}/index.md` : `${base}.md`;
    const rel = used.has(natural)
      ? natural.replace(
          /\.md$/,
          `-${createHash('sha256').update(url).digest('hex').slice(0, 8)}.md`,
        )
      : natural;
    used.add(rel);
    assigned.set(url, rel);
  }
  return assigned;
}

export async function writePage(outDir: string, relPath: string, content: string): Promise<void> {
  const full = path.join(outDir, relPath);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content, 'utf8');
}

export async function deletePage(outDir: string, relPath: string): Promise<void> {
  await fs.rm(path.join(outDir, relPath), { force: true });
}
