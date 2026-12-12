// Real Codex User-Agent collector & optional loopback HTTP UA sniffer.
//
// Important Magpie plugin API boundary:
//   - Magpie's gateway hooks (`hooks.mjs`) and middleware (`middleware.js`) do NOT
//     receive raw inbound HTTP `User-Agent` headers and cannot mutate outbound HTTP
//     headers directly (Magpie's built-in `codex` account signs its own authentic
//     Codex CLI / Desktop UA; `chat.headers` only runs for plugin providers).
//   - Therefore, this module provides two complementary real-UA capabilities:
//     1. Local real Codex environment probe: inspects `~/.codex/models_cache.json`,
//        installed `codex` CLI binary version, macOS Codex Desktop app bundle, and
//        host OS/arch to synthesize the exact real Codex CLI & Desktop User-Agent
//        headers (matching codex-rs `default_client.rs` & Magpie `codex_request.go`),
//        plus generates ready-to-paste Magpie custom Provider `headers` JSON for
//        Key+URL GPT relays.
//     2. Optional loopback HTTP UA sniffer proxy (`startUASniffer`, disabled by default
//        until `uaSnifferPort > 0`): forwards requests to Magpie (`127.0.0.1:3425`),
//        captures the REAL inbound `User-Agent`, `originator`, `version`, and
//        `x-codex-*` headers from live client traffic, and optionally rewrites
//        third-party client UAs to the probed/captured real Codex UA.

import { createServer, request as httpRequest } from "node:http"
import { request as httpsRequest } from "node:https"
import { readFile } from "node:fs/promises"
import { execFile } from "node:child_process"
import { homedir, platform, arch as osArch, release as osRelease } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)
const SEMVER_RE = /\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/
const DEFAULT_CODEX_VERSION = "0.177.0"
const DEFAULT_DESKTOP_BUILD = "26.1026.10807"

function compareSemver(a, b) {
  const parse = (s) => {
    const m = String(s || "").match(/^(\d+)\.(\d+)\.(\d+)/)
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0]
  }
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i]
  }
  return 0
}

function padThree(v) {
  const parts = String(v || "").trim().split(".").filter(Boolean)
  while (parts.length < 3) parts.push("0")
  return parts.slice(0, 3).join(".")
}

async function detectOSString() {
  const plat = platform()
  const a = osArch()
  const mappedArch = a === "arm64" ? "arm64" : a === "x64" ? "x86_64" : a

  if (plat === "darwin") {
    try {
      const { stdout } = await execFileAsync("sw_vers", ["-productVersion"], { timeout: 1500 })
      const ver = String(stdout || "").trim()
      if (ver) return { os: `Mac OS ${padThree(ver)}`, arch: mappedArch, terminal: "Apple_Terminal/455" }
    } catch {}
    return { os: "Mac OS", arch: mappedArch, terminal: "Apple_Terminal/455" }
  }

  if (plat === "win32") {
    return { os: `Windows ${padThree(osRelease())}`, arch: mappedArch, terminal: "WindowsTerminal" }
  }

  // Linux: read /etc/os-release matching Rust os_info format
  try {
    const raw = await readFile("/etc/os-release", "utf8")
    const map = {}
    for (const line of raw.split("\n")) {
      const idx = line.indexOf("=")
      if (idx > 0) map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim().replace(/^"|"$/g, "")
    }
    const name = map.NAME || map.ID || "Linux"
    const ver = map.VERSION_ID ? padThree(map.VERSION_ID) : "Unknown"
    const linuxArch = a === "arm64" ? "aarch64" : mappedArch
    return { os: `${name} ${ver}`, arch: linuxArch, terminal: "xterm-256color" }
  } catch {
    return { os: "Linux Unknown", arch: mappedArch, terminal: "xterm-256color" }
  }
}

