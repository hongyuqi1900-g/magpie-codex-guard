// Two-layer client family & target-upstream classifier for Codex Guard.
// Core invariant for upstream GPT / Codex:
//   1. Native Codex clients (CLI / Desktop / ACP / VS Code) are ALWAYS passed through
//      untouched so Magpie's `firstLine(own) == firstLine(codex)` check and OpenAI's
//      prompt cache remain 100% intact.
//   2. Non-GPT upstreams (e.g. agy-cli/*, agy-tui/*, claude/*, gemini/*) are skipped
//      by default unless the user explicitly widens targetModelPatterns.

export const DEFAULT_TARGET_MODEL_PATTERNS = [
  "codex/*",
  "openai/*",
  "gpt-*",
  "o1*",
  "o3*",
  "o4*",
]

export const CLIENT_FAMILIES = [
  { id: "codex", label: "Codex (Native Passthrough)", zh: "Codex 原生客户端（自动直通）" },
  { id: "claude-code", label: "Claude Code / Agent SDK", zh: "Claude Code / Agent SDK" },
  { id: "antigravity", label: "Antigravity (agy)", zh: "Antigravity (agy)" },
  { id: "gemini-cli", label: "Gemini CLI", zh: "Gemini CLI" },
  { id: "opencode", label: "OpenCode", zh: "OpenCode" },
  { id: "cursor", label: "Cursor IDE", zh: "Cursor IDE" },
  { id: "ide-agent", label: "IDE / CLI Agent", zh: "其他编程 IDE / CLI" },
  { id: "chat-client", label: "Chat Client", zh: "对话客户端（Kelivo/Cherry 等）" },
  { id: "other", label: "Other / Unknown", zh: "其他 / 未知客户端" },
]

function normalizeAgentHeader(raw) {
  const s = String(raw || "").trim().toLowerCase()
  if (!s || s === "unknown") return ""
  if (s === "codex" || s.includes("codex")) return "codex"
  if (s === "claude" || s === "claude-code" || s.includes("claude-code") || s.includes("claude_code")) return "claude-code"
  if (s === "antigravity" || s === "agy" || s.includes("antigravity")) return "antigravity"
  if (s === "gemini-cli" || s === "gemini_cli" || s.includes("gemini-cli")) return "gemini-cli"
  if (s === "opencode" || s.includes("opencode")) return "opencode"
  if (s === "cursor" || s.includes("cursor")) return "cursor"
  if (/^(?:cline|roo|kilo|windsurf|trae|kiro|copilot|zed|aider|goose|amp|droid|qwen|kimi|devin|openhands|hermes|pi|workbuddy|openclaw|autoclaw)/i.test(s)) {
    return "ide-agent"
  }
  if (/^(?:kelivo|cherry|lobechat|open-?webui|chatbox|raycast|alma)/i.test(s)) {
    return "chat-client"
  }
  return ""
}

function collectSystemPreview(body) {
  if (!body || typeof body !== "object") return ""
  const chunks = []
  const push = (v) => {
    if (typeof v === "string" && v) chunks.push(v.slice(0, 6000))
  }
  if (typeof body.system === "string") push(body.system)
  else if (Array.isArray(body.system)) {
    for (const b of body.system) if (b?.type === "text") push(b.text)
  }
  if (typeof body.instructions === "string") push(body.instructions)
  const gemSys = body.systemInstruction || body.system_instruction
  if (gemSys && Array.isArray(gemSys.parts)) {
    for (const p of gemSys.parts) push(p?.text)
  }
  if (Array.isArray(body.messages)) {
    for (const m of body.messages.slice(0, 6)) {
      if (m?.role === "system" || m?.role === "developer") {
        if (typeof m.content === "string") push(m.content)
        else if (Array.isArray(m.content)) for (const b of m.content) if (b?.type === "text") push(b.text)
      }
    }
  }
  if (Array.isArray(body.input)) {
    for (const item of body.input.slice(0, 6)) {
      if (item?.role === "system" || item?.role === "developer") {
        if (typeof item.content === "string") push(item.content)
        else if (Array.isArray(item.content)) for (const b of item.content) push(b?.text)
      }
    }
  }
  return chunks.join("\n")
}

function collectFirstUserPreview(body) {
  if (!body || typeof body !== "object") return ""
  const chunks = []
  const push = (v) => { if (typeof v === "string" && v) chunks.push(v.slice(0, 2000)) }
  if (Array.isArray(body.contents)) {
    for (const c of body.contents.slice(0, 2)) {
      if (c?.role !== "model" && Array.isArray(c?.parts)) {
        for (const p of c.parts) push(p?.text)
      }
    }
  }
  if (Array.isArray(body.messages)) {
    for (const m of body.messages.slice(0, 2)) {
      if (m?.role === "user") {
        if (typeof m.content === "string") push(m.content)
        else if (Array.isArray(m.content)) for (const b of m.content) if (b?.type === "text") push(b.text)
      }
    }
  }
  return chunks.join("\n")
}

