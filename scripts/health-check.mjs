/**
 * 线上健康检查：node scripts/health-check.mjs
 * 任何一项失败时退出码为 1，方便接到 GitHub Actions 或 Uptime 监控上。
 */

const TARGETS = [
  { name: 'api-health', url: 'https://m2027.icu/', expect: (r) => r.status === 200 },
  { name: 'api-movie', url: 'https://m2027.icu/movie/550', expect: (r) => r.status === 200 },
  { name: 'api-movie-v3', url: 'https://m2027.icu/3/movie/550', expect: (r) => r.status === 200 },
  {
    name: 'api-search',
    url: 'https://m2027.icu/search/movie?query=fight',
    expect: (r) => r.status === 200,
  },
  { name: 'img-home', url: 'https://img27.icu/', expect: (r) => r.status === 200 },
  {
    name: 'img-poster',
    url: 'https://img27.icu/t/p/w500/c6OLXfKAk5BKeR6broC8pYiCquX.jpg',
    expect: (r) => r.status === 200 && (r.headers.get('content-type') || '').startsWith('image/'),
  },
];

const TIMEOUT_MS = 12000;
// 网络抖动（连接被重置、偶发 5xx）不该直接报警，失败后再试一次
const RETRY_DELAY_MS = 1500;
const MAX_ATTEMPTS = 2;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function attemptOnce({ name, url, expect }) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    const ms = Date.now() - started;
    const ok = expect(res);
    const type = res.headers.get('content-type') || '-';
    return { name, url, ok, status: res.status, ms, type };
  } catch (err) {
    return {
      name,
      url,
      ok: false,
      status: 0,
      ms: Date.now() - started,
      type: err.name === 'AbortError' ? 'timeout' : err.message,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function checkOne(target) {
  let result;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    result = await attemptOnce(target);
    result.attempts = attempt;
    if (result.ok) return result;
    if (attempt < MAX_ATTEMPTS) await sleep(RETRY_DELAY_MS);
  }
  return result;
}

const results = await Promise.all(TARGETS.map(checkOne));

const pad = (s, n) => String(s).padEnd(n);
for (const r of results) {
  const flag = r.ok ? 'OK  ' : 'FAIL';
  const note = r.attempts > 1 ? ` (第 ${r.attempts} 次成功)` : '';
  console.log(
    `${flag} ${pad(r.name, 14)} ${pad(r.status, 4)} ${pad(r.ms + 'ms', 8)} ${pad(r.type, 30)} ${r.url}${note}`
  );
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 正常`);
if (failed.length) {
  console.error('失败项：' + failed.map((r) => r.name).join(', '));
  process.exit(1);
}
