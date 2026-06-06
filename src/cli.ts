#!/usr/bin/env node
/** CLI 入口：参数解析与退出码约定（0 成功 / 1 失败 / 2 参数错误）。 */
import { Command, InvalidArgumentError } from 'commander';
import { renderReport } from './report.js';
import { runDocsdl } from './run.js';
import type { Strategy } from './types.js';

function parsePositiveInt(label: string) {
  return (value: string): number => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1) {
      throw new InvalidArgumentError(`${label} 必须是 ≥1 的整数`);
    }
    return n;
  };
}

function parseStrategy(value: string): Strategy {
  if (value === 'auto' || value === 'native' || value === 'llms' || value === 'html') return value;
  throw new InvalidArgumentError('--strategy 可选值: auto|native|llms|html');
}

function defaultOutDir(url: string): string {
  try {
    return `./${new URL(url).hostname}`;
  } catch {
    return './docs-output';
  }
}

const program = new Command();
program
  .name('docsdl')
  .description('通用文档站 → Markdown 下载器：镜像 .md 树 + 增量更新 + 快照')
  .argument('<url>', '文档站根 URL')
  .option('-o, --output <dir>', '输出目录（默认 ./<hostname>/）')
  .option('--include <glob...>', '仅包含匹配路径（按 URL pathname 匹配）')
  .option('--exclude <glob...>', '排除匹配路径')
  .option('--concurrency <n>', '并发请求数', parsePositiveInt('--concurrency'), 4)
  .option('--delay <ms>', '请求间隔毫秒', parsePositiveInt('--delay'))
  .option('--max-pages <n>', '页面数上限', parsePositiveInt('--max-pages'), 5000)
  .option('--strategy <s>', '获取策略 auto|native|llms|html', parseStrategy, 'auto')
  .option('--force', '忽略增量缓存全量重下', false)
  .option('--dry-run', '只探测+报告，不写文件', false)
  .option('--no-snapshot', '更新时不保留旧版快照')
  .option('--timeout <ms>', '单请求超时毫秒', parsePositiveInt('--timeout'), 30_000)
  .option('-v, --verbose', '详细日志', false)
  .action(
    async (
      url: string,
      opts: {
        output?: string;
        include?: string[];
        exclude?: string[];
        concurrency: number;
        delay?: number;
        maxPages: number;
        strategy: Strategy;
        force: boolean;
        dryRun: boolean;
        snapshot: boolean;
        timeout: number;
        verbose: boolean;
      },
    ) => {
      try {
        const { summary, failures, spaSuspect } = await runDocsdl({
          url,
          outDir: opts.output ?? defaultOutDir(url),
          include: opts.include,
          exclude: opts.exclude,
          concurrency: opts.concurrency,
          delayMs: opts.delay,
          maxPages: opts.maxPages,
          strategy: opts.strategy,
          force: opts.force,
          dryRun: opts.dryRun,
          snapshot: opts.snapshot,
          timeoutMs: opts.timeout,
          log: opts.verbose ? (msg) => console.error(msg) : undefined,
        });
        console.log(renderReport(summary, failures, { spaSuspect, dryRun: opts.dryRun }));
        const attempted = summary.added + summary.updated + summary.skipped + summary.failed;
        process.exit(attempted > 0 && summary.failed === attempted ? 1 : 0);
      } catch (error) {
        console.error(`错误: ${error instanceof Error ? error.message : String(error)}`);
        process.exit(1);
      }
    },
  );

program.exitOverride();
try {
  await program.parseAsync(process.argv);
} catch (error) {
  const code = (error as { code?: string }).code;
  if (code === 'commander.helpDisplayed' || code === 'commander.version' || code === 'commander.help') {
    process.exit(0);
  }
  process.exit(2);
}