export function detectClientFamily(body, { agent = "", caller = null, toolNames = [] } = {}) {
  const fromCaller = normalizeAgentHeader(caller?.agent)
  if (fromCaller) return { family: fromCaller, source: "caller" }
  const fromAgent = normalizeAgentHeader(agent)
  if (fromAgent) return { family: fromAgent, source: "header" }

  const sys = collectSystemPreview(body)
  const usr = collectFirstUserPreview(body)
  const tools = new Set(Array.isArray(toolNames) ? toolNames : [])

  // 1. Native Codex CLI / Desktop (highest priority to guarantee untouched passthrough)
  if (
    /\bYou are Codex\b/i.test(sys) ||
    /running in the Codex CLI/i.test(sys) ||
    /Codex CLI is an open source project/i.test(sys) ||
    (/<permissions instructions>/i.test(sys) && /sandbox_mode/i.test(sys)) ||
    (tools.has("exec_command") && (tools.has("write_stdin") || tools.has("apply_patch"))) ||
    [...tools].some((n) => n.startsWith("mcp__codex_tui__"))
  ) {
    return { family: "codex", source: "fingerprint" }
  }

  // 2. Claude Code / Agent SDK
  if (
    /x-anthropic-billing-header:/i.test(sys) ||
    /You are Claude Code\b/i.test(sys) ||
    /Anthropic's official CLI for Claude/i.test(sys) ||
    /Claude Agent SDK/i.test(sys) ||
    (tools.has("Bash") && tools.has("Edit") && tools.has("Read") && (tools.has("Glob") || tools.has("Grep")))
  ) {
    return { family: "claude-code", source: "fingerprint" }
  }

  // 3. Antigravity (agy)
  if (
    /<identity>\s*You are Antigravity\b/i.test(sys) ||
    /\bYou are Antigravity\b/i.test(sys) ||
    (tools.has("invoke_subagent") && (tools.has("update_steps") || tools.has("manage_subagents"))) ||
    (/You are a conversation title generator\./i.test(sys) && /<USER_REQUEST>/i.test(usr)) ||
    (/<USER_REQUEST>[\s\S]*<\/USER_REQUEST>/.test(usr) && /<ADDITIONAL_METADATA>/i.test(usr))
  ) {
    return { family: "antigravity", source: "fingerprint" }
  }

  // 4. Gemini CLI
  if (
    /\bYou are Gemini CLI\b/i.test(sys) ||
    (/interactive CLI agent specializing in software engineering tasks/i.test(sys) &&
      tools.has("run_shell_command") && tools.has("replace")) ||
    (tools.has("run_shell_command") && tools.has("read_file") && tools.has("replace") && tools.has("list_directory"))
  ) {
    return { family: "gemini-cli", source: "fingerprint" }
  }

  // 5. OpenCode / Cursor / other known coding agents
  if (/\bYou are OpenCode\b/i.test(sys)) return { family: "opencode", source: "fingerprint" }
  if (/\bYou are Cursor\b|exclusively in Cursor/i.test(sys)) return { family: "cursor", source: "fingerprint" }
  if (/\bYou are (?:Cline|Roo Code|Roo|Kilo Code|Kilo|Cascade|Windsurf|Trae|Kiro|GitHub Copilot|Zed|Hermes Agent|Aider|goose|Amp|Droid|Qwen Code|Kimi CLI|Devin|OpenHands|OpenBot|OpenClaw|AutoClaw|WorkBuddy)\b/i.test(sys) || /DeepSeek Harness|running inside pi/i.test(sys)) {
    return { family: "ide-agent", source: "fingerprint" }
  }

  // 6. Chat clients (Kelivo / Cherry Studio / LobeChat / etc.)
  if (/\bYou are (?:Cherry Studio|LobeChat|Open WebUI|ChatBox|Raycast AI|Alma)\b/i.test(sys) || /<(?:user_profile|user_memory)\b/i.test(usr)) {
    return { family: "chat-client", source: "fingerprint" }
  }

  return { family: "other", source: "default" }
}

function wildcardToRegex(pattern) {
  const escaped = String(pattern || "")
    .trim()
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
  return new RegExp(`^${escaped}$`, "i")
}

// Check whether a requested model string targets an upstream GPT / Codex provider.
// Supports glob patterns such as "codex/*", "openai/*", "gpt-*", "group/gpt*", or "*".
export function matchesTargetModel(model, patterns = DEFAULT_TARGET_MODEL_PATTERNS) {
  const m = String(model || "").trim()
  const list = Array.isArray(patterns) && patterns.length ? patterns : DEFAULT_TARGET_MODEL_PATTERNS
  if (list.some((p) => String(p).trim() === "*")) return true
  if (!m) return false
  for (const raw of list) {
    const p = String(raw || "").trim()
    if (!p) continue
    if (wildcardToRegex(p).test(m)) return true
  }
  return false
}
