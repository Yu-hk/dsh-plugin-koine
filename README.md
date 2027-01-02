<div align="center">

<img src="assets/icon-256.png" alt="Koine Contract Gate" width="96" height="96" />

# 🛡️ dsh-plugin-koine (Koine 契约门禁)

**别让 AI 听完大白话就改崩线上老接口！无缝接入 6 大主流会议软件 + 提交前确定性 Git 防炸红绿灯契约门禁。**

**Meeting-to-Contract Guardrail (Tencent Meeting / Feishu / DingTalk / Zoom / Teams + PPTX) & Deterministic Git-Diff Breaking-API Gate for DeepSeek Harness, `npx` CLI & GitHub Actions.**

[![npm version](https://img.shields.io/npm/v/dsh-plugin-koine?color=3b6ef6&label=npm)](https://www.npmjs.com/package/dsh-plugin-koine)
[![npm downloads](https://img.shields.io/npm/dw/dsh-plugin-koine?color=16a34a&label=downloads)](https://www.npmjs.com/package/dsh-plugin-koine)
[![GitHub Release](https://img.shields.io/github/v/release/Yu-hk/dsh-plugin-koine?color=0ea5e9)](https://github.com/Yu-hk/dsh-plugin-koine/releases)
[![DSH Compatible](https://img.shields.io/badge/DeepSeek%20Harness-%3E%3D0.4.0--0-111827)](https://github.com/deepseek-ai/deepseek-harness)
[![awesome-dsh-plugin](https://img.shields.io/badge/awesome--dsh--plugin-listed-22c55e)](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/data/plugins/Yu-hk__dsh-plugin-koine.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-f59e0b.svg)](LICENSE)

[⚡ 10 秒安装与 `npx` 沙盒](#-10-秒安装与零门槛体验) · [🎙️ 6 大会议软件接入](#-核心差异化无缝接入-6-大主流会议软件--ppt-架构联动) · [📸 原生面板实景](#-deepseek-harness-原生-web-面板与红绿灯卡片) · [🎬 45 秒演示视频](#-演示视频与全流程截图) · [🗳️ 新框架投票 (#1)](https://github.com/Yu-hk/dsh-plugin-koine/issues/1) · [🤝 Good First Issues](https://github.com/Yu-hk/dsh-plugin-koine/labels/good%20first%20issue)

</div>

---

## 🚨 一眼看懂：它帮你拦住什么事故？

用 AI 改老项目（FastAPI / Spring Boot / Flask / OpenAPI）时，只需一行疏忽就能把线上老 App 或下游系统搞崩。提交前跑一次 **`koine_fde_check_git_diff`**（纯只读，绝不改动工作区）：

```diff
# 场景 1：AI 顺手把 Order.status 从 string 改成 int
- status: str
+ status: int
# 👉 Koine 契约门禁瞬间红牌阻断：
🚨 RED GATE · 破坏性变更阻断（HEAD → working tree）
   breaking=1 · additive=0 · cosmetic=0
   - changed Order.status: [breaking] type changed from string to int
   ✅ 已自动生成可贴进 PR 评论的标准 Markdown 门禁报告

# 场景 2：改为保留旧字段，仅新增可选字段 priority / cancelled_by
+ priority: Optional[str] = None
+ cancelled_by: Optional[str] = None
# 👉 确定性校验零破坏放行，并可直接预览生成 TypeScript / Python / Go / Java 客户端：
✅ GREEN GATE · 向后兼容放行（breaking=0 · additive=2）
```

> **零第三方 npm 运行时依赖** · 内置确定性 **Koine MCP** 引擎 · 原生复用 DeepSeek Harness 主题与 React，不嵌 `iframe`。

---

## 🎙️ 核心差异化：无缝接入 6 大主流会议软件 + PPT 架构联动

很多线上接口兼容事故，根源不在写代码那一刻，而在**需求评审会上**——客户只讲大白话、PPT 只有架构框图、会后口头隐性约束（脱敏 / 超时 / 下游联动）全丢了。**Koine 契约门禁**直接把真实会议接入研发闭环：

- **🛰️ 本机活跃会议软件自动雷达**：零依赖探测本机正在运行的 **腾讯会议、飞书、钉钉、企业微信、Zoom、Teams、Google Meet**（自动过滤普通聊天窗防误报）；平时隐身不打扰，开会即提示接入。
- **📝 多平台字幕 / 智能纪要 + Chrome 实时扩展**：原生解析 `.vtt` / `.srt` 字幕及 **飞书妙记、腾讯会议纪要、钉钉闪记** 与 Webhook（带滑动窗口去重），并配套提供 Chrome / Edge 网页会议字幕实时同步扩展。
- **📊 PPTX 架构图解析 + 现场红圈标注**：零依赖解析 `.pptx` / `.md` 演示文稿，自动提取上下游外部系统（老 App / WMS / 清分网关）、演讲者备注与批注；本地极简工作台支持会中跟页与 `Ctrl+V` 贴图红圈标注。
- **🚦 严格两段式零抢跑节奏**：
  1. **会中绝不改一行源码**：把客户纯大白话实时翻译成**零破坏建议方案卡** + 可直接照念给客户听的**业务选择题追问话术**；
  2. **会后 FDE 签发台 + 发言原话证据链**：自动捞出遗漏的脱敏 / 超时 / 对账 / 限流约束、核对 PPT 划掉范围，并**为每条待签发改动绑定具体发言原话**。

| 会议室与模糊需求零破坏建议卡 | 会后 FDE 签发台与发言原话证据链 |
| :---: | :---: |
| ![Warroom Suggestion Card](assets/02-warroom-suggestion.png) | ![Post-Meeting Signoff Evidence](assets/03-signoff-evidence.png) |

---

## ⚡ 10 秒安装与零门槛体验

### 方式 A：在任意项目直接运行独立 `npx` CLI（无需 DeepSeek Harness！）

不挑 IDE、不挑 AI 工具（Cursor / Claude Code / Windsurf / 任意终端通用），只需 `Node.js >= 24`：

```bash
# 1. 提交前一键防炸：对比当前 Git 工作区改动与 HEAD（红牌返回退出码 2，绿灯返回 0）
npx -y dsh-plugin-koine

# 2. 对比 origin/main 并导出标准 PR Review Markdown 报告
npx -y -p dsh-plugin-koine koine-gate --base origin/main --out-md koine-gate-report.md

# 3. 手边没老项目？10 秒内置沙盒现场看红牌拦截 + 绿灯生成！
npx -y dsh-plugin-koine sandbox
```

### 方式 B：开箱即用 GitHub Action（每次提 PR 自动评论红绿灯报告）

把仓库内置模板 [examples/github-action/koine-contract-gate.yml](examples/github-action/koine-contract-gate.yml) 复制到你项目的 `.github/workflows/koine-contract-gate.yml` 即可生效：
- 每次 Pull Request 自动对比 `origin/<base_ref>` 与当前分支改动；
- 自动在 PR 下方新建或原地更新（防刷屏）红绿灯契约报告；
- 一旦触发破坏老客户端的 `breaking` 变更，自动以退出码 `2` 拦截 PR 合并。

### 方式 C：在 DeepSeek Harness 中安装原生可视化插件（已同步 npm 与国内镜像）

```bash
dsh plugin --profile web add dsh-plugin-koine
```

装完插件后，点击 DeepSeek Harness 左侧导航栏的 **「🛡️ Koine 契约门禁」** → 点右上角 **「🧪 10 秒体验红牌拦截」**（或直接在对话发送下面任意一句）：

- **零门槛沙盒体验**：*“运行 `koine_fde_sandbox_demo`，现场演示红牌拦截改类型、绿灯新增可选字段和 TypeScript 客户端预览。”*
- **日常提交前防炸**：*“用 `koine_fde_check_git_diff` 检查当前 Git 仓库改动相对 `HEAD` 有没有改崩老接口，输出 PR Review Markdown 报告。”*
- **需求评审不抢跑**：*“用 `koine_fde_quick_review` 评估：VIP 急单要优先派单、客服要查谁取消的、老 App 千万别搞崩、导出报表手机号必须脱敏。”*

---

## 📸 DeepSeek Harness 原生 Web 面板与红绿灯卡片

严格遵循 DSH `v0.4.0+` 官方 Client 规范（仅依赖宿主 `react` 与 `--dsw-alias-*` 主题变量），自动适配浅色 / 深色模式与中英文切换：

| 浅色模式 (Light Theme) | 深色模式 (Dark Theme) |
| :---: | :---: |
| ![Koine Native Panel Light](assets/06-dsh-native-panel-light.png) | ![Koine Native Panel Dark](assets/07-dsh-native-panel-dark.png) |

- **左侧导航原生全宽工作台**：顶部 **「🧪 10 秒体验红牌拦截」** 快捷入口、本地工作台与会议雷达实时探针、默认首屏 **「🛡️ Git 改动防炸检查」** 任务合成台（一键发往新对话执行）、6 大高频场景快捷卡与可筛选的 12 项工具目录。
- **对话内专属红绿灯卡片（`tool.call.toolview`）**：全部 12 项工具自动渲染 ✅ 绿灯通过 / 🚨 红牌阻断 / ⚠️ 隐性约束预警徽章、`breaking/additive` 计数、业务确认选择题、PR Review Markdown 报告块与代码预览。

---

## 🛠️ 全部 12 项闭环工具一览

| 分类 | 工具名 | 一句话作用 |
| :--- | :--- | :--- |
| **日常防炸** | `koine_fde_check_git_diff` | **提交前 Git 防炸护栏**：只读对比 `HEAD`/`main` 与工作区修改，拦截 `breaking` 漂移并输出 PR Review Markdown |
| **快速体验** | `koine_fde_sandbox_demo` | **10 秒零门槛沙盒**：内置微型 FastAPI 老项目与 PPTX，现场演绎红牌阻断 → 绿灯兼容 → TS 代码预览（零残留） |
| **审阅账本** | `koine_fde_audit_history` | 查看本机累计红绿灯拦截统计与历史记录，随时导出标准 GitHub/GitLab PR 评论报告 |
| **一键闭环** | `koine_fde_quick_review` | 输入客户大白话/字幕 + 可选老项目与 PPT，一步出零破坏建议方案卡、Koine MCP 红绿灯验证与遗漏审计 |
| **摸底扫描** | `koine_fde_discover_apis` | 只读扫描陌生老仓库或在线 URL，列出接口文档可信度分级、路由清单与核心数据模型 |
| **兼容生成** | `koine_fde_generate_adapter` | **强制先过红绿灯门禁**，再生成 TypeScript / Python / Go / Java 客户端、服务端桩或契约测试（默认 `dryRun=true`） |
| **漂移门禁** | `koine_fde_check_breaking_drift` | 不改源码，直接校验候选 `ChangeOps` 是否触发破坏老客户端的 `breaking` 红牌 |
| **需求翻译** | `koine_fde_analyze_vague_demand` | 纯大白话模糊需求 → 零破坏建议方案卡 + 可直接照念给客户听的业务选择题话术（严格零抢跑） |
| **架构解析** | `koine_fde_parse_deck` | 零依赖解析 `.pptx` / `.md` 演示文稿，提取上下游外部系统（WMS/ERP/老 App）、备注与批注 |
| **会后审计** | `koine_fde_signoff_audit` | 捞出遗漏隐性约束（脱敏/超时/对账）+ PPT 范围核对 + 逐项发言原话证据链绑定 |
| **会议雷达** | `koine_fde_meeting_bridge` | 探测本机活跃会议软件（腾讯会议/飞书/钉钉/企微/Zoom/Teams/Meet），或导入 `.vtt`/`.srt`/妙记自动分析 |
| **本地工作台** | `koine_fde_workbench` | 按需 `start` / `status` / `stop` 本地 127.0.0.1 极简 Web 会议工作台（Cordis `dispose` 自动回收端口） |

---

## 🎬 演示视频与全流程截图

![Koine Contract Gate Live Preview](assets/koine-preview.gif)

| 版本 | 时长 / 分辨率 | 内容说明 | 观看 / 下载 |
| :--- | :--- | :--- | :--- |
| **精华快剪版（45s Hook）** | 54.6s · 1080p 带中文旁白 | 一分钟速览：模糊需求 → 零破坏建议方案卡 → 破坏性红牌拦截 → 会后签发原话证据链 | [Koine-Contract-Gate-45s-Demo-1080p.mp4](https://github.com/Yu-hk/dsh-plugin-koine/releases/download/v0.1.0/Koine-Contract-Gate-45s-Demo-1080p.mp4) |
| **全流程实战完整版** | 101.3s · 1080p 带中文旁白 | 完整演示极简工作台、PPT 架构跟页与现场标注、会中防误触护栏、会后签发与 4 列架构拓扑 | [Koine-Contract-Gate-Full-Showcase-1080p.mp4](https://github.com/Yu-hk/dsh-plugin-koine/releases/download/v0.1.0/Koine-Contract-Gate-Full-Showcase-1080p.mp4) |

<details>
<summary>点击展开本地 FDE 会议工作台实景截图（5 张）</summary>

| 极简首页 | 会议室与模糊需求建议卡 |
| :---: | :---: |
| ![Dashboard](assets/01-dashboard.png) | ![Warroom](assets/02-warroom-suggestion.png) |

| 会后签发台与发言原话证据链 | 统一 4-Tab 设置中心 |
| :---: | :---: |
| ![Signoff](assets/03-signoff-evidence.png) | ![Settings](assets/04-unified-settings.png) |

![Architecture Topology](assets/05-architecture-topology.png)

</details>

---

## 🗳️ 路线图投票 & 欢迎贡献 (`Good First Issues`)

如果你希望支持更多后端框架或参与开源共建，欢迎直接点进下方公开 Issue 投票或认领任务（2 分钟即可本地跑通，详见 [CONTRIBUTING.md](CONTRIBUTING.md)）：

- 🗳️ **[#1 框架支持路线图投票](https://github.com/Yu-hk/dsh-plugin-koine/issues/1)**：Express / NestJS、Go Gin、Django、Swagger 2.0 / Apifox — 点个 Emoji 决定下一版先支持谁！
- ✨ **[#2 `good first issue`](https://github.com/Yu-hk/dsh-plugin-koine/issues/2)**：支持 `.koine-gate.yml` 自定义忽略路径、内部路由或字段规则
- ✅ **[#3 已落地于 v0.3.1](https://github.com/Yu-hk/dsh-plugin-koine/issues/3)**：独立 `npx koine-gate` CLI 与开箱即用 [GitHub Action 模板](examples/github-action/koine-contract-gate.yml)
- ✨ **[#4 `good first issue`](https://github.com/Yu-hk/dsh-plugin-koine/issues/4)**：会后签发台支持导出可打印 HTML / Markdown 客户签字确认单

如果这个项目帮你在改老系统时避开过一次线上事故，欢迎点一颗 ⭐ **Star** 支持一下！

---

## 安装与配置补充

```bash
# 从 npm 安装（推荐）
dsh plugin --profile web add dsh-plugin-koine

# 或直接从 GitHub 安装
dsh plugin --profile web add github:Yu-hk/dsh-plugin-koine
```

插件通过 `cordis.patch.yml` 自动挂载 `dsh-plugin-koine`（`id: koine`），同时暴露独立 MCP 桥接入口 `lib/koine-mcp-bin.mjs` 供 `@deepseek-ai/dsh-mcp-client` 按需挂载原始 `mcp__koine__bridge_*` 工具。
