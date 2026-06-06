/** 测试用 fetch 替身：按 URL 精确路由，支持基于请求头的动态响应。 */
import type { FetchLike } from '../../src/types.js';

export interface StubRoute {
  readonly body?: string;
  readonly status?: number;
  readonly headers?: Record<string, string>;
}

export type RouteHandler =
  | StubRoute
  | ((req: { url: string; headers: Record<string, string> }) => StubRoute);

function headerEntries(init?: RequestInit): Record<string, string> {
  const h = init?.headers;
  if (!h) return {};
  if (h instanceof Headers) {
    return Object.fromEntries([...h.entries()].map(([k, v]) => [k.toLowerCase(), v]));
  }
  if (Array.isArray(h)) {
    return Object.fromEntries(h.map(([k, v]) => [k.toLowerCase(), v]));
  }
  return Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), String(v)]));
}

export function stubFetch(routes: Record<string, RouteHandler>): FetchLike {
  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const handler = routes[url];
    if (!handler) {
      return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } });
    }
    const route =
      typeof handler === 'function' ? handler({ url, headers: headerEntries(init) }) : handler;
    const status = route.status ?? 200;
    const body = status === 304 || status === 204 ? null : (route.body ?? '');
    return new Response(body, { status, headers: route.headers ?? {} });
  }) as FetchLike;
}
