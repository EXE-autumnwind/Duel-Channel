# 争锋频道 · HTTP API

本服务的 HTTP 接口分三组：身份（BuildDreams SDK 登录）、玩家排行（战绩）、以及原有的页面 / 大厅 / 对战中继。
另有两块不面向玩家页面的东西：只给服务端之间用的 `/internal/` 接口（对局回报、代币调整），以及 `/status` 与 `/admin`
这两个管理视图（凭据相同，见第二节末）。

- 基址：同一个网关端口（默认 `:8600`）。本地接入 BuildDreams SDK 时页面必须走 **HTTPS**（允许的源为
  `https://localhost` 与 `https://localhost:8600`），因此网关在 `DUEL_TLS=1` 时以 HTTPS 提供服务，
  证书缺失时自动生成一份自签证书（`localhost` / `127.0.0.1`）。
- 所有接口返回 JSON（`Content-Type: application/json; charset=utf-8`），UTF-8，不返回 HTML 错误页。
- 成功响应用 **200 / 201 / 204**；分页列表统一用 `{ "data": [...], "meta": {...} }` 信封；
  单对象用 `{ "data": {...} }` 信封（`/api/auth/session` 除外，见下）。
- 失败响应统一为：

```json
{ "error": { "code": "invalid_query", "message": "invalid_query" } }
```

`code` 是稳定的机器码；`message` **不描述服务内部**——登录相关的接口一律把它写成与 `code` 相同的短串
（例如 `bad_gateway`），失败细节只进服务器日志。只有客户端自己的输入错误（如 `invalid_query`）才带一句可读的说明。

| HTTP | `code` | 含义 |
| --- | --- | --- |
| 400 | `invalid_request` / `invalid_query` | 请求体不是合法 JSON、字段缺失或越界 |
| 401 | `unauthenticated` | 需要登录 |
| 403 | `origin_not_allowed` | 来源不在 SDK 应用的域名白名单 |
| 404 | `not_found` | 资源不存在（未知路径、未知玩家 id） |
| 405 | `method_not_allowed` | 路径存在但方法不支持（响应带 `Allow` 头） |
| 409 | `state_mismatch` | OAuth `state` 与本次会话不匹配 |
| 413 | `invalid_request` | 请求体过大 |
| 429 | `rate_limited` | 过于频繁（响应带 `Retry-After`） |
| 500 | `internal_error` | 服务端内部错误（细节只在日志里） |
| 502 | `bad_gateway` | BuildDreams 授权服务拒绝或不可达（细节只在日志里） |
| 503 | `not_configured` | 服务端没有配置 appid / secret / client 凭据 |

---

## 一、身份：BuildDreams SDK 登录

SDK 的职责只有两件事：弹出登录框、回调一次性 `code`。`session_token` 与 `access_token` 都必须用
`appid + secret` 在后端换取（secret 永不下发浏览器）。本服务把这三步包成下面四个接口。

配置（环境变量，`server/auth.mjs` 读取）：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `BDAUTH_APP_ID` | 无（必填） | SDK 应用 appid，`app_…` |
| `BDAUTH_APP_SECRET` | 无（必填） | SDK 应用 secret，只用于 `/api/sdk/session`，**只放在服务端环境变量里**（源码里没有任何默认密钥） |
| `BDAUTH_CLIENT_ID` | 回落到 `BDAUTH_APP_ID` | **OAuth2 应用**的 client_id（`oauth_…`），`/api/oauth/token` 只认这一种；二者不同，见下 |
| `BDAUTH_CLIENT_SECRET` | 回落到 `BDAUTH_APP_SECRET` | OAuth2 应用的 secret |
| `BDAUTH_BASE` | `https://auth.builddreams.cn` | 授权服务地址 |
| `BDAUTH_REDIRECT_URI` | 无 | OAuth2 应用登记的「回调地址」，必须逐字节一致。不给时依次尝试 `<页面源>/`、`<页面源>/api/auth/bdauth/callback`、不带该字段 |
| `BDAUTH_ORIGIN` | 无 | 额外的允许页面源（局域网 IP、隧道域名、公网域名），同时用作请求没有 `Origin` 时的源 |
| `DUEL_SESSION_DAYS` | `7` | 本站会话 cookie 的有效期 |

> **两套凭据不要混**：SDK 应用（`app_…` + secret）只用于 `/api/sdk/session` 换 **session_token**；
> 一次性 `code` 换 **access_token** 走的是 `/api/oauth/token`，它认的是 SDK 应用**绑定的那个 OAuth2 应用**的
> `client_id`（`oauth_…`）与 secret。拿 `app_…` 去换会得到 `invalid_client`（`client_id 不存在或已停用`），
> 接口对外只回 `502 bad_gateway`，原因写在服务器日志里（`[auth] upstream invalid_client …`）。

