// Local HTTP + SSE control-plane server for the Codex Guard Magpie sidebar page.
// Includes:
//   - Real-time prompt diff monitor & hot-editable rule studio
//   - Local real Codex User-Agent probe & custom Provider headers snippet generator
//   - Optional loopback HTTP UA sniffer to capture (and optionally rewrite) real inbound UAs

import { createServer } from "node:http"
import { randomBytes, timingSafeEqual } from "node:crypto"
import { readFile } from "node:fs/promises"
import { dirname, join, normalize, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { getStore } from "./lib/store.mjs"
import { RULE_GROUPS, applyRulesToText, compileRules } from "./lib/rules.mjs"
import { CLIENT_FAMILIES, DEFAULT_TARGET_MODEL_PATTERNS } from "./lib/clients.mjs"
import { adaptRequestBody, detectClientFamily, stripChatClientBody } from "./lib/protocols.mjs"
import { computeLineDiff } from "./lib/diff.mjs"
import { formatTraceMarkdown } from "./lib/export.mjs"
import { startUASniffer } from "./lib/ua-probe.mjs"
import { PLUGIN_VERSION } from "./lib/version.mjs"

const HERE = dirname(fileURLToPath(import.meta.url))
const APP_DIR = join(HERE, "app")
const MAX_POST_BYTES = 2 * 1024 * 1024

export const TOKEN_HEADER = "x-codex-guard-token"

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
}

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:"

