# docsdl — 通用文档站 → Markdown 下载器 设计规格

日期：2026-06-06
状态：已批准（方案 A：自研管线 + 复用成熟库）

## 1. 问题与目标

GitHub 仓库里的文档常常落后于官方文档站；手工复制文档站内容繁琐、格式脏、不便于 AI 阅读，且页面量大时不可行。

`docsdl` 是一个 TypeScript CLI，将任意在线文档站下载为本地镜像的 `.md` 目录树，服务三类场景：

1. **AI 编程助手按需检索**（如 Claude Code 引用最新官方文档）
2. **RAG / 知识库导入**（结构化分片 + 元数据）
3. **版本归档**（增量更新 + 变更快照，可追溯）

### 非目标（v1）

- 不支持纯前端渲染（SPA）站点——检测到空正文时清晰提示，不内置浏览器
- 不做认证站点（登录墙）
- 不下载图片/视频等媒体资产（仅保留其原始 URL 引用）
- 不提供 MCP 服务器形态（CLI 可被 AI 助手直接调用）

## 2. 核心设计思想：能力探测降级链

2026 年生态现状（调研结论）：

- Mintlify、Fern 托管站支持 **URL+`.md`** 与 **`Accept: text/markdown`** 直接返回原生 Markdown；GitBook 支持 `.md` 页面；Cloudflare Docs、Vercel、ReadTheDocs 支持内容协商。这些平台覆盖大量主流技术文档（Anthropic、Cursor、Supabase 等）
- 开发者文档平台普遍自动生成 `llms.txt`（链接索引）与 `llms-full.txt`（全文合并）
- Mintlify 在响应头用 `Link` / `X-Llms-Txt` 广播能力，可一次探测识别
- **没有任何现成工具**同时做到：通用爬取 + 镜像 `.md` 树 + 增量更新 + 快照（最接近的 `@mdream/crawl` 只会转换 HTML 且无增量）

因此核心策略是**每层都优先用更好的来源**，对主流平台全程拿原生 Markdown（零转换损耗），HTML→MD 转换仅作兜底：

```
获取优先级（每页）：
  1. 原生 MD：URL+".md" 或 Accept: text/markdown 内容协商   ← 质量完美
  2. llms-full.txt 拆分：按页边界拆成单页                    ← 质量很好
  3. HTML 抓取 → defuddle 提取正文 → 转换为 Markdown        ← 兜底
  4. 正文为空（SPA）→ 报错提示，v1 不支持
```

## 3. 架构与数据流

```
docsdl <url> → ① Prober → ② Discoverer → ③ Fetcher → ④ Writer
```

严格单向数据流，四组件独立可测：

### ① Prober（能力探测器）

输入站点根 URL，输出 `SiteCapabilities`：

- 嗅探响应头：`Link` rel 指向 llms.txt、`X-Llms-Txt`
- 探测 `/llms-full.txt`、`/llms.txt`、`/.well-known/llms.txt` 是否存在
- 抽样 1-2 个页面试探：`URL+".md"`、`Accept: text/markdown`（验证返回的确是 Markdown 而非 HTML 兜底页）
- 解析 `robots.txt`（`Sitemap:` 行 + 抓取许可），回退 `/sitemap.xml`、`/sitemap_index.xml`

### ② Discoverer（URL 发现器）

输出去重后的页面 URL 清单，按优先级合并来源：

1. `llms.txt` 链接清单（站点自己声明的"该读什么"）
2. `sitemap.xml`（含 sitemap index 递归展开），过滤同域 + 文档路径
3. 同域 HTML 链接 BFS 爬取（兜底，受 `--max-pages` 限制）

支持 `--include` / `--exclude` glob（picomatch）过滤路径。

### ③ Fetcher（获取器）

- `p-queue` 控制并发（默认 4）+ 可选请求间隔（`--delay`，默认 0——低并发本身即是限速）；429/5xx 指数退避重试（尊重 `Retry-After`），默认重试 3 次
- 按 Prober 结果为每页选择获取方法（native-md / llms-full / html）
- 增量：携带 `If-None-Match`（ETag）/ `If-Modified-Since`，304 直接跳过
- HTML 路径：内置启发式提取器（main/article/role=main 等选择器命中主内容，剥离 nav/aside/footer/script 噪音，linkedom 提供轻量 DOM）→ `turndown`+GFM 插件转 Markdown。（`defuddle` 提取器留作 v2 增强）
- SPA 检测：提取后正文长度低于阈值（200 字符）→ 标记该页失败并提示

### ④ Writer（写入器）

- URL 路径 → 镜像目录树：`/docs/getting-started` → `<out>/docs/getting-started.md`；目录页（既有子页又有内容）写为 `<dir>/index.md`
- 内链改写：站内链接 → 本地相对 `.md` 路径；站外链接保留绝对 URL
- 每页 YAML frontmatter：

```yaml
---
source: https://docs.example.com/getting-started
title: Getting Started
fetched_at: 2026-06-06T12:00:00Z
method: native-md   # native-md | llms-full | html-converted
hash: sha256:…
---
```

- 生成 `_index.md`：站点元数据 + 全部页面的目录树（标题+相对链接），AI 助手/RAG 的入口文件
- 生成 `manifest.json`：每页 `{url, path, hash, etag, lastModified, fetchedAt, method}` + 站点能力探测结果 + 工具版本

## 4. 增量更新与快照

再次对同一输出目录运行时：

