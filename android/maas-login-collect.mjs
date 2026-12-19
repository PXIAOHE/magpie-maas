#!/usr/bin/env bun
// 从 Fta 内置浏览器（WebView）里取 DTMaaS 控制台会话，提交给 magpie-maas 的登录中转。
// 用法：
//   magpie-bun run maas-login-collect.mjs --dry    只打印，不提交
//   magpie-bun run maas-login-collect.mjs          提交到 pending.report
import { Database } from "bun:sqlite"
import fs from "node:fs"

const RUN = "/data/local/tmp/fta-magpie/run"
const PENDING = `${RUN}/maas-login-pending.json`
const WV = "/data/data/io.github.spfn.eta/app_webview/Default"
const dry = process.argv.includes("--dry")

if (!fs.existsSync(PENDING)) {
  console.error("没有 pending 登录：先在 Magpie 点「浏览器登录」")
  process.exit(1)
}
const pending = JSON.parse(fs.readFileSync(PENDING, "utf8"))
const state = pending.state
const report = pending.report || "http://127.0.0.1:17842/__maas_login/result"

// 1) 读 WebView Cookies（明文 value）
const tmp = `/data/local/tmp/maas-cookies-${Date.now()}.db`
fs.copyFileSync(`${WV}/Cookies`, tmp)
const db = new Database(tmp, { readonly: true })
let rows = []
try {
  rows = db.query("select host_key, name, value from cookies where host_key like '%antdigital%' and length(value) > 0").all()
} finally {
  db.close()
  try { fs.rmSync(tmp, { force: true }) } catch {}
}
const cookieMap = new Map()
for (const r of rows) cookieMap.set(r.name, r.value)
const cookie = [...cookieMap].map(([k, v]) => `${k}=${v}`).join("; ")

// 2) 从 localStorage leveldb 找 dtmaas_user_info 的 tenantId / email
function findUserInfo() {
  const dir = `${WV}/Local Storage/leveldb`
  let files = []
  try { files = fs.readdirSync(dir).filter((f) => /\.(log|ldb)$/.test(f)) } catch { return null }
  for (const f of files) {
    let buf
    try { buf = fs.readFileSync(`${dir}/${f}`) } catch { continue }
    for (const enc of ["utf8", "utf16le"]) {
      const s = buf.toString(enc)
      let i = s.indexOf("dtmaas_user_info")
      while (i >= 0) {
        const chunk = s.slice(i, i + 2000)
        const m = chunk.match(/\{[^{}]*"tenantId"[^{}]*\}/)
        if (m) {
          try { return JSON.parse(m[0]) } catch {}
        }
        const t = chunk.match(/tenantId\D{1,12}([A-Za-z0-9_-]{4,64})/)
        if (t) return { tenantId: t[1] }
        i = s.indexOf("dtmaas_user_info", i + 1)
      }
    }
  }
  return null
}

const info = findUserInfo() || {}
const tenantId = String(info.tenantId || info.userId || info.uid || info.id || "").trim()
const email = String(info.email || info.userEmail || info.mail || "").trim()

if (dry) {
  console.log(JSON.stringify({
    state,
    tenantId,
    email,
    cookieNames: [...cookieMap.keys()],
    cookieLen: cookie.length,
    report,
  }, null, 2))
  process.exit(0)
}

if (!tenantId || !cookie) {
  console.error(`缺字段：tenantId=${tenantId || "空"} cookie长度=${cookie.length}`)
  process.exit(2)
}

const payload = { state, tenantId, cookie, ...(email ? { email } : {}) }
const r = await fetch(report, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(payload),
})
const text = await r.text()
console.log(r.status, text)
if (!r.ok) process.exit(3)
