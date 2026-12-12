(async () => {
  let port = 3499
  let dark = null
  let lang = ""
  let service = ""

  try {
    const t = await window.magpie?.ready
    if (t && typeof t.dark === "boolean") dark = t.dark
    if (t && t.lang) lang = String(t.lang)
  } catch {}

  try {
    const l = (lang || navigator.language || "").toLowerCase()
    const zh = /^zh(?:-|$)/.test(l)
    const msgEl = document.getElementById("msg")
    if (msgEl && zh) msgEl.textContent = "正在打开 Codex 提示词适配控制台…"
  } catch {}

  try {
    const s = window.magpie?.service
    if (typeof s === "string" && /^https?:\/\//.test(s)) service = s
  } catch {}

  try {
    const o = await window.magpie?.options?.get?.()
    if (o && Number(o.port) > 0) port = Number(o.port)
  } catch {}

  const q = new URLSearchParams()
  if (dark !== null) q.set("theme", dark ? "dark" : "light")
  if (lang) q.set("lang", lang)
  q.set("embed", "1")

  const base = service ? service.replace(/\/?$/, "/") : `http://127.0.0.1:${port}/`
  location.replace(base + "?" + q.toString())
})()
