import { describe, expect, it } from 'vitest';
import { rewriteLinks } from '../../src/writer/links.js';

const PAGE_URL = 'https://x.com/docs/guide/intro';
const SELF_PATH = 'docs/guide/intro.md';
const URL_TO_PATH = new Map([
  ['https://x.com/docs/api', 'docs/api.md'],
  ['https://x.com/docs/guide/setup', 'docs/guide/setup.md'],
]);

describe('rewriteLinks', () => {
  it('站内绝对链接 → 相对 .md 路径', () => {
    const out = rewriteLinks('see [API](https://x.com/docs/api)', PAGE_URL, URL_TO_PATH, SELF_PATH);
    expect(out).toBe('see [API](../api.md)');
  });

  it('站内相对链接解析后改写', () => {
    const out = rewriteLinks('see [Setup](./setup)', PAGE_URL, URL_TO_PATH, SELF_PATH);
    expect(out).toBe('see [Setup](setup.md)');
  });

  it('锚点保留', () => {
    const out = rewriteLinks('see [API](/docs/api#init)', PAGE_URL, URL_TO_PATH, SELF_PATH);
    expect(out).toBe('see [API](../api.md#init)');
  });

  it('纯锚点链接不动', () => {
    const out = rewriteLinks('see [below](#section)', PAGE_URL, URL_TO_PATH, SELF_PATH);
    expect(out).toBe('see [below](#section)');
  });

  it('站外链接保持绝对 URL', () => {
    const out = rewriteLinks('see [ext](https://other.com/a)', PAGE_URL, URL_TO_PATH, SELF_PATH);
    expect(out).toBe('see [ext](https://other.com/a)');
  });

  it('未收录的站内链接转为绝对 URL', () => {
    const out = rewriteLinks('see [gone](/docs/unknown)', PAGE_URL, URL_TO_PATH, SELF_PATH);
    expect(out).toBe('see [gone](https://x.com/docs/unknown)');
  });

  it('图片改写为绝对 URL（不下载资产）', () => {
    const out = rewriteLinks('![logo](/img/logo.png)', PAGE_URL, URL_TO_PATH, SELF_PATH);
    expect(out).toBe('![logo](https://x.com/img/logo.png)');
  });

  it('围栏代码块内的内容不改写', () => {
    const md = '```md\n[API](https://x.com/docs/api)\n```\n[API](https://x.com/docs/api)';
    const out = rewriteLinks(md, PAGE_URL, URL_TO_PATH, SELF_PATH);
    expect(out).toBe('```md\n[API](https://x.com/docs/api)\n```\n[API](../api.md)');
  });
});
