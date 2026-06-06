# docsdl

> Download any online documentation site as a mirrored tree of Markdown files — with incremental updates and version snapshots. Built for AI assistants, RAG pipelines, and archival.
>
> 通用文档站 → Markdown 下载器：镜像 `.md` 目录树 + 增量更新 + 版本快照。为 AI 助手检索、RAG 导入和归档而生。

```bash
npx docsdl https://docs.anthropic.com -o ./refs/anthropic
```

## Why / 为什么

- GitHub 仓库里的文档常常落后于官方文档站；手工复制又脏又慢
- AI 编程助手需要**最新**、**干净**、**可检索**的本地 Markdown
- 现有工具要么只输出单个合并大文件，要么没有增量更新和快照

## Features / 特性

- **能力探测降级链**：优先使用站点提供的最优来源，转换只是兜底
  1. 原生 Markdown 端点（`URL+.md` / `Accept: text/markdown` 内容协商，Mintlify/Fern/GitBook 等平台支持）
  2. `llms-full.txt` 拆分（支持 Mintlify `Source:` 与 VitePress `# Title (/path)` 两种格式）
  3. HTML 抓取 → 启发式正文提取 → Markdown 转换（GFM 表格/代码块语言保留）
- **URL 发现**：`llms.txt` 清单 > `sitemap.xml`（含 index 递归）> 同域爬取兜底；子路径部署（如 `example.com/docs`）自动探测基路径下的端点并默认限定范围
- **增量更新**：ETag/内容哈希双重判变，条件请求 304 跳过，只下载变化页
- **版本快照**：更新/下架页面的旧版自动存入 `.snapshots/<时间戳>/`，可追溯
- **AI 友好输出**：每页 YAML frontmatter（来源/时间/方式/哈希）、`_index.md` 目录入口、`manifest.json` 机器可读清单、内链改写为本地相对路径
- **OpenAPI 按端点裁剪**：API 参考页只保留自身端点定义 + `$ref` 闭包（实测 37MB → 1.1MB），完整 spec 另存共享 `openapi.json`
- **礼貌爬取**：尊重 robots.txt（发现与抓取双阶段）、并发限制、429/5xx 指数退避并尊重 `Retry-After`

## Usage / 用法

```bash
# 首次抓取
npx docsdl https://coolify.io/docs -o ./coolify

# 再次运行 = 增量更新（只下变化页，旧版进 .snapshots/）
npx docsdl https://coolify.io/docs -o ./coolify
```

### Options / 选项

| 选项 | 说明 | 默认 |
|---|---|---|
| `-o, --output <dir>` | 输出目录 | `./<hostname>/` |
| `--include <glob...>` | 仅包含匹配路径（按 URL pathname） | URL 带路径时自动限定 |
| `--exclude <glob...>` | 排除匹配路径 | — |
| `--concurrency <n>` | 并发请求数 | `4` |
| `--delay <ms>` | 请求间隔 | `0` |
| `--max-pages <n>` | 页面数上限 | `5000` |
| `--strategy <s>` | `auto\|native\|llms\|html` | `auto` |
| `--force` | 忽略增量缓存全量重下 | — |
| `--dry-run` | 只探测+报告，不写文件 | — |
| `--no-snapshot` | 更新时不保留旧版快照 | — |
| `--timeout <ms>` | 单请求超时 | `30000` |
| `-v, --verbose` | 详细日志 | — |

### Output layout / 输出结构

```
<output>/
├── _index.md          # 目录入口：站点元数据 + 全部页面树（AI/RAG 从这里开始读）
├── manifest.json      # 每页 URL/路径/哈希/ETag/抓取方式（增量状态）
├── docs/
│   ├── getting-started.md
│   └── api-reference/
│       ├── openapi.json   # 完整 OpenAPI spec（裁剪时自动生成）
│       └── api/…/create-token.md
└── .snapshots/
    └── 2026-06-06T11-25-32-920Z/   # 变更页旧版 + 当时的 manifest
```

> ⚠️ 不要手动删除输出目录或 `manifest.json` —— 那会丢失增量状态，下次只能全量重下。

### Exit codes

`0` 成功（含部分页失败）· `1` 全部失败或致命错误 · `2` 参数错误

## Limitations / 已知限制（v0.1）

- 纯前端渲染（SPA）站点：无 `llms-full.txt` 兜底时明确报错，不内置浏览器
- 不下载图片等媒体资产（保留原始 URL 引用）
- 不支持登录墙站点

## Programmatic API

```ts
import { runDocsdl } from 'docsdl';

const { summary, failures } = await runDocsdl({
  url: 'https://docs.example.com',
  outDir: './docs-mirror',
});
```

## License

MIT © Nanako1900

## Claude Code Skill

仓库内置 `skills/docsdl/SKILL.md`——让 Claude Code 学会自然语言驱动 docsdl（"把 X 文档拓下来"、本地文档问答、增量维护惯例）。安装到任意机器：

```bash
mkdir -p ~/.claude/skills/docsdl
curl -fsSL https://raw.githubusercontent.com/Nanako1900/docsdl/main/skills/docsdl/SKILL.md \
  -o ~/.claude/skills/docsdl/SKILL.md
```
