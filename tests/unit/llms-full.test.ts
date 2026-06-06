import { describe, expect, it } from 'vitest';
import { splitLlmsFull } from '../../src/convert/llms-full.js';

const SAMPLE = `# Getting Started
Source: https://x.com/docs/getting-started

Welcome to the docs.

## Install

\`\`\`bash
npm i thing
\`\`\`

# API Reference
Source: https://x.com/docs/api/

All the endpoints.
`;

describe('splitLlmsFull', () => {
  it('按 H1+Source 边界拆分为单页', () => {
    const pages = splitLlmsFull(SAMPLE);
    expect(pages).toHaveLength(2);
    expect(pages[0].title).toBe('Getting Started');
    expect(pages[0].url).toBe('https://x.com/docs/getting-started');
    expect(pages[0].markdown).toContain('# Getting Started');
    expect(pages[0].markdown).toContain('npm i thing');
    expect(pages[0].markdown).not.toContain('Source:');
    expect(pages[0].markdown).not.toContain('API Reference');
  });

  it('Source URL 做规范化（去尾斜杠）', () => {
    const pages = splitLlmsFull(SAMPLE);
    expect(pages[1].url).toBe('https://x.com/docs/api');
  });

  it('内容中的普通 H1（无 Source）不视为页边界', () => {
    const text = `# Page\nSource: https://x.com/p\n\nintro\n\n# Just a heading\n\nmore content\n`;
    const pages = splitLlmsFull(text);
    expect(pages).toHaveLength(1);
    expect(pages[0].markdown).toContain('# Just a heading');
  });

  it('无 Source 标记的文件返回空数组（降级信号）', () => {
    expect(splitLlmsFull('# Title\n\njust content\n')).toEqual([]);
  });

  it('支持 URL: 变体与多空格 H1', () => {
    const pages = splitLlmsFull('#  Page\nURL: https://x.com/p\n\ncontent\n');
    expect(pages).toHaveLength(1);
    expect(pages[0].title).toBe('Page');
    expect(pages[0].url).toBe('https://x.com/p');
  });

  it('VitePress 形式：H1 括号内的站点绝对路径作为页边界', () => {
    const text =
      '# Authorization (/docs/api-reference/authorization)\n\ncontent A\n\n# Another (/docs/b)\n\ncontent B\n';
    const pages = splitLlmsFull(text, 'https://coolify.io/docs/llms-full.txt');
    expect(pages).toHaveLength(2);
    expect(pages[0].url).toBe('https://coolify.io/docs/api-reference/authorization');
    expect(pages[0].title).toBe('Authorization');
    expect(pages[0].markdown).toContain('# Authorization');
    expect(pages[0].markdown).not.toContain('(/docs/');
    expect(pages[0].markdown).toContain('content A');
    expect(pages[1].url).toBe('https://coolify.io/docs/b');
  });

  it('VitePress 形式：标题自身含括号时仍取末尾路径', () => {
    const pages = splitLlmsFull('# Using (advanced) mode (/docs/adv)\n\nbody\n', 'https://x.com/docs/llms-full.txt');
    expect(pages).toHaveLength(1);
    expect(pages[0].title).toBe('Using (advanced) mode');
    expect(pages[0].url).toBe('https://x.com/docs/adv');
  });
});
