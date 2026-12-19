#!/usr/bin/env bun
// magpie-maas Android 登录助手 v2（127.0.0.1:37841）
// 1) POST /start {state, report} → 写 pending
// 2) 每 3 秒看 Fta 内置浏览器(WebView) 有没有登录 maas.antdigital.com：
//    有 cookie + localStorage dtmaas_user_info(tenantId) → 自动 POST /__maas_login/result
import http from "node:http"
import fs from "node:fs"
import { Database } from "bun:sqlite"

const PORT = Number(process.env.MAGPIE_MAAS_HELPER_PORT || 37841)
const RUN = "/data/local/tmp/fta-magpie/run"
const PENDING = `${RUN}/maas-login-pending.json`
const DONE = `${RUN}/maas-login-done.json`
const WV = "/data/data/io.github.spfn.eta/app_webview/Default"

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Cache-Control": "no-store",
  }
}
function json(res, code, obj, origin) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(origin) })
  res.end(JSON.stringify(obj))
}

function readAntCookies() {
  const map = new Map()
  const tmp = `/data/local/tmp/.maas-cookies-${process.pid}.db`
  try {
    fs.copyFileSync(`${WV}/Cookies`, tmp)
    const db = new Database(tmp, { readonly: true })
    try {
      const rows = db.query("select host_key, name, value from cookies where host_key like '%antdigital%' and length(value) > 0").all()
      for (const r of rows) map.set(r.name, r.value)
    } finally { db.close() }
  } catch {} finally { try { fs.rmSync(tmp, { force: true }) } catch {} }
  return map
}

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
        if (m) { try { return JSON.parse(m[0]) } catch {} }
        const t = chunk.match(/tenantId\D{1,12}([A-Za-z0-9_-]{4,64})/)
        if (t) return { tenantId: t[1] }
        i = s.indexOf("dtmaas_user_info", i + 1)
      }
    }
  }
  return null
}

let busy = false
async function tick() {
  if (busy) return
  if (!fs.existsSync(PENDING)) return
  busy = true
  try {
    let p
    try { p = JSON.parse(fs.readFileSync(PENDING, "utf8")) } catch { return }
    if (!p || !p.state) return
    if (Date.now() - (p.ts || 0) > 35 * 60 * 1000) return
    const cookies = readAntCookies()
    if (!cookies.size) return
    const info = findUserInfo() || {}
    const tenantId = String(info.tenantId || info.userId || info.uid || info.id || "").trim()
    if (!tenantId) return
    const cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join("; ")
    const email = String(info.email || info.userEmail || info.mail || "").trim()
    const body = JSON.stringify({ state: p.state, tenantId, cookie, ...(email ? { email } : {}) })
    const r = await fetch(p.report || "http://127.0.0.1:17842/__maas_login/result", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    })
    const t = await r.text()
    console.log(`[maas-helper] submit ${r.status} ${t} tenant=${tenantId} cookies=${cookies.size}`)
    if (r.ok) {
      fs.writeFileSync(DONE, JSON.stringify({ state: p.state, tenantId, ts: Date.now() }))
      fs.rmSync(PENDING, { force: true })
    } else if (r.status === 404) {
      fs.rmSync(PENDING, { force: true })
    }
  } catch (e) {
    console.log(`[maas-helper] tick error: ${e?.message || e}`)
  } finally { busy = false }
}

setInterval(tick, 3000)

const server = http.createServer((req, res) => {
  const origin = req.headers.origin
  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders(origin)); res.end(); return
  }
  const u = new URL(req.url || "/", "http://127.0.0.1")
  if (req.method === "POST" && u.pathname === "/start") {
    let body = ""
    req.on("data", (c) => { body += c; if (body.length > 65536) req.destroy() })
    req.on("end", () => {
      let d = null
      try { d = JSON.parse(body) } catch {}
      if (!d || !d.state) return json(res, 400, { ok: false, error: "missing state" }, origin)
      const rec = {
        state: String(d.state),
        report: String(d.report || "http://127.0.0.1:17842/__maas_login/result"),
        ts: Date.now(),
      }
      try { fs.writeFileSync(PENDING, JSON.stringify(rec)) } catch (e) {
        return json(res, 500, { ok: false, error: String(e?.message || e) }, origin)
      }
      json(res, 200, {
        ok: true,
        android: true,
        loginUrl: "https://maas.antdigital.com/console/token-plan",
        note: "Android 助手已接手：登录页会自动打开，登录成功自动提交 cookie",
      }, origin)
    })
    return
  }
  if (req.method === "GET" && u.pathname === "/pending") {
    try { return json(res, 200, JSON.parse(fs.readFileSync(PENDING, "utf8")), origin) }
    catch { return json(res, 404, { ok: false, error: "no pending" }, origin) }
  }
  if (req.method === "GET" && (u.pathname === "/health" || u.pathname === "/")) {
    return json(res, 200, { ok: true, android: true, service: "magpie-maas-login-helper", v: 2 }, origin)
  }
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" })
  res.end("not found")
})

server.listen(PORT, "127.0.0.1", () => console.log(`[maas-helper] v2 listening on 127.0.0.1:${PORT}`))
