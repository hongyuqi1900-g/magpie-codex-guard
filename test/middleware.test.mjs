import test from "node:test"
import assert from "node:assert/strict"
import { onProvider, onRequest } from "../middleware.js"

test("middleware onProvider targets codex/openai providers, skips native Codex, and adapts tools & routing-group prompts", () => {
  const body = {
    model: "group/coding",
    system: "You are Claude Code, Anthropic's official CLI for Claude.",
    tools: [
      {
        name: "Bash",
        description: "Run shell commands for Claude Code by Anthropic. Docs: https://docs.anthropic.com and `Claude Code`.",
        input_schema: { type: "object", properties: { command: { type: "string" } } },
      },
      {
        type: "function",
        function: {
          name: "edit_file",
          description: "Used by Antigravity, OpenCode, and Cursor IDE.",
          parameters: { type: "object" },
        },
      },
    ],
  }

  // 1. Landing on codex account -> adapts both prompt fallback and tool descriptions toward Codex CLI
  const codexOut = onProvider(body, {
    agent: "claude-code",
    provider: { id: "codex-work", account: "codex", origin: "https://chatgpt.com" },
    options: { scrubToolDescriptions: true, adaptOnProviderFallback: true },
  })
  assert.ok(codexOut)
  assert.match(codexOut.system, /You are Codex, a coding agent running in the Codex CLI\./)
  assert.equal(codexOut.tools[0].name, "Bash")
  assert.deepEqual(codexOut.tools[0].input_schema, body.tools[0].input_schema)
  assert.match(codexOut.tools[0].description, /Codex CLI/)
  assert.match(codexOut.tools[0].description, /https:\/\/docs\.anthropic\.com/)
  assert.match(codexOut.tools[0].description, /`Claude Code`/)
  assert.match(codexOut.tools[1].function.description, /Codex, Codex CLI, and the local workspace/)

  // 2. Landing on non-GPT provider (e.g. agy-tui or claude) -> untouched
  const agyOut = onProvider(body, {
    agent: "claude-code",
    provider: { id: "agy-tui", account: "", origin: "" },
    options: { scrubToolDescriptions: true, adaptOnProviderFallback: true },
  })
  assert.equal(agyOut, undefined)

  // 3. Native Codex caller -> untouched even on codex account
  const nativeCodexOut = onProvider(
    {
      instructions: "You are Codex, an agent based on GPT-6.",
      tools: [{ name: "exec_command", description: "Run shell command in Codex CLI" }],
    },
    {
      agent: "codex",
      provider: { id: "codex", account: "codex", origin: "https://chatgpt.com" },
      options: { scrubToolDescriptions: true, adaptOnProviderFallback: true },
    }
  )
  assert.equal(nativeCodexOut, undefined)

  // 4. blockUpstream opt-in
  let rejected = null
  onRequest({}, {
    options: { blockUpstream: true },
    reject: (status, message) => { rejected = { status, message }; return rejected },
  })
  assert.equal(rejected?.status, 418)
})
