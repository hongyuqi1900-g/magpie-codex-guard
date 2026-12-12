import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { classifyRealUserAgent, probeLocalCodexEnv, startUASniffer } from "../lib/ua-probe.mjs"
import { serve, TOKEN_HEADER } from "../service.mjs"

test("probeLocalCodexEnv reads models_cache.json & codex CLI version to synthesize real Codex UA", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cg-probe-"))
  try {
    await writeFile(join(dir, "models_cache.json"), JSON.stringify({ client_version: "0.175.0" }), "utf8")
    const probed = await probeLocalCodexEnv({
      codexHome: dir,
      execRunner: async () => "codex-cli 0.178.2\n",
    })
    assert.equal(probed.version, "0.178.2")
    assert.equal(probed.versionDetected, true)
    assert.match(probed.cli.userAgent, /^codex_cli_rs\/0\.178\.2 \(/)
    assert.match(probed.desktop.userAgent, /^Codex Desktop\/0\.178\.2 \(/)
    assert.equal(probed.providerHeadersSnippet["User-Agent"], probed.cli.userAgent)
    assert.equal(probed.providerHeadersSnippet.originator, "codex_cli_rs")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("classifyRealUserAgent distinguishes Codex CLI, Codex Desktop, Claude Code, and third-party UAs", () => {
  assert.equal(classifyRealUserAgent("codex_cli_rs/0.177.0 (Mac OS 26.6.0; arm64) Apple_Terminal/455", "codex_cli_rs"), "codex-cli")
  assert.equal(classifyRealUserAgent("Codex Desktop/0.177.0 (Mac OS 26.6.0; arm64) unknown (Codex Desktop; 26.1026.10807)", "Codex Desktop"), "codex-desktop")
  assert.equal(classifyRealUserAgent("claude-cli/2.1.331 (external, cli)"), "claude-code")
  assert.equal(classifyRealUserAgent("opencode/2.4.4"), "opencode")
})

test("loopback UA sniffer captures real inbound headers and optionally rewrites third-party UA to real Codex UA", async () => {
  const receivedHeaders = []
  const upstreamServer = createServer((req, res) => {
    receivedHeaders.push({
      ua: req.headers["user-agent"] || "",
      originator: req.headers["originator"] || "",
      version: req.headers["version"] || "",
    })
    res.writeHead(200, { "Content-Type": "application/json" })
    res.end(JSON.stringify({ ok: true }))
  })
  await new Promise((r) => upstreamServer.listen(0, "127.0.0.1", r))
  const upstreamPort = upstreamServer.address().port

  const captured = []
  let latestCodex = null
  const sniffer = startUASniffer({
    port: 0,
    upstream: `http://127.0.0.1:${upstreamPort}`,
    rewriteMode: "observe",
    getProbe: async () => ({
      cli: { userAgent: "codex_cli_rs/0.178.0 (Mac OS 26.6.0; arm64) Apple_Terminal/455", originator: "codex_cli_rs", version: "0.178.0" },
    }),
    getCapturedCodexUA: () => latestCodex,
    onCapture: (obs) => {
      captured.push(obs)
      if (obs.isCodex) latestCodex = { userAgent: obs.userAgent, originator: obs.originator, version: obs.version }
    },
  })
  const snifferPort = await sniffer.ready

  try {
    // 1. Observe a real Codex Desktop request
    await fetch(`http://127.0.0.1:${snifferPort}/v1/responses`, {
      method: "POST",
      headers: {
        "User-Agent": "Codex Desktop/0.179.0 (Mac OS 26.6.0; arm64) unknown (Codex Desktop; 26.1209)",
        originator: "Codex Desktop",
        version: "0.179.0",
        "x-codex-window-id": "win-1",
      },
      body: JSON.stringify({ model: "gpt-6.2-sol" }),
    })
    assert.equal(captured.length, 1)
    assert.equal(captured[0].isCodex, true)
    assert.equal(captured[0].clientKind, "codex-desktop")
    assert.equal(captured[0].rewritten, false)
    assert.equal(receivedHeaders[0].ua, "Codex Desktop/0.179.0 (Mac OS 26.6.0; arm64) unknown (Codex Desktop; 26.1209)")

    // 2. Switch to rewrite-captured -> third-party Claude Code UA gets replaced by the captured real Codex Desktop UA!
    sniffer.setRewriteMode("rewrite-captured")
    await fetch(`http://127.0.0.1:${snifferPort}/v1/messages`, {
      method: "POST",
      headers: { "User-Agent": "claude-cli/2.1.331 (external, cli)" },
      body: JSON.stringify({ model: "codex/gpt-6.2-sol" }),
    })
    assert.equal(captured.length, 2)
    assert.equal(captured[1].isCodex, false)
    assert.equal(captured[1].clientKind, "claude-code")
    assert.equal(captured[1].rewritten, true)
    assert.equal(receivedHeaders[1].ua, "Codex Desktop/0.179.0 (Mac OS 26.6.0; arm64) unknown (Codex Desktop; 26.1209)")
    assert.equal(receivedHeaders[1].originator, "Codex Desktop")
  } finally {
    await sniffer.close()
    await new Promise((r) => upstreamServer.close(r))
  }
})

test("service.mjs serves /api/health, /api/ua, /api/rules, and /api/test cleanly", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cg-svc-"))
  const svc = serve({ port: 0, dataDir: dir })
  const port = await svc.ready
  try {
    const health = await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.json())
    assert.equal(health.ok, true)
    assert.equal(health.service, "codex-guard")

    const ua = await fetch(`http://127.0.0.1:${port}/api/ua`, {
      headers: { [TOKEN_HEADER]: svc.token },
    }).then((r) => r.json())
    assert.ok(ua.probe?.cli?.userAgent)
    assert.equal(ua.magpieBoundary.hooksCanMutateUA, false)

    const bench = await fetch(`http://127.0.0.1:${port}/api/test`, {
      method: "POST",
      headers: { [TOKEN_HEADER]: svc.token, "Content-Type": "application/json" },
      body: JSON.stringify({
        agent: "antigravity",
        scope: "system",
        text: "You are Antigravity, a powerful agentic AI assistant designed by the Google Deepmind team.",
      }),
    }).then((r) => r.json())
    assert.equal(bench.routeAction, "adapt")
    assert.match(bench.after, /You are Codex, a coding agent running in the Codex CLI\./)
  } finally {
    await new Promise((r) => svc.server.close(r))
    await rm(dir, { recursive: true, force: true })
  }
})