### `GET /api/auth/session`

当前浏览器是否已登录。**始终 200**，未登录时 `authenticated` 为 `false`。

```json
{ "authenticated": true,
  "user": { "id": "1", "name": "Alice", "avatar": "https://auth.builddreams.cn/api/users/avatar-file/1_x.webp" } }
```

`Cache-Control: no-store`。

### `POST /api/auth/bdauth/session`

后端用 appid + secret 换 `session_token`（30 分钟、绑定 origin），并发一个 `state` cookie。

请求：`{ "state": "<前端随机串>" }`

响应 200：

```json
{ "session_token": "…", "app_id": "app_xxx", "expires_in": 1800, "scopes": ["openid","profile"] }
```

同时写 `Set-Cookie: duel_oauth_state=<state>; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=600`。

### `POST /api/auth/bdauth/callback`

前端拿到 `code` 后交给后端：后端校验 `state`（与 cookie 比对），用 `code` 换 `access_token`，
再取 `userinfo`，建立本站会话。

请求：`{ "code": "…", "state": "…" }`

响应 200：

```json
{ "user": { "id": "1", "name": "Alice", "avatar": "https://auth.builddreams.cn/api/users/avatar-file/1_x.webp" } }
```

同时写 `Set-Cookie: duel_sid=<不透明会话 id>; HttpOnly; SameSite=Lax; Path=/; Max-Age=<7d>[; Secure]`。

失败：`409 state_mismatch`、`400 invalid_request`（缺 code）、`502 upstream_error`（`invalid_grant` 等）。

### `POST /api/auth/logout`

清本站会话并过期 cookie。响应 `204`（无响应体）。幂等。

---

## 二、玩家排行（战绩）

战绩字段：`wins`（胜利场次）、`total`（总场次，参与并结算的对局数）、`tokens`（累计争锋大礼花，整数）、`name`（登录返回的显示名）。
胜利按**结算面板的名次**算：整桌第一（NPC 观众一起排）记一场胜场，礼物对决按礼物点数、竞猜对决按选对轮数。
每场对局结束时由对战实例回报最终名次，网关记账并持久化（`var/leaderboard.json`，可用 `DUEL_STATS_FILE` 覆盖）。

`tokens` 就是每场结算面板右下角那个「×N」的累计值。每局每个座位：

```
tokens = basicScores[clamp(played, 1, basicScores.length) - 1] + extraScore[mode] 中覆盖该座位名次那一行的 tokenNum
```

`played` 是该座位本局参与的轮数，名次取结算面板的名次（`rank`），数据来自 `data/duelcfg.json`，与页面
`web/src/flow.js` 的 `finishReward()` 是同一套算法、同一份配置，所以面板上显示的数字与记入玩家记录的数字一致。
群组房间的模式（`multiOperationRoom` / `multiStandRoom`）在 `extraScore` 里没有自己的行（和页面一样），只有基础部分。

### `GET /api/leaderboard`

查询参数：

| 参数 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `limit` | int | `20` | 1..100 |
| `offset` | int | `0` | ≥ 0 |
| `sort` | enum | `wins` | `wins`（胜场，同数按胜率、再按总场次）、`total`、`winRate`、`tokens`（累计礼花，同数按胜场、胜率、总场次）、`name` |

响应 200：

```json
{
  "data": [
    { "rank": 1, "userId": "1", "name": "Alice", "avatar": "https://…", "wins": 12, "total": 30, "tokens": 1580, "winRate": 0.4 }
  ],
  "meta": { "total": 128, "limit": 20, "offset": 0, "sort": "wins", "updatedAt": "2026-12-08T06:21:34.000Z" }
}
```

`rank` 是该玩家在**全量榜单**（当前 `sort`）中的名次，不随 `offset` 变化。排序默认仍是 `wins`：礼物对决里的
名次与「胜场」是两个维度，`tokens` 只是多一种看法。
`Cache-Control: public, max-age=5`。

### `GET /api/leaderboard/me`

需要登录（`duel_sid`）。返回自己的战绩与名次；没有对局记录时 `wins`/`total`/`tokens` 为 0，`rank` 为 `null`。

```json
{ "data": { "rank": 7, "userId": "1", "name": "Alice", "avatar": "https://…", "wins": 3, "total": 9, "tokens": 420, "winRate": 0.333 } }
```

未登录：`401 unauthenticated`。

### `GET /api/players/{id}`

