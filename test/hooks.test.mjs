import test from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { onRequest, onResponse } from "../hooks.mjs"
import { getStore } from "../lib/store.mjs"

function assertNoMagpieRollback(orig, next) {
  for (const key of ["tools", "tool_choice", "function_call", "functions", "toolConfig", "model", "stream"]) {
    assert.equal(JSON.stringify(next[key]), JSON.stringify(orig[key]), `rollback guard: "${key}" changed`)
  }
}

test("hooks.mjs passes native Codex untouched and skips non-GPT models", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cg-hooks-pass-"))
  try {
    // 1. Native Codex -> codex/gpt-6.2-sol must be 100% untouched
    const codexBody = {
      model: "codex/gpt-6.2-sol",
      stream: true,
      instructions: "You are Codex, an agent based on GPT-6.",
      input: [{ role: "user", content: "Fix tests" }],
    }
    const codexOut = await onRequest(structuredClone(codexBody), {
      protocol: "responses",
      model: "codex/gpt-6.2-sol",
      agent: "codex",
      options: { dataDir: dir },
      state: {},
    })
    assert.equal(codexOut, undefined, "native Codex must return undefined for zero-mutation passthrough")

    // 2. Claude Code -> agy-cli/gemini-4 (non-GPT upstream) must be skipped
    const agyTargetBody = {
      model: "agy-cli/gemini-4-argon",
      stream: true,
      system: "You are Claude Code, Anthropic's official CLI for Claude.",
      messages: [{ role: "user", content: "hello" }],
    }
    const agyOut = await onRequest(structuredClone(agyTargetBody), {
      protocol: "anthropic",
      model: "agy-cli/gemini-4-argon",
      agent: "claude-code",
      options: { dataDir: dir },
      state: {},
    })
    assert.equal(agyOut, undefined, "non-GPT target model must be skipped")

    const store = getStore({ dataDir: dir })
    const list = await store.listTraces()
    assert.equal(list.length, 2)
    assert.equal(list[0].routeAction, "skip-upstream")
    assert.equal(list[1].routeAction, "passthrough-codex")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("hooks.mjs gently adapts Claude Code & Antigravity requests targeting codex/* models", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cg-hooks-adapt-"))
  try {
    const body = {
      model: "codex/gpt-6.2-sol",
      stream: true,
      tools: [{ name: "Bash", description: "Run shell commands in Claude Code", input_schema: { type: "object" } }],
      tool_choice: { type: "auto" },
      system: [
        { type: "text", text: "x-anthropic-billing-header: cc_version=2.1.331;" },
        { type: "text", text: "You are Claude Code, Anthropic's official CLI for Claude.\nKeep all coding guidelines." },
      ],
      messages: [{ role: "user", content: "Inspect server.go" }],
    }
    const ctx = {
      protocol: "anthropic",
      model: body.model,
      stream: true,
      agent: "claude-code",
      caller: { agent: "claude-code", name: "Claude Code", via: [] },
      options: { dataDir: dir },
      state: {},
      report: () => {},
    }

    const next = await onRequest(structuredClone(body), ctx)
    assert.ok(next, "expected adapted request body")
    assertNoMagpieRollback(body, next)
    assert.equal(next.system.length, 1, "emptied billing block should be pruned")
    assert.match(next.system[0].text, /You are Codex, a coding agent running in the Codex CLI\./)
    assert.match(next.system[0].text, /Keep all coding guidelines\./)

    await onResponse(
      {
        content: [{ type: "text", text: "Checked server.go." }],
        stop_reason: "end_turn",
        usage: { input_tokens: 300, output_tokens: 40, cache_read_input_tokens: 200 },
      },
      { ...ctx, success: true }
    )

    const store = getStore({ dataDir: dir })
    await store.flushWrites()
    const list = await store.listTraces()
    assert.equal(list.length, 1)
    assert.equal(list[0].routeAction, "adapt")
    assert.equal(list[0].applied, true)
    assert.equal(list[0].status, "ok")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
