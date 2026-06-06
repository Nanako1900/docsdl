/** URL → 镜像目录树相对路径映射，以及页面写入。 */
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

/**
 * 将页面 URL 映射为输出目录内的相对 .md 路径。
 * 规则：`/a/b` → `a/b.md`；`/a/b.html` → `a/b.md`；根路径 → `index.md`。
 */
export function urlToRelPath(url: string): string {
  const u = new URL(url);
  // 先按解码后的 '/' 重新分段（%2f 解码会引入新分隔符），再逐段消毒
  const pathname = decodeURIComponent(u.pathname).replace(/\/+$/, '');
  const segments = pathname.split('/').filter(Boolean).map(sanitizeSegment);
  if (segments.length === 0) return 'index.md';
  const stem = (segments.at(-1) ?? '').replace(/\.(html?|md)$/i, '') || 'index';
  return [...segments.slice(0, -1), stem].join('/') + '.md';
}

export async function writePage(outDir: string, relPath: string, content: string): Promise<void> {
  const full = path.join(outDir, relPath);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content, 'utf8');
}

export async function deletePage(outDir: string, relPath: string): Promise<void> {
  await fs.rm(path.join(outDir, relPath), { force: true });
}
