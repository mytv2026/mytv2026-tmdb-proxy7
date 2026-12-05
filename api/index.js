/**
 * TMDB Proxy — Vercel Serverless Function (Node runtime)
 *
 * 路由（vercel.json 里配的是全站兜底，所以根路径直接可用）：
 *   https://<domain>/movie/550        -> api.themoviedb.org/3/movie/550
 *   https://<domain>/3/movie/550      -> api.themoviedb.org/3/movie/550
 *   https://<domain>/t/p/w500/x.jpg   -> image.tmdb.org/t/p/w500/x.jpg
 *
 * 环境变量：TMDB_API_KEY
 */

const API_ORIGIN = 'https://api.themoviedb.org';
const IMAGE_ORIGIN = 'https://image.tmdb.org';
const TIMEOUT_MS = 9000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

function normalizePath(rawPath) {
  let path = rawPath || '/';
  if (path === '/api' || path.startsWith('/api/')) path = path.slice(4) || '/';
  if (path.startsWith('/t/p/')) return { path, kind: 'image' };
  if (/^\/[34](\/|$)/.test(path)) return { path, kind: 'api' };
  return { path: `/3${path === '/' ? '' : path}`, kind: 'api' };
}

module.exports = async function handler(req, res) {
  for (const [k, v] of Object.entries(CORS)) res.setHeader(k, v);

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const protocol = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const url = new URL(req.url, `${protocol}://${host}`);

  if (url.pathname === '/' || url.pathname === '/health' || url.pathname === '/__health') {
    return res.status(200).json({
      ok: true,
      message: 'TMDB API Proxy Ready',
      time: new Date().toISOString(),
    });
  }

  const { path, kind } = normalizePath(url.pathname);
  const isImage = kind === 'image';

  if (!isImage && !process.env.TMDB_API_KEY) {
    return res.status(500).json({ error: 'TMDB_API_KEY not set' });
  }

  let target;
  if (isImage) {
    target = new URL(path, IMAGE_ORIGIN);
  } else {
    target = new URL(path, API_ORIGIN);
    for (const [key, value] of url.searchParams) {
      if (key === 'api_key') continue;
      target.searchParams.set(key, value);
    }
    target.searchParams.set('api_key', process.env.TMDB_API_KEY);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const upstream = await fetch(target, {
      method: 'GET',
      headers: {
        accept: req.headers.accept || '*/*',
        'accept-language': req.headers['accept-language'] || 'zh-CN,zh;q=0.9,en;q=0.8',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    const buf = Buffer.from(await upstream.arrayBuffer());

    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
    res.setHeader('Content-Length', buf.length);
    res.setHeader(
      'Cache-Control',
      upstream.ok
        ? isImage
          ? 'public, max-age=2592000, immutable'
          : 'public, max-age=604800, stale-while-revalidate=86400'
        : 'no-store'
    );
    // 让 Vercel 边缘也缓存，降低函数调用量
    if (upstream.ok) res.setHeader('Vercel-CDN-Cache-Control', isImage ? 'max-age=2592000' : 'max-age=86400');

    res.status(upstream.status);
    return req.method === 'HEAD' ? res.end() : res.end(buf);
  } catch (error) {
    clearTimeout(timer);
    const timeout = error && error.name === 'AbortError';
    return res.status(timeout ? 504 : 502).json({
      error: timeout ? 'Timeout' : 'Proxy Failed',
      message: error.message,
    });
  }
};
