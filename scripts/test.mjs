import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { normalizePath } from '../worker/src/index.js';

test('normalizePath: 补版本号', () => {
  assert.deepEqual(normalizePath('/movie/550'), { path: '/3/movie/550', kind: 'api' });
  assert.deepEqual(normalizePath('/configuration'), { path: '/3/configuration', kind: 'api' });
  assert.deepEqual(normalizePath('/search/movie'), { path: '/3/search/movie', kind: 'api' });
});

test('normalizePath: 已带版本号不重复补', () => {
  assert.deepEqual(normalizePath('/3/movie/550'), { path: '/3/movie/550', kind: 'api' });
  assert.deepEqual(normalizePath('/4/list/1'), { path: '/4/list/1', kind: 'api' });
});

test('normalizePath: /api 前缀兼容', () => {
  assert.deepEqual(normalizePath('/api/3/movie/550'), { path: '/3/movie/550', kind: 'api' });
  assert.deepEqual(normalizePath('/api/movie/550'), { path: '/3/movie/550', kind: 'api' });
});

test('normalizePath: 图片路径原样保留', () => {
  assert.deepEqual(normalizePath('/t/p/w500/a.jpg'), { path: '/t/p/w500/a.jpg', kind: 'image' });
});

function stubFetch(handler) {
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => handler(String(input));
  return () => {
    globalThis.fetch = original;
  };
}

test('图片请求转发到 image.tmdb.org 并带长缓存', async () => {
  let seen = '';
  const restore = stubFetch((u) => {
    seen = u;
    return new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { 'content-type': 'image/jpeg' },
    });
  });
  try {
    const res = await worker.fetch(new Request('https://img27.icu/t/p/w500/a.jpg'), {});
    assert.equal(seen, 'https://image.tmdb.org/t/p/w500/a.jpg');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/jpeg');
    assert.match(res.headers.get('cache-control'), /immutable/);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
  } finally {
    restore();
  }
});

test('API 请求补版本号并注入 api_key，客户端参数保留', async () => {
  let seen = '';
  const restore = stubFetch((u) => {
    seen = u;
    return new Response('{"id":550}', {
      status: 200,
      headers: { 'content-type': 'application/json;charset=utf-8' },
    });
  });
  try {
    const res = await worker.fetch(
      new Request('https://m2027.icu/search/movie?query=fight&language=zh-CN&api_key=leak'),
      { TMDB_API_KEY: 'secret' }
    );
    const url = new URL(seen);
    assert.equal(url.host, 'api.themoviedb.org');
    assert.equal(url.pathname, '/3/search/movie');
    assert.equal(url.searchParams.get('query'), 'fight');
    assert.equal(url.searchParams.get('language'), 'zh-CN');
    assert.equal(url.searchParams.get('api_key'), 'secret');
    assert.equal(res.headers.get('cache-control'), 'public, max-age=604800, stale-while-revalidate=86400');
  } finally {
    restore();
  }
});

test('缺失密钥返回 500', async () => {
  const res = await worker.fetch(new Request('https://m2027.icu/movie/550'), {});
  assert.equal(res.status, 500);
});

test('OPTIONS 预检 204', async () => {
  const res = await worker.fetch(
    new Request('https://m2027.icu/movie/550', { method: 'OPTIONS' }),
    {}
  );
  assert.equal(res.status, 204);
});

test('POST 拒绝 405', async () => {
  const res = await worker.fetch(
    new Request('https://m2027.icu/movie/550', { method: 'POST' }),
    {}
  );
  assert.equal(res.status, 405);
});

test('健康检查返回 ok', async () => {
  const res = await worker.fetch(new Request('https://m2027.icu/'), {});
  const body = await res.json();
  assert.equal(body.ok, true);
});
