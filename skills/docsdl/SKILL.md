---
name: docsdl
description: Use when 用户想把在线文档站下载/镜像为本地 Markdown（"拓文档"、"下载 docs"、"文档转 md"）、更新已有的本地文档库、或要求基于最新官方文档回答问题（本地文档问答/RAG 数据准备）。Also use when hand-rolling wget/pandoc/scraper pipelines for documentation sites, or when AI needs up-to-date library docs that GitHub repos lag behind.
---

# docsdl — 文档站 → Markdown 镜像

## 核心原则

**永远不要手搓 wget/pandoc/爬虫管线下载文档站**——用 `npx docsdl`。它自动探测站点最优来源（原生 `.md` 端点 > `llms-full.txt` > HTML 转换兜底），产出干净的镜像 `.md` 树 + 增量更新 + 版本快照。

```bash
npx docsdl <文档站URL> -o <输出目录>
# 再次运行同一命令 = 增量更新（只下变化页，旧版自动进 .snapshots/）
```

## 快速参考

| 任务 | 命令 |
|---|---|
| 首次下载 | `npx docsdl https://hono.dev/docs -o ~/docs-library/hono` |
| 增量更新 | 重复运行同一命令即可 |
| 只要某子树 | `--include '/docs/api/**'`（按 URL pathname 匹配） |
| 先看会发生什么 | `--dry-run -v` |
| 全量重下 | `--force` |
| 调试失败页 | `-v` 看探测/降级日志 |

输出结构：`_index.md`（目录入口）、`manifest.json`（增量状态）、镜像 `.md` 树、`.snapshots/<时间戳>/`（旧版留档）。

## 关键惯例（违反会出问题）

- **不要删除输出目录或 manifest.json** —— 会丢失增量状态和快照历史，重跑只能全量
- URL 带路径前缀（如 `example.com/docs`）时自动限定该前缀范围；要更大范围用 `--include` 覆盖
- 报告大量 `spa-or-empty` 失败 = 站点纯前端渲染；若站点有 `llms-full.txt` 会自动兜底，否则 v1 不支持该站
- API 参考页若嵌完整 OpenAPI spec 会自动按端点裁剪，完整 spec 在 `api-reference/.../openapi.json`

## 本地文档问答流程

用户问"X 怎么用/怎么配置"且本地有文档库时：

1. `Read <库目录>/_index.md` → 按标题定位相关页面
2. Read 具体页面（frontmatter 的 `source` 字段是原始 URL，可引用）
3. 若文档库可能过期：先重跑下载命令增量刷新（几秒，只下变化页）

## 维护多个文档库

对 `~/docs-library/` 下每个含 `manifest.json` 的目录，读取其中 `site` 字段后重跑 `npx docsdl <site> -o <目录>` 即可批量更新。

## 常见错误

| 错误做法 | 正确做法 |
|---|---|
| 手写 wget/curl+pandoc 脚本 | `npx docsdl` 一条命令 |
| 更新前 `rm -rf` 输出目录 | 直接重跑，增量更新更快且保留快照 |
| 逐页 WebFetch 在线文档回答问题 | 先 docsdl 镜像到本地，再读 `_index.md` 定位 |
