/** 运行摘要与失败报告渲染。 */
import type { FailureRecord, RunSummary } from './types.js';

export interface ReportOptions {
  readonly spaSuspect?: boolean;
  readonly dryRun?: boolean;
}

export function renderReport(
  summary: RunSummary,
  failures: readonly FailureRecord[],
  opts: ReportOptions = {},
): string {
  const head = opts.dryRun ? '【dry-run】预计变更：' : '完成：';
  const lines = [
    `${head}${summary.added} 新增, ${summary.updated} 更新, ${summary.removed} 删除, ` +
      `${summary.skipped} 跳过(未变), ${summary.failed} 失败`,
  ];
  if (failures.length > 0) {
    lines.push('', '失败页面：');
    for (const f of failures) lines.push(`  - ${f.url} — ${f.reason}`);
  }
  if (opts.spaSuspect) {
    lines.push(
      '',
      '⚠ 超过半数页面正文为空：该站点疑似纯前端渲染（SPA），docsdl v1 不支持此类站点。',
    );
  }
  return lines.join('\n');
}
