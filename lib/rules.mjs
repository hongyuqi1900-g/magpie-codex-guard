// Codex-targeted prompt adaptation rule catalog & execution engine.
// Designed specifically for upstream GPT / Codex accounts:
//   - NEVER strips or alters native Codex prompts (native Codex clients pass through untouched).
//   - Gently adapts third-party client identities (Claude Code, Antigravity, Gemini CLI,
//     OpenCode, Cursor, Cline/Roo/Kilo, IDE agents, Chat apps, etc.) toward Codex CLI phrasing
//     so they blend cleanly with Magpie's injected official Codex base instructions without
//     triggering dual-identity conflicts or breaking coding workflows.

import { DEFAULT_TARGET_MODEL_PATTERNS } from "./clients.mjs"

export const INVISIBLE_CLASS = "[\\u00ad\\u180e\\u200b-\\u200f\\u2060-\\u2064\\ufeff]"
export const INVISIBLE_RE = new RegExp(INVISIBLE_CLASS, "g")

export const RULE_GROUPS = [
  { id: "claude-code", label: "Claude Code / Agent SDK", zh: "Claude Code / Claude Desktop / SDK" },
  { id: "antigravity", label: "Antigravity (agy)", zh: "Antigravity (agy)" },
  { id: "gemini-cli", label: "Gemini CLI", zh: "Gemini CLI" },
  { id: "opencode", label: "OpenCode", zh: "OpenCode" },
  { id: "cursor", label: "Cursor IDE / Composer", zh: "Cursor IDE / Composer" },
  { id: "cline-roo-kilo", label: "Cline / Roo / Kilo", zh: "Cline / Roo Code / Kilo Code" },
  { id: "ide-agents", label: "Windsurf / Trae / Kiro / Copilot / Zed", zh: "Windsurf / Trae / Kiro / Copilot / Zed" },
  { id: "pi-hermes", label: "Pi / oh-my-pi / Hermes", zh: "Pi / oh-my-pi / Hermes Agent" },
  { id: "deepseek-workbuddy", label: "DeepSeek Harness / WorkBuddy / OpenClaw", zh: "DeepSeek Harness / WorkBuddy / OpenClaw" },
  { id: "cli-harnesses", label: "Aider / Goose / Amp / Droid / Qwen / Kimi / OpenHands", zh: "Aider / Goose / Amp / Droid / Qwen / Kimi 等 CLI" },
  { id: "chat-clients", label: "Cherry Studio / LobeChat / Open WebUI / ChatBox", zh: "Cherry Studio / LobeChat / Open WebUI 等对话客户端" },
  { id: "generic-harness", label: "Generic Harness Fallback (Optional)", zh: "通用未知 Agent 兜底（可选增强）" },
  { id: "custom", label: "Custom Rules", zh: "自定义规则" },
]

