# Android / Fta magpie 适配（浏览器登录修复）

原版插件面向「云端 Magpie + 用户电脑的 Chrome」：登录页会调本机 37841 的桌面登录助手（起无痕 Chrome + CDP 读 cookie）。
Fta 的 magpie 跑在手机上时，点「浏览器登录」走不通，三处断点：

1. `publicLoginBase()` 默认 `http://127.0.0.1:3445` —— 3445 是 magpie 的 API 网关（只认 `/v1/*`），`/__maas_login/start` 返回 404
2. 真正的登录中转服务在 `127.0.0.1:17842`（插件自己 `startClientLoginServer()` 开的）
3. 登录页 JS 会 `fetch("http://127.0.0.1:37841/start")` 找「本机登录助手」，Android 上 37841 无监听 → `Failed to fetch`

## 改动（index.mjs）

| 位置 | 原版 | 修复后 |
|---|---|---|
| `publicLoginBase()` | `http://127.0.0.1:3445` | `http://127.0.0.1:17842` |
| `clientBrowserLoginAuthorize` 等待超时 | 300000ms (5 分钟) | 1800000ms (30 分钟) |
| `loginStartHtml()` 37841 返回 ok 后 | 显示「已打开专用无痕登录窗口…」 | `location.href = "https://maas.antdigital.com/console/token-plan"` 自动跳登录页 |
| 新增 `startClientLoginHelperServer()` | — | 插件宿主进程**内置 37841 助手** + 登录后自动从 Fta WebView 读 cookie/tenantId 提交 |

## 为什么「只装插件」就能用（不再卡 37841）

`clientBrowserLoginAuthorize()` 现在同时起两个本地服务：

- `127.0.0.1:17842` —— `/__maas_login/start`（页面）、`/__maas_login/result`（结果）
- `127.0.0.1:37841` —— `/start`：页面 fetch 它 → 返回 `{ok:true}` → 页面跳 `https://maas.antdigital.com/console/token-plan`

页面 POST `/start` 后，插件每 3 秒轮询本机 WebView 的登录态：

- Cookies：`/data/data/<pkg>/app_webview/Default/Cookies`（或 `files/app_webview/Default/Cookies`），value 明文
- Local Storage：同目录 `Local Storage/leveldb` 里的 `dtmaas_user_info`（tenantId / email）
- 拿到 cookie + tenantId → `POST http://127.0.0.1:17842/__maas_login/result` → 插件 callback 用 `credit/plan/overview` 验证后写 metadata

要求：magpie 插件宿主以 root 运行（Fta 自带 magpie 即是），能读其它应用私有目录。

## 备用文件（旧方案，已不需要）

- `android/maas-login-helper.mjs` — 独立 bun 进程版 37841 助手（terminal_daemon 跑）
- `android/maas-login-collect.mjs` — 手动收集脚本（`--dry` 只打印）

插件内置后不再需要单独启动这两个脚本。

## 实测（2026-12-19，Fta magpie on Android）

- 日志：`magpie-maas login helper listening on 127.0.0.1:37841` → `magpie-maas webview login submit: HTTP 200 {"ok":true}`
- 两条 API key 账号均显示 Credits 2,000 / 本月已消费 0 credits / 邀请奖励(被推荐人) 0% (0 / 2,000)
- 踩坑：先后两条 signin 快照提交，旧 cookie 会 403 `verifyUserSession failed`；用当前有效 cookie 重跑一次 signin 即可刷新
