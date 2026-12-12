// Shared singleton store for Codex Guard (rules, traces, and real UA observations).

import { EventEmitter } from "node:events"
import { appendFile, mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises"
import { dirname } from "node:path"
import { randomUUID } from "node:crypto"
import { resolveDataDir, rulesFile, tracesFile, uaRecordsFile } from "./paths.mjs"
import { compileRules, defaultConfig, mergeConfig, validateRule } from "./rules.mjs"
import { probeLocalCodexEnv } from "./ua-probe.mjs"

const REGISTRY_KEY = Symbol.for("magpie.codex-guard.stores.v1")
const MAX_MEMORY_TRACES = 200
const MAX_UA_RECORDS = 150
const MAX_TRACE_FILE_BYTES = 8 * 1024 * 1024

function registry() {
  if (!globalThis[REGISTRY_KEY]) globalThis[REGISTRY_KEY] = new Map()
  return globalThis[REGISTRY_KEY]
}

export function getStore(options = {}) {
  const dir = resolveDataDir(options)
  const reg = registry()
  if (!reg.has(dir)) {
    reg.set(dir, new CodexGuardStore({ dataDir: dir }))
  }
  return reg.get(dir)
}

export class CodexGuardStore extends EventEmitter {
  constructor({ dataDir }) {
    super()
    this.setMaxListeners(100)
    this.dataDir = dataDir
    this.rulesPath = rulesFile({ dataDir })
    this.tracesPath = tracesFile({ dataDir })
    this.uaPath = uaRecordsFile({ dataDir })
    this.config = defaultConfig()
    this.compiledRules = compileRules(this.config.rules)
    this.traces = []
    this.tracesById = new Map()
    this.uaRecords = [] // newest first
    this.latestRealCodexUA = null
    this.localProbe = null
    this.localProbeAt = 0
    this.loaded = false
    this.loadPromise = null
    this.writeQueue = Promise.resolve()
    this.lastRulesMtimeMs = 0
  }

  async ensureLoaded() {
    if (this.loaded) return
    if (!this.loadPromise) {
      this.loadPromise = this.#loadFromDisk().finally(() => {
        this.loaded = true
      })
    }
    await this.loadPromise
  }

  async #loadFromDisk() {
    await this.#reloadRulesIfChanged(true)
    await this.#loadRecentTraces()
    await this.#loadUARecords()
  }

  async #reloadRulesIfChanged(force = false) {
    try {
      const st = await stat(this.rulesPath)
      if (!force && st.mtimeMs === this.lastRulesMtimeMs) return
      const raw = await readFile(this.rulesPath, "utf8")
      this.config = mergeConfig(JSON.parse(raw))
      this.compiledRules = compileRules(this.config.rules)
      this.lastRulesMtimeMs = st.mtimeMs
    } catch {}
  }

  async #loadRecentTraces() {
    const files = [this.tracesPath + ".1", this.tracesPath]
    const loaded = []
    for (const f of files) {
      let raw = ""
      try { raw = await readFile(f, "utf8") } catch { continue }
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue
        try {
          const item = JSON.parse(line)
          if (item && item.id) loaded.push(item)
        } catch {}
      }
    }
    const map = new Map()
    for (const item of loaded) map.set(item.id, item)
    const all = [...map.values()].sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0)).slice(0, MAX_MEMORY_TRACES)
    this.traces = all
    this.tracesById = new Map(all.map((t) => [t.id, t]))
  }

  async #loadUARecords() {
    let raw = ""
    try { raw = await readFile(this.uaPath, "utf8") } catch { return }
    const list = []
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue
      try {
        const item = JSON.parse(line)
        if (item && item.ts) list.push(item)
      } catch {}
    }
    list.sort((a, b) => (b.ts || 0) - (a.ts || 0))
    this.uaRecords = list.slice(0, MAX_UA_RECORDS)
    const codexRec = this.uaRecords.find((r) => r.isCodex && r.userAgent)
    if (codexRec) {
      this.latestRealCodexUA = {
        userAgent: codexRec.userAgent,
        originator: codexRec.originator || "",
        version: codexRec.version || "",
        capturedAt: codexRec.ts,
        clientKind: codexRec.clientKind,
      }
    }
  }

  async getLocalProbe(force = false) {
    if (!force && this.localProbe && Date.now() - this.localProbeAt < 5 * 60 * 1000) {
      return this.localProbe
    }
    this.localProbe = await probeLocalCodexEnv()
    this.localProbeAt = Date.now()
    return this.localProbe
  }

  recordUAObservation(obs) {
    const rec = { id: randomUUID(), ...obs }
    this.uaRecords.unshift(rec)
    if (this.uaRecords.length > MAX_UA_RECORDS) this.uaRecords.length = MAX_UA_RECORDS
    if (rec.isCodex && rec.userAgent) {
      this.latestRealCodexUA = {
        userAgent: rec.userAgent,
        originator: rec.originator || "",
        version: rec.version || "",
        capturedAt: rec.ts,
        clientKind: rec.clientKind,
      }
    }
    this.emit("event", { type: "ua:captured", record: rec, latestRealCodexUA: this.latestRealCodexUA })
    this.writeQueue = this.writeQueue.then(async () => {
      await mkdir(dirname(this.uaPath), { recursive: true })
      await appendFile(this.uaPath, JSON.stringify(rec) + "\n", "utf8")
    }).catch(() => {})
    return rec
  }

  async getUAState(forceProbe = false) {
    await this.ensureLoaded()
    const probe = await this.getLocalProbe(forceProbe)
    const uniqueUAs = new Map()
    for (const r of this.uaRecords) {
      const key = `${r.userAgent || "(empty)"}||${r.originator || ""}`
      const prev = uniqueUAs.get(key)
      if (prev) {
        prev.count++
        if (r.ts > prev.lastSeen) prev.lastSeen = r.ts
      } else {
        uniqueUAs.set(key, {
          userAgent: r.userAgent || "",
          originator: r.originator || "",
          version: r.version || "",
          clientKind: r.clientKind || "unknown",
          isCodex: Boolean(r.isCodex),
          count: 1,
          lastSeen: r.ts,
        })
      }
    }
    return {
      probe,
      latestRealCodexUA: this.latestRealCodexUA,
      records: this.uaRecords.slice(0, 80),
      uniqueUAs: [...uniqueUAs.values()].sort((a, b) => b.lastSeen - a.lastSeen),
    }
  }

  async clearUARecords() {
    await this.ensureLoaded()
    this.uaRecords = []
    this.latestRealCodexUA = null
    await this.writeQueue
    await unlink(this.uaPath).catch(() => {})
    this.emit("event", { type: "ua:cleared" })
  }

  async getConfig() {
    await this.ensureLoaded()
    await this.#reloadRulesIfChanged(false)
    return { config: this.config, compiledRules: this.compiledRules }
  }

  async saveConfig(nextRaw) {
    await this.ensureLoaded()
    const merged = mergeConfig(nextRaw)
    for (const r of merged.rules) {
      const v = validateRule(r)
      if (!v.ok) {
        const err = new Error(`Rule "${r.name || r.id}": ${v.error}`)
        err.statusCode = 400
        throw err
      }
    }
    this.config = merged
    this.compiledRules = compileRules(merged.rules)

    await mkdir(dirname(this.rulesPath), { recursive: true })
    const tmp = `${this.rulesPath}.${randomUUID()}.tmp`
    await writeFile(tmp, JSON.stringify(merged, null, 2) + "\n", "utf8")
    await rename(tmp, this.rulesPath)
    try {
      const st = await stat(this.rulesPath)
      this.lastRulesMtimeMs = st.mtimeMs
    } catch {}

    this.emit("event", { type: "rules:updated", config: merged })
    return merged
  }

  async resetConfig() {
    return this.saveConfig(defaultConfig())
  }

  recordStart(trace) {
    this.#insertMemory(trace)
    this.emit("event", { type: "trace:start", trace: this.toListItem(trace) })
    return trace
  }

  recordFinish(id, patch) {
    const existing = this.tracesById.get(id)
    const finalTrace = existing ? { ...existing, ...patch } : { id, ...patch }
    this.#insertMemory(finalTrace)
    this.emit("event", { type: "trace:done", trace: this.toListItem(finalTrace) })
    this.#enqueueAppend(finalTrace)
    return finalTrace
  }

  #insertMemory(trace) {
    const prevIdx = this.traces.findIndex((t) => t.id === trace.id)
    if (prevIdx >= 0) this.traces.splice(prevIdx, 1)
    this.traces.unshift(trace)
    this.tracesById.set(trace.id, trace)
    while (this.traces.length > MAX_MEMORY_TRACES) {
      const dropped = this.traces.pop()
      if (dropped) this.tracesById.delete(dropped.id)
    }
  }

  #enqueueAppend(trace) {
    this.writeQueue = this.writeQueue.then(async () => {
      await mkdir(dirname(this.tracesPath), { recursive: true })
      const line = JSON.stringify(trace) + "\n"
      const bytes = Buffer.byteLength(line)
      if (bytes > MAX_TRACE_FILE_BYTES) return
      try {
        const st = await stat(this.tracesPath)
        if (st.size + bytes > MAX_TRACE_FILE_BYTES) {
          await rename(this.tracesPath, this.tracesPath + ".1")
        }
      } catch (e) {
        if (e?.code !== "ENOENT") return
      }
      await appendFile(this.tracesPath, line, "utf8")
    }).catch(() => {})
  }

  async flushWrites() {
    await this.writeQueue
  }

  async clearTraces() {
    await this.ensureLoaded()
    this.traces = []
    this.tracesById.clear()
    await this.writeQueue
    await unlink(this.tracesPath).catch(() => {})
    await unlink(this.tracesPath + ".1").catch(() => {})
    this.emit("event", { type: "traces:cleared" })
  }

  toListItem(t) {
    return {
      id: t.id,
      startedAt: t.startedAt,
      finishedAt: t.finishedAt || null,
      latencyMs: t.latencyMs ?? null,
      status: t.status || "in_flight",
      mode: t.mode || "adapt",
      routeAction: t.routeAction || "adapt",
      clientFamily: t.clientFamily || "",
      clientSource: t.clientSource || "",
      protocol: t.protocol || "unknown",
      model: t.model || "",
      agent: t.agent || "unknown",
      caller: t.caller || null,
      kind: t.kind || "",
      origin: t.origin || "",
      stream: Boolean(t.stream),
      changed: Boolean(t.changed),
      applied: Boolean(t.applied),
      skippedReason: t.skippedReason || "",
      totalHits: Number(t.totalHits) || 0,
      ruleHits: Array.isArray(t.ruleHits)
        ? t.ruleHits.map((r) => ({ ruleId: r.ruleId, ruleName: r.ruleName, group: r.group, count: r.count }))
        : [],
      segmentCount: Array.isArray(t.segments) ? t.segments.length : 0,
      changedSegmentCount: Array.isArray(t.segments) ? t.segments.filter((s) => s.changed).length : 0,
      usage: t.output?.usage || null,
      outputPreview: String(t.output?.text || t.output?.error || "").slice(0, 140),
      toolCallCount: Array.isArray(t.output?.toolCalls) ? t.output.toolCalls.length : 0,
      queryPreview: String(t.query || "").slice(0, 120),
    }
  }

  async listTraces({ limit = 100, agent = "", modifiedOnly = false, q = "" } = {}) {
    await this.ensureLoaded()
    const normAgent = String(agent || "").trim().toLowerCase()
    const normQ = String(q || "").trim().toLowerCase()
    const cap = Math.max(1, Math.min(200, Number(limit) || 100))
    const out = []
    for (const t of this.traces) {
      if (normAgent && String(t.agent || "").toLowerCase() !== normAgent) continue
      if (modifiedOnly && !t.changed) continue
      if (normQ) {
        const hay = `${t.agent} ${t.clientFamily || ""} ${t.model} ${t.protocol} ${t.query || ""} ${(t.ruleHits || []).map((r) => r.ruleName).join(" ")}`.toLowerCase()
        if (!hay.includes(normQ)) continue
      }
      out.push(this.toListItem(t))
      if (out.length >= cap) break
    }
    return out
  }

  async getTrace(id) {
    await this.ensureLoaded()
    return this.tracesById.get(String(id || "")) || null
  }

  async getSummary() {
    await this.ensureLoaded()
    await this.#reloadRulesIfChanged(false)
    let modified = 0
    let passthroughCodex = 0
    let totalHits = 0
    let inFlight = 0
    let failed = 0
    let latencySum = 0
    let latencyCount = 0
    let inputTokens = 0
    let outputTokens = 0
    let cacheReadTokens = 0
    const agents = new Map()
    const topRules = new Map()

    for (const t of this.traces) {
      if (t.changed) modified++
      if (t.routeAction === "passthrough-codex") passthroughCodex++
      totalHits += Number(t.totalHits) || 0
      if (t.status === "in_flight") inFlight++
      else if (t.status === "error") failed++
      if (Number.isFinite(t.latencyMs)) {
        latencySum += t.latencyMs
        latencyCount++
      }
      const u = t.output?.usage
      if (u) {
        inputTokens += Number(u.inputTokens) || 0
        outputTokens += Number(u.outputTokens) || 0
        cacheReadTokens += Number(u.cacheReadTokens) || 0
      }
      const ag = String(t.agent || "unknown")
      agents.set(ag, (agents.get(ag) || 0) + 1)
      for (const h of t.ruleHits || []) {
        const prev = topRules.get(h.ruleId)
        if (prev) prev.count += h.count
        else topRules.set(h.ruleId, { ruleId: h.ruleId, ruleName: h.ruleName, group: h.group, count: h.count })
      }
    }

    return {
      enabled: this.config.enabled,
      mode: this.config.mode,
      targetModelPatterns: this.config.targetModelPatterns || [],
      passthroughNativeCodex: this.config.passthroughNativeCodex !== false,
      activeRules: this.compiledRules.length,
      totalRules: this.config.rules.length,
      totalRequests: this.traces.length,
      modifiedRequests: modified,
      passthroughCodex,
      totalHits,
      inFlight,
      failed,
      uaCapturedCount: this.uaRecords.length,
      avgLatencyMs: latencyCount ? Math.round(latencySum / latencyCount) : 0,
      tokens: { inputTokens, outputTokens, cacheReadTokens, totalTokens: inputTokens + outputTokens },
      agents: [...agents.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
      topRules: [...topRules.values()].sort((a, b) => b.count - a.count).slice(0, 12),
      dataDir: this.dataDir,
    }
  }
}