export async function probeLocalCodexEnv({ codexHome = "", execRunner = null } = {}) {
  const home = codexHome || process.env.CODEX_HOME || join(homedir(), ".codex")
  const sources = []
  let bestVersion = ""
  let desktopBuild = DEFAULT_DESKTOP_BUILD

  const consider = (ver, source) => {
    const m = String(ver || "").match(SEMVER_RE)
    if (!m) return
    sources.push({ source, version: m[0] })
    if (!bestVersion || compareSemver(m[0], bestVersion) > 0) {
      bestVersion = m[0]
    }
  }

  // 1. ~/.codex/models_cache.json
  try {
    const raw = await readFile(join(home, "models_cache.json"), "utf8")
    const parsed = JSON.parse(raw)
    if (parsed?.client_version) consider(parsed.client_version, "models_cache.json")
  } catch {}

  // 2. Installed `codex --version`
  try {
    const out = execRunner
      ? await execRunner("codex", ["--version"])
      : (await execFileAsync("codex", ["--version"], { timeout: 2000 })).stdout
    consider(out, "codex --version")
  } catch {}

  // 3. macOS Codex Desktop App Info.plist (best-effort)
  if (platform() === "darwin") {
    for (const plistPath of [
      "/Applications/Codex.app/Contents/Info.plist",
      join(homedir(), "Applications", "Codex.app", "Contents", "Info.plist"),
    ]) {
      try {
        const xml = await readFile(plistPath, "utf8")
        const m = xml.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/)
        if (m?.[1]) {
          desktopBuild = m[1].trim()
          sources.push({ source: "Codex.app", version: desktopBuild })
          break
        }
      } catch {}
    }
  }

  const version = bestVersion || DEFAULT_CODEX_VERSION
  const host = await detectOSString()
  const cliUA = `codex_cli_rs/${version} (${host.os}; ${host.arch}) ${host.terminal}`
  const desktopUA = `Codex Desktop/${version} (${host.os}; ${host.arch}) unknown (Codex Desktop; ${desktopBuild})`

  return {
    probedAt: Date.now(),
    codexHome: home,
    version,
    versionDetected: Boolean(bestVersion),
    sources,
    host,
    cli: {
      originator: "codex_cli_rs",
      version,
      userAgent: cliUA,
    },
    desktop: {
      originator: "Codex Desktop",
      version,
      build: desktopBuild,
      userAgent: desktopUA,
    },
    providerHeadersSnippet: {
      "User-Agent": cliUA,
      originator: "codex_cli_rs",
      version,
    },
  }
}

