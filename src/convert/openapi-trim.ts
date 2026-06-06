/**
 * OpenAPI 按端点裁剪：vitepress-openapi 等生成器把整份 spec 嵌入每个 API 页
 * （coolify 实测 107 页 × 364KB，99.9% 重复）。当页面 slug 匹配 spec 中某个
 * operationId 时，只保留该端点定义 + 它引用的 components（$ref 递归闭包），
 * 完整 spec 由调用方另存一份共享文件。
 */

interface OpenApiDoc {
  readonly openapi?: string;
  readonly info?: unknown;
  readonly servers?: unknown;
  readonly paths?: Record<string, Record<string, unknown>>;
  readonly components?: Record<string, Record<string, unknown>>;
}

export interface TrimmedPage {
  /** 裁剪后的页面 markdown（原围栏块被替换为精简 spec） */
  readonly markdown: string;
  /** 原始完整 spec 的 JSON 文本（供另存共享文件） */
  readonly fullSpecJson: string;
}

const HTTP_METHODS = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);
const FENCED_JSON_RE = /```json\n([\s\S]*?)\n```/;

/** 深度遍历收集 #/components/... 形式的 $ref。 */
function collectRefs(node: unknown, refs: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) collectRefs(item, refs);
    return;
  }
  if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === '$ref' && typeof value === 'string' && value.startsWith('#/components/')) {
        refs.add(value);
      } else {
        collectRefs(value, refs);
      }
    }
  }
}

/** $ref 传递闭包：组件之间的嵌套引用也要带上。 */
function resolveRefClosure(spec: OpenApiDoc, seed: Set<string>): Set<string> {
  const resolved = new Set<string>();
  const queue = [...seed];
  while (queue.length > 0) {
    const ref = queue.shift()!;
    if (resolved.has(ref)) continue;
    resolved.add(ref);
    const [, , type, name] = ref.split('/'); // #/components/<type>/<name>
    const target = spec.components?.[type]?.[name];
    if (!target) continue;
    const nested = new Set<string>();
    collectRefs(target, nested);
    for (const n of nested) if (!resolved.has(n)) queue.push(n);
  }
  return resolved;
}

function findOperation(
  spec: OpenApiDoc,
  slug: string,
): { path: string; method: string; op: unknown } | null {
  for (const [pathKey, methods] of Object.entries(spec.paths ?? {})) {
    if (!methods || typeof methods !== 'object') continue;
    for (const [method, op] of Object.entries(methods)) {
      if (!HTTP_METHODS.has(method)) continue;
      const operationId = (op as { operationId?: unknown })?.operationId;
      if (operationId === slug) return { path: pathKey, method, op };
    }
  }
  return null;
}

function buildReducedSpec(
  spec: OpenApiDoc,
  found: { path: string; method: string; op: unknown },
): Record<string, unknown> {
  const refs = new Set<string>();
  collectRefs(found.op, refs);
  const closure = resolveRefClosure(spec, refs);

  const components: Record<string, Record<string, unknown>> = {};
  for (const ref of [...closure].sort()) {
    const [, , type, name] = ref.split('/');
    const target = spec.components?.[type]?.[name];
    if (target === undefined) continue;
    components[type] = { ...components[type], [name]: target };
  }
  // 安全方案（bearerAuth 等）按名字引用而非 $ref，体积小，整体保留
  if (spec.components?.securitySchemes) {
    components.securitySchemes = spec.components.securitySchemes;
  }

  return {
    ...(spec.openapi !== undefined ? { openapi: spec.openapi } : {}),
    ...(spec.info !== undefined ? { info: spec.info } : {}),
    ...(spec.servers !== undefined ? { servers: spec.servers } : {}),
    paths: { [found.path]: { [found.method]: found.op } },
    ...(Object.keys(components).length > 0 ? { components } : {}),
  };
}

/**
 * 尝试裁剪一个 API 参考页。
 * 仅当页面含合法 OpenAPI JSON 围栏块、且 slug 匹配某个 operationId 时生效；
 * 否则返回 null（调用方保持原内容）。
 * @param markdown 页面 markdown（JSON 块需已围栏，见 fenceBareJsonBlocks）
 * @param slug 页面 URL 最后一段（vitepress-openapi 以 operationId 作为路由段）
 */
export function trimOpenApiPage(markdown: string, slug: string): TrimmedPage | null {
  const fenced = FENCED_JSON_RE.exec(markdown);
  if (!fenced) return null;

  let spec: OpenApiDoc;
  try {
    spec = JSON.parse(fenced[1]) as OpenApiDoc;
  } catch {
    return null;
  }
  if (!spec || typeof spec !== 'object' || !spec.openapi || !spec.paths) return null;

  const found = findOperation(spec, slug);
  if (!found) return null;

  const reduced = buildReducedSpec(spec, found);
  const reducedBlock = '```json\n' + JSON.stringify(reduced, null, 2) + '\n```';
  return {
    markdown: markdown.replace(FENCED_JSON_RE, () => reducedBlock),
    fullSpecJson: fenced[1],
  };
}

/** 多个页面 URL 的公共目录前缀（pathname 段），用于决定共享 openapi.json 的存放位置。 */
export function commonDirSegments(urls: readonly string[]): readonly string[] {
  const segLists = urls.map((u) => new URL(u).pathname.split('/').filter(Boolean).slice(0, -1));
  if (segLists.length === 0) return [];
  return segLists.reduce((acc, segs) => {
    const common: string[] = [];
    for (let i = 0; i < Math.min(acc.length, segs.length); i++) {
      if (acc[i] !== segs[i]) break;
      common.push(acc[i]);
    }
    return common;
  });
}