单个玩家的战绩。`id` 为 BuildDreams 的 `sub`（用户唯一标识），长度 1..64，字符集 `[A-Za-z0-9_-]`。

```json
{ "data": { "userId": "1", "name": "Alice", "avatar": "https://…", "wins": 12, "total": 30, "tokens": 1580, "winRate": 0.4, "lastPlayedAt": "2026-12-08T05:00:00.000Z" } }
```

未知 id：`404 not_found`。

### 内部接口（仅本机）

`POST /internal/matches/result` —— 对战实例在对局结束时回报最终名次，仅接受回环地址。

```json
{ "matchId": "8611-42", "mode": "multiOperationMatch",
  "seats": [ { "uid": "1", "name": "Alice", "avatar": "https://…", "pts": 12345, "rank": 1, "tokens": 130, "left": false } ] }
```

响应 `204`。没有 `uid` 的座位（未登录的本地测试座位）不记账。`tokens` 是该座位本局应得的争锋大礼花（见上），
网关把它累加到玩家记录；没有这个字段（老实例、本机测试座位）或不是非负整数时按 0 计，对局本身照常记账。

### 内部接口：代币（争锋大礼花）

一组只在**服务端之间**调用的接口，与 `POST /internal/matches/result` 同一个 `/internal/` 前缀；它们不属于公开的
`/api/` 命名空间，`/status` 里也没有它们的令牌。调整的对象一律是 **`uid`**（BuildDreams 登录的 `sub`，与玩家记录的主键
同一个）：不接受昵称、座位 id 或对局 id。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/internal/players/{uid}/tokens` | 读一名玩家的礼花与战绩计数 |
| POST | `/internal/players/{uid}/tokens` | 增 / 减 / 设为 |

#### `GET /internal/players/{uid}/tokens`

```json
{ "data": { "userId": "1", "tokens": 1234, "wins": 0, "total": 0 } }
```

未知 `uid`：`404 not_found`——还没出现过的 uid 不会读出一个 0。

#### `POST /internal/players/{uid}/tokens`

请求体三选一（`delta` 与 `set` 只能给一个）：

```json
{ "delta": 100, "reason": "活动奖励" }
{ "set": 5000 }
{ "delta": -250 }
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `delta` | int | 增减量，负数即扣，绝对值 ≤ 1e9 |
| `set` | int | 直接设为这个值，`0 ≤ set ≤ 1e9` |
| `reason` | string | 可选，≤ 200 字符，写进服务器日志（控制字符会被去掉） |

响应 200：

```json
{ "data": { "userId": "1", "tokens": 4000, "delta": -100, "applied": -100 } }
```

