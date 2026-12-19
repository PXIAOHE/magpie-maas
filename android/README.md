# Android / Fta magpie 适配（浏览器登录修复）

原版插件面向「云端 Magpie + 用户电脑的 Chrome」：登录页会调本机 37841 的桌面登录助手（起无痕 Chrome + CDP 读 cookie）。
Fta 的 magpie 跑在手机上时，点「浏览器登录」走不通，三处断点：

1. `publicLoginBase()` 默认 `http://127.0.0.1:3445` —— 3445 是 magpie 的 API 网关（只认 `/v1/*`），`/__maas_login/start` 返回 404
2. 真正的登录中转服务在 `127.0.0.1:17842`（插件自己 `startClientLoginServer()` 开的）
3. 登录页 JS 会 `fetch("http://127.0.0.1:37841/start")` 找「本机登录助手」，Android 上 37841 无监听

## 改动（index.mjs）

| 位置 | 原版 | 修复后 |
|---|---|---|
| `publicLoginBase()` | `http://127.0.0.1:3445` | `http://127.0.0.1:17842` |
| `clientBrowserLoginAuthorize` 等待超时 | 300000ms (5 分钟) | 1800000ms (30 分钟) |
| `loginStartHtml()` 37841 返回 ok 后 | 显示「已打开专用无痕登录窗口…」 | `location.href = "https://maas.antdigital.com/console/token-plan"` 自动跳登录页 |

## android/maas-login-helper.mjs（37841 助手 v2）

- 监听 `127.0.0.1:37841`
- `POST /start {state, report}` → 写 pending（`/data/local/tmp/fta-magpie/run/maas-login-pending.json`）
- 每 3 秒扫 Fta 内置浏览器（WebView）：
  - Cookies：`/data/data/io.github.spfn.eta/app_webview/Default/Cookies`（value 明文）
  - Local Storage：`/data/data/io.github.spfn.eta/app_webview/Default/Local Storage/leveldb` 里的 `dtmaas_user_info`（tenantId）
- 拿到 cookie + tenantId 后自动 `POST http://127.0.0.1:17842/__maas_login/result`，插件 callback 校验后写入 metadata

## android/maas-login-collect.mjs

手动版收集脚本：`--dry` 只打印；不带参数直接提交。

## 用法（Fta magpie）

1. 用复制出来的 bun 跑助手（别用 magpie-bun：`magpie-toggle stop` 的 `plugin_pids()` 按 exe 路径会误杀）：

   ```sh
   /data/local/tmp/maas-login-helper/bun run /data/local/tmp/maas-login-helper/maas-login-helper.mjs
   ```

2. Magpie → 蚂蚁数科 DTMaaS →「浏览器登录（在当前电脑的浏览器打开）」，填 DTMaaS API Key
3. 页面自动跳 `https://maas.antdigital.com/console/token-plan` →「数字科技统一登录」（账号密码 / 短信 / 支付宝）
4. 登录成功后 3 秒内助手自动提交，账号显示 Credits

## 实测（2026-12-19，Fta magpie on Android）

- 两条 API key 账号均显示 Credits 2,000 / 本月已消费 0 credits / 邀请奖励(被推荐人) 0% (0 / 2,000)
- 中间踩坑：先后两条 signin 快照提交，旧 cookie 会 403 `verifyUserSession failed`；用当前有效 cookie 重跑一次 signin 即可刷新
