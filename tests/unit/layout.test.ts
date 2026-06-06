import { describe, expect, it } from 'vitest';
import { assignRelPaths, urlToRelPath } from '../../src/writer/layout.js';

describe('urlToRelPath', () => {
  it('根路径 → index.md', () => {
    expect(urlToRelPath('https://x.com/')).toBe('index.md');
    expect(urlToRelPath('https://x.com')).toBe('index.md');
  });

  it('普通路径 → 镜像 .md', () => {
    expect(urlToRelPath('https://x.com/docs/getting-started')).toBe('docs/getting-started.md');
  });

  it('.html 后缀替换为 .md', () => {
    expect(urlToRelPath('https://x.com/docs/page.html')).toBe('docs/page.md');
  });

  it('尾部斜杠等价处理', () => {
    expect(urlToRelPath('https://x.com/docs/intro/')).toBe('docs/intro.md');
  });

  it('保留连字符等常见 slug 字符', () => {
    expect(urlToRelPath('https://x.com/api-reference/get_user')).toBe(
      'api-reference/get_user.md',
    );
  });

  it('文件系统危险字符替换为下划线', () => {
    expect(urlToRelPath('https://x.com/a%3Cb/c%3Ab')).toBe('a_b/c_b.md');
  });

  it('编码的路径穿越段被消毒（%2e%2e%2f → 不会逃出输出目录）', () => {
    const rel = urlToRelPath('https://x.com/%2e%2e%2fevil');
    expect(rel).not.toContain('..');
    expect(rel).toBe('_/evil.md');
  });

  it('单独的 .. 与 . 段被替换', () => {
    const rel = urlToRelPath('https://x.com/a%2f..%2fb');
    expect(rel).not.toContain('..');
    expect(rel).toBe('a/_/b.md');
  });
});

describe('assignRelPaths', () => {
  it('目录页（有子页面）写为 <dir>/index.md', () => {
    const m = assignRelPaths(['https://x.com/guide', 'https://x.com/guide/setup']);
    expect(m.get('https://x.com/guide')).toBe('guide/index.md');
    expect(m.get('https://x.com/guide/setup')).toBe('guide/setup.md');
  });

  it('路径碰撞用哈希后缀消歧，不静默覆盖', () => {
    const m = assignRelPaths(['https://x.com/a/b', 'https://x.com/a/b.html']);
    const paths = [...m.values()];
    expect(new Set(paths).size).toBe(2);
    expect(paths).toContain('a/b.md');
    expect(paths.find((p) => p !== 'a/b.md')).toMatch(/^a\/b-[0-9a-f]{8}\.md$/);
  });

  it('分配结果与输入顺序无关（确定性）', () => {
    const a = assignRelPaths(['https://x.com/a/b.html', 'https://x.com/a/b']);
    const b = assignRelPaths(['https://x.com/a/b', 'https://x.com/a/b.html']);
    expect(a.get('https://x.com/a/b')).toBe(b.get('https://x.com/a/b'));
    expect(a.get('https://x.com/a/b.html')).toBe(b.get('https://x.com/a/b.html'));
  });

  it('根路径 → index.md', () => {
    const m = assignRelPaths(['https://x.com/', 'https://x.com/docs/a']);
    expect(m.get('https://x.com/')).toBe('index.md');
  });
});
