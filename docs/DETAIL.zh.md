![Koine 契约门禁实景工作台](preview.png)

## 为什么装 Koine 契约门禁？

每天用 AI 改老系统（FastAPI / Spring Boot / Flask / OpenAPI）最怕三件事：
1. **顺手改崩线上老接口**：提交前不知道刚才改的字段类型或删除的路由会不会把老 App 搞炸；
2. **客户开会只讲大白话**：AI 直接抢跑改源码，会后签发还漏掉脱敏、超时、上下游联动等隐性约束；
3. **装完插件不知怎么试**：手边没现成项目和 PPT，很难立刻验证效果。

**Koine 契约门禁 v0.3.0** 现已升级为 **高频日常防炸护栏 + 10 秒零门槛沙盒 + 原生 Web 工作台**，内置 12 项零外部依赖的闭环工具：

### 双引擎核心亮点（会议接入防漏 + 提交前 Git 防炸）
- **🎙️ 主流会议软件接入 + PPT 架构联动（`koine_fde_meeting_bridge` / `koine_fde_parse_deck` / `koine_fde_signoff_audit`）**：
  - 零依赖探测本机运行的 **腾讯会议、飞书、钉钉、企业微信、Zoom、Teams、Google Meet**，支持导入 `.vtt`/`.srt`/**飞书妙记 / 腾讯会议纪要 / 钉钉闪记** 与本地极简工作台实时听会（支持 PPT 跟页与 `Ctrl+V` 红圈贴图）；
  - 严格遵守**会中零抢跑**原则：把客户大白话翻译为零破坏建议方案卡 + 可照念的业务选择题；会后自动审计遗漏隐性约束（脱敏/超时/对账）并为每条改动绑定**发言原话证据链**。
- **🛡️ `koine_fde_check_git_diff`（日常提交防炸）**：只读对比 Git 基线（`HEAD` / `main`）与当前工作区未提交修改，自动拦截破坏老客户端的 `breaking` 变更，并一键产出可贴进 PR 评论的 Markdown 门禁报告（同步支持独立 `npx dsh-plugin-koine` 与 GitHub Action）。
- **🧪 `koine_fde_sandbox_demo`（10 秒内置沙盒体验）**：装完就能点！无需准备任何项目或 PPT，现场用真实 Koine MCP 完整演示「红牌拦截改类型 → 绿灯新增可选字段 → 预览生成 TypeScript 客户端」，用完自动清理零残留。
- **📋 `koine_fde_audit_history`（审阅历史账本）**：自动累计记录每次红绿灯门禁统计并支持随时导出标准 PR Review Markdown 报告。
- **原生 Web 侧边栏面板 + 全部 12 项工具专属红绿灯卡片**：自动跟随 DeepSeek Harness 浅/深色主题与中英语言切换。

### 全部 12 项闭环工具

| 工具 | 一句话作用 |
| :--- | :--- |
| `koine_fde_check_git_diff` | **提交前 Git 改动防炸**：只读对比 `HEAD`/`main` 与当前工作区，拦截破坏性接口漂移并输出 PR Review 报告 |
| `koine_fde_sandbox_demo` | **10 秒零门槛沙盒**：内置微型 FastAPI 老项目与 PPTX，一键实景演练红牌拦截 + 绿灯兼容 + 代码预览 |
| `koine_fde_audit_history` | **审阅历史与 PR 报告**：查询本机累计红绿灯拦截统计，导出标准 GitHub/GitLab PR 评论报告 |
| `koine_fde_quick_review` | **一键改造全流程审阅**：输入大白话/字幕 + 老项目与 PPT，一步出建议方案卡、Koine MCP 绿灯校验与遗漏审计 |
| `koine_fde_discover_apis` | **老系统 API 契约扫描**：只读扫描陌生老仓库或在线 URL，列出接口文档可信度、路由清单与核心数据模型 |
| `koine_fde_check_breaking_drift` | **红绿灯门禁校验**：不改源码，用内置真实 Koine MCP 校验候选改动是否触发 `breaking` 红牌阻断 |
| `koine_fde_generate_adapter` | **多语言兼容代码生成**：强制先过红绿灯门禁，再生成 TS / Python / Go / Java 客户端、服务端桩或契约测试（默认 `dryRun=true`） |
| `koine_fde_analyze_vague_demand` | 纯大白话模糊需求 → 零破坏建议方案卡 + 可直接照念给客户听的业务选择题话术（严格零抢跑） |
| `koine_fde_parse_deck` | 零依赖解析 `.pptx` / `.md` 演示文稿，提取外部上下游系统、演讲者备注与批注 |
| `koine_fde_signoff_audit` | 会后签发遗漏约束审计 + PPT 范围核对 + 逐条改动绑定发言原话证据链 |
| `koine_fde_meeting_bridge` | 探测本机活跃会议软件（腾讯会议/飞书/钉钉/Zoom/Teams/Meet）或导入 `.vtt`/`.srt`/妙记 |
| `koine_fde_workbench` | 按需启动 / 查询 / 停止本地极简 Web 会议工作台（插件卸载时自动释放端口） |

## 装完就能试的 3 句话

1. 点左侧导航栏 **「Koine 契约门禁」** → 点右上角 **「🧪 10 秒体验红牌拦截」**（零素材立即可试）。
2. 提交代码前直接说：*“用 `koine_fde_check_git_diff` 帮我检查当前 Git 仓库改动相对 HEAD 有没有改崩老接口，输出 PR Review 报告。”*
3. 接需求评审时直接说：*“用 `koine_fde_quick_review` 评估：VIP 大客户急单要优先派单、客服要查是谁取消的、老 App 千万别搞崩。”*
