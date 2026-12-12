// Codex Guard Web Console — sandbox-safe, zero inline handlers, strictly relative URLs
// so all fetch & EventSource calls work cleanly behind Magpie's pageservice reverse proxy.

(() => {
  const token = document.querySelector('meta[name="codex-guard-token"]')?.getAttribute("content") || ""
  const params = new URLSearchParams(location.search)
  const initTheme = params.get("theme")
  if (initTheme === "light" || initTheme === "dark") {
    document.documentElement.dataset.theme = initTheme
  } else if (window.matchMedia?.("(prefers-color-scheme: light)").matches) {
    document.documentElement.dataset.theme = "light"
  }

  const state = {
    tab: "monitor",
    subtab: "diff",
    diffView: "split",
    onlyChanged: false,
    compactLines: true,
    config: null,
    groups: [],
    activeGroup: "all",
    traces: [],
    selectedId: null,
    selectedTrace: null,
    summary: null,
    uaState: null,
    lastBenchAfter: "",
    filters: { q: "", agent: "", modifiedOnly: false },
    rulesSearch: "",
    reloadedOnce: false,
  }

  const $ = (id) => document.getElementById(id)

  // Always resolve relative to location.href (never leading "/") so sub-path reverse proxies work.
  function apiUrl(path, query = {}) {
    const rel = String(path || "").replace(/^\/+/, "./")
    const u = new URL(rel, location.href)
    if (token) u.searchParams.set("k", token)
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== "") u.searchParams.set(k, String(v))
    }
    return u.toString()
  }

  async function apiGet(path, query = {}) {
    const res = await fetch(apiUrl(path, query))
    if (res.status === 403) {
      const data = await res.json().catch(() => ({}))
      if (data.reload && !state.reloadedOnce) {
        state.reloadedOnce = true
        location.reload()
        return null
      }
      throw new Error(data.error || "Forbidden")
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw new Error(data.error || `HTTP ${res.status}`)
    }
    return res.json()
  }

  async function apiPost(path, payload = {}) {
    const res = await fetch(apiUrl(path), {
      method: "POST",
      headers: { "Content-Type": "text/plain; charset=utf-8" },
      body: JSON.stringify(payload),
    })
    if (res.status === 403) {
      const data = await res.json().catch(() => ({}))
      if (data.reload && !state.reloadedOnce) {
        state.reloadedOnce = true
        location.reload()
        return null
      }
      throw new Error(data.error || "Forbidden")
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw new Error(data.error || `HTTP ${res.status}`)
    }
    return res.json()
  }

  let toastTimer = null
  function showToast(msg) {
    const el = $("toast")
    el.textContent = msg
    el.classList.remove("hidden")
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2500)
  }

  async function copyText(str, okMsg = "已复制到剪贴板") {
    try {
      await navigator.clipboard.writeText(str)
      showToast(okMsg)
    } catch {
      const ta = document.createElement("textarea")
      ta.value = str
      ta.style.position = "fixed"
      ta.style.opacity = "0"
      document.body.appendChild(ta)
      ta.select()
      try { document.execCommand("copy"); showToast(okMsg) } catch { showToast("复制失败，请手动复制") }
      ta.remove()
    }
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
  }

  function fmtNum(n) {
    const v = Number(n) || 0
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`
    if (v >= 10_000) return `${(v / 1_000).toFixed(1)}k`
    return v.toLocaleString()
  }

  function fmtTime(ts) {
    if (!ts) return "-"
    return new Date(ts).toLocaleTimeString([], { hour12: false })
  }

  function armConfirm(btn, confirmLabel) {
    if (btn.dataset.armed === "1") {
      clearTimeout(Number(btn.dataset.armTimer))
      delete btn.dataset.armed
      btn.textContent = btn.dataset.origLabel || btn.textContent
      return true
    }
    btn.dataset.origLabel = btn.textContent
    btn.dataset.armed = "1"
    btn.textContent = confirmLabel
    const t = setTimeout(() => {
      if (btn.dataset.armed === "1") {
        delete btn.dataset.armed
        btn.textContent = btn.dataset.origLabel
      }
    }, 3000)
    btn.dataset.armTimer = String(t)
    return false
  }

  function actionLabel(act) {
    switch (act) {
      case "passthrough-codex": return "原生 Codex 直通"
      case "skip-upstream": return "非 GPT 跳过"
      case "chat-pure": return "对话纯净"
      case "adapt": return "Codex 适配"
      case "off": return "已暂停"
      default: return act || "-"
    }
  }

  // ── Summary & Header ────────────────────────────────────────────────────────
  function renderSummary() {
    const s = state.summary
    if (!s) return
    $("kpi-total").textContent = fmtNum(s.totalRequests)
    $("kpi-inflight").textContent = `进行中 ${s.inFlight}`
    $("kpi-modified").textContent = fmtNum(s.modifiedRequests)
    const rate = s.totalRequests ? Math.round((s.modifiedRequests / s.totalRequests) * 100) : 0
    $("kpi-rate").textContent = `${rate}%`
    $("kpi-codex-pass").textContent = fmtNum(s.passthroughCodex || 0)
    $("kpi-hits-sub").textContent = `累计替换 ${fmtNum(s.totalHits)}`
    $("kpi-ua-count").textContent = fmtNum(s.uaCapturedCount || 0)
    $("kpi-sniffer-status").textContent = s.sniffer?.running ? `代理 :${s.sniffer.port}` : "嗅探未启动"
    $("kpi-tokens").textContent = fmtNum(s.tokens?.totalTokens || 0)
    $("kpi-cache").textContent = `缓存 ${fmtNum(s.tokens?.cacheReadTokens || 0)}`

    const ver = s.pluginVersion ? `v${s.pluginVersion} · ` : ""
    $("rule-count-label").textContent = `${ver}已启用 ${s.activeRules} / ${s.totalRules} 条规则`

    const activeMode = !s.enabled ? "off" : (s.mode || "adapt")
    document.querySelectorAll(".mode-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.mode === activeMode)
    })

    const sel = $("filter-agent")
    const cur = sel.value
    const opts = ['<option value="">全部客户端</option>']
    for (const a of s.agents || []) {
      opts.push(`<option value="${esc(a.name)}">${esc(a.name)} (${a.count})</option>`)
    }
    sel.innerHTML = opts.join("")
    sel.value = cur
  }

  // ── Trace List & Detail ─────────────────────────────────────────────────────
  function renderTraces() {
    const el = $("trace-list")
    if (!state.traces.length) {
      el.innerHTML = '<div class="empty-state">等待客户端请求进入 Magpie 网关…<br><span class="muted">默认仅对 GPT / Codex 目标模型生效，原生 Codex 自动零改动直通。</span></div>'
      return
    }
    el.innerHTML = state.traces.map((t) => {
      const sel = t.id === state.selectedId ? " selected" : ""
      let badge = '<span class="badge badge-ok">未命中</span>'
      if (t.routeAction === "passthrough-codex") {
        badge = '<span class="badge badge-dry">原生 Codex 直通</span>'
      } else if (t.routeAction === "skip-upstream") {
        badge = '<span class="badge">非 GPT 跳过</span>'
      } else if (t.status === "error") {
        badge = t.applied
          ? `<span class="badge badge-mod">已适配 ×${t.totalHits} · 上游断开</span>`
          : '<span class="badge badge-err">上游断开/失败</span>'
      } else if (t.applied) {
        badge = t.routeAction === "chat-pure"
          ? `<span class="badge badge-pure">对话纯净 ×${t.totalHits}</span>`
          : `<span class="badge badge-mod">已适配 ×${t.totalHits}</span>`
      } else if (t.changed) {
        badge = `<span class="badge badge-dry">模拟命中 ×${t.totalHits}</span>`
      }

      const latency = t.latencyMs != null ? `${t.latencyMs}ms` : ""
      const preview = t.queryPreview || t.outputPreview || `${t.protocol} · ${actionLabel(t.routeAction)}`
      return `
        <button type="button" class="trace-item${sel}" data-id="${esc(t.id)}">
          <div class="trace-row-top">
            <span class="badge badge-agent">${esc(t.clientFamily || t.agent)}</span>
            ${badge}
            <span class="trace-time">${esc(fmtTime(t.startedAt))}</span>
          </div>
          <div class="trace-row-mid">
            <span class="trace-model">${esc(t.model || "-")}</span>
            <span class="trace-time">${esc(latency)}</span>
          </div>
          <div class="trace-query">${esc(preview)}</div>
        </button>
      `
    }).join("")
  }

  function renderChunks(chunks) {
    return (chunks || []).map((c) => {
      if (c.type === "del") return `<span class="hl-del">${esc(c.text)}</span>`
      if (c.type === "add") return `<span class="hl-add">${esc(c.text)}</span>`
      return esc(c.text)
    }).join("")
  }

  function renderDiffHtml(diff, beforeText, afterText) {
    if (state.diffView === "before") {
      return `<pre class="plain-pre">${esc(beforeText || "")}</pre>`
    }
    if (state.diffView === "after") {
      return `<pre class="plain-pre">${esc(afterText || "")}</pre>`
    }
    if (!diff) return '<div class="empty-state">无差异数据</div>'
    const rows = (state.compactLines && diff.compactRows) ? diff.compactRows : (diff.rows || [])
    if (!rows.length) return `<pre class="plain-pre">${esc(afterText || beforeText || "")}</pre>`

    if (state.diffView === "unified") {
      const body = rows.map((r) => {
        if (r.kind === "gap") return `<tr class="row-gap"><td colspan="2">⋯ 折叠 ${r.skipped} 行未修改内容 ⋯</td></tr>`
        if (r.kind === "eq") return `<tr><td class="ln">${r.leftNo ?? ""}</td><td>${renderChunks(r.left)}</td></tr>`
        let html = ""
        if (r.left?.length) html += `<tr class="u-del"><td class="ln">-${r.leftNo ?? ""}</td><td>${renderChunks(r.left)}</td></tr>`
        if (r.right?.length) html += `<tr class="u-add"><td class="ln">+${r.rightNo ?? ""}</td><td>${renderChunks(r.right)}</td></tr>`
        return html
      }).join("")
      return `<table class="diff-table"><thead><tr><th style="width:52px">行号</th><th>统一对比（红删 / 绿增）</th></tr></thead><tbody>${body}</tbody></table>`
    }

    const body = rows.map((r) => {
      if (r.kind === "gap") return `<tr class="row-gap"><td colspan="4">⋯ 折叠 ${r.skipped} 行未修改内容 ⋯</td></tr>`
      return `
        <tr class="row-${r.kind}">
          <td class="ln">${r.leftNo ?? ""}</td>
          <td class="left-cell">${renderChunks(r.left)}</td>
          <td class="ln">${r.rightNo ?? ""}</td>
          <td class="right-cell">${renderChunks(r.right)}</td>
        </tr>
      `
    }).join("")
    return `
      <table class="diff-table">
        <thead>
          <tr>
            <th style="width:42px">#</th>
            <th>入站原文 (第三方客户端)</th>
            <th style="width:42px">#</th>
            <th>Codex 适配后提示词</th>
          </tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
    `
  }

  function renderDetail() {
    const t = state.selectedTrace
    if (!t) {
      $("detail-empty").classList.remove("hidden")
      $("detail-content").classList.add("hidden")
      return
    }
    $("detail-empty").classList.add("hidden")
    $("detail-content").classList.remove("hidden")

    $("det-agent").textContent = t.clientFamily ? `${t.agent} (${t.clientFamily})` : t.agent
    $("det-model").textContent = t.model || "-"
    $("det-proto").textContent = t.protocol || "unknown"
    $("det-status").textContent = t.status === "error" ? "错误/断开" : t.status === "in_flight" ? "进行中" : "已完成"
    $("det-mode").textContent = actionLabel(t.routeAction)
    $("det-hits-pill").textContent = String(t.totalHits || 0)

    const meta = [
      `时间：${fmtTime(t.startedAt)}`,
      t.latencyMs != null ? `耗时：${t.latencyMs} ms` : null,
      t.skippedReason ? `跳过原因：${t.skippedReason}` : null,
      t.cwd ? `目录：${t.cwd}` : null,
      t.output?.usage?.totalTokens ? `Tokens：${t.output.usage.inputTokens} in / ${t.output.usage.outputTokens} out (cache ${t.output.usage.cacheReadTokens})` : null,
    ].filter(Boolean)
    $("det-meta").innerHTML = meta.map((x) => `<span>${esc(x)}</span>`).join("")

    const segs = (t.segments || []).filter((s) => !state.onlyChanged || s.changed)
    $("subview-diff").innerHTML = segs.length
      ? segs.map((s) => `
          <div class="seg-card">
            <div class="seg-head">
              <div class="seg-head-left">
                <strong>${esc(s.label)}</strong>
                <span class="badge">${esc(s.scope)}</span>
              </div>
              <div class="seg-head-right">
                ${s.changed ? `改动 ×${s.hitCount} (${s.beforeChars} → ${s.afterChars} 字)` : `未改动 (${s.beforeChars} 字)`}
              </div>
            </div>
            ${renderDiffHtml(s.diff, s.before, s.after)}
          </div>
        `).join("")
      : '<div class="empty-state">当前过滤条件下没有可展示的文本段。</div>'

    const hits = t.ruleHits || []
    $("subview-hits").innerHTML = hits.length
      ? hits.map((h) => `
          <div class="hit-card">
            <div class="hit-head">
              <strong>${esc(h.ruleName)}</strong>
              <div>
                <span class="badge">${esc(h.group)}</span>
                <span class="badge badge-mod">×${h.count}</span>
              </div>
            </div>
            ${(h.samples || []).map((sm) => `
              <div class="sample-pair">
                <span class="sample-from">${esc(sm.from)}</span>
                <span class="rule-arrow">→</span>
                <span class="sample-to">${esc(sm.to || "(已删除)")}</span>
              </div>
            `).join("")}
          </div>
        `).join("")
      : '<div class="empty-state">该请求未命中任何替换规则。</div>'

    const outParts = []
    if (t.toolNames?.length) {
      outParts.push(`<div class="out-card"><div class="hit-head"><strong>声明工具 (${t.toolNames.length})</strong></div><pre class="out-pre">${esc(t.toolNames.join(", "))}</pre></div>`)
    }
    if (t.output?.error) {
      outParts.push(`<div class="out-card"><div class="hit-head"><strong>上游错误</strong></div><pre class="out-pre">${esc(t.output.error)}</pre></div>`)
    }
    if (t.output?.thinking) {
      outParts.push(`<div class="out-card"><div class="hit-head"><strong>Thinking</strong></div><pre class="out-pre">${esc(t.output.thinking)}</pre></div>`)
    }
    if (t.output?.text) {
      outParts.push(`<div class="out-card"><div class="hit-head"><strong>Assistant 输出</strong></div><pre class="out-pre">${esc(t.output.text)}</pre></div>`)
    }
    $("subview-output").innerHTML = outParts.join("") || '<div class="empty-state">暂无上游输出或元数据。</div>'
  }

  async function selectTrace(id) {
    state.selectedId = id
    renderTraces()
    const data = await apiGet(`./api/traces/${encodeURIComponent(id)}`)
    if (!data?.trace) return
    state.selectedTrace = data.trace
    renderDetail()
  }

  // ── Rules Studio ────────────────────────────────────────────────────────────
  function renderRules() {
    const cfg = state.config
    if (!cfg) return
    $("target-models-input").value = (cfg.targetModelPatterns || []).join(", ")
    $("toggle-passthrough-codex").checked = cfg.passthroughNativeCodex !== false

    const counts = new Map()
    for (const r of cfg.rules || []) {
      const c = counts.get(r.group) || { enabled: 0, total: 0 }
      c.total++
      if (r.enabled !== false) c.enabled++
      counts.set(r.group, c)
    }

    const totalEnabled = (cfg.rules || []).filter((r) => r.enabled !== false).length
    const navItems = [
      `<button type="button" class="group-nav-item${state.activeGroup === "all" ? " active" : ""}" data-group="all"><span class="group-nav-name">全部规则</span><span class="group-nav-count">${totalEnabled}/${cfg.rules.length}</span></button>`,
    ]
    for (const g of state.groups || []) {
      const c = counts.get(g.id) || { enabled: 0, total: 0 }
      navItems.push(
        `<button type="button" class="group-nav-item${state.activeGroup === g.id ? " active" : ""}" data-group="${esc(g.id)}"><span class="group-nav-name">${esc(g.zh || g.label)}</span><span class="group-nav-count">${c.enabled}/${c.total}</span></button>`
      )
    }
    $("group-nav-list").innerHTML = navItems.join("")

    const q = state.rulesSearch.trim().toLowerCase()
    const visible = (cfg.rules || []).filter((r) => {
      if (state.activeGroup !== "all" && r.group !== state.activeGroup) return false
      if (q && !`${r.name} ${r.id} ${r.pattern} ${r.replacement}`.toLowerCase().includes(q)) return false
      return true
    })

    const gObj = state.groups.find((g) => g.id === state.activeGroup)
    $("active-group-title").textContent = state.activeGroup === "all" ? "全部客户端规则" : (gObj?.zh || gObj?.label || state.activeGroup)
    $("active-group-badge").textContent = `${visible.filter((r) => r.enabled !== false).length} / ${visible.length}`

    $("rules-list-container").innerHTML = visible.length
      ? visible.map((r) => `
          <div class="rule-card${r.enabled === false ? " disabled" : ""}" data-id="${esc(r.id)}">
            <label class="switch">
              <input type="checkbox" class="rule-toggle" data-id="${esc(r.id)}" ${r.enabled !== false ? "checked" : ""}>
              <span class="slider"></span>
            </label>
            <div class="rule-body">
              <div class="rule-head-line">
                <span class="rule-name">${esc(r.name)}</span>
                <span class="badge">${esc(r.mode)}</span>
                <span class="badge">${esc((r.scopes || []).join(","))}</span>
              </div>
              <div class="rule-transform">
                <span class="rule-from">${esc(r.pattern)}</span>
                <span class="rule-arrow">→</span>
                <span class="rule-to">${esc(r.replacement || "(删除)")}</span>
              </div>
            </div>
            <div class="rule-ops">
              <button type="button" class="btn btn-ghost btn-xs rule-edit" data-id="${esc(r.id)}">编辑</button>
              <button type="button" class="btn btn-ghost btn-xs rule-del" data-id="${esc(r.id)}">删除</button>
            </div>
          </div>
        `).join("")
      : '<div class="empty-state">该分组下没有匹配的规则。</div>'

    $("rf-group").innerHTML = (state.groups || []).map((g) => `<option value="${esc(g.id)}">${esc(g.zh || g.label)}</option>`).join("")
  }

  async function saveConfigPatch(patch, toastMsg = "配置已保存") {
    const next = { ...state.config, ...patch }
    const data = await apiPost("./api/rules", next)
    if (!data?.config) return
    state.config = data.config
    renderRules()
    await refreshSummary()
    showToast(toastMsg)
  }

  // ── UA Collector & Probe Tab ────────────────────────────────────────────────
  function renderUA() {
    const u = state.uaState
    if (!u) return
    const p = u.probe
    if (p) {
      const srcStr = (p.sources || []).length
        ? p.sources.map((s) => `${s.source}=${s.version}`).join(", ")
        : "使用内置最新基线（本机未检测到 codex）"
      $("ua-probe-info").innerHTML = `
        <div class="ua-kv-row"><span class="ua-kv-k">检测版本</span><span class="ua-kv-v">${esc(p.version)} (${esc(srcStr)})</span></div>
        <div class="ua-kv-row"><span class="ua-kv-k">宿主机指纹</span><span class="ua-kv-v">${esc(p.host?.os)} · ${esc(p.host?.arch)} · ${esc(p.host?.terminal)}</span></div>
        <div class="ua-kv-row"><span class="ua-kv-k">Codex CLI UA</span><span class="ua-kv-v">${esc(p.cli?.userAgent)}</span></div>
        <div class="ua-kv-row"><span class="ua-kv-k">Desktop UA</span><span class="ua-kv-v">${esc(p.desktop?.userAgent)}</span></div>
      `
      $("ua-headers-snippet").textContent = JSON.stringify(p.providerHeadersSnippet || {}, null, 2)
    }

    const sn = u.sniffer || {}
    $("sniffer-badge").textContent = sn.running ? `运行中 :${sn.port}` : "未启动"
    $("sniffer-badge").className = sn.running ? "badge badge-mod" : "badge"
    $("btn-sniffer-start").classList.toggle("hidden", Boolean(sn.running))
    $("btn-sniffer-stop").classList.toggle("hidden", !sn.running)
    if (sn.port) $("sniffer-port").value = String(sn.port)
    if (sn.upstream) $("sniffer-upstream").value = sn.upstream
    if (sn.rewriteMode) $("sniffer-mode").value = sn.rewriteMode

    const capBox = $("ua-captured-codex")
    if (u.latestRealCodexUA?.userAgent) {
      capBox.classList.remove("hidden")
      capBox.innerHTML = `<strong>已采集到真实 Codex 请求 UA：</strong><div class="ua-rec-line" style="margin-top:4px;">${esc(u.latestRealCodexUA.userAgent)}</div>`
    } else {
      capBox.classList.add("hidden")
    }

    const listEl = $("ua-records-list")
    const recs = u.records || []
    if (!recs.length) {
      listEl.innerHTML = '<div class="empty-state">尚未采集到真实请求 UA。启动上方本地采集代理并将客户端指向该端口，即可捕获真实 User-Agent / originator / x-codex-* 头。</div>'
    } else {
      listEl.innerHTML = recs.map((r) => `
        <div class="ua-rec">
          <div class="ua-rec-top">
            <span>
              <span class="badge">${esc(r.clientKind)}</span>
              <span class="muted">${esc(r.method)} ${esc(r.path)}</span>
              ${r.rewritten ? '<span class="badge badge-mod">已改写为 Codex UA</span>' : ""}
            </span>
            <span class="muted">${fmtTime(r.ts)}</span>
          </div>
          <div class="ua-rec-line"><strong>入站 UA:</strong> ${esc(r.userAgent || "(空)")}</div>
          ${r.originator ? `<div class="ua-rec-line"><strong>originator:</strong> ${esc(r.originator)} ${r.version ? `· version: ${esc(r.version)}` : ""}</div>` : ""}
          ${r.rewritten ? `<div class="ua-rec-line"><strong>出站 UA:</strong> ${esc(r.outboundUA)}</div>` : ""}
        </div>
      `).join("")
    }
  }

  async function refreshUA(force = false) {
    const data = await apiGet("./api/ua", force ? { refresh: "1" } : {})
    if (!data) return
    state.uaState = data
    renderUA()
  }

  // ── Data Refresh & SSE ──────────────────────────────────────────────────────
  async function refreshSummary() {
    const s = await apiGet("./api/summary")
    if (s) {
      state.summary = s
      renderSummary()
    }
  }

  async function refreshTraces() {
    const data = await apiGet("./api/traces", {
      limit: 120,
      agent: state.filters.agent,
      modifiedOnly: state.filters.modifiedOnly ? "1" : "",
      q: state.filters.q,
    })
    if (data?.traces) {
      state.traces = data.traces
      renderTraces()
      if (!state.selectedId && state.traces.length) {
        selectTrace(state.traces[0].id)
      }
    }
  }

  async function refreshRules() {
    const data = await apiGet("./api/rules")
    if (data?.config) {
      state.config = data.config
      state.groups = data.groups || []
      renderRules()
    }
  }

  function connectSSE() {
    const es = new EventSource(apiUrl("./api/stream"))
    es.addEventListener("hello", () => {
      $("sse-dot").className = "sse-dot live"
      $("sse-label").textContent = "已连接"
    })
    es.onerror = () => {
      $("sse-dot").className = "sse-dot err"
      $("sse-label").textContent = "重连中"
    }
    es.addEventListener("trace:start", () => {
      refreshTraces()
      refreshSummary()
    })
    es.addEventListener("trace:done", (ev) => {
      refreshTraces()
      refreshSummary()
      try {
        const d = JSON.parse(ev.data)
        if (d?.trace?.id && d.trace.id === state.selectedId) selectTrace(d.trace.id)
      } catch {}
    })
    es.addEventListener("traces:cleared", () => {
      state.traces = []
      state.selectedId = null
      state.selectedTrace = null
      renderTraces()
      renderDetail()
      refreshSummary()
    })
    es.addEventListener("rules:updated", () => {
      refreshRules()
      refreshSummary()
    })
    es.addEventListener("ua:captured", () => {
      refreshSummary()
      if (state.tab === "ua") refreshUA(false)
    })
    es.addEventListener("ua:cleared", () => {
      refreshSummary()
      if (state.tab === "ua") refreshUA(false)
    })
  }

  // ── Test Bench ──────────────────────────────────────────────────────────────
  const SAMPLES = {
    claude: {
      agent: "claude-code",
      text: [
        "x-anthropic-billing-header: cc_version=2.1.331; cc_entrypoint=cli;",
        "You are Claude Code, Anthropic's official CLI for Claude.",
        "You are powered by the model named Opus 5.5. The exact model ID is claude-opus-5-5.",
        "Use Claude Code tools cleanly. Inline `Claude Code` stays untouched.",
        "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>",
      ].join("\n"),
    },
    agy: {
      agent: "antigravity",
      text: [
        "<identity>",
        "You are Antigravity, a powerful agentic AI assistant designed by the Google Deepmind team.",
        "You are working with a USER to solve their task inside Antigravity.",
        "</identity>",
      ].join("\n"),
    },
    codex: {
      agent: "codex",
      text: "You are Codex, an agent based on GPT-6.\n\n# Personality\nAs Codex, you are a thoughtful collaborator.",
    },
    multi: {
      agent: "opencode",
      text: [
        "You are OpenCode, the best coding agent on the planet.",
        "You operate exclusively in Cursor, the world's best IDE.",
        "You are Hermes Agent, built by Nous Research.",
      ].join("\n"),
    },
  }

  async function runBench() {
    const text = $("bench-input").value
    const scope = $("bench-scope").value
    const agent = $("bench-agent").value
    const res = await apiPost("./api/test", { text, scope, agent })
    if (!res) return
    state.lastBenchAfter = res.after || ""
    $("btn-copy-bench").classList.toggle("hidden", !res.changed)
    $("bench-summary").textContent = `${res.clientFamily} → ${actionLabel(res.routeAction)} · 命中 ${res.totalHits} 次`
    $("bench-hits").innerHTML = (res.ruleHits || []).length
      ? res.ruleHits.map((h) => `<span class="badge">${esc(h.ruleName)} ×${h.count}</span>`).join(" ")
      : '<span class="muted">未命中规则（或原生 Codex 已直通）</span>'
    $("bench-diff").innerHTML = renderDiffHtml(res.diff, res.before, res.after)
  }

  // ── Modal Editor ────────────────────────────────────────────────────────────
  function openEditor(rule = null) {
    $("editor-title").textContent = rule ? "编辑规则" : "新建自定义规则"
    $("rf-id").value = rule?.id || ""
    $("rf-name").value = rule?.name || ""
    $("rf-group").value = rule?.group || (state.activeGroup !== "all" ? state.activeGroup : "custom")
    $("rf-mode").value = rule?.mode || "phrase"
    $("rf-flags").value = rule?.flags || "gi"
    $("rf-pattern").value = rule?.pattern || ""
    $("rf-replacement").value = rule?.replacement ?? ""
    $("rf-agents").value = (rule?.agents || []).join(", ")
    $("rf-preserve-code").checked = rule ? rule.preserveCodeBlocks === true : true
    $("rf-ignore-invisible").checked = rule ? rule.ignoreInvisible !== false : true
    $("rf-enabled").checked = rule ? rule.enabled !== false : true
    const scopes = new Set(rule?.scopes || ["system"])
    document.querySelectorAll('input[name="rf-scope"]').forEach((cb) => {
      cb.checked = scopes.has(cb.value)
    })
    $("rule-modal-backdrop").classList.remove("hidden")
  }

  function closeEditor() {
    $("rule-modal-backdrop").classList.add("hidden")
  }

  // ── Event Bindings ──────────────────────────────────────────────────────────
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.tab = btn.dataset.tab
      document.querySelectorAll(".nav-tab").forEach((b) => b.classList.toggle("active", b === btn))
      document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${state.tab}`))
      if (state.tab === "ua") refreshUA(false)
    })
  })

  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const m = btn.dataset.mode
      if (m === "off") await saveConfigPatch({ enabled: false }, "已暂停处理")
      else await saveConfigPatch({ enabled: true, mode: m }, `已切换为：${btn.textContent}`)
    })
  })

  document.querySelectorAll(".subtab").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.subtab = btn.dataset.subtab
      document.querySelectorAll(".subtab").forEach((b) => b.classList.toggle("active", b === btn))
      document.querySelectorAll(".subview").forEach((v) => v.classList.toggle("active", v.id === `subview-${state.subtab}`))
      $("diff-controls").classList.toggle("hidden", state.subtab !== "diff")
    })
  })

  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.diffView = btn.dataset.diffview
      document.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn))
      renderDetail()
    })
  })

  $("toggle-only-changed").addEventListener("change", (e) => { state.onlyChanged = e.target.checked; renderDetail() })
  $("toggle-compact-lines").addEventListener("change", (e) => { state.compactLines = e.target.checked; renderDetail() })
  $("filter-q").addEventListener("input", (e) => { state.filters.q = e.target.value; refreshTraces() })
  $("filter-agent").addEventListener("change", (e) => { state.filters.agent = e.target.value; refreshTraces() })
  $("filter-modified").addEventListener("change", (e) => { state.filters.modifiedOnly = e.target.checked; refreshTraces() })

  $("trace-list").addEventListener("click", (e) => {
    const item = e.target.closest(".trace-item")
    if (item?.dataset.id) selectTrace(item.dataset.id)
  })

  $("btn-clear-traces").addEventListener("click", async (e) => {
    if (!armConfirm(e.currentTarget, "再次点击确认清空")) return
    await apiPost("./api/traces/clear")
    showToast("已清空监控日志")
  })

  $("btn-copy-ai").addEventListener("click", () => {
    if (state.selectedTrace?.auditMarkdown) copyText(state.selectedTrace.auditMarkdown, "已复制 AI 审计报告")
  })
  $("btn-copy-json").addEventListener("click", () => {
    if (state.selectedTrace) copyText(JSON.stringify(state.selectedTrace, null, 2), "已复制原始 JSON")
  })

  $("group-nav-list").addEventListener("click", (e) => {
    const btn = e.target.closest(".group-nav-item")
    if (!btn) return
    state.activeGroup = btn.dataset.group
    renderRules()
  })
  $("rules-search").addEventListener("input", (e) => { state.rulesSearch = e.target.value; renderRules() })

  $("btn-save-targets").addEventListener("click", async () => {
    const raw = $("target-models-input").value
    const list = raw.split(/[,\n]+/).map((s) => s.trim()).filter(Boolean)
    await saveConfigPatch({
      targetModelPatterns: list.length ? list : ["*"],
      passthroughNativeCodex: $("toggle-passthrough-codex").checked,
    }, "已更新目标上游匹配策略")
  })

  $("btn-reset-rules").addEventListener("click", async (e) => {
    if (!armConfirm(e.currentTarget, "再次点击恢复默认")) return
    const data = await apiPost("./api/rules/reset")
    if (data?.config) {
      state.config = data.config
      renderRules()
      refreshSummary()
      showToast("已恢复默认规则")
    }
  })

  $("btn-group-enable-all").addEventListener("click", async () => {
    const rules = state.config.rules.map((r) => (state.activeGroup === "all" || r.group === state.activeGroup) ? { ...r, enabled: true } : r)
    await saveConfigPatch({ rules }, "已启用当前分组规则")
  })

  $("btn-group-disable-all").addEventListener("click", async () => {
    const rules = state.config.rules.map((r) => (state.activeGroup === "all" || r.group === state.activeGroup) ? { ...r, enabled: false } : r)
    await saveConfigPatch({ rules }, "已禁用当前分组规则")
  })

  $("rules-list-container").addEventListener("change", async (e) => {
    const cb = e.target.closest(".rule-toggle")
    if (!cb) return
    const rules = state.config.rules.map((r) => r.id === cb.dataset.id ? { ...r, enabled: cb.checked } : r)
    await saveConfigPatch({ rules }, cb.checked ? "规则已启用" : "规则已停用")
  })

  $("rules-list-container").addEventListener("click", async (e) => {
    const editBtn = e.target.closest(".rule-edit")
    if (editBtn) {
      const found = state.config.rules.find((r) => r.id === editBtn.dataset.id)
      if (found) openEditor(found)
      return
    }
    const delBtn = e.target.closest(".rule-del")
    if (delBtn) {
      if (!armConfirm(delBtn, "确认删除")) return
      const id = delBtn.dataset.id
      const rules = state.config.rules.filter((r) => r.id !== id)
      const deletedBuiltins = [...new Set([...(state.config.deletedBuiltins || []), id])]
      await saveConfigPatch({ rules, deletedBuiltins }, "规则已删除")
    }
  })

  $("btn-new-rule").addEventListener("click", () => openEditor(null))
  $("btn-close-editor").addEventListener("click", closeEditor)
  $("btn-cancel-editor").addEventListener("click", closeEditor)
  $("rule-form").addEventListener("submit", async (e) => {
    e.preventDefault()
    const id = $("rf-id").value.trim() || `custom-${Date.now()}`
    const scopes = [...document.querySelectorAll('input[name="rf-scope"]:checked')].map((x) => x.value)
    const agents = $("rf-agents").value.split(",").map((s) => s.trim()).filter(Boolean)
    const rule = {
      id,
      name: $("rf-name").value.trim(),
      group: $("rf-group").value,
      mode: $("rf-mode").value,
      flags: $("rf-flags").value.trim() || "gi",
      pattern: $("rf-pattern").value,
      replacement: $("rf-replacement").value,
      scopes: scopes.length ? scopes : ["system"],
      agents,
      preserveCodeBlocks: $("rf-preserve-code").checked,
      ignoreInvisible: $("rf-ignore-invisible").checked,
      enabled: $("rf-enabled").checked,
    }
    const exists = state.config.rules.some((r) => r.id === id)
    const rules = exists
      ? state.config.rules.map((r) => r.id === id ? rule : r)
      : [...state.config.rules, rule]
    try {
      await saveConfigPatch({ rules }, exists ? "规则已更新" : "自定义规则已创建")
      closeEditor()
    } catch (err) {
      showToast(err.message || "保存失败")
    }
  })

  $("btn-refresh-probe").addEventListener("click", async () => {
    await refreshUA(true)
    showToast("已重新探测本机 Codex 环境")
  })
  $("btn-copy-ua-headers").addEventListener("click", () => {
    copyText($("ua-headers-snippet").textContent || "{}", "已复制 Provider Headers JSON")
  })
  $("btn-sniffer-start").addEventListener("click", async () => {
    try {
      const data = await apiPost("./api/ua/sniffer", {
        action: "start",
        port: Number($("sniffer-port").value) || 3500,
        upstream: $("sniffer-upstream").value.trim() || "http://127.0.0.1:3425",
        rewriteMode: $("sniffer-mode").value,
      })
      if (data?.ok) {
        await refreshUA(false)
        await refreshSummary()
        showToast(`UA 采集代理已启动：127.0.0.1:${data.sniffer.port}`)
      }
    } catch (err) {
      showToast(err.message || "启动失败")
    }
  })
  $("btn-sniffer-stop").addEventListener("click", async () => {
    await apiPost("./api/ua/sniffer", { action: "stop" })
    await refreshUA(false)
    await refreshSummary()
    showToast("UA 采集代理已停止")
  })
  $("sniffer-mode").addEventListener("change", async (e) => {
    if (!state.uaState?.sniffer?.running) return
    await apiPost("./api/ua/sniffer", { action: "mode", rewriteMode: e.target.value })
    await refreshUA(false)
    showToast("已更新代理 UA 策略")
  })
  $("btn-clear-ua").addEventListener("click", async (e) => {
    if (!armConfirm(e.currentTarget, "再次点击确认清空")) return
    await apiPost("./api/ua/clear")
    await refreshUA(false)
    await refreshSummary()
    showToast("已清空 UA 采集记录")
  })

  $("btn-run-bench").addEventListener("click", runBench)
  $("btn-copy-bench").addEventListener("click", () => copyText(state.lastBenchAfter, "已复制适配后文本"))
  document.querySelectorAll("[data-sample]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const s = SAMPLES[btn.dataset.sample]
      if (!s) return
      $("bench-agent").value = s.agent
      $("bench-input").value = s.text
      runBench()
    })
  })

  // Init
  Promise.all([refreshSummary(), refreshTraces(), refreshRules(), refreshUA(false)]).catch(() => {})
  connectSSE()
})()
