# dsh-plugin-koine (Koine 契约门禁)

**Koine Contract Gate for DeepSeek Harness (`dsh`)** — Non-breaking legacy API adaptation, vague-demand suggestion cards, PPTX architecture parsing, post-meeting sign-off audit, and a local-first meeting workbench.

> 专为 **DeepSeek Harness (`deepseek-ai/deepseek-harness`)** 插件生态打造：基于 Cordis (`apply(ctx)`) 与 `@deepseek-ai/dsh-mcp-client` 双通道接入，零第三方 npm 运行时依赖，内置 Koine 确定性契约门禁引擎。

---

## 演示视频与实景预览（Demo Video & Screenshots）

![Koine Contract Gate Live Preview](assets/koine-preview.gif)

| 版本 | 时长 / 分辨率 | 内容说明 | 观看 / 下载 |
| :--- | :--- | :--- | :--- |
| **精华快剪版（45s Hook）** | 54.6s · 1080p 带中文旁白 | 一分钟速览：模糊业务需求 → 零破坏建议方案卡 → 破坏性红牌拦截 → 会后签发原话证据链 | [Koine-Contract-Gate-45s-Demo-1080p.mp4](https://github.com/Yu-hk/dsh-plugin-koine/releases/download/v0.1.0/Koine-Contract-Gate-45s-Demo-1080p.mp4) |
| **全流程实战完整版** | 101.3s · 1080p 带中文旁白 | 完整演示极简工作台、PPT 架构跟页与现场标注、会中防误触护栏、会后签发与 4 列架构拓扑 | [Koine-Contract-Gate-Full-Showcase-1080p.mp4](https://github.com/Yu-hk/dsh-plugin-koine/releases/download/v0.1.0/Koine-Contract-Gate-Full-Showcase-1080p.mp4) |

<details>
<summary>点击展开 5 张核心界面实景截图（已配置 <code>screenshots.json</code> 供 DSH 市场展示）</summary>

| 极简首页 | 会议室与模糊需求建议卡 |
| :---: | :---: |
| ![Dashboard](assets/01-dashboard.png) | ![Warroom](assets/02-warroom-suggestion.png) |

| 会后签发台与发言原话证据链 | 统一 4-Tab 设置中心 |
| :---: | :---: |
| ![Signoff](assets/03-signoff-evidence.png) | ![Settings](assets/04-unified-settings.png) |

![Architecture Topology](assets/05-architecture-topology.png)

</details>

---

## 安装与启用（Install in DeepSeek Harness）

### 方式一：通过 DSH CLI 一键安装（推荐）

```bash
# 从 npm 安装（发布到 npm 后）
dsh plugin --profile web add dsh-plugin-koine

# 从 GitHub 仓库直接安装
dsh plugin --profile web add github:Yu-hk/dsh-plugin-koine

# 本地目录安装测试
dsh plugin --profile web add ./dist/dsh-plugin-koine
```

### 方式二：手动加入 `cordis.patch.yml`

本插件已按 DeepSeek Harness v0.4.0+ 官方规范配置 `package.json`（`dsh.bundle.patch: "./cordis.patch.yml"`、`engines.dsh: ">=0.4.0-0"`、`locale/*.json` 中英展示元信息与 `icon.svg`）：
1. 默认通过 `cordis.patch.yml`（`- insert:`）挂载 **`dsh-plugin-koine`**（`id: koine`），经 `ctx.tools.register(...)` 注册 5 项实战工具（内置真实 Koine MCP 引擎并在 Cordis `dispose` 生命周期自动回收本地端口与子进程）；
2. 同时暴露可执行入口 `koine-mcp-bridge`（`./lib/koine-mcp-bin.mjs`），如需在独立 MCP 槽位暴露原始 `mcp__koine__bridge_*` 工具，可额外挂载 `@deepseek-ai/dsh-mcp-client`。

---

## v0.3.0 新增：日常 Git 防炸门禁、10 秒内置沙盒与审阅历史账本

- **🛡️ `koine_fde_check_git_diff`（高频提交防炸护栏）**：只读抽取 Git 基线（`HEAD` / `main` / 任意 commit）与当前工作区修改后的接口契约，通过真实 Koine MCP 秒级拦截改崩老客户端的 `breaking` 变更，并输出可直接贴进 GitHub/GitLab PR 评论的 Markdown 门禁报告。
- **🧪 `koine_fde_sandbox_demo`（10 秒零门槛沙盒体验）**：装完插件无需准备老项目或 PPT，在原生面板点一下「10 秒体验红牌拦截」即可现场演绎「红牌阻断改类型 → 绿灯新增可选字段 → TypeScript 兼容客户端预览」，用完零残留自动清理。
- **📋 `koine_fde_audit_history`（本地契约审阅账本）**：自动记录累计红绿灯拦截统计与最近检查记录，随时一键导出标准 PR Review Markdown 报告。
- **左侧导航栏「Koine 契约门禁」全宽原生面板 + 全部 12 项工具专属红绿灯卡片（`tool.call.toolview`）**：自适应 DeepSeek Harness 浅色 / 深色主题与中英切换。

---

## 注册的工具一览（全部 12 项）

| 工具名 | 作用 |
| :--- | :--- |
| `koine_fde_check_git_diff` | **日常提交防炸护栏**：只读对比 Git `HEAD`/`main` 与当前工作区修改，自动拦截改崩老接口并生成 PR Review Markdown 报告 |
| `koine_fde_sandbox_demo` | **10 秒一键体验沙盒**：无需准备项目或 PPT，现场用真实 Koine MCP 演绎红牌拦截 + 绿灯兼容 + 代码预览（零残留） |
| `koine_fde_audit_history` | **审阅历史与 PR 报告**：查看本机累计红绿灯检查统计与最近记录，一键导出标准 PR Review Markdown 报告 |
| `koine_fde_quick_review` | **一键闭环（推荐首试）**：输入客户大白话/会议字幕 + 可选老项目目录与 PPT，一步产出零破坏建议方案卡、Koine MCP 红绿灯验证与会后遗漏约束审计 |
| `koine_fde_discover_apis` | **老系统 API 契约扫描**：只读扫描陌生老仓库或在线服务 URL，自动发现接口文档、可信度分级、路由清单与核心数据模型字段 |
| `koine_fde_generate_adapter` | **多语言兼容适配代码生成**：强制先过红绿灯门禁，再生成 TypeScript / Python / Go / Java 客户端、服务端桩或契约测试（默认 `dryRun=true` 安全预览） |
| `mcp__koine__bridge_*` | Koine 原生 6 大确定性契约工具（`discover` / `extract` / `validate` / `check` / `generate` 等） |
| `koine_fde_parse_deck` | 零依赖解析 `.pptx` / `.md` 演示文稿，提取架构框图外部系统（WMS/ERP/老 App）、演讲者备注与批注 |
| `koine_fde_analyze_vague_demand` | 把客户纯大白话模糊需求翻译为零破坏建议方案卡 + 可直接照念的业务选择题话术（严格零抢跑） |
| `koine_fde_check_breaking_drift` | 对老系统（FastAPI / Spring Boot / Flask / OpenAPI）校验候选 `ChangeOps` 是否触发破坏性红牌（不动源码） |
| `koine_fde_signoff_audit` | 会后 FDE 签发遗漏约束审计（脱敏/超时/对账）+ PPT 范围核对 + 逐项原话证据链绑定 |
| `koine_fde_workbench` | 按需 `start` / `status` / `stop` 完整的 Koine-FDE 极简本地 Web 会议工作台 |
| `koine_fde_meeting_bridge` | 探测本机活跃会议软件（腾讯会议/飞书/钉钉/企业微信/Zoom/Teams/Google Meet），或导入 `.vtt`/`.srt`/飞书妙记/腾讯会议纪要并输出建议方案卡与遗漏审计 |

---

## 对话示例（在 DeepSeek Harness 中直接说）

- *“解析一下 `D:\docs\订单二期架构.pptx`，把里面的外部上下游系统列出来。”*
- *“客户刚才说‘VIP 急单要排最前面，客服要查谁取消的，老 App 不能炸’，帮我出一张零破坏建议方案卡和追问话术。”*
- *“帮我用 Koine 检查一下，如果把 `D:\work\orders-api` 里的 `Order.status` 改成 `int`，会不会触发 breaking 破坏性漂移？”*
- *“启动 Koine-FDE 本地会议工作台，我要进会议室做 PPT 红圈标注和会后签发。”*

---

## 社区收录清单（GitHub Topics & Awesome List）

发布至 GitHub 后建议添加以下 Topics 以便被 DSH Market 自动收录：
- `dsh-plugin`
- `deepseek-harness-plugin`
- `cordis`
- `mcp`
