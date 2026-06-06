import { describe, expect, it } from 'vitest';
import { renderReport } from '../../src/report.js';

const SUMMARY = { added: 2, updated: 1, removed: 1, skipped: 3, failed: 1 };
const FAILURES = [
  { url: 'https://x.com/docs/bad', reason: 'HTTP 500', at: '2026-06-06T00:00:00.000Z' },
];

describe('renderReport', () => {
  it('包含各项计数', () => {
    const out = renderReport(SUMMARY, []);
    expect(out).toContain('2 新增');
    expect(out).toContain('1 更新');
    expect(out).toContain('1 删除');
    expect(out).toContain('3 跳过');
    expect(out).toContain('1 失败');
  });

  it('列出失败页面', () => {
    const out = renderReport(SUMMARY, FAILURES);
    expect(out).toContain('https://x.com/docs/bad — HTTP 500');
  });

  it('SPA 提示', () => {
    const out = renderReport(SUMMARY, [], { spaSuspect: true });
    expect(out).toContain('纯前端渲染');
  });

  it('dry-run 前缀', () => {
    const out = renderReport(SUMMARY, [], { dryRun: true });
    expect(out).toContain('dry-run');
  });
});
