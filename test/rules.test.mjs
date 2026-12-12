import test from "node:test"
import assert from "node:assert/strict"
import {
  DEFAULT_RULES,
  RULE_GROUPS,
  applyRulesToText,
  compileRules,
  defaultConfig,
  validateRule,
} from "../lib/rules.mjs"

test("all 13 rule groups compile cleanly and never alter native Codex prompts", () => {
  assert.equal(RULE_GROUPS.length, 13)
  const cfg = defaultConfig()
  for (const r of cfg.rules) {
    assert.equal(validateRule(r).ok, true, `rule ${r.id} should be valid`)
  }
  const compiled = compileRules(cfg.rules)
  assert.ok(compiled.length >= 40)

  const nativeCodex = [
    "You are Codex, an agent based on GPT-6. You and the user share a workspace.",
    "You are a coding agent running in the Codex CLI. Codex CLI is an open source project led by OpenAI.",
    "# Codex desktop context",
    "As Codex, you are a curious collaborator.",
  ].join("\n")

  const res = applyRulesToText(nativeCodex, compiled, { scope: "system", agent: "codex" })
  assert.equal(res.changed, false, "native Codex text must never be mutated by any built-in rule")
  assert.equal(res.text, nativeCodex)
})

test("adapts Claude Code & Antigravity prompts gently toward Codex CLI while preserving code blocks & URLs", () => {
  const compiled = compileRules(DEFAULT_RULES)

  const claudeSample = [
    "x-anthropic-billing-header: cc_version=2.1.331; cc_entrypoint=cli;",
    "You are Claude Code, Anthropic's official CLI for Claude.",
    "You are powered by the model named Opus 5.5. The exact model ID is claude-opus-5-5.",
    "Use Claude Code to edit files. Inline `Claude Code` and https://claude.ai/docs stay intact.",
    "```bash",
    'echo "Claude Code by Anthropic"',
    "```",
    "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>",
  ].join("\n")

  const claudeRes = applyRulesToText(claudeSample, compiled, { scope: "system", agent: "claude-code" })
  assert.equal(claudeRes.changed, true)
  assert.doesNotMatch(claudeRes.text, /x-anthropic-billing-header/i)
  assert.match(claudeRes.text, /You are Codex, a coding agent running in the Codex CLI\./)
  assert.match(claudeRes.text, /Use Codex CLI to edit files\./)
  assert.match(claudeRes.text, /Inline `Claude Code`/)
  assert.match(claudeRes.text, /https:\/\/claude\.ai\/docs/)
  assert.match(claudeRes.text, /echo "Claude Code by Anthropic"/)
  assert.doesNotMatch(claudeRes.text, /claude-opus-5-5|noreply@anthropic\.com/i)

  const agySample = [
    "<identity>",
    "You are Antigravity, a powerful agentic AI assistant designed by the Google Deepmind team.",
    "You are working with a USER inside Antigravity.",
    "Keep `Antigravity` inline code intact.",
    "</identity>",
  ].join("\n")

  const agyRes = applyRulesToText(agySample, compiled, { scope: "system", agent: "antigravity" })
  assert.equal(agyRes.changed, true)
  assert.match(agyRes.text, /You are Codex, a coding agent running in the Codex CLI\./)
  assert.match(agyRes.text, /inside Codex\./)
  assert.match(agyRes.text, /`Antigravity`/)
  assert.doesNotMatch(agyRes.text, /Google Deepmind/i)
})

test("adapts OpenCode, Cursor, Gemini CLI, Hermes, DeepSeek Harness, and Chat clients toward Codex", () => {
  const compiled = compileRules(DEFAULT_RULES)
  const cases = [
    ["You are OpenCode, the best coding agent on the planet.", /You are Codex, a coding agent running in the Codex CLI\./],
    ["You are Gemini CLI.", /You are Codex, a coding agent running in the Codex CLI\./],
    ["You operate exclusively in Cursor, the world's best IDE.", /You operate as Codex in the local coding workspace\./],
    ["You are Cline, a highly skilled software engineer.", /You are Codex, a highly skilled software engineering agent\./],
    ["You are Hermes Agent, built by Nous Research.", /You are Codex, running in the Codex CLI\./],
    ["You are an AI agent powered by DeepSeek Harness.", /You are Codex, a coding agent running in the Codex CLI\./],
    ["You are Cherry Studio.", /You are Codex\./],
  ]

  for (const [input, expected] of cases) {
    const res = applyRulesToText(input, compiled, { scope: "system" })
    assert.equal(res.changed, true, `expected change for: ${input}`)
    assert.match(res.text, expected, `unexpected output for: ${input} -> ${res.text}`)
  }
})
