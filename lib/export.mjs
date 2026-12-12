// Formats a captured trace into a compact Markdown audit report for AI inspection.

function fenceFor(text, lang = "text") {
  const s = String(text ?? "")
  let maxRun = 2
  for (const m of s.matchAll(/`+/g)) {
    if (m[0].length > maxRun) maxRun = m[0].length
  }
  const fence = "`".repeat(maxRun + 1)
  return `${fence}${lang}\n${s}\n${fence}`
}

function renderUnifiedDiff(diff) {
  if (!diff || !diff.changed) return ""
  const rows = diff.compactRows || diff.rows || []
  const lines = []
  for (const r of rows) {
    if (r.kind === "gap") {
      lines.push(`@@ ... ${r.skipped} unchanged lines omitted ... @@`)
      continue
    }
    const leftText = (r.left || []).map((c) => c.text).join("")
    const rightText = (r.right || []).map((c) => c.text).join("")
    if (r.kind === "eq") lines.push(`  ${leftText}`)
    else if (r.kind === "del") lines.push(`- ${leftText}`)
    else if (r.kind === "add") lines.push(`+ ${rightText}`)
    else if (r.kind === "mod") {
      lines.push(`- ${leftText}`)
      lines.push(`+ ${rightText}`)
    }
  }
  return lines.join("\n")
}

function escapeCell(s) {
  return String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, "↵")
}

function sampleClip(s) {
  const str = String(s ?? "")
  return str.length > 80 ? str.slice(0, 80) + "…" : str
}

export function formatTraceMarkdown(trace) {
  if (!trace || typeof trace !== "object") return ""
  const out = []
  const segs = Array.isArray(trace.segments) ? trace.segments : []
  const changedSegs = segs.filter((s) => s.changed).length
  const statusLabel = trace.status === "error"
    ? "upstream_error_or_disconnected"
    : trace.status === "in_flight"
      ? "in_flight"
      : "ok"

  out.push("# Codex Guard Request Audit")
  out.push("")
  out.push(`- **Trace ID**: \`${trace.id || "-"}\`${trace.pluginVersion ? ` | **Plugin**: \`v${trace.pluginVersion}\`` : ""}`)
  out.push(`- **Time**: ${trace.startedAt ? new Date(trace.startedAt).toISOString() : "-"} | **Latency**: ${trace.latencyMs != null ? `${trace.latencyMs} ms` : "in_flight"}`)
  out.push(`- **Client (Agent)**: \`${trace.agent || "unknown"}\`${trace.clientFamily ? ` (detected: \`${trace.clientFamily}\` via \`${trace.clientSource || "default"}\`)` : ""} | **Protocol**: \`${trace.protocol || "unknown"}\` | **Model**: \`${trace.model || "-"}\``)
  out.push(`- **Mode**: \`${trace.mode || "adapt"}\`${trace.routeAction ? ` → **Action**: \`${trace.routeAction}\`` : ""} | **Applied**: \`${Boolean(trace.applied)}\` | **Status**: \`${statusLabel}\``)
  out.push(`- **Adaptation**: \`${Number(trace.totalHits) || 0}\` hits across \`${changedSegs} / ${segs.length}\` segments${trace.skippedReason ? ` (skipped: \`${trace.skippedReason}\`)` : ""}`)
  if (trace.cwd) out.push(`- **Working Dir**: \`${trace.cwd}\``)
  const u = trace.output?.usage
  if (u && u.totalTokens) {
    out.push(`- **Tokens**: input=\`${u.inputTokens}\`, output=\`${u.outputTokens}\`, cache_read=\`${u.cacheReadTokens}\``)
  }
  if (Array.isArray(trace.toolNames) && trace.toolNames.length) {
    const preview = trace.toolNames.slice(0, 60).map((n) => `\`${n}\``).join(", ")
    const extra = trace.toolNames.length > 60 ? ` ... (+${trace.toolNames.length - 60} more)` : ""
    out.push(`- **Declared Tools (${trace.toolNames.length})**: ${preview}${extra}`)
  }

  const hits = Array.isArray(trace.ruleHits) ? trace.ruleHits : []
  out.push("")
  out.push("## Rule Hits")
  if (!hits.length) {
    out.push("_No rules matched._")
  } else {
    out.push("| Rule ID | Rule Name | Group | Scopes | Hits | Sample |")
    out.push("|---|---|---|---|---:|---|")
    for (const h of hits) {
      const sample = h.samples?.[0]
        ? `\`${escapeCell(sampleClip(h.samples[0].from))}\` → ${h.samples[0].to === "" ? "*(deleted)*" : `\`${escapeCell(sampleClip(h.samples[0].to))}\``}`
        : "-"
      out.push(`| \`${escapeCell(h.ruleId)}\` | ${escapeCell(h.ruleName)} | \`${escapeCell(h.group)}\` | \`${escapeCell((h.scopes || []).join(","))}\` | ${h.count} | ${sample} |`)
    }
  }

  out.push("")
  out.push("## Segments (Diff & Outgoing Payload)")
  if (!segs.length) {
    out.push("_No text segments captured._")
  } else {
    segs.forEach((seg, idx) => {
      const stateTag = seg.changed
        ? `CHANGED ×${seg.hitCount} (${seg.beforeChars} → ${seg.afterChars} chars)`
        : `UNCHANGED (${seg.beforeChars} chars)`
      out.push("")
      out.push(`### ${idx + 1}. ${seg.label} [\`${seg.scope}\`] — ${stateTag}`)
      if (seg.changed) {
        const diffText = renderUnifiedDiff(seg.diff)
        if (diffText) out.push(fenceFor(diffText, "diff"))
        out.push(fenceFor(seg.after, "text"))
      } else {
        out.push(fenceFor(seg.before, "text"))
      }
    })
  }

  return out.join("\n")
}
