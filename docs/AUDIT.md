# 改造审计与交付说明

本次改造的目标（来自需求原文）与落实位置逐条对照如下。所有改动都在本仓库内，未推送远端。

## 1. 需求对照

| 需求 | 落实位置 | 验证方式 |
| --- | --- | --- |
| 去掉「观众昵称」输入窗口 | `web/index.src.html`：删除 `#nickrow` / `#nick` 与对应 CSS；`web/src/flow.js` 的 `boot()` 删除昵称读取、保存、回车进入、自动聚焦 | 浏览器断言：`#nick`、`#nickrow` 均不存在 |
| 去掉右下角设置里的头像设置 | `web/index.src.html`：删除 `#avNow` / `#avGrid` / `#avUpload` / `#avFile` 与头像网格 CSS；`flow.js` 删除 `myAvatar`、`shrinkPicture()` 与网格渲染、上传处理 | 浏览器断言：四个控件均不存在；设置面板只剩只读「账号」分区 |
| 点击进入频道前必须登录，接入登录 SDK | `web/src/auth.js`（`AUTH.login()` 走 `https://auth.builddreams.cn/sdk/bdauth-sdk.js`）；`flow.js` 的 `waitStart()` 闸门；服务端 `server/auth.mjs` 四个接口；网关 `/lobby` 无会话直接 `401` | 浏览器：未登录时按钮为「登录后进入频道」，点击后 SDK 登录框真的打开（`embed/login.php?origin=https%3A%2F%2Flocalhost%3A8600`）；`wss` 大厅握手实测返回 `401` |
| 头像和 name 都用登录 SDK 返回的 | 服务端把 code 换成 token、取 `userinfo` 的 `sub` / `nickname` / `picture`，随会话下发；`flow.js` 的 `newPlayers()`、`paintAuth()`、`paintAccount()` 一律取 `AUTH.user`；服务端 `/lobby` 的 `hello` 忽略客户端自报的名字与头像 | 浏览器（桩会话）断言身份条与设置面板显示会话里的名字；单测覆盖 `hello` 不采信客户端字段 |
| 去掉「频道服务器」的显示 | 删除开始页 `#startMode` 及其 CSS；`flow.js` / `loader.js` 对它的赋值一并删除；另外三处「频道服务器」措辞改为「服务器」，页面里不再出现该字样 | 浏览器断言：`#startMode` 不存在，页面源码不含「频道服务器」 |
| 新增读取玩家排行的 API（胜利场次、总场次、name），遵循 REST 规范与返回规则 | `server/stats.mjs` + `server/gateway.mjs`：`GET /api/leaderboard`（`limit` / `offset` / `sort`）、`GET /api/leaderboard/me`、`GET /api/players/{id}`、内部 `POST /internal/matches/result`；契约写在 `docs/API.md` | 单测 `test/leaderboard.test.mjs`；手工：回环 POST 两场后 `/api/leaderboard` 返回 `data` + `meta`，`/api/players/7` 命中，未知 id `404`，未登录 `/me` `401` |
| 排行的 name 与头像来自登录 | 座位带 `uid` → 实例结算回报 → 网关按 `matchId` 去重记账（`var/leaderboard.json`） | 单测 + 手工：回报后立刻可查 |

## 2. 改动清单

新增：

- `web/src/auth.js` —— 页面的账号层：`AUTH.ready / user / login() / logout() / leaderboard()`，动态加载 SDK、生成并回传 `state`、只接受 https 头像 URL。
- `server/auth.mjs` —— BuildDreams 登录的服务端：`/api/auth/session`、`/api/auth/bdauth/session`、`/api/auth/bdauth/callback`、`/api/auth/logout`；Basic 换 `session_token`、表单换 `access_token`、Bearer 取 `userinfo`；`duel_oauth_state` 双提交校验；不透明 `sid` + HttpOnly cookie；Origin 白名单；按 IP 限流。
- `server/stats.mjs` —— 战绩账本：`wins` / `total` / `name` / `avatar` / `lastPlayedAt`，按 `matchId` 去重，去抖写盘（临时文件 + rename）。
- `server/tls.mjs` —— 自签证书：纯 Node 手写 DER/X.509（RSA-2048、SAN 为 `localhost` + `127.0.0.1`），缓存 `.cache/tls/`，可用 `DUEL_TLS_CERT` / `DUEL_TLS_KEY` 替换。
- `test/auth.test.mjs`、`test/leaderboard.test.mjs`、`test/tls.test.mjs` —— 登录链、退让链、排行、HTTPS/wss 的用例。
- `docs/API.md` —— 身份、排行、内部回报三组接口的契约（含错误码表与信封规则）。

修改：

- `server/gateway.mjs` —— HTTPS、`/api/*` 与 `/internal/*` 路由、`/lobby` 登录闸门、`hello` 以会话为准、`createMatch` 传 `uid`、`/status` 增加 `tls` / `auth` / `players`。
- `server/game.mjs` —— 座位带 `uid`，`ranks()` / `standings()`（礼物按点数、竞猜按 `standRanks`，NPC 同桌排序）。
- `server/instance.mjs` —— 对局结束后 `POST /internal/matches/result` 回报（https 自签不校验，http 回退）。
- `server/launch.mjs` —— `--tls`、注入 `DUEL_GATEWAY_URL`、读取同级 `.env`。
- `server/bots.mjs` —— 大厅被 `401` 拒绝时给出中文原因。
- `tools/host.mjs` —— 一键开服默认 HTTPS 并打开 `https://localhost:8600/`，`--http` 回落。
- `web/index.src.html`、`web/src/flow.js`、`web/src/net.js`、`web/src/loader.js` —— 界面与流程改造（见上表）。
- `tools/build-page.mjs` —— 新增 `/*AUTH*/` 模板键。
- `test/*.test.mjs`（4 个既有文件）—— 启动网关时加 `DUEL_AUTH: 'off'`（这些用例测的是大厅逻辑本身）。
- `package.json`（`start` 走 HTTPS，新增 `start:http`）、`README.md`、`CHANGELOG.md`、`docs/DEPLOY.md`、`.gitignore`（`var/`）。

