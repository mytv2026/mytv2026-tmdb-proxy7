# TMDB Proxy

一个把 TMDB 的 **API** 和 **海报图片** 合在一起代理的小服务，主要给电视盒子/影视类客户端做刮削用。

- API 代理：`m2027.icu`
- 图片代理：`img27.icu`

同一份逻辑，两种部署方式都支持：**Cloudflare Workers**（在用）和 **Vercel**（备用）。

## 接口怎么用

把客户端的 TMDB 地址配置成 `https://m2027.icu`，路径按 TMDB 原生写法写就行，`/3` 可写可不写：

| 你要的 | 请求这个地址 |
| --- | --- |
| 电影详情 | `https://m2027.icu/movie/550` |
| 电影详情（带版本号） | `https://m2027.icu/3/movie/550` |
| 搜索电影 | `https://m2027.icu/search/movie?query=fight&language=zh-CN` |
| 剧集详情 | `https://m2027.icu/tv/1399` |
| 配置信息 | `https://m2027.icu/configuration` |
| 海报图片 | `https://img27.icu/t/p/w500/<file_path>.jpg` |
| 健康检查 | `https://m2027.icu/` |

说明：

- `api_key` 由服务端注入，客户端**不需要也不能**自己传；传了会被忽略，不会外泄密钥。
- 其余参数（`language`、`query`、`page` 等）原样透传。
- API 响应缓存 7 天，图片缓存 30 天，命中 Cloudflare 边缘缓存时不消耗上游配额。
- 已处理 CORS，浏览器直连也可以。

## 部署

### 方式一：Cloudflare Workers（当前线上方式）

```bash
npm install
npx wrangler login                 # 或设置 CLOUDFLARE_API_TOKEN
npx wrangler secret put TMDB_API_KEY   # 粘贴 TMDB 的 v3 API Key
npm run deploy:worker
```

`wrangler.toml` 里已经绑好 `m2027.icu/*` 和 `img27.icu/*` 两条路由，一个 Worker 同时服务 API 和图片。
如果只想先跑测试环境，用 `npm run dev:worker` 起本地服务。

### 方式二：Vercel

1. 在 Vercel 导入本仓库，框架选 **Other**，不需要 build 命令。
2. 环境变量里加 `TMDB_API_KEY`。
3. Deploy。`vercel.json` 配的是全站兜底到 `api/index.js`，根路径直接可用。

`/api/` 前缀的老写法也继续兼容，不会把已经配好的客户端弄坏。

## 本地检查

```bash
npm test          # 单元测试：路由规范化、图片转发、密钥注入、CORS、方法限制
npm run health    # 线上探测两个域名，任何一项失败返回码为 1
```

## 自动维护

| 工作流 | 触发 | 干什么 |
| --- | --- | --- |
| `ci.yml` | push / PR | 语法检查 + 单元测试，顺手探一次线上 |
| `deploy-worker.yml` | 改到 `worker/` 或 `wrangler.toml` | 自动部署到 Cloudflare，部署完再跑健康检查 |
| `uptime.yml` | 每 30 分钟 | 探测两个域名，挂了直接在 Actions 里留红 |

自动部署需要在仓库 Secrets 里配两个值：

- `CLOUDFLARE_API_TOKEN`：Cloudflare 后台 → My Profile → API Tokens → 创建，模板选 **Edit Cloudflare Workers**。
- `CLOUDFLARE_ACCOUNT_ID`：Cloudflare 后台右侧栏的 Account ID，或 `npx wrangler whoami` 里能看到。

## 目录

```
api/index.js            Vercel 函数版本
vercel.json             Vercel 路由（全站兜底 + /api 兼容）
worker/src/index.js     Cloudflare Worker 版本（线上跑的就是这个）
wrangler.toml           Worker 名称、路由、入口
scripts/test.mjs        单元测试
scripts/health-check.mjs 线上健康检查
.github/workflows/      CI、自动部署、定时探活
```

## 注意

- 不要在代码里硬编码 TMDB Key，只用环境变量/Secret。
- 换域名或换 Worker 名字时，记得同步改 `wrangler.toml` 里的 `routes` 和 `scripts/health-check.mjs` 里的探测地址。
