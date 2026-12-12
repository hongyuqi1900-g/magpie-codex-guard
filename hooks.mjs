// Magpie asynchronous gateway hook for Codex Guard (upstream GPT / Codex).
// Routing behavior:
//   1. Non-GPT / non-Codex target models (e.g. agy-cli/*, claude/*) -> untouched pass-through.
//   2. Native Codex clients (CLI / Desktop / ACP) -> 100% untouched pass-through so
//      Magpie's `firstLine(own) == firstLine(codex)` check and prompt cache stay intact.
//   3. Third-party clients (Claude Code, Antigravity, Cursor, OpenCode, etc.) ->
//      gentle Codex-aligned identity adaptation (preserving full coding instructions & tools).
// Strictly never mutates model, stream, tools, or tool_choice (Magpie rollback guard).

import { randomUUID } from "node:crypto"
import { getStore } from "./lib/store.mjs"
import { DEFAULT_TARGET_MODEL_PATTERNS, matchesTargetModel } from "./lib/clients.mjs"
import {
  adaptRequestBody,
  detectClientFamily,
  extractReplySummary,
  extractToolNames,
  stripChatClientBody,
} from "./lib/protocols.mjs"
import { PLUGIN_VERSION } from "./lib/version.mjs"

const MAX_REWRITTEN_WIRE_BYTES = 28 * 1024 * 1024

export async function onRequest(body, ctx) {
  try {
    if (!body || typeof body !== "object" || Array.isArray(body)) return undefined
    const store = getStore(ctx?.options || {})
    const { config, compiledRules } = await store.getConfig()

    const startedAt = Date.now()
    const id = randomUUID()
    const model = String(ctx?.model || body.model || "")
    const agent = String(ctx?.caller?.agent || ctx?.agent || "unknown")
    const rawToolNames = extractToolNames(body)
    const detected = detectClientFamily(body, {
      agent,
      caller: ctx?.caller || null,
      toolNames: rawToolNames,
    })

    const effectiveMode = !config.enabled ? "off" : (config.mode || "adapt")
    const targetPatterns = Array.isArray(config.targetModelPatterns) && config.targetModelPatterns.length
      ? config.targetModelPatterns
      : DEFAULT_TARGET_MODEL_PATTERNS
    const isTargetModel = matchesTargetModel(model, targetPatterns)
    const isNativeCodex = detected.family === "codex" && config.passthroughNativeCodex !== false
    const dryRun = effectiveMode === "dry-run" || effectiveMode === "off"

    let routeAction = "adapt"
    let skippedReason = ""
    let res

    if (effectiveMode === "off") {
      routeAction = "off"
      res = adaptRequestBody(body, {
        protocol: ctx?.protocol || "",
        agent: detected.family,
        compiledRules: [],
        dryRun: true,
        maxSegmentChars: config.maxTraceBodyChars || 120000,
      })
    } else if (!isTargetModel) {
      routeAction = "skip-upstream"
      skippedReason = "non_target_model"
      res = adaptRequestBody(body, {
        protocol: ctx?.protocol || "",
        agent: detected.family,
        compiledRules: [],
        dryRun: true,
        maxSegmentChars: config.maxTraceBodyChars || 120000,
      })
    } else if (isNativeCodex) {
      routeAction = "passthrough-codex"
      skippedReason = "native_codex_passthrough"
      res = adaptRequestBody(body, {
        protocol: ctx?.protocol || "",
        agent: "codex",
        compiledRules: [],
        dryRun: true,
        maxSegmentChars: config.maxTraceBodyChars || 120000,
      })
    } else if (effectiveMode === "adapt-pure" && detected.family === "chat-client") {
      routeAction = "chat-pure"
      res = stripChatClientBody(body, {
        protocol: ctx?.protocol || "",
        stripUserXml: config.stripChatClientXml !== false,
        dryRun,
        maxSegmentChars: config.maxTraceBodyChars || 120000,
      })
    } else {
      routeAction = "adapt"
      res = adaptRequestBody(body, {
        protocol: ctx?.protocol || "",
        agent: detected.family !== "other" ? detected.family : agent,
        compiledRules,
        dryRun,
        maxSegmentChars: config.maxTraceBodyChars || 120000,
      })
    }

    let applied = res.applied
    let outBody = undefined

    if (applied) {
      const wireBytes = Buffer.byteLength(JSON.stringify(res.body), "utf8")
      if (wireBytes > MAX_REWRITTEN_WIRE_BYTES) {
        applied = false
        skippedReason = "payload_too_large"
      } else {
        outBody = res.body
      }
    }

    if (ctx && typeof ctx === "object") {
      ctx.state = ctx.state || {}
      ctx.state.codexGuard = {
        id,
        startedAt,
        protocol: res.protocol,
        captureOutput: config.captureOutput !== false,
        maxSegmentChars: config.maxTraceBodyChars || 120000,
        dataDir: store.dataDir,
      }
    }

    store.recordStart({
      id,
      pluginVersion: PLUGIN_VERSION,
      startedAt,
      status: "in_flight",
      mode: effectiveMode,
      routeAction,
      clientFamily: detected.family,
      clientSource: detected.source,
      protocol: res.protocol,
      model,
      agent,
      caller: ctx?.caller || null,
      kind: String(ctx?.kind || ""),
      origin: String(ctx?.origin || ""),
      keyName: String(ctx?.key?.name || ""),
      session: String(ctx?.session || ""),
      cwd: String(ctx?.cwd || ""),
      query: String(ctx?.query || ""),
      stream: Boolean(ctx?.stream ?? body.stream),
      changed: res.changed,
      applied,
      skippedReason,
      totalHits: res.totalHits,
      ruleHits: res.ruleHits,
      segments: res.segments,
      toolNames: res.toolNames || [],
      output: null,
    })

    try {
      if (typeof ctx?.report === "function") {
        ctx.report(applied ? "ready" : "skipped", res.totalHits)
      }
    } catch {}

    return outBody
  } catch {
    return undefined
  }
}

export async function onResponse(reply, ctx) {
  try {
    const st = ctx?.state?.codexGuard
    if (!st || !st.id) return
    const store = getStore({ ...(ctx?.options || {}), dataDir: st.dataDir })
    const finishedAt = Date.now()
    const latencyMs = Math.max(0, finishedAt - st.startedAt)
    const output = st.captureOutput !== false
      ? extractReplySummary(reply, st.protocol || ctx?.protocol || "", st.maxSegmentChars || 120000)
      : null
    const failed = ctx?.success === false || Boolean(output?.error)
    store.recordFinish(st.id, {
      finishedAt,
      latencyMs,
      status: failed ? "error" : "ok",
      output,
    })
  } catch {}
}
