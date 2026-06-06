import { describe, expect, it } from 'vitest';
import { urlToRelPath } from '../../src/writer/layout.js';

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
