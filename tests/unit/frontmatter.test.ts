import { describe, expect, it } from 'vitest';
import { composeDocument, renderFrontmatter } from '../../src/writer/frontmatter.js';

const META = {
  source: 'https://x.com/docs/a',
  title: 'A "quoted": title',
  fetchedAt: '2026-06-06T00:00:00.000Z',
  method: 'native-md' as const,
  hash: 'sha256:abc',
};

describe('renderFrontmatter', () => {
  it('生成合法 YAML，字符串字段带引号转义', () => {
    const fm = renderFrontmatter(META);
    expect(fm.startsWith('---\n')).toBe(true);
    expect(fm.endsWith('\n---')).toBe(true);
    expect(fm).toContain('source: "https://x.com/docs/a"');
    expect(fm).toContain('title: "A \\"quoted\\": title"');
    expect(fm).toContain('method: native-md');
    expect(fm).toContain('hash: sha256:abc');
  });

  it('title 为 null 时输出空字符串', () => {
    expect(renderFrontmatter({ ...META, title: null })).toContain('title: ""');
  });
});

describe('composeDocument', () => {
  it('frontmatter + 正文，正文去首尾空白且以换行结尾', () => {
    const doc = composeDocument(META, '\n\n# Hello\n\ncontent\n\n\n');
    expect(doc).toMatch(/^---\n/);
    expect(doc).toContain('\n---\n\n# Hello\n\ncontent\n');
    expect(doc.endsWith('content\n')).toBe(true);
  });
});
