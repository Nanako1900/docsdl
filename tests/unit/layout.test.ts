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
});
