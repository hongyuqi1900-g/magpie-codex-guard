// OpenCode / Magpie plugin host entry for Codex Guard.
// Starts the local HTTP + SSE control-plane server (port 3499 by default)
// and optional loopback UA sniffer when configured via `uaSnifferPort`.

import { serve } from "./service.mjs"

let started = null

function ensureStarted(options = {}) {
  if (!started) {
    started = serve(options)
    started.ready.then((port) => {
      if (port) console.log(`[codex-guard] console listening on http://127.0.0.1:${port}`)
    })
  }
  return started
}

export default {
  id: "codex-guard",
  server: async (_input, options) => {
    ensureStarted(options || {})
    return {}
  },
}
