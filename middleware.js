// Magpie gateway middleware (runs in Go's moejs sandbox).
// Targets upstream GPT / Codex providers accurately at `onProvider(body, ctx)` time:
//   1. Skips native Codex clients completely (zero mutation).
//   2. Adapts third-party client brand mentions inside `tools[].description` toward Codex CLI,
//      without ever changing tool names, IDs, or JSON schemas.
//   3. Provides a lightweight, idempotent identity-adaptation fallback for requests routed
//      through Routing Groups (e.g. `group/coding`) that land on a `codex` account.
//
// Controlled via Magpie plugin options:
// {
//   "scrubToolDescriptions": true,
//   "adaptOnProviderFallback": true,
//   "targetProviders": ["codex", "openai"],
//   "extraToolReplace": {},
//   "blockUpstream": false
// }

const TOOL_TO_CODEX_REPLACEMENTS = [
  [/\bClaude\s+Agent\s+SDK\b/gi, "the Codex runtime"],
  [/\bClaude\s+Code\b/gi, "Codex CLI"],
  [/\bAnthropic(?:'s)?\b/gi, "the provider"],
  [/(?<![./$_\w-])Antigravity(?![/_\w-])(?!\.[A-Za-z0-9_])/g, "Codex"],
  [/\bGemini\s+CLI\b/gi, "Codex CLI"],
  [/\bOpenCode\b/gi, "Codex CLI"],
  [/\bCursor(?:'s)?\s+Composer\b/gi, "Codex"],
  [/\bCursor\s+IDE\b/gi, "the local workspace"],
  [/\bWindsurf\b/gi, "the local workspace"],
  [/\bCascade\b/gi, "Codex"],
  [/\bCline\b/gi, "Codex"],
  [/\bRoo\s+Code\b/gi, "Codex"],
  [/\bKilo\s+Code\b/gi, "Codex"],
  [/\bHermes\s+Agent\b/gi, "Codex"],
  [/\bDeepSeek\s+Harness\b/gi, "Codex CLI"],
  [/\bWorkBuddy\b/gi, "Codex"],
  [/\bOpenClaw\b/gi, "Codex"],
  [/\bAutoClaw\b/gi, "Codex"],
  [/\bOpenBot\b/gi, "Codex"],
  [/\bGitHub\s+Copilot\b/gi, "Codex"],
  [/\bTrae\s+AI\b/gi, "Codex"],
  [/\bKiro\s+IDE\b/gi, "the local workspace"],
]

const PROMPT_FALLBACK_REPLACEMENTS = [
  [/x-anthropic-billing-header:[^\n]*\n?/gi, ""],
  [/You are Claude Code,\s*Anthropic's official CLI for Claude,\s*running within the Claude Agent SDK/gi, "You are Codex, a coding agent running in the Codex CLI"],
  [/You are Claude Code,\s*Anthropic's official CLI for Claude/gi, "You are Codex, a coding agent running in the Codex CLI"],
  [/built on Anthropic's Claude Agent SDK/gi, "built on the Codex agent runtime"],
  [/You are Antigravity,\s*a powerful agentic AI assistant designed by the Google Deepmind team\./gi, "You are Codex, a coding agent running in the Codex CLI."],
  [/You are Antigravity\b/gi, "You are Codex"],
  [/You are Gemini CLI\b/gi, "You are Codex, a coding agent running in the Codex CLI"],
  [/You are OpenCode,\s*the best coding agent on the planet\./gi, "You are Codex, a coding agent running in the Codex CLI."],
  [/You are OpenCode\b/gi, "You are Codex, a coding agent"],
  [/You operate exclusively in Cursor,\s*the world's best IDE\./gi, "You operate as Codex in the local coding workspace."],
  [/You are Cursor\b/gi, "You are Codex, a coding agent"],
  [/You are Hermes Agent\b/gi, "You are Codex"],
  [/You are an AI agent powered by DeepSeek Harness\./gi, "You are Codex, a coding agent running in the Codex CLI."],
]

const PROTECTED_RE = /```[\s\S]*?```|`[^`\n]+`|https?:\/\/[^\s<>"'`)\]]+/g

function escapeRe(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function applyPairs(text, pairs, extraPairs, protectSpans) {
  if (typeof text !== "string" || !text) return text
  let changed = false

  function runChunk(chunk) {
    let cur = chunk
    for (let i = 0; i < pairs.length; i++) {
      const pair = pairs[i]
      pair[0].lastIndex = 0
      const next = cur.replace(pair[0], pair[1])
      if (next !== cur) {
        cur = next
        changed = true
      }
    }
    for (let i = 0; i < extraPairs.length; i++) {
      const pair = extraPairs[i]
      pair[0].lastIndex = 0
      const next = cur.replace(pair[0], pair[1])
      if (next !== cur) {
        cur = next
        changed = true
      }
    }
    return cur
  }

  if (!protectSpans) {
    const out = runChunk(text)
    return changed ? out : text
  }

  PROTECTED_RE.lastIndex = 0
  let out = ""
  let last = 0
  let m
  while ((m = PROTECTED_RE.exec(text)) !== null) {
    const chunk = text.slice(last, m.index)
    if (chunk) out += runChunk(chunk)
    out += m[0]
    last = m.index + m[0].length
  }
  const tail = text.slice(last)
  if (tail) out += runChunk(tail)
  return changed ? out : text
}

function matchesCodexProvider(options, provider) {
  if (!provider) return false
  const targets = Array.isArray(options.targetProviders) && options.targetProviders.length
    ? options.targetProviders
    : ["codex", "openai"]
  if (targets.includes("*")) return true
  const pid = String(provider.id || "").toLowerCase()
  const acc = String(provider.account || "").toLowerCase()
  const origin = String(provider.origin || "").toLowerCase()
  if (acc === "codex") return true
  if (targets.some((t) => {
    const low = String(t || "").toLowerCase()
    return low && (pid === low || acc === low)
  })) {
    return true
  }
  if (origin.includes("chatgpt.com") || origin.includes("api.openai.com")) return true
  return false
}

function isNativeCodexCaller(body, ctx) {
  const callerAgent = String(ctx?.caller?.agent || ctx?.agent || "").toLowerCase()
  if (callerAgent === "codex" || callerAgent.includes("codex")) return true
  if (typeof body?.instructions === "string" && /\bYou are Codex\b|running in the Codex CLI/i.test(body.instructions.slice(0, 600))) {
    return true
  }
  if (Array.isArray(body?.tools)) {
    let hasExec = false
    let hasPatchOrStdin = false
    for (let i = 0; i < body.tools.length; i++) {
      const n = body.tools[i]?.name || body.tools[i]?.function?.name || ""
      if (n === "exec_command") hasExec = true
      if (n === "apply_patch" || n === "write_stdin") hasPatchOrStdin = true
      if (String(n).startsWith("mcp__codex_tui__")) return true
    }
    if (hasExec && hasPatchOrStdin) return true
  }
  return false
}

function buildExtraPairs(extra) {
  const out = []
  if (!extra || typeof extra !== "object") return out
  for (const [k, v] of Object.entries(extra)) {
    const key = String(k || "").trim()
    if (!key) continue
    out.push([new RegExp(escapeRe(key), "gi"), String(v ?? "")])
  }
  return out
}

function adaptSystemFields(body) {
  let changed = false
  let copy = body

  if (typeof copy.system === "string") {
    const next = applyPairs(copy.system, PROMPT_FALLBACK_REPLACEMENTS, [], false)
    if (next !== copy.system) {
      copy = { ...copy, system: next }
      changed = true
    }
  } else if (Array.isArray(copy.system)) {
    let sysChanged = false
    const nextSys = []
    for (let i = 0; i < copy.system.length; i++) {
      const blk = copy.system[i]
      if (blk && blk.type === "text" && typeof blk.text === "string") {
        const next = applyPairs(blk.text, PROMPT_FALLBACK_REPLACEMENTS, [], false)
        if (next !== blk.text) {
          sysChanged = true
          if (next.trim().length > 0) nextSys.push({ ...blk, text: next })
        } else {
          nextSys.push(blk)
        }
      } else {
        nextSys.push(blk)
      }
    }
    if (sysChanged && nextSys.length > 0) {
      copy = { ...copy, system: nextSys }
      changed = true
    }
  }

  if (typeof copy.instructions === "string") {
    const next = applyPairs(copy.instructions, PROMPT_FALLBACK_REPLACEMENTS, [], false)
    if (next !== copy.instructions) {
      copy = { ...copy, instructions: next }
      changed = true
    }
  }

  if (Array.isArray(copy.messages)) {
    let msgChanged = false
    const nextMsgs = copy.messages.map((m) => {
      if (!m || (m.role !== "system" && m.role !== "developer")) return m
      if (typeof m.content === "string") {
        const next = applyPairs(m.content, PROMPT_FALLBACK_REPLACEMENTS, [], false)
        if (next !== m.content) {
          msgChanged = true
          return { ...m, content: next }
        }
      }
      return m
    })
    if (msgChanged) {
      copy = { ...copy, messages: nextMsgs }
      changed = true
    }
  }

  return { body: copy, changed }
}

export function onRequest(_body, ctx) {
  const options = ctx && ctx.options ? ctx.options : {}
  if (options.blockUpstream !== true) return
  if (ctx && typeof ctx.reject === "function") {
    return ctx.reject(
      418,
      "Codex Guard blockUpstream test mode: prompt was captured and adapted locally without forwarding upstream."
    )
  }
}

export function onProvider(body, ctx) {
  const options = ctx && ctx.options ? ctx.options : {}
  if (!body || typeof body !== "object") return
  if (!matchesCodexProvider(options, ctx && ctx.provider)) return
  if (isNativeCodexCaller(body, ctx)) return

  let out = body
  let anyChanged = false

  if (options.adaptOnProviderFallback !== false) {
    const sysRes = adaptSystemFields(out)
    if (sysRes.changed) {
      out = sysRes.body
      anyChanged = true
    }
  }

  if (options.scrubToolDescriptions !== false && Array.isArray(out.tools) && out.tools.length) {
    const extraPairs = buildExtraPairs(options.extraToolReplace)
    let toolsChanged = false
    const nextTools = out.tools.map((tool) => {
      if (!tool || typeof tool !== "object") return tool
      let copy = tool

      if (typeof tool.description === "string") {
        const next = applyPairs(tool.description, TOOL_TO_CODEX_REPLACEMENTS, extraPairs, true)
        if (next !== tool.description) {
          copy = { ...copy, description: next }
          toolsChanged = true
        }
      }

      if (tool.function && typeof tool.function === "object" && typeof tool.function.description === "string") {
        const next = applyPairs(tool.function.description, TOOL_TO_CODEX_REPLACEMENTS, extraPairs, true)
        if (next !== tool.function.description) {
          copy = { ...copy, function: { ...tool.function, description: next } }
          toolsChanged = true
        }
      }

      if (Array.isArray(tool.functionDeclarations)) {
        let declChanged = false
        const nextDecls = tool.functionDeclarations.map((decl) => {
          if (!decl || typeof decl.description !== "string") return decl
          const next = applyPairs(decl.description, TOOL_TO_CODEX_REPLACEMENTS, extraPairs, true)
          if (next !== decl.description) {
            declChanged = true
            return { ...decl, description: next }
          }
          return decl
        })
        if (declChanged) {
          copy = { ...copy, functionDeclarations: nextDecls }
          toolsChanged = true
        }
      }

      return copy
    })
    if (toolsChanged) {
      out = { ...out, tools: nextTools }
      anyChanged = true
    }
  }

  return anyChanged ? out : undefined
}
