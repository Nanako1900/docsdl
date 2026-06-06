import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { snapshotDirName, snapshotFiles } from '../../src/state/snapshot.js';

describe('snapshotDirName', () => {
  it('替换冒号与点为连字符（文件系统安全）', () => {
    expect(snapshotDirName('2026-06-06T12:30:45.123Z')).toBe('2026-06-06T12-30-45-123Z');
  });
});

describe('snapshotFiles', () => {
  it('复制旧版页面与 manifest 到快照目录', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'docsdl-snap-'));
    await mkdir(path.join(dir, 'docs'), { recursive: true });
    await writeFile(path.join(dir, 'docs/a.md'), 'old-a', 'utf8');
    await writeFile(path.join(dir, 'manifest.json'), '{"version":1,"pages":{}}', 'utf8');

    const ts = '2026-06-06T12:30:45.123Z';
    const copied = await snapshotFiles(dir, ts, ['docs/a.md', 'docs/missing.md']);

    expect(copied).toBe(1);
    const snapBase = path.join(dir, '.snapshots', snapshotDirName(ts));
    expect(await readFile(path.join(snapBase, 'docs/a.md'), 'utf8')).toBe('old-a');
    expect(await readFile(path.join(snapBase, 'manifest.json'), 'utf8')).toContain('"version"');
  });

  it('不存在的文件安静跳过', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'docsdl-snap-'));
    const copied = await snapshotFiles(dir, '2026-06-06T00:00:00.000Z', ['nope.md']);
    expect(copied).toBe(0);
  });
});
