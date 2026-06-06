/** URL 规范化与同源判断（去重、链接改写、发现器共用）。 */

/**
 * 规范化为绝对 http(s) URL：去 hash、去 query、去尾部斜杠（根路径除外）。
 * 非法或非 http(s) 协议返回 null。
 */
export function normalizeUrl(raw: string, base?: string): string | null {
  try {
    const u = new URL(raw, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    u.search = '';
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.slice(0, -1);
    }
    return u.toString();
  } catch {
    return null;
  }
}

export function sameHost(a: string, b: string): boolean {
  try {
    return new URL(a).host === new URL(b).host;
  } catch {
    return false;
  }
}

/** 形如静态资源（图片/样式/脚本/字体/压缩包等）的路径，不视为文档页。 */
const ASSET_EXT_RE =
  /\.(png|jpe?g|gif|svg|webp|ico|css|js|mjs|cjs|json|xml|pdf|zip|tar|gz|tgz|mp[34]|webm|woff2?|ttf|eot|map)$/i;

export function looksLikeAssetUrl(url: string): boolean {
  try {
    return ASSET_EXT_RE.test(new URL(url).pathname);
  } catch {
    return false;
  }
}