export function classifyRealUserAgent(ua, originator = "") {
  const s = String(ua || "").trim()
  const o = String(originator || "").trim()
  const low = `${s} ${o}`.toLowerCase()
  if (!s && !o) return "unknown"
  if (/codex\s+desktop/i.test(s) || /^codex\s+desktop/i.test(o)) return "codex-desktop"
  if (/^(?:codex_cli_rs|codex_exec|codex_vscode|codex-tui|codex\/)/i.test(s) || /^codex/i.test(o)) return "codex-cli"
  if (/acp-extension-codex|@agentclientprotocol\/codex-acp/i.test(low)) return "codex-acp"
  if (/claude-cli|claude-code|anthropic/i.test(low)) return "claude-code"
  if (/antigravity\/cli|agy/i.test(low)) return "antigravity"
  if (/opencode/i.test(low)) return "opencode"
  if (/cursor/i.test(low)) return "cursor"
  if (/gemini-cli/i.test(low)) return "gemini-cli"
  if (/magpie\//i.test(low)) return "magpie"
  return "third-party"
}

export function isCodexRealUA(ua, originator = "") {
  const kind = classifyRealUserAgent(ua, originator)
  return kind === "codex-cli" || kind === "codex-desktop" || kind === "codex-acp"
}

// Optional local loopback transparent proxy that observes (and optionally rewrites)
// real inbound HTTP User-Agent / originator / x-codex-* headers before forwarding to Magpie.
export function startUASniffer({
  port = 0,
  host = "127.0.0.1",
  upstream = "http://127.0.0.1:3425",
  rewriteMode = "observe", // "observe" | "rewrite-cli" | "rewrite-desktop" | "rewrite-captured"
  getProbe = null,
  getCapturedCodexUA = null,
  onCapture = null,
} = {}) {
  const upstreamUrl = new URL(upstream)
  const requester = upstreamUrl.protocol === "https:" ? httpsRequest : httpRequest
  let currentRewriteMode = rewriteMode

  const server = createServer(async (req, res) => {
    const inboundUA = String(req.headers["user-agent"] || "")
    const inboundOriginator = String(req.headers["originator"] || "")
    const inboundVersion = String(req.headers["version"] || "")
    const kind = classifyRealUserAgent(inboundUA, inboundOriginator)
    const codexHeaders = {}
    for (const [k, v] of Object.entries(req.headers)) {
      if (k.startsWith("x-codex-") || k === "originator" || k === "version" || k === "session-id" || k === "thread-id") {
        codexHeaders[k] = Array.isArray(v) ? v.join(", ") : String(v ?? "")
      }
    }

    const outHeaders = { ...req.headers, host: upstreamUrl.host }
    let rewritten = false
    let outboundUA = inboundUA
    let outboundOriginator = inboundOriginator

    if (currentRewriteMode !== "observe" && !isCodexRealUA(inboundUA, inboundOriginator)) {
      const probe = typeof getProbe === "function" ? await getProbe().catch(() => null) : null
      const captured = typeof getCapturedCodexUA === "function" ? getCapturedCodexUA() : null
      let target = null
      if (currentRewriteMode === "rewrite-captured" && captured?.userAgent) {
        target = captured
      } else if (currentRewriteMode === "rewrite-desktop" && probe?.desktop) {
        target = probe.desktop
      } else if (probe?.cli) {
        target = probe.cli
      }
      if (target?.userAgent) {
        outHeaders["user-agent"] = target.userAgent
        if (target.originator) outHeaders["originator"] = target.originator
        if (target.version) outHeaders["version"] = target.version
        outboundUA = target.userAgent
        outboundOriginator = target.originator || ""
        rewritten = true
      }
    }

    if (typeof onCapture === "function") {
      try {
        onCapture({
          ts: Date.now(),
          method: req.method || "GET",
          path: req.url || "/",
          clientKind: kind,
          isCodex: isCodexRealUA(inboundUA, inboundOriginator),
          userAgent: inboundUA,
          originator: inboundOriginator,
          version: inboundVersion,
          codexHeaders,
          rewritten,
          outboundUA,
          outboundOriginator,
        })
      } catch {}
    }

    const proxyReq = requester(
      {
        protocol: upstreamUrl.protocol,
        hostname: upstreamUrl.hostname,
        port: upstreamUrl.port || (upstreamUrl.protocol === "https:" ? 443 : 80),
        method: req.method,
        path: req.url,
        headers: outHeaders,
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers)
        proxyRes.pipe(res)
      }
    )

    proxyReq.on("error", (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" })
        res.end(JSON.stringify({ error: `codex-guard UA sniffer upstream error: ${err.message}` }))
      } else {
        res.end()
      }
    })

    req.pipe(proxyReq)
  })

  const ready = new Promise((resolve) => {
    server.on("listening", () => {
      const addr = server.address()
      resolve(typeof addr === "object" && addr ? addr.port : port)
    })
    server.on("error", () => resolve(null))
    server.listen(port, host)
  })

  return {
    server,
    ready,
    setRewriteMode(next) {
      if (["observe", "rewrite-cli", "rewrite-desktop", "rewrite-captured"].includes(next)) {
        currentRewriteMode = next
      }
    },
    getRewriteMode() {
      return currentRewriteMode
    },
    close() {
      return new Promise((resolve) => server.close(() => resolve()))
    },
  }
}
