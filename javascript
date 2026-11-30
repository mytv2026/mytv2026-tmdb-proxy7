export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).send('Method Not Allowed');
  if (!process.env.TMDB_API_KEY) return res.status(500).json({ error: 'TMDB_API_KEY not set' });

  const protocol = req.headers['x-forwarded-proto'] || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const fullUrl = new URL(req.url, `${protocol}://${host}`);
  
  let path = fullUrl.pathname;
  if (path.startsWith('/api')) path = path.substring(4);
  if (!path || path === '/' || path === '/index.js') return res.status(200).send('TMDB Proxy is running.');

  const isImage = path.startsWith('/t/p/');
  const targetHost = isImage ? 'https://image.tmdb.org' : 'https://api.themoviedb.org';
  const targetUrl = new URL(path, targetHost);
  
  fullUrl.searchParams.forEach((value, key) => targetUrl.searchParams.set(key, value));
  if (!isImage) targetUrl.searchParams.set('api_key', process.env.TMDB_API_KEY);

  const headers = new Headers();
  ['accept', 'accept-language', 'user-agent'].forEach(h => {
    if (req.headers[h]) headers.set(h, req.headers[h]);
  });

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(targetUrl.toString(), { method: 'GET', headers, signal: controller.signal });
    clearTimeout(timeoutId);

    const resHeaders = {};
    response.headers.forEach((value, key) => {
      if (!['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(key.toLowerCase())) {
        resHeaders[key] = value;
      }
    });

    if (isImage) {
      resHeaders['Cache-Control'] = 'public, max-age=86400, s-maxage=2592000, stale-while-revalidate=86400';
    } else {
      resHeaders['Cache-Control'] = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=43200';
    }

    res.writeHead(response.status, resHeaders);
    const arrayBuffer = await response.arrayBuffer();
    res.end(Buffer.from(arrayBuffer));
  } catch (error) {
    clearTimeout(timeoutId);
    if (error.name === 'AbortError') return res.status(504).json({ error: 'Timeout' });
    res.status(500).json({ error: 'Proxy Failed', message: error.message });
  }
}
