import { describe, expect, it } from 'vitest';
import { looksLikeAssetUrl, normalizeUrl, sameHost } from '../../src/urls.js';

describe('normalizeUrl', () => {
  it('去掉 hash 与 query', () => {
    expect(normalizeUrl('https://x.com/docs/a?x=1#frag')).toBe('https://x.com/docs/a');
  });

  it('去掉尾部斜杠（根路径除外）', () => {
    expect(normalizeUrl('https://x.com/docs/a/')).toBe('https://x.com/docs/a');
    expect(normalizeUrl('https://x.com/')).toBe('https://x.com/');
  });

  it('支持相对 URL + base', () => {
    expect(normalizeUrl('../api', 'https://x.com/docs/guide/intro')).toBe('https://x.com/docs/api');
  });

  it('拒绝非 http(s) 协议与非法 URL', () => {
    expect(normalizeUrl('mailto:a@b.com')).toBeNull();
    expect(normalizeUrl('not a url')).toBeNull();
  });
});

describe('sameHost', () => {
  it('同主机 true，跨主机 false', () => {
    expect(sameHost('https://x.com/a', 'https://x.com/b')).toBe(true);
    expect(sameHost('https://x.com/a', 'https://y.com/a')).toBe(false);
  });
});

describe('looksLikeAssetUrl', () => {
  it('识别静态资源扩展名', () => {
    expect(looksLikeAssetUrl('https://x.com/logo.png')).toBe(true);
    expect(looksLikeAssetUrl('https://x.com/style.css')).toBe(true);
    expect(looksLikeAssetUrl('https://x.com/docs/page')).toBe(false);
    expect(looksLikeAssetUrl('https://x.com/docs/page.html')).toBe(false);
  });
});