export function createHandler(options = {}) {
  const port = Number(options.port) > 0 ? Number(options.port) : 3499
  const token = String(options.token || randomBytes(32).toString("hex"))
  const store = options.store || getStore(options)
  const snifferState = options.snifferState || {
    running: false,
    port: 0,
    upstream: String(options.uaSnifferUpstream || "http://127.0.0.1:3425"),
    rewriteMode: String(options.uaSnifferRewriteMode || "observe"),
    instance: null,
  }

  const ownOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`])
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`])

  function hostOK(req) {
    if (options.allowAnyHost) return true
    const host = String(req.headers.host || "").toLowerCase()
    return allowedHosts.has(host) || /^127\.0\.0\.1:\d+$/.test(host) || /^localhost:\d+$/.test(host)
  }

  function originOK(req) {
    const origin = req.headers.origin
    if (origin === undefined || origin === "null") return true
    if (ownOrigins.has(origin)) return true
    if (/^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(origin)) return true
    return false
  }

  function tokenOK(req, url) {
    const q = url.searchParams.get("k")
    const got = Buffer.from(String(req.headers[TOKEN_HEADER] || q || ""))
    const want = Buffer.from(token)
    return got.length === want.length && timingSafeEqual(got, want)
  }

  function applyCors(req, res) {
    const o = req.headers.origin
    if (o) {
      res.setHeader("Access-Control-Allow-Origin", o === "null" ? "null" : o)
      res.setHeader("Vary", "Origin")
    }
  }

  function publicSnifferInfo() {
    return {
      running: Boolean(snifferState.running),
      port: snifferState.port || 0,
      upstream: snifferState.upstream,
      rewriteMode: snifferState.instance ? snifferState.instance.getRewriteMode() : snifferState.rewriteMode,
    }
  }

  return async function handle(req, res) {
    const url = new URL(req.url ?? "/", "http://127.0.0.1")
    res.setHeader("Cache-Control", "no-store")
    res.setHeader("X-Content-Type-Options", "nosniff")
    res.setHeader("Referrer-Policy", "no-referrer")

    if (!hostOK(req) || !originOK(req)) {
      return text(res, 403, "Codex Guard only serves its own page inside Magpie")
    }

    if (req.method === "OPTIONS") {
      applyCors(req, res)
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
      res.setHeader("Access-Control-Allow-Headers", `content-type, ${TOKEN_HEADER}`)
      res.setHeader("Access-Control-Allow-Private-Network", "true")
      res.writeHead(204)
      return res.end()
    }

    try {
      if (url.pathname === "/api/health" && req.method === "GET") {
        applyCors(req, res)
        return json(res, 200, { ok: true, service: "codex-guard", version: PLUGIN_VERSION })
      }

      if (url.pathname.startsWith("/api/")) {
        applyCors(req, res)
        if (!tokenOK(req, url)) {
          return json(res, 403, { error: "invalid or stale token", reload: true })
        }

        if (url.pathname === "/api/summary" && req.method === "GET") {
          const summary = await store.getSummary()
          return json(res, 200, { ...summary, sniffer: publicSnifferInfo(), pluginVersion: PLUGIN_VERSION })
        }

        if (url.pathname === "/api/traces" && req.method === "GET") {
          const traces = await store.listTraces({
            limit: url.searchParams.get("limit"),
            agent: url.searchParams.get("agent"),
            modifiedOnly: url.searchParams.get("modifiedOnly") === "1",
            q: url.searchParams.get("q"),
          })
          return json(res, 200, { traces })
        }

        if (
          (url.pathname === "/api/traces" && req.method === "DELETE") ||
          (url.pathname === "/api/traces/clear" && req.method === "POST")
        ) {
          await store.clearTraces()
          return json(res, 200, { ok: true })
        }

        if (url.pathname.startsWith("/api/traces/") && req.method === "GET") {
          const id = decodeURIComponent(url.pathname.slice("/api/traces/".length))
          const trace = await store.getTrace(id)
          if (!trace) return json(res, 404, { error: "trace not found" })
          const segments = (trace.segments || []).map((seg) => ({
            ...seg,
            diff: computeLineDiff(seg.before, seg.after),
          }))
          const enriched = { ...trace, segments }
          return json(res, 200, { trace: { ...enriched, auditMarkdown: formatTraceMarkdown(enriched) } })
        }

        if (url.pathname === "/api/stream" && req.method === "GET") {
          res.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-store",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
          })
          res.write(`event: hello\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`)
          const onEvent = (ev) => {
            try {
              res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`)
            } catch {}
          }
          store.on("event", onEvent)
          const heartbeat = setInterval(() => {
            try { res.write(": ping\n\n") } catch {}
          }, 20000)
          if (heartbeat.unref) heartbeat.unref()
          req.on("close", () => {
            clearInterval(heartbeat)
            store.off("event", onEvent)
          })
          return
        }

        if (url.pathname === "/api/rules" && req.method === "GET") {
          const { config } = await store.getConfig()
          return json(res, 200, {
            config,
            groups: RULE_GROUPS,
            clientFamilies: CLIENT_FAMILIES,
            defaultTargetModelPatterns: DEFAULT_TARGET_MODEL_PATTERNS,
          })
        }

        if (url.pathname === "/api/rules" && req.method === "POST") {
          const payload = await readJsonBody(req)
          const saved = await store.saveConfig(payload)
          return json(res, 200, {
            config: saved,
            groups: RULE_GROUPS,
            clientFamilies: CLIENT_FAMILIES,
            defaultTargetModelPatterns: DEFAULT_TARGET_MODEL_PATTERNS,
          })
        }

        if (url.pathname === "/api/rules/reset" && req.method === "POST") {
          const saved = await store.resetConfig()
          return json(res, 200, {
            config: saved,
            groups: RULE_GROUPS,
            clientFamilies: CLIENT_FAMILIES,
            defaultTargetModelPatterns: DEFAULT_TARGET_MODEL_PATTERNS,
          })
        }

        // Real UA Probe & Sniffer APIs
        if (url.pathname === "/api/ua" && req.method === "GET") {
          const force = url.searchParams.get("refresh") === "1"
          const uaState = await store.getUAState(force)
          return json(res, 200, {
            ...uaState,
            sniffer: publicSnifferInfo(),
            magpieBoundary: {
              hooksCanReadUA: false,
              hooksCanMutateUA: false,
              codexAccountAutoSignsUA: true,
              note: "Magpie 的 hooks.mjs 与 middleware.js API 不暴露或修改 HTTP User-Agent 头；内置 codex/* 订阅账号已由 Magpie 自动伪装真实 Codex UA。如需采集真实请求头或覆写 Key+URL 中转站 UA，请使用本页的「本地 UA 采集代理」或复制 Provider 自定义 Headers。",
            },
          })
        }

        if (url.pathname === "/api/ua/clear" && req.method === "POST") {
          await store.clearUARecords()
          return json(res, 200, { ok: true })
        }

        if (url.pathname === "/api/ua/sniffer" && req.method === "POST") {
          const payload = await readJsonBody(req)
          const action = String(payload.action || "")
          if (action === "stop") {
            if (snifferState.instance) {
              await snifferState.instance.close()
              snifferState.instance = null
            }
            snifferState.running = false
            snifferState.port = 0
            return json(res, 200, { ok: true, sniffer: publicSnifferInfo() })
          }
          if (action === "mode" && snifferState.instance) {
            const nextMode = String(payload.rewriteMode || "observe")
            snifferState.instance.setRewriteMode(nextMode)
            snifferState.rewriteMode = snifferState.instance.getRewriteMode()
            return json(res, 200, { ok: true, sniffer: publicSnifferInfo() })
          }
          if (action === "start") {
            const reqPort = Number(payload.port)
            const targetPort = Number.isInteger(reqPort) && reqPort >= 0 && reqPort <= 65535 ? reqPort : 3500
            const upstream = String(payload.upstream || snifferState.upstream || "http://127.0.0.1:3425")
            const rewriteMode = String(payload.rewriteMode || snifferState.rewriteMode || "observe")
            if (snifferState.instance) {
              await snifferState.instance.close()
              snifferState.instance = null
            }
            const inst = startUASniffer({
              port: targetPort,
              upstream,
              rewriteMode,
              getProbe: () => store.getLocalProbe(false),
              getCapturedCodexUA: () => store.latestRealCodexUA,
              onCapture: (obs) => store.recordUAObservation(obs),
            })
            const boundPort = await inst.ready
            if (!boundPort) {
              return json(res, 500, { error: `无法监听 127.0.0.1:${targetPort}（端口可能被占用）` })
            }
            snifferState.instance = inst
            snifferState.running = true
            snifferState.port = boundPort
            snifferState.upstream = upstream
            snifferState.rewriteMode = inst.getRewriteMode()
            return json(res, 200, { ok: true, sniffer: publicSnifferInfo() })
          }
          return json(res, 400, { error: "unknown sniffer action" })
        }

        // POST /api/test (live sandbox test bench)
        if (url.pathname === "/api/test" && req.method === "POST") {
          const payload = await readJsonBody(req)
          const { config, compiledRules } = await store.getConfig()
          const customRules = Array.isArray(payload.rules) ? compileRules(payload.rules) : compiledRules
          const input = String(payload.text ?? "")
          const scope = String(payload.scope || "system")
          const agent = String(payload.agent || "")
          const mockBody = scope === "system"
            ? { system: input, messages: [{ role: "user", content: "hi" }] }
            : { messages: [{ role: "user", content: input }] }
          const detected = detectClientFamily(mockBody, { agent })

          if (detected.family === "codex" && config.passthroughNativeCodex !== false) {
            return json(res, 200, {
              clientFamily: "codex",
              routeAction: "passthrough-codex",
              changed: false,
              totalHits: 0,
              ruleHits: [],
              before: input,
              after: input,
              diff: computeLineDiff(input, input),
            })
          }

          if (config.mode === "adapt-pure" && detected.family === "chat-client") {
            const stripped = stripChatClientBody(mockBody, {
              protocol: "anthropic",
              stripUserXml: config.stripChatClientXml !== false,
              dryRun: false,
            })
            const seg = stripped.segments[0] || { before: input, after: input, changed: false }
            return json(res, 200, {
              clientFamily: detected.family,
              routeAction: "chat-pure",
              changed: seg.changed,
              totalHits: stripped.totalHits,
              ruleHits: stripped.ruleHits,
              before: seg.before,
              after: seg.after,
              diff: computeLineDiff(seg.before, seg.after),
            })
          }

          const out = applyRulesToText(input, customRules, { scope, agent })
          const diff = computeLineDiff(input, out.text)
          const totalHits = out.hits.reduce((sum, h) => sum + h.count, 0)
          return json(res, 200, {
            clientFamily: detected.family,
            routeAction: "adapt",
            changed: out.changed,
            totalHits,
            ruleHits: out.hits,
            before: input,
            after: out.text,
            diff,
          })
        }

        return json(res, 404, { error: "not found" })
      }

      if (req.method !== "GET" && req.method !== "HEAD") {
        return text(res, 405, "method not allowed")
      }
      let rel
      try {
        rel = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1))
      } catch {
        return text(res, 400, "bad path")
      }
      const full = normalize(join(APP_DIR, rel))
      if (!full.startsWith(APP_DIR + sep)) return text(res, 400, "bad path")
      const content = await readFile(full).catch(() => null)
      if (!content) return text(res, 404, "not found")
      const ext = full.slice(full.lastIndexOf("."))

      if (full === join(APP_DIR, "index.html")) {
        const html = content.toString("utf8").replace(
          "<head>",
          `<head>\n  <meta name="codex-guard-token" content="${token}">`
        )
        res.writeHead(200, {
          "Content-Type": MIME[".html"],
          "Content-Security-Policy": CSP,
        })
        return res.end(html)
      }

      applyCors(req, res)
      res.writeHead(200, {
        "Content-Type": MIME[ext] ?? "application/octet-stream",
        "Content-Security-Policy": CSP,
      })
      res.end(content)
    } catch (e) {
      const code = Number(e?.statusCode) || 500
      return json(res, code, { error: String(e?.message || e) })
    }
  }
}

export function serve(options = {}) {
  const port = options.port === 0 ? 0 : (Number(options.port) > 0 ? Number(options.port) : 3499)
  const host = String(options.host || "127.0.0.1")
  const token = String(options.token || randomBytes(32).toString("hex"))
  const store = options.store || getStore(options)
  const snifferState = {
    running: false,
    port: 0,
    upstream: String(options.uaSnifferUpstream || "http://127.0.0.1:3425"),
    rewriteMode: String(options.uaSnifferRewriteMode || "observe"),
    instance: null,
  }

  // Auto-start optional UA sniffer if user configured `uaSnifferPort > 0`
  if (Number(options.uaSnifferPort) > 0) {
    const inst = startUASniffer({
      port: Number(options.uaSnifferPort),
      host,
      upstream: snifferState.upstream,
      rewriteMode: snifferState.rewriteMode,
      getProbe: () => store.getLocalProbe(false),
      getCapturedCodexUA: () => store.latestRealCodexUA,
      onCapture: (obs) => store.recordUAObservation(obs),
    })
    inst.ready.then((bound) => {
      if (bound) {
        snifferState.instance = inst
        snifferState.running = true
        snifferState.port = bound
        console.log(`[codex-guard] UA sniffer listening on http://${host}:${bound} -> ${snifferState.upstream}`)
      }
    })
  }

  const server = createServer(createHandler({ ...options, port, token, store, snifferState }))

  const ready = new Promise((resolve) => {
    let tries = 0
    const attempt = () => server.listen(port, host)
    server.on("listening", () => {
      const addr = server.address()
      const actualPort = typeof addr === "object" && addr ? addr.port : port
      resolve(actualPort)
    })
    server.on("error", (e) => {
      if (e?.code === "EADDRINUSE" && tries++ < 30 && port !== 0) {
        setTimeout(attempt, 2000)
      } else {
        console.error("[codex-guard] failed to listen:", e?.message || e)
        resolve(null)
      }
    })
    attempt()
  })

  return { server, port, token, store, snifferState, ready }
}

async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_POST_BYTES) {
      const err = new Error("request body too large")
      err.statusCode = 413
      throw err
    }
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim()
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    const err = new Error("invalid JSON body")
    err.statusCode = 400
    throw err
  }
}

function json(res, code, body) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" })
  res.end(JSON.stringify(body))
}

function text(res, code, body) {
  res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8" })
  res.end(body)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const p = Number(process.env.CODEX_GUARD_PORT) || 3499
  const s = serve({ port: p })
  s.ready.then((bound) => {
    if (bound) console.log(`[codex-guard] standalone console at http://127.0.0.1:${bound}/`)
  })
}