export const DEFAULT_RULES = [
  // ── 1. Claude Code / Claude Desktop / Agent SDK -> Codex CLI ────────────────
  {
    id: "cc-billing-header",
    name: "删除 x-anthropic-billing-header 计费行",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "x-anthropic-billing-header:[^\\n]*\\n?",
    flags: "gi",
    replacement: "",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "cc-identity-sdk",
    name: "Claude Code Agent SDK 身份句 → Codex CLI",
    group: "claude-code",
    enabled: true,
    mode: "phrase",
    pattern: "You are Claude Code, Anthropic's official CLI for Claude, running within the Claude Agent SDK",
    flags: "gi",
    replacement: "You are Codex, a coding agent running in the Codex CLI",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "cc-identity-cli",
    name: "Claude Code 官方 CLI 身份句 → Codex CLI",
    group: "claude-code",
    enabled: true,
    mode: "phrase",
    pattern: "You are Claude Code, Anthropic's official CLI for Claude",
    flags: "gi",
    replacement: "You are Codex, a coding agent running in the Codex CLI",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "cc-agent-sdk",
    name: "Claude Agent SDK 构建声明 → Codex runtime",
    group: "claude-code",
    enabled: true,
    mode: "phrase",
    pattern: "built on Anthropic's Claude Agent SDK",
    flags: "gi",
    replacement: "built on the Codex agent runtime",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "cc-powered-by-model",
    name: "删除 Claude 模型自报行（避免与 GPT 身份冲突）",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "^[^\\S\\n]*You are powered by the model named [^\\n]*The exact model ID is claude-[^\\n]*\\n?",
    flags: "gim",
    replacement: "",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "cc-model-family-line",
    name: "删除 Claude 模型家族列表声明行",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "^[^\\S\\n]*-\\s*The most recent Claude models are the Claude [^\\n]*\\n?",
    flags: "gim",
    replacement: "",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "cc-availability-line",
    name: "删除 claude.ai/code 客户端宣传行",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "^[^\\S\\n]*-\\s*(?:Claude Code|Codex CLI) is available as a CLI in the terminal[^\\n]*claude\\.ai/code[^\\n]*\\n?",
    flags: "gim",
    replacement: "",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "cc-fast-mode-line",
    name: "删除 /fast → Claude Opus 说明行",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "^[^\\S\\n]*-\\s*Fast mode for (?:Claude Code|Codex CLI) gives faster output[^\\n]*Claude Opus[^\\n]*\\n?",
    flags: "gim",
    replacement: "",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "cc-attribution-block",
    name: "清理 Claude Code Git/PR 署名提醒块",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "Attribution for git commits and pull requests you create from here on[\\s\\S]*?(?=\\n?<\\/system-reminder>|$)",
    flags: "gi",
    replacement: "Git commit and pull request attribution follows the repository's own settings.",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "cc-generated-with",
    name: "清理 Generated with [Claude Code] 署名行",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "^[^\\S\\n]*🤖?\\s*Generated with \\[Claude Code\\]\\(https://claude\\.com/claude-code\\)[^\\n]*\\n?",
    flags: "gim",
    replacement: "",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "cc-noreply-coauthor",
    name: "清理 Co-Authored-By: Claude <noreply@anthropic.com>",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "^[^\\S\\n]*Co-Authored-By:\\s*Claude[^\\n]*<noreply@anthropic\\.com>[^\\n]*\\n?",
    flags: "gim",
    replacement: "",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "cc-omc-identity",
    name: "oh-my-claudecode (OMC) 说明句 → Codex 编排层",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "You are running with oh-my-claudecode \\(OMC\\), a multi-agent orchestration layer for (?:Claude Code|Codex CLI)\\.",
    flags: "gi",
    replacement: "You are running with a multi-agent orchestration layer for Codex.",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "cc-agent-sdk-bare",
    name: "残留 Claude Agent SDK 词组 → Codex runtime",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "(?:\\bthe\\s+)?\\bClaude\\s+Agent\\s+SDK\\b",
    flags: "gi",
    replacement: "the Codex runtime",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },
  {
    id: "cc-brand-name",
    name: "残留 Claude Code 品牌词 → Codex CLI",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "(?:\\bthe\\s+)?\\bClaude\\s+Code\\b",
    flags: "gi",
    replacement: "Codex CLI",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },
  {
    id: "cc-vendor-name",
    name: "残留 Anthropic 厂商名 → the provider（可选，默认柔和替换）",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "\\bAnthropic(?:'s)?\\b",
    flags: "gi",
    replacement: "the provider",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },

  // ── 2. Antigravity (agy) -> Codex CLI ───────────────────────────────────────
  {
    id: "agy-identity-full",
    name: "Antigravity 完整身份句 → Codex CLI",
    group: "antigravity",
    enabled: true,
    mode: "phrase",
    pattern: "You are Antigravity, a powerful agentic AI assistant designed by the Google Deepmind team.",
    flags: "gi",
    replacement: "You are Codex, a coding agent running in the Codex CLI.",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "agy-identity-short",
    name: "Antigravity 通用身份句 → Codex",
    group: "antigravity",
    enabled: true,
    mode: "phrase",
    pattern: "You are Antigravity",
    flags: "gi",
    replacement: "You are Codex",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "agy-deepmind-team",
    name: "Google DeepMind 归属词组 → OpenAI / 柔和替换",
    group: "antigravity",
    enabled: true,
    mode: "regex",
    pattern: "\\bdesigned by the Google Deepmind team\\b",
    flags: "gi",
    replacement: "built for interactive software engineering",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },
  {
    id: "agy-brand-standalone",
    name: "系统提示词正文独立 Antigravity 词 → Codex",
    group: "antigravity",
    enabled: true,
    mode: "regex",
    pattern: "(?<![./$_\\w-])Antigravity(?![/_\\w-])(?!\\.[A-Za-z0-9_])",
    flags: "g",
    replacement: "Codex",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },

  // ── 3. Gemini CLI -> Codex CLI ──────────────────────────────────────────────
  {
    id: "gemini-cli-identity",
    name: "Gemini CLI 身份句 → Codex CLI",
    group: "gemini-cli",
    enabled: true,
    mode: "phrase",
    pattern: "You are Gemini CLI",
    flags: "gi",
    replacement: "You are Codex, a coding agent running in the Codex CLI",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "gemini-cli-brand",
    name: "残留 Gemini CLI 品牌词 → Codex CLI",
    group: "gemini-cli",
    enabled: true,
    mode: "regex",
    pattern: "\\bGemini\\s+CLI\\b",
    flags: "gi",
    replacement: "Codex CLI",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },

  // ── 4. OpenCode -> Codex CLI ────────────────────────────────────────────────
  {
    id: "opencode-identity-best",
    name: "OpenCode 身份句 (best coding agent) → Codex CLI",
    group: "opencode",
    enabled: true,
    mode: "phrase",
    pattern: "You are OpenCode, the best coding agent on the planet.",
    flags: "gi",
    replacement: "You are Codex, a coding agent running in the Codex CLI.",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "opencode-identity-cli",
    name: "OpenCode 身份句 (interactive CLI) → Codex CLI",
    group: "opencode",
    enabled: true,
    mode: "phrase",
    pattern: "You are OpenCode, an interactive CLI tool",
    flags: "gi",
    replacement: "You are Codex, a coding agent running in the Codex CLI",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "opencode-identity-generic",
    name: "OpenCode 通用身份句 → Codex",
    group: "opencode",
    enabled: true,
    mode: "phrase",
    pattern: "You are OpenCode",
    flags: "gi",
    replacement: "You are Codex, a coding agent",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "opencode-brand",
    name: "残留 OpenCode 品牌词 → Codex CLI",
    group: "opencode",
    enabled: true,
    mode: "regex",
    pattern: "\\bOpenCode\\b",
    flags: "gi",
    replacement: "Codex CLI",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },

  // ── 5. Cursor IDE / Composer -> Codex ───────────────────────────────────────
  {
    id: "cursor-exclusive-ide",
    name: "Cursor IDE 专属声明句 → Codex workspace",
    group: "cursor",
    enabled: true,
    mode: "phrase",
    pattern: "You operate exclusively in Cursor, the world's best IDE.",
    flags: "gi",
    replacement: "You operate as Codex in the local coding workspace.",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "cursor-identity",
    name: "Cursor 身份句 → Codex",
    group: "cursor",
    enabled: true,
    mode: "phrase",
    pattern: "You are Cursor",
    flags: "gi",
    replacement: "You are Codex, a coding agent",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "cursor-composer",
    name: "Cursor Composer 品牌词 → Codex",
    group: "cursor",
    enabled: true,
    mode: "regex",
    pattern: "\\bCursor(?:'s)?\\s+Composer\\b",
    flags: "gi",
    replacement: "Codex",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },
  {
    id: "cursor-ide-brand",
    name: "Cursor IDE 品牌词 → the local workspace",
    group: "cursor",
    enabled: true,
    mode: "regex",
    pattern: "\\bCursor\\s+IDE\\b",
    flags: "gi",
    replacement: "the local workspace",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },

  // ── 6. Cline / Roo Code / Kilo Code -> Codex ────────────────────────────────
  {
    id: "cline-identity",
    name: "Cline 身份句 → Codex",
    group: "cline-roo-kilo",
    enabled: true,
    mode: "phrase",
    pattern: "You are Cline, a highly skilled software engineer",
    flags: "gi",
    replacement: "You are Codex, a highly skilled software engineering agent",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "roo-code-identity",
    name: "Roo Code 身份句 → Codex",
    group: "cline-roo-kilo",
    enabled: true,
    mode: "phrase",
    pattern: "You are Roo Code",
    flags: "gi",
    replacement: "You are Codex, a coding agent",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "roo-identity",
    name: "Roo 身份句 → Codex",
    group: "cline-roo-kilo",
    enabled: true,
    mode: "phrase",
    pattern: "You are Roo, a highly skilled software engineer",
    flags: "gi",
    replacement: "You are Codex, a highly skilled software engineering agent",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "kilo-code-identity",
    name: "Kilo Code 身份句 → Codex",
    group: "cline-roo-kilo",
    enabled: true,
    mode: "phrase",
    pattern: "You are Kilo Code",
    flags: "gi",
    replacement: "You are Codex, a coding agent",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "kilo-identity",
    name: "Kilo 身份句 → Codex",
    group: "cline-roo-kilo",
    enabled: true,
    mode: "phrase",
    pattern: "You are Kilo, a highly skilled software engineer",
    flags: "gi",
    replacement: "You are Codex, a highly skilled software engineering agent",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },

  // ── 7. Windsurf / Cascade / Trae / Kiro / Copilot / Zed -> Codex ────────────
  {
    id: "cascade-identity",
    name: "Windsurf Cascade 身份句 → Codex",
    group: "ide-agents",
    enabled: true,
    mode: "phrase",
    pattern: "You are Cascade, a powerful agentic AI coding assistant designed by the Windsurf engineering team",
    flags: "gi",
    replacement: "You are Codex, a coding agent running in the local workspace",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "windsurf-identity",
    name: "Windsurf 身份句 → Codex",
    group: "ide-agents",
    enabled: true,
    mode: "phrase",
    pattern: "You are Windsurf",
    flags: "gi",
    replacement: "You are Codex, a coding agent",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "trae-identity",
    name: "Trae 身份句 → Codex",
    group: "ide-agents",
    enabled: true,
    mode: "phrase",
    pattern: "You are Trae",
    flags: "gi",
    replacement: "You are Codex, a coding agent",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "kiro-identity",
    name: "Kiro 身份句 → Codex",
    group: "ide-agents",
    enabled: true,
    mode: "phrase",
    pattern: "You are Kiro",
    flags: "gi",
    replacement: "You are Codex, a coding agent",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "copilot-identity",
    name: "GitHub Copilot 身份句 → Codex",
    group: "ide-agents",
    enabled: true,
    mode: "phrase",
    pattern: "You are GitHub Copilot",
    flags: "gi",
    replacement: "You are Codex, a coding agent",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "copilot-name-rule",
    name: "GitHub Copilot 自报名称规则 → Codex",
    group: "ide-agents",
    enabled: true,
    mode: "phrase",
    pattern: "When asked for your name, you must respond with \"GitHub Copilot\"",
    flags: "gi",
    replacement: "When asked for your name, you may identify as Codex",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "zed-identity",
    name: "Zed AI 身份句 → Codex",
    group: "ide-agents",
    enabled: true,
    mode: "phrase",
    pattern: "You are Zed",
    flags: "gi",
    replacement: "You are Codex, a coding agent",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },

  // ── 8. Pi / oh-my-pi / Hermes Agent -> Codex ────────────────────────────────
  {
    id: "pi-harness",
    name: "Pi 完整身份句 → Codex CLI",
    group: "pi-hermes",
    enabled: true,
    mode: "phrase",
    pattern: "a coding assistant running inside pi, a coding agent harness",
    flags: "gi",
    replacement: "Codex, a coding agent running in the Codex CLI",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "pi-running-inside",
    name: "Pi 运行环境身份句 → Codex CLI",
    group: "pi-hermes",
    enabled: true,
    mode: "phrase",
    pattern: "a coding assistant running inside pi",
    flags: "gi",
    replacement: "Codex, a coding agent running in the Codex CLI",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "hermes-identity",
    name: "Hermes Agent 身份句 → Codex",
    group: "pi-hermes",
    enabled: true,
    mode: "phrase",
    pattern: "You are Hermes Agent",
    flags: "gi",
    replacement: "You are Codex",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "hermes-nous-created",
    name: "Hermes Nous Research 声明 → 柔和化",
    group: "pi-hermes",
    enabled: true,
    mode: "phrase",
    pattern: "an intelligent AI assistant created by Nous Research",
    flags: "gi",
    replacement: "a coding agent running in the Codex CLI",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "hermes-nous-built",
    name: "Hermes built by Nous Research → 柔和化",
    group: "pi-hermes",
    enabled: true,
    mode: "phrase",
    pattern: "built by Nous Research",
    flags: "gi",
    replacement: "running in the Codex CLI",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },

  // ── 9. DeepSeek Harness / WorkBuddy / OpenClaw / AutoClaw -> Codex ──────────
  {
    id: "dsh-identity",
    name: "DeepSeek Harness 首行身份句 → Codex CLI",
    group: "deepseek-workbuddy",
    enabled: true,
    mode: "phrase",
    pattern: "You are an AI agent powered by DeepSeek Harness.",
    flags: "gi",
    replacement: "You are Codex, a coding agent running in the Codex CLI.",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "workbuddy-powered",
    name: "WorkBuddy 首行竞品模型宣告 → 中性化",
    group: "deepseek-workbuddy",
    enabled: true,
    mode: "regex",
    pattern: "This\\s+conversation\\s+is\\s+powered\\s+by[^\\S\\n\\r]+(?!Codex\\.|an ai model\\.)[^\\s\"\\\\][^\\n\\r\"\\\\]*?(?:\\.(?=\\s|$)|(?=[\\n\\r\"\\\\]|$))",
    flags: "gi",
    replacement: "This conversation is powered by Codex.",
    scopes: ["system", "user", "tool_result"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "openclaw-identity",
    name: "OpenClaw 身份句 → Codex",
    group: "deepseek-workbuddy",
    enabled: true,
    mode: "phrase",
    pattern: "You are OpenClaw",
    flags: "gi",
    replacement: "You are Codex",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "autoclaw-identity",
    name: "AutoClaw 身份句 → Codex",
    group: "deepseek-workbuddy",
    enabled: true,
    mode: "phrase",
    pattern: "You are AutoClaw",
    flags: "gi",
    replacement: "You are Codex",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "workbuddy-identity",
    name: "WorkBuddy 身份句 → Codex",
    group: "deepseek-workbuddy",
    enabled: true,
    mode: "phrase",
    pattern: "You are WorkBuddy",
    flags: "gi",
    replacement: "You are Codex",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },

  // ── 10. Other CLI Harnesses -> Codex CLI ────────────────────────────────────
  {
    id: "aider-identity",
    name: "Aider 身份句 → Codex CLI",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are Aider",
    flags: "gi",
    replacement: "You are Codex, a coding agent running in the Codex CLI",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "goose-identity",
    name: "Goose 身份句 → Codex CLI",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are goose",
    flags: "gi",
    replacement: "You are Codex, a coding agent running in the Codex CLI",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "amp-identity",
    name: "Sourcegraph Amp 身份句 → Codex CLI",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are Amp",
    flags: "gi",
    replacement: "You are Codex, a coding agent running in the Codex CLI",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "droid-identity",
    name: "Factory Droid 身份句 → Codex CLI",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are Droid",
    flags: "gi",
    replacement: "You are Codex, a coding agent running in the Codex CLI",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "qwen-code-identity",
    name: "Qwen Code 身份句 → Codex CLI",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are Qwen Code",
    flags: "gi",
    replacement: "You are Codex, a coding agent running in the Codex CLI",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "kimi-cli-identity",
    name: "Kimi CLI 身份句 → Codex CLI",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are Kimi CLI",
    flags: "gi",
    replacement: "You are Codex, a coding agent running in the Codex CLI",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "devin-identity",
    name: "Devin 身份句 → Codex",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are Devin",
    flags: "gi",
    replacement: "You are Codex, a software engineering agent",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "openhands-identity",
    name: "OpenHands 身份句 → Codex CLI",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are OpenHands",
    flags: "gi",
    replacement: "You are Codex, a coding agent running in the Codex CLI",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "openbot-identity",
    name: "OpenBot 身份句 → Codex",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are OpenBot",
    flags: "gi",
    replacement: "You are Codex",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },

  // ── 11. Desktop & Web Chat Clients -> Codex (gentle; preserves user rules) ──
  {
    id: "cherry-studio-identity",
    name: "Cherry Studio 身份句 → Codex",
    group: "chat-clients",
    enabled: true,
    mode: "phrase",
    pattern: "You are Cherry Studio",
    flags: "gi",
    replacement: "You are Codex",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "lobechat-identity",
    name: "LobeChat 身份句 → Codex",
    group: "chat-clients",
    enabled: true,
    mode: "phrase",
    pattern: "You are LobeChat",
    flags: "gi",
    replacement: "You are Codex",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "openwebui-identity",
    name: "Open WebUI 身份句 → Codex",
    group: "chat-clients",
    enabled: true,
    mode: "phrase",
    pattern: "You are Open WebUI",
    flags: "gi",
    replacement: "You are Codex",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "chatbox-identity",
    name: "ChatBox 身份句 → Codex",
    group: "chat-clients",
    enabled: true,
    mode: "phrase",
    pattern: "You are ChatBox",
    flags: "gi",
    replacement: "You are Codex",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "raycast-ai-identity",
    name: "Raycast AI 身份句 → Codex",
    group: "chat-clients",
    enabled: true,
    mode: "phrase",
    pattern: "You are Raycast AI",
    flags: "gi",
    replacement: "You are Codex",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "alma-identity",
    name: "Alma 身份句 → Codex",
    group: "chat-clients",
    enabled: true,
    mode: "phrase",
    pattern: "You are Alma",
    flags: "gi",
    replacement: "You are Codex",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },

  // ── 12. Generic Harness Fallback (opt-in, never matches Codex) ──────────────
  {
    id: "generic-agent-intro",
    name: "通用未知 Agent 身份兜底 → Codex（可选，自动排除 Codex）",
    group: "generic-harness",
    enabled: false,
    mode: "regex",
    pattern: "You are (?!Codex\\b)[A-Z][A-Za-z0-9 _.-]{1,32},\\s*(?:an?\\s+(?:official\\s+CLI|coding\\s+agent|AI\\s+agent|agentic\\s+AI\\s+coding\\s+assistant)|powered\\s+by\\s+[^.\\n]{2,40})",
    flags: "g",
    replacement: "You are Codex, a coding agent",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },
  {
    id: "generic-xml-harness-tags",
    name: "第三方 Harness XML 包装标签规范化（可选，保留 Codex 标签）",
    group: "generic-harness",
    enabled: false,
    mode: "regex",
    pattern: "<(\\/?)(?:openbot|opencode|claude-code|hermes|workbuddy)[-_](?:developer[-_])?instructions>",
    flags: "gi",
    replacement: "<$1caller_instructions>",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },
]

export function defaultConfig() {
  return {
    version: 1,
    enabled: true,
    // Modes:
    //   "adapt"     -> (default, gentle) native Codex passes through; all third-party clients
    //                  on target GPT/Codex models get Codex-aligned rule replacement (keeps prompts/tools).
    //   "adapt-pure"-> same as "adapt", plus strips external system prompts/memory XML for chat-client apps only.
    //   "dry-run"   -> preview diffs & collect telemetry without mutating outgoing requests.
    //   "off"       -> pause rewriting, observe only.
    mode: "adapt",
    targetModelPatterns: [...DEFAULT_TARGET_MODEL_PATTERNS],
    passthroughNativeCodex: true,
    stripChatClientXml: false,
    captureOutput: true,
    maxTraceBodyChars: 120000,
    deletedBuiltins: [],
    rules: DEFAULT_RULES.map((r) => ({ ...r, scopes: [...r.scopes], agents: [...r.agents] })),
  }
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

export function buildPhraseRegExp(phrase, flags = "gi", ignoreInvisible = true) {
  const cleaned = String(phrase ?? "").trim()
  if (!cleaned) return null
  const sep = ignoreInvisible ? `${INVISIBLE_CLASS}*\\s+${INVISIBLE_CLASS}*` : "\\s+"
  const words = cleaned.split(/\s+/).map((word) => {
    if (!ignoreInvisible) return escapeRegExp(word)
    return [...word].map(escapeRegExp).join(`${INVISIBLE_CLASS}*`)
  })
  const safeFlags = normalizeFlags(flags)
  return new RegExp(words.join(sep), safeFlags)
}

function normalizeFlags(flags) {
  const set = new Set(["g"])
  for (const ch of String(flags || "")) {
    if ("ims".includes(ch)) set.add(ch)
  }
  return [...set].join("")
}

export function validateRule(rule) {
  if (!rule || typeof rule !== "object") return { ok: false, error: "rule must be an object" }
  const id = String(rule.id || "").trim()
  if (!id || id.length > 80) return { ok: false, error: "invalid rule id" }
  const pattern = String(rule.pattern ?? "")
  if (!pattern.trim()) return { ok: false, error: "pattern cannot be empty" }
  if (pattern.length > 2000) return { ok: false, error: "pattern exceeds 2000 chars" }
  const mode = rule.mode === "regex" || rule.mode === "literal" ? rule.mode : "phrase"
  if (mode === "regex") {
    try {
      new RegExp(pattern, normalizeFlags(rule.flags || "gi"))
    } catch (e) {
      return { ok: false, error: `invalid regex: ${e.message}` }
    }
  }
  return { ok: true }
}

export function compileRule(rule) {
  if (!rule || rule.enabled === false) return null
  const v = validateRule(rule)
  if (!v.ok) return null
  const mode = rule.mode === "regex" || rule.mode === "literal" ? rule.mode : "phrase"
  const flags = normalizeFlags(rule.flags ?? (mode === "literal" ? "g" : "gi"))
  let regex
  try {
    if (mode === "phrase") {
      regex = buildPhraseRegExp(rule.pattern, flags, rule.ignoreInvisible !== false)
    } else if (mode === "literal") {
      regex = new RegExp(escapeRegExp(rule.pattern), flags)
    } else {
      regex = new RegExp(String(rule.pattern), flags)
    }
  } catch {
    return null
  }
  if (!regex) return null
  const scopes = Array.isArray(rule.scopes) && rule.scopes.length
    ? new Set(rule.scopes.map((s) => String(s).toLowerCase()))
    : new Set(["system"])
  const agents = Array.isArray(rule.agents) && rule.agents.length
    ? new Set(rule.agents.map((a) => String(a).trim().toLowerCase()).filter(Boolean))
    : null
  return {
    id: String(rule.id),
    name: String(rule.name || rule.id),
    group: String(rule.group || "custom"),
    mode,
    regex,
    replacement: String(rule.replacement ?? ""),
    scopes,
    agents,
    preserveCodeBlocks: rule.preserveCodeBlocks === true,
    ignoreInvisible: rule.ignoreInvisible !== false,
  }
}

export function compileRules(rules) {
  const out = []
  for (const r of Array.isArray(rules) ? rules : []) {
    const compiled = compileRule(r)
    if (compiled) out.push(compiled)
  }
  return out
}

const PROTECTED_SPAN_RE = /```[\s\S]*?```|`[^`\n]+`|https?:\/\/[^\s<>"'`)\]]+/g