`tokens` 不允许为负：扣到 0 以下按 0 记，`applied` 是**实际生效**的增减量（`delta` 时是请求的量，被截断时与 `delta` 不同；
`set` 时是这次改动的大小）。不存在的 `uid` 会被创建，只带 uid、调整后的值与时间，昵称 / 头像等下一次对局回报再补：
它因此在 [`GET /api/leaderboard`](#get-apileaderboard) 里的名字是占位符「玩家」，`wins` / `total` 为 0。

响应为 `Cache-Control: no-store`，失败沿用文件开头那个 `{ "error": { "code", "message" } }` 信封（这里的 `message` 与 `code` 相同）。

#### 鉴权与限额（三条同时成立才放行，缺一条都是 `404 not_found`）

1. **只接受本机回环**：与 `/internal/matches/result` 同一个判断，但用的是把 `X-Forwarded-For` 算进去的地址
   （`clientIp(req)`）——经反向代理后 `req.socket.remoteAddress` 是代理自己的（本机）地址，只有客户端的真实地址为
   空（即本机）才算通过。所以 `TRUST_PROXY=1` 时，从外网经代理进来的请求一定不通过。
2. **`Authorization: Bearer <DUEL_INTERNAL_TOKEN>`**：令牌用 `crypto.timingSafeEqual` 比较，长度不同直接判否。
   `DUEL_INTERNAL_TOKEN` 未配置时这组接口**整个不存在**：返回 `404 not_found`，不提示「未配置」，不给探测的机会。
3. **每 IP 每分钟 60 次**：超出返回 `429 rate_limited` 并带 `Retry-After`（秒）。被拒绝的调用（令牌不对、地址不对）
   不占额度（鉴权在计数之前）。

这些接口**不产生任何 CORS 头**，并明确忽略 `Origin`：浏览器发起的跨域请求（含预检）拿不到响应。
每次成功的调整在服务器日志里留一行，不带令牌：

```
[internal] tokens uid=1 delta=-100 → 4000（活动奖励）
```

| HTTP | `code` | 这里的意思 |
| --- | --- | --- |
| 400 | `invalid_request` | 没给 `delta` 也没给 `set`、两个都给了、不是整数、`reason` 超长或不是字符串 |
| 404 | `not_found` | 令牌未配置 / 令牌不对 / 不是本机；`uid` 不合法；读不到这名玩家 |
| 405 | `method_not_allowed` | 只有 `GET` 与 `POST`（响应带 `Allow: GET, POST`） |
| 429 | `rate_limited` | 一分钟超过 60 次（响应带 `Retry-After`） |

### 管理页 `GET /admin`

`/status` 的 HTML 版（`/admin` 与 `/admin/` 都行），由网关直出，不经过 `public/`、不需要构建，样式内联、没有外部资源。
凭据与 `/status` 相同：本机访问，或带 `DUEL_ADMIN_TOKEN`（`Authorization: Bearer <token>` 或 `?token=`）。
**不通过时返回 `404`**（不是 401），和 `/status` 一样不暴露它的存在。响应带 `Cache-Control: no-store`，页面里有
`<meta name="robots" content="noindex">`。

页面上：

- 顶部：版本 / 提交（若有）、运行时长、TLS、登录是否强制、实例数、大厅会话数、进行中的比赛、房间数、玩家数；
- **匹配队列**：每个模式的排队人数与名字；
- **房间**：房间码（只对本机显示，与 `/status` 一致）、模式、房主、成员、NPC 开关；
- **最近错误**：`/status` 里那份列表；
- **玩家排行**：前 20（按胜场），含 `tokens`；
- **错误报告**：条数 + 最近 10 份的编号 / 时间 / 发送者（读不到文件时只显示条数）；
- **代币调整表单**：uid / 增减 / 设为 / 原因，表单**直接 POST 到** `/internal/players/{uid}/tokens`，`Authorization`
  取自打开本页的 `?token=` 或表单里同名的字段（页面源码里没有任何令牌，也不写在注释里），成功 / 失败就地显示。
  `DUEL_INTERNAL_TOKEN` 未配置时这一块显示「内部接口未启用」。

从外部读来的字符串（玩家名、房间成员、错误消息、报告发送者）都经过 HTML 转义再拼进页面。

---

## 三、原有接口（页面 / 大厅 / 对战中继 / 反馈）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/` `/index.html` | 页面（`public/index.html`，压缩副本优先） |
| GET | `/pack/duel-pack.<hash>.json` `/models/*` `/fx/*` | 素材（内容命名，可长期缓存） |
| GET | `/healthz` | 存活探针 `{ ok, instances, page }` |
| GET | `/status` | 网关 / 实例 / 队列 / 房间状态 |
| POST | `/report` | 玩家错误报告（**`DUEL_AUTH` 开启时需要登录会话**，见下） |
| WS | `/lobby` | 大厅：匹配队列、群组房间（**需要登录会话**，见下） |
| WS | `/match` | 对战中继到实例（**需要登录会话**，见下） |

`/lobby` 与 `/match` 的握手在 `DUEL_AUTH=off` 之外都要求有效的 `duel_sid` 会话；没有会话时以
`HTTP/1.1 401` 拒绝升级（不进入大厅，也不向对战实例中继——连实例都不会拨号）。登录闸门之后才是 `/match`
原有的参数校验（`port` / `m` / `k` 座位 token）。会话已经在浏览器里失效的人自然进不去，这是有意的。
`/lobby` 的身份（`name` / `avatar`）以服务端会话为准，客户端 `hello` 里的同名字段被忽略。
`DUEL_AUTH=off` 时退化为原来的行为（昵称由客户端自报），供 `npm run bots` 与测试使用。

`/report` 用的是同一条规则：`DUEL_AUTH` 开启时没有有效会话就返回
`401 {"error":{"code":"unauthenticated","message":"unauthenticated"}}`（错误信封与上面一致），报告不落盘；
`DUEL_AUTH=off` 时不要求。报告写进 `logs/reports/`（一份一个 Markdown 文件，≤ 64 KB），**玩家名以会话为准**：
有会话时用会话里的显示名，客户端在报告里自报的 `name` 被忽略，因此每条反馈都对得上登录用户；没有会话
（`DUEL_AUTH=off`）时沿用客户端自报的名字。页面上的「发送给服务器主机」POST 到**同源**的 `/report`，由本网关
写盘：网关不向任何第三方地址转发报告（它只与本机的对战实例通信；`server/auth.mjs` 只联系配置的 BuildDreams
授权服务）。

---

## 四、管理接口（API Key）

给运营 / 脚本用的管理面：逐个玩家的**礼物点数**（`gifts`）与**争锋大礼花**（`tokens`）的读取、增加、扣除、设定，
以及整张排行榜的清除。全部在 `/api/admin/**` 下，用**密钥**而不是登录会话，返回格式与前两节一致
（列表 `{data, meta}`、单对象 `{data}`、失败 `{error:{code,message}}`）。

### 鉴权与防护

- 密钥取自环境变量 `DUEL_API_KEY`（`openssl rand -hex 32` 生成，**只放在服务器的 `.env`**）。两种带法：
  `Authorization: Bearer <key>` 或 `X-API-Key: <key>`。
- **不配置 `DUEL_API_KEY` 时整组接口不存在**：任何 `/api/admin/**` 路径都返回 `404 not_found`，与不存在的路径无法区分。
- 密钥比对用 `crypto.timingSafeEqual`（长度不同直接判否）；缺失或错误一律 `401 unauthenticated`。
- **任何响应都不带 CORS 头**：浏览器里的页面即便拿到了密钥也读不到结果（同源脚本与 `curl` 不受影响）。
- 限流：每个地址每分钟 `DUEL_API_PER_MIN`（默认 120）次，超出 `429 rate_limited` + `Retry-After`。
- 每次改动写一行日志（`management API: gifts uid=… delta=… → …`），**不含密钥**；`/status` 与 `/admin` 页面也不显示密钥。
- 所有金额都是整数，`0 ≤ 值 ≤ 1e9`；扣到 0 以下按 0 记，响应里的 `applied` 是实际生效的增减量。

### `GET /api/admin/ping`

```json
{ "data": { "ok": true, "version": "0.3.0", "players": 3 } }
```

### `GET /api/admin/players`

查询参数与公开排行相同：`limit`（1..200，默认 50）、`offset`、`sort`（`wins` / `total` / `winRate` / `tokens` / `name`）。

```json
{
  "data": [
    { "rank": 1, "userId": "1", "name": "Alice", "avatar": "https://…", "wins": 3, "total": 9, "gifts": 81234, "tokens": 640, "winRate": 0.333 }
  ],
  "meta": { "total": 1, "limit": 50, "offset": 0, "sort": "wins", "updatedAt": "2026-12-09T04:00:00.000Z" }
}
```

### `GET /api/admin/players/{uid}`

一个玩家的两项余额（`uid` 是 BuildDreams 的 `sub`，`[A-Za-z0-9_-]{1,64}`）。没有记录时 `404 not_found`。

```json
{ "data": { "userId": "1", "name": "Alice", "gifts": 81234, "tokens": 640, "wins": 3, "total": 9, "lastPlayedAt": "2026-12-09T03:00:00.000Z" } }
```

### `POST /api/admin/players/{uid}/gifts` · `POST /api/admin/players/{uid}/tokens`

请求体三选一：`{ "delta": 100 }`（增加；负数即扣除）、`{ "set": 5000 }`（设为该值）、可选的 `"reason": "活动补偿"`（≤120 字符，只进日志）。

```json
{ "data": { "userId": "1", "field": "tokens", "value": 740, "gifts": 81234, "tokens": 740, "applied": 100, "created": false } }
```

未出现过的 `uid` 由第一次调整创建（只有 `uid` 与金额；名字、头像由下一场对局回报补齐）。`delta` 与 `set` 同时给出、
给的不是整数、越界、请求体不是对象 → `400 invalid_request`。

### `DELETE /api/admin/players/{uid}`

删掉一个玩家的记录（他的对局 id 仍保留，重放旧对局不会把人复活）。`404` 表示本来就没有。

```json
{ "data": { "userId": "1" } }
```

### `DELETE /api/admin/leaderboard`

**清空整张玩家排行**（所有玩家记录与去重用的对局 id）。返回清掉了多少：

```json
{ "data": { "cleared": 12, "matches": 37 } }
```

删除是立即写盘的（`var/leaderboard.json` 原子替换），不可撤销——需要留档时先备份该文件。

### 与页面 / `/internal` 的分工

| 接口 | 面向 | 凭据 | 作用 |
| --- | --- | --- | --- |
| `/api/leaderboard` 等 | 页面（公开读） | 无 | 排行展示，含 `gifts` / `tokens` |
| `/api/admin/**` | 运营 / 脚本 | `DUEL_API_KEY` | 读写两项余额、清空排行（本节） |
| `/internal/**` | 本机进程与面板 | 回环 + `DUEL_INTERNAL_TOKEN` | 对局回报、`/admin` 页面的表单 |
