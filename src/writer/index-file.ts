/** _index.md 生成：站点元数据 + 全部页面目录树（AI/RAG 的入口文件）。 */
import type { FetchMethod, PageRecord } from '../types.js';

const METHOD_LABELS: Readonly<Record<FetchMethod, string>> = {
  'native-md': '原生 Markdown',
  'llms-full': 'llms-full.txt 拆分',
  'html-converted': 'HTML 转换',
};

/** 按 path 排序渲染缩进目录树。 */
export function renderIndex(site: string, pages: readonly PageRecord[], generatedAt: string): string {
  const sorted = [...pages].sort((a, b) => a.path.localeCompare(b.path));
  const methodCounts = sorted.reduce<Record<string, number>>((acc, p) => {
    return { ...acc, [p.method]: (acc[p.method] ?? 0) + 1 };
  }, {});
  const stats = (Object.entries(methodCounts) as Array<[FetchMethod, number]>)
    .map(([m, n]) => `${METHOD_LABELS[m]} ${n} 页`)
    .join('，');

  const entries = sorted.map((p) => {
    const depth = p.path.split('/').length - 1;
    const label = p.title?.trim() || p.path;
    return `${'  '.repeat(depth)}- [${label}](${p.path})`;
  });

  return [
    `# 文档索引`,
    '',
    `- 来源站点: ${site}`,
    `- 页面总数: ${sorted.length}`,
    `- 抓取方式: ${stats || '无'}`,
    `- 生成时间: ${generatedAt}`,
    '',
    '## 页面',
    '',
    ...entries,
    '',
  ].join('\n');
}
