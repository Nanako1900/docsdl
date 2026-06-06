/** 版本快照：更新/删除前把旧版页面与 manifest 复制到 .snapshots/<时间戳>/。 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { MANIFEST_FILE } from './manifest.js';

export const SNAPSHOTS_DIR = '.snapshots';

/** ISO 时间戳 → 文件系统安全目录名（兼容 Windows 的冒号限制）。 */
export function snapshotDirName(isoTimestamp: string): string {
  return isoTimestamp.replace(/[:.]/g, '-');
}

async function copyIfExists(src: string, dest: string): Promise<boolean> {
  try {
    await fs.access(src);
  } catch {
    return false;
  }
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.copyFile(src, dest);
  return true;
}

/** 复制旧版文件到快照目录（连同当前 manifest），返回实际复制的页面数。 */
export async function snapshotFiles(
  outDir: string,
  isoTimestamp: string,
  relPaths: readonly string[],
): Promise<number> {
  const snapDir = path.join(outDir, SNAPSHOTS_DIR, snapshotDirName(isoTimestamp));
  let copied = 0;
  for (const rel of relPaths) {
    const ok = await copyIfExists(path.join(outDir, rel), path.join(snapDir, rel));
    if (ok) copied += 1;
  }
  await copyIfExists(path.join(outDir, MANIFEST_FILE), path.join(snapDir, MANIFEST_FILE));
  return copied;
}