规模：28 个文件，+2083 / −176 行。

## 3. 验证记录

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 单元 / 集成测试 | `npm test` | 70 个用例，70 pass / 0 fail / 0 skipped（约 44–60 s） |
| 静态检查 | `npx eslint .` | 0 error / 0 warning，退出码 0 |
| 仓库自检 | `node tools/check.mjs` | `ok: template, 7186 lines of page code, 113 fighters, 150 rounds, 305 tracked files` |
| 页面构建 | `node tools/build-page.mjs` | `public/index.html` 1.6 MB（brotli 0.4 MB）+ pack 16.0 MB；`duel-flow.html` 46.8 MB |
| 浏览器（真实网关 + HTTPS + 真 SDK） | 见下 | 29 项断言全过，页面无 JS 报错 |

浏览器验证在 `https://localhost:8600`（自签证书）上跑：开始页无昵称框 / 无头像设置 / 无服务器地址；未登录时按钮为「登录后进入频道」；点「玩家排行」打开面板并从服务器读到 `[["1","博士乙","1","2","50.0%"],["2","博士甲","1","2","50.0%"]]`，且不会误触进入频道；点「进入频道」后 BuildDreams 登录框真实弹出（iframe 指向 `auth.builddreams.cn/embed/login.php?...origin=https%3A%2F%2Flocalhost%3A8600`）；用桩会话打开时身份条与设置面板显示会话里的名字、出现「切换账号 / 退出登录」。

接口手工验证（`curl` 等价）：`/api/auth/session` → `{"authenticated":false}`；`/api/leaderboard` → `data` + `meta`（含全局 `rank`）；`/api/leaderboard/me` 未登录 → `401`；`/api/players/nobody` → `404`；`/internal/matches/result` 非法体 → `400 invalid_request`；`wss://…/lobby` 无 cookie → HTTP `401`。

## 4. 部署前必须确认的三件事

1. **OAuth2 应用的回调地址**：`/api/oauth/token` 要求 `redirect_uri` 与登记值逐字节一致。我们只有 SDK 应用的 appid/secret，不知道它绑定的 OAuth2 应用登记的回调地址，因此实现为「`BDAUTH_REDIRECT_URI` → `<源>/` → `<源>/api/auth/bdauth/callback` → 不带该字段」四级退让。**真实账号登录到最后一步若报「换取 token 失败」**，把登记的回调地址填进 `BDAUTH_REDIRECT_URI` 重启即可（错误信息里已写明）。
2. **页面源白名单**：SDK 只允许 `https://localhost` 与 `https://localhost:8600` 嵌入登录框。换端口、换域名、局域网 IP 都要先在 BuildDreams 后台加上完整源，并用 `BDAUTH_ORIGIN` 同步给网关，否则登录框显示「域名未授权」、接口 `403 origin_not_allowed`。
3. **App Secret**：默认值写在 `server/auth.mjs` 里（与需求给的密钥一致）便于开箱即用；正式部署请用 `BDAUTH_APP_SECRET` 环境变量覆盖，`.env` 已被 gitignore，`launch.mjs` 会自动读取。

## 5. 已知取舍与风险

- **会话在内存里**：网关重启后所有人重新登录（页面会自己重连大厅）。要做持久会话得另加存储，本次没有引入数据库。
- **胜利的定义**：按结算面板名次取第 1（NPC 一起排）。礼物对决里真人要在 8 席（1 真人 + 7 NPC）中夺冠才算，因此 `wins` 增长偏慢；如果要按「真人之间排名」计算，需要修改 `docs/API.md` 的规则与 `game.mjs` 的 `ranks()`。
- **中途离开的座位**：仍计入 `total`（确实参与了结算），但因为名次不是第 1，不会算胜场。
- **单文件版（`public/duel-flow.html`）**：不连服务器，仍然不需要登录，`AUTH.on === false`，名字退回「博士」。
- **`DUEL_AUTH=off`**：只关掉服务端闸门，页面仍会要求登录，仅供 `npm run bots` 与测试使用，不要用于给人玩的服务器。
- **Docker 镜像**：仍以 HTTP 提供页面（便于反向代理与健康检查）。本地要在容器里登录，加 `-e DUEL_TLS=1`；公网请在反向代理上终止 TLS 并登记域名。
- **自签证书**：只含 `localhost` / `127.0.0.1`，换端口或删 `.cache/tls/` 会让浏览器再问一次；导入 `localhost.crt` 到「受信任的根证书颁发机构（当前用户）」可免提示。
- **未端到端验证的部分**：真实 BuildDreams 账号的登录（没有可用账号），因此 `/api/oauth/token` 与 `userinfo` 的形状按官方文档实现并由本地假授权服务覆盖；登录框弹出、`origin` 校验、`session_token` 换取这三段是实测通过的。
