# Magpie Codex Guard（上游 GPT / Codex 提示词适配与 UA 采集控制台）

一个零依赖的 [Magpie](https://usemagpie.ai) 原生插件，专门针对**上游固定为 GPT / Codex（`codex/*` ChatGPT 订阅池、OpenAI API、GPT 中转站）**的使用场景：将各类第三方工具的提示词与工具描述**温和对齐为 Codex CLI 风格**，同时保证原生 Codex 客户端零改动直通，并提供**本机真实 Codex UA 探测**与**可选透明 UA 采集代理**。

与面向 Antigravity (`agy`) 的 `magpie-prompt-guard` 不同，本插件：
- **默认不走严苛剥离**：保留第三方编程工具的完整工作流与工具链，只温和替换竞品身份声明、冲突模型自报行与署名规则；
- **原生 Codex 100% 直通**：绝不改写原生 Codex 的 `instructions` / 首条 `developer` 消息，保护 Magpie `codexBodyOf()` 的 `firstLine` 校验与 OpenAI Prompt Cache；
- **可与 `magpie-prompt-guard` 共存**：独立端口（`3499`）、独立配置目录（`/config/magpie/codex-guard/`）、默认仅匹配 GPT/Codex 目标模型与上游。

## 核心能力

1. **目标上游精准锁定**
   - `hooks.mjs` 默认仅对 `codex/*`、`openai/*`、`gpt-*`、`o1*`、`o3*`、`o4*` 模型生效（可在控制台热编辑），自动跳过 `agy-cli/*`、`agy-tui/*`、`claude/*` 等非 GPT 上游。
   - `middleware.js` 在 `onProvider(body, ctx)` 阶段根据真实命中的 `ctx.provider`（`account === "codex"` / `openai` / `chatgpt.com` / `api.openai.com`）执行：
     - 清洗 `tools[].description` 里的竞品品牌词 → `Codex CLI` / `Codex`（绝不改动工具名和 JSON Schema）；
     - 为经由 **Routing Group（`group/*`）** 路由落到 `codex` 账号的请求提供幂等身份替换兜底。
2. **第三方工具提示词 → Codex 风格温和对齐（12 组内置规则）**
   - 覆盖 `Claude Code / Agent SDK`、`Antigravity (agy)`、`Gemini CLI`、`OpenCode`、`Cursor`、`Cline / Roo / Kilo`、`Windsurf / Trae / Kiro / Copilot / Zed`、`Pi / Hermes`、`DeepSeek Harness / WorkBuddy / OpenClaw`、`Aider / Goose / Amp / Droid / Qwen / Kimi / Devin / OpenHands` 及桌面对话客户端。
   - 全部保护代码块、行内代码与 URL；支持热编辑、Dry-Run 仅监控与在线试扫。
   - 可选切换「对话纯净」模式（`adapt-pure`）：仅对 Kelivo / Cherry Studio 等聊天 App 剥离外部 system 与注入记忆 XML，编程客户端始终保留完整指令。
3. **真实 User-Agent 探测与采集（明确 Magpie API 边界）**
   - Magpie 的 `hooks.mjs` 与 `middleware.js` API 不暴露也不允许修改 HTTP `User-Agent` 头（走内置 `codex/*` 账号时，Magpie 核心已自动伪装最新 Codex CLI / Desktop UA）。
   - 本插件在控制台「UA 采集与透传」页提供两项补充能力：
     - **本机真实 Codex UA 探测**：读取 `~/.codex/models_cache.json`、`codex --version`、`Codex.app` 与宿主机 OS/架构，按 `codex-rs` 规则合成真实 `User-Agent` / `originator` / `version`，并一键生成用于 Key+URL GPT 中转站的自定义 Headers JSON；
     - **可选本地透明 UA 采集代理（默认关闭）**：开启后监听本地回环端口（如 `127.0.0.1:3500` → Magpie `127.0.0.1:3425`），实时捕获真实入站请求的 `User-Agent`、`originator`、`x-codex-*` 头，并支持将非 Codex 客户端 UA 改写为本机探测或最新采集到的真实 Codex UA。

## 在 Magpie 中安装

在 Magpie WebUI 的 **插件 → 已有想装的？** 输入框填入：

```text
github:hongyuqi1900-g/magpie-codex-guard
```

或命令行安装：

```bash
magpie plugin add github:hongyuqi1900-g/magpie-codex-guard
```

## 插件选项

```json
{
  "port": 3499,
  "gatewayTimeoutMs": 2000,
  "scrubToolDescriptions": true,
  "adaptOnProviderFallback": true,
  "targetProviders": ["codex", "openai"],
  "extraToolReplace": {},
  "uaSnifferPort": 0,
  "uaSnifferUpstream": "http://127.0.0.1:3425",
  "uaSnifferRewriteMode": "observe",
  "blockUpstream": false
}
```

## 本地测试与预览

```bash
node --test test/*.test.mjs
# 独立预览控制台（默认 http://127.0.0.1:3499）
node service.mjs
```

## License

MIT
