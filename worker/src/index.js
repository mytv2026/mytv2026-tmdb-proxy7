/**
 * TMDB Proxy — Cloudflare Worker
 *
 * 同时代理 TMDB 的 API 与图片：
 *   https://m2027.icu/movie/550          -> api.themoviedb.org/3/movie/550
 *   https://m2027.icu/3/movie/550        -> api.themoviedb.org/3/movie/550
 *   https://m2027.icu/t/p/w500/xxx.jpg   -> image.tmdb.org/t/p/w500/xxx.jpg
 *
 * 密钥：环境变量 TMDB_API_KEY（Worker 的 Secret，不要写进代码）
 */

const API_ORIGIN = 'https://api.themoviedb.org';
const IMAGE_ORIGIN = 'https://image.tmdb.org';
const UPSTREAM_TIMEOUT_MS = 8000;

const API_CACHE_SECONDS = 604800; // 7 天，和线上现有行为一致
const IMAGE_CACHE_SECONDS = 2592000; // 30 天

const BASE_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, HEAD, OPTIONS',
};

/** 密钥：线上 Worker 的 Secret 名是 TMDB_API_KEYS（可能是逗号分隔的多把），也兼容 TMDB_API_KEY */
function pickKey(env) {
  const raw = env.TMDB_API_KEY || env.TMDB_API_KEYS || '';
  const keys = String(raw).split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
  return keys.length ? keys[0] : '';
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...BASE_HEADERS,
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extra,
    },
  });
}

/**
 * 把外部请求路径规范成 TMDB 上游路径。
 * - 去掉 /api 前缀（兼容老的 /api/3/... 写法）
 * - 已经有 /3 或 /4 版本号的保持不变
 * - 其余 API 路径补上 /3
 * - /t/p/... 视为图片，原样保留
 */
export function normalizePath(rawPath) {
  let path = rawPath || '/';
  if (path === '/api' || path.startsWith('/api/')) path = path.slice(4) || '/';
  if (path.startsWith('/t/p/')) return { path, kind: 'image' };
  if (/^\/[34](\/|$)/.test(path)) return { path, kind: 'api' };
  return { path: `/3${path === '/' ? '' : path}`, kind: 'api' };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: BASE_HEADERS });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return json({ error: 'Method Not Allowed' }, 405);
    }

    if (url.pathname === '/' || url.pathname === '/health' || url.pathname === '/__health') {
      return json({
        ok: true,
        message: 'TMDB API Proxy Ready',
        time: new Date().toISOString(),
      });
    }

    const { path, kind } = normalizePath(url.pathname);
    const isImage = kind === 'image';

    const apiKey = pickKey(env);
    if (!isImage && !apiKey) {
      return json({ error: 'TMDB_API_KEY not set' }, 500);
    }

    let target;
    if (isImage) {
      target = new URL(path, IMAGE_ORIGIN);
    } else {
      target = new URL(path, API_ORIGIN);
      // 只透传业务参数，api_key 一律由服务端注入，避免客户端拿到密钥
      for (const [key, value] of url.searchParams) {
        if (key === 'api_key') continue;
        target.searchParams.set(key, value);
      }
      target.searchParams.set('api_key', apiKey);
    }

    const cacheKeyUrl = new URL(target.toString());
    cacheKeyUrl.searchParams.delete('api_key');
    const cacheKey = new Request(cacheKeyUrl.toString(), { method: 'GET' });
    const canCache = typeof caches !== 'undefined' && request.method === 'GET';

    if (canCache) {
      const hit = await caches.default.match(cacheKey);
      if (hit) return hit;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

    let upstream;
    try {
      upstream = await fetch(target.toString(), {
        method: 'GET',
        headers: {
          accept: request.headers.get('accept') || '*/*',
          'accept-language': request.headers.get('accept-language') || 'zh-CN,zh;q=0.9,en;q=0.8',
        },
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      const timeout = err && err.name === 'AbortError';
      return json({ error: timeout ? 'Timeout' : 'Proxy Failed' }, timeout ? 504 : 502);
    }
    clearTimeout(timer);

    const headers = new Headers(BASE_HEADERS);
    const contentType = upstream.headers.get('content-type');
    if (contentType) headers.set('content-type', contentType);

    if (isImage) {
      headers.set('cache-control', `public, max-age=${IMAGE_CACHE_SECONDS}, immutable`);
    } else {
      headers.set(
        'cache-control',
        `public, max-age=${API_CACHE_SECONDS}, stale-while-revalidate=86400`
      );
    }
    // TMDB 的错误也照原样返回，方便客户端/日志排查，但错误不缓存
    if (!upstream.ok) headers.set('cache-control', 'no-store');

    const response = new Response(request.method === 'HEAD' ? null : upstream.body, {
      status: upstream.status,
      headers,
    });

    if (canCache && upstream.ok && response.body) {
      const cacheable = new Response(response.clone().body, {
        status: upstream.status,
        headers,
      });
      const put = caches.default.put(cacheKey, cacheable);
      if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(put);
      else await put;
    }

    return response;
  },
};