1. 读取 `manifest.json`，对每个已知 URL 发条件请求；304 或内容哈希一致 → 跳过
2. 内容变化 → 把旧 `.md` 复制到 `.snapshots/<ISO时间戳>/<原相对路径>`，再写新版（快照只存变更页，省磁盘）
3. 发现清单中已消失的 URL → 本地文件移入同批快照后删除（记录为 removed）
4. 新出现的 URL → 正常下载（记录为 added）
5. 运行结束打印摘要：`N 页更新, M 新增, K 删除, S 跳过(未变)`；`manifest.json` 同步快照一份到 `.snapshots/<时间戳>/`
6. `--force` 忽略缓存全量重下；`--no-snapshot` 关闭快照；`--dry-run` 只报告将发生的变更

注意：sitemap 的 `lastmod` 在很多站点是构建时间（每次部署全站同值），不可信，因此增量判断以 **ETag/内容哈希** 为准。

## 5. CLI 接口

```
docsdl <url> [选项]

选项：
  -o, --output <dir>        输出目录（默认 ./<hostname>/）
  --include <glob...>       仅包含匹配路径（可多次）
  --exclude <glob...>       排除匹配路径（可多次）
  --concurrency <n>         并发请求数（默认 4）
  --delay <ms>              请求间隔（默认 0，限速靠并发+退避）
  --max-pages <n>           页面数上限（默认 5000，防失控）
  --strategy <s>            auto|native|llms|html（默认 auto，强制指定获取路径）
  --force                   忽略增量缓存，全量重新下载
  --dry-run                 只探测+报告，不写文件
  --no-snapshot             更新时不保留旧版快照
  --timeout <ms>            单请求超时（默认 30000）
  -v, --verbose             详细日志
```

退出码：`0` 成功（含部分页失败但 >0 页成功）；`1` 全部失败或致命错误；`2` 参数错误。

## 6. 错误处理

- **单页失败不中断全局**：收集到失败列表，结束时汇总报告（URL + 原因），写入 `manifest.json` 的 `failures` 字段供下次重试
- **网络层**：超时、DNS 失败、连接重置 → 重试 3 次（指数退避 1s/2s/4s）；429/503 尊重 `Retry-After`
- **robots.txt 不允许** → 跳过该路径并在报告中注明（不绕过）
- **SPA/空正文** → 该页标记失败，提示"该站疑似纯前端渲染，v1 不支持"；若 >50% 页面如此，运行结束时在报告中给出醒目的站级提示
- **llms-full.txt 拆分失败**（格式不规范）→ 自动降级到逐页获取
- **输入校验**：URL 格式、输出目录可写性、glob 语法在启动时验证，快速失败并给出清晰错误

## 7. 技术栈与依赖

- TypeScript（strict）、Node ≥ 20、ESM、vitest
- 依赖（全部 MIT/Apache，无浏览器、无原生模块）：
  - `commander` — CLI 解析
  - `p-queue` — 并发控制
  - `linkedom` — 轻量 DOM（内置启发式正文提取器使用）
  - `turndown` + `turndown-plugin-gfm` — HTML→MD 转换（表格/删除线等 GFM 支持）
  - `fast-xml-parser` — sitemap 解析
  - `robots-parser` — robots.txt
  - `picomatch` — glob 匹配
- HTTP 用 Node 内置 `fetch`（undici），不额外引依赖

## 8. 目录结构（实现）

```
DocsReader/
  src/
    cli.ts              # 入口，commander 定义
    prober.ts           # ① 能力探测
    discoverer.ts       # ② URL 发现（llms.txt 解析 / sitemap / 爬取）
    fetcher.ts          # ③ 获取调度（队列、重试、条件请求）
    convert/
      extract.ts        #   defuddle 封装
      markdown.ts       #   HTML→MD + 规范化
      llms-full.ts      #   llms-full.txt 拆分
    writer/
      layout.ts         #   URL→路径映射、镜像树写入
      links.ts          #   内链改写
      frontmatter.ts    #   元数据生成
      index-file.ts     #   _index.md 生成
    state/
      manifest.ts       #   manifest 读写与 diff
      snapshot.ts       #   快照管理
    report.ts           # 运行摘要与失败报告
    types.ts            # 共享类型
  tests/
    unit/               # 纯函数单测
    integration/        # fixture HTTP 服务器端到端
    fixtures/           # 录制的站点样本（mintlify 风/sitemap-only/纯 HTML）
```

每文件 <400 行，纯函数优先，不可变数据模式。

## 9. 测试策略

- **单元测试**：转换规范化、内链改写、llms-full 拆分、manifest diff、URL→路径映射——全部纯函数，直接断言
- **集成测试**：vitest 内起本地 HTTP 服务器，提供三种 fixture 站点：
  1. "现代站"（有 llms.txt + .md 端点 + sitemap）→ 验证走 native 路径
  2. "传统站"（仅 sitemap + HTML）→ 验证转换兜底
  3. "SPA 站"（空 body）→ 验证检测与报错
  另覆盖：增量更新（改 fixture 内容后二次运行）、快照生成、页面删除处理
- **覆盖率目标**：≥80%
- TDD：先写测试再实现（RED → GREEN → REFACTOR）

## 10. 验收标准

1. `docsdl https://docs.anthropic.com -o ./refs/anthropic` 产出镜像 `.md` 树 + `_index.md` + `manifest.json`，页面走 native-md 路径
2. 对仅有 sitemap 的传统 HTML 文档站可正确转换出干净 Markdown（代码块语言、表格、标题层级保留）
3. 二次运行只下载变化页面，旧版进入 `.snapshots/`，并打印变更摘要
4. SPA 站给出明确不支持提示而非空文件
5. 全部测试通过，覆盖率 ≥80%