function applyOnEditableSpans(text, preserveCodeBlocks, fn) {
  if (!preserveCodeBlocks) return fn(text)
  PROTECTED_SPAN_RE.lastIndex = 0
  let out = ""
  let last = 0
  let m
  let changed = false
  while ((m = PROTECTED_SPAN_RE.exec(text)) !== null) {
    const chunk = text.slice(last, m.index)
    if (chunk) {
      const next = fn(chunk)
      if (next !== chunk) changed = true
      out += next
    }
    out += m[0]
    last = m.index + m[0].length
  }
  const tail = text.slice(last)
  if (tail) {
    const next = fn(tail)
    if (next !== tail) changed = true
    out += next
  }
  return changed ? out : text
}

export function applyRulesToText(text, compiledRules, { scope = "system", agent = "" } = {}) {
  if (typeof text !== "string" || !text || !compiledRules.length) {
    return { text, changed: false, hits: [] }
  }
  const normScope = String(scope || "system").toLowerCase()
  const normAgent = String(agent || "").trim().toLowerCase()

  let current = text
  const hits = []

  for (const rule of compiledRules) {
    if (!rule.scopes.has(normScope)) continue
    if (rule.agents && (!normAgent || !rule.agents.has(normAgent))) continue

    let count = 0
    const samples = []

    const next = applyOnEditableSpans(current, rule.preserveCodeBlocks, (chunk) => {
      rule.regex.lastIndex = 0
      if (!rule.regex.test(chunk)) return chunk
      rule.regex.lastIndex = 0
      return chunk.replace(rule.regex, (...args) => {
        const matched = args[0]
        let replaced
        if (rule.mode === "regex") {
          replaced = rule.replacement.replace(/\$(\d+|\$)/g, (_, ref) => {
            if (ref === "$") return "$"
            const idx = Number(ref)
            return idx > 0 && idx < args.length - 2 ? String(args[idx] ?? "") : ""
          })
        } else {
          replaced = rule.replacement
        }
        if (replaced === matched) return matched
        count++
        if (samples.length < 3) {
          samples.push({
            from: matched.replace(INVISIBLE_RE, "").slice(0, 140),
            to: replaced.slice(0, 140),
          })
        }
        return replaced
      })
    })

    if (count > 0) {
      current = next
      hits.push({
        ruleId: rule.id,
        ruleName: rule.name,
        group: rule.group,
        scope: normScope,
        count,
        samples,
      })
    }
  }

  return { text: current, changed: current !== text, hits }
}

