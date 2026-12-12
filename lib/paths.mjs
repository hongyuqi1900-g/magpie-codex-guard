import { homedir } from "node:os"
import { join } from "node:path"

export function resolveDataDir(options = {}) {
  const explicit = String(options.dataDir || process.env.CODEX_GUARD_DATA_DIR || "").trim()
  if (explicit) return explicit
  const xdg = String(process.env.XDG_CONFIG_HOME || "").trim()
  if (xdg) return join(xdg, "magpie", "codex-guard")
  return join(homedir(), ".config", "magpie", "codex-guard")
}

export function rulesFile(options = {}) {
  return join(resolveDataDir(options), "rules.json")
}

export function tracesFile(options = {}) {
  return join(resolveDataDir(options), "traces.jsonl")
}

export function uaRecordsFile(options = {}) {
  return join(resolveDataDir(options), "ua-records.jsonl")
}