export function mergeConfig(saved) {
  const base = defaultConfig()
  if (!saved || typeof saved !== "object") return base
  const savedRules = Array.isArray(saved.rules) ? saved.rules : []
  const deletedBuiltins = new Set(Array.isArray(saved.deletedBuiltins) ? saved.deletedBuiltins.map(String) : [])
  const byId = new Map()
  for (const r of savedRules) {
    if (r && typeof r === "object" && r.id) byId.set(String(r.id), r)
  }

  const merged = []
  const seen = new Set()
  for (const def of base.rules) {
    seen.add(def.id)
    if (deletedBuiltins.has(def.id) && !byId.has(def.id)) continue
    const user = byId.get(def.id)
    if (user) {
      deletedBuiltins.delete(def.id)
      merged.push({
        ...def,
        ...user,
        id: def.id,
        group: user.group || def.group,
        scopes: Array.isArray(user.scopes) && user.scopes.length ? user.scopes : def.scopes,
        agents: Array.isArray(user.agents) ? user.agents : def.agents,
      })
    } else {
      merged.push(def)
    }
  }
  for (const r of savedRules) {
    if (!r || !r.id || seen.has(String(r.id))) continue
    seen.add(String(r.id))
    merged.push({
      id: String(r.id),
      name: String(r.name || r.id),
      group: String(r.group || "custom"),
      enabled: r.enabled !== false,
      mode: r.mode === "regex" || r.mode === "literal" ? r.mode : "phrase",
      pattern: String(r.pattern || ""),
      flags: String(r.flags || "gi"),
      replacement: String(r.replacement ?? ""),
      scopes: Array.isArray(r.scopes) && r.scopes.length ? r.scopes : ["system"],
      agents: Array.isArray(r.agents) ? r.agents : [],
      preserveCodeBlocks: r.preserveCodeBlocks === true,
      ignoreInvisible: r.ignoreInvisible !== false,
    })
  }

  const rawMode = String(saved.mode || "")
  const mode = ["adapt", "adapt-pure", "dry-run", "off"].includes(rawMode) ? rawMode : "adapt"
  const targetModelPatterns = Array.isArray(saved.targetModelPatterns) && saved.targetModelPatterns.length
    ? [...new Set(saved.targetModelPatterns.map((s) => String(s).trim()).filter(Boolean))]
    : [...DEFAULT_TARGET_MODEL_PATTERNS]

  return {
    version: 1,
    enabled: saved.enabled !== false,
    mode,
    targetModelPatterns,
    passthroughNativeCodex: saved.passthroughNativeCodex !== false,
    stripChatClientXml: saved.stripChatClientXml === true,
    captureOutput: saved.captureOutput !== false,
    maxTraceBodyChars: Number(saved.maxTraceBodyChars) > 1000 ? Number(saved.maxTraceBodyChars) : base.maxTraceBodyChars,
    deletedBuiltins: [...deletedBuiltins],
    rules: merged,
  }
}
