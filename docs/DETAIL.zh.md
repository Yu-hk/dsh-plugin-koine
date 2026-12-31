![Koine 契约门禁实景工作台](preview.png)

## 为什么装 Koine 契约门禁？

改客户老系统（FastAPI / Spring Boot / Flask / OpenAPI）最怕两件事：
1. **客户开会只讲大白话**，AI 直接抢跑改代码，结果把老 App / 老客户端搞崩；
2. **会后签发漏掉口头约束**（手机号脱敏、30 分钟关单、WMS 上下游联动），上线才返工。

**Koine 契约门禁 v0.2.0** 现已提供 **DeepSeek Harness 原生 Web 侧边栏面板 + 对话内专属红绿灯卡片**，以及 9 个零外部依赖的闭环工具：

### 原生 Web 可视化体验
- **左侧导航栏入口「Koine 契约门禁」**：一键打开全宽原生面板（自适应浅色 / 深色主题），内置实时本地工作台与会议雷达探针、交互式改造任务合成台、6 大高频场景快捷发起与 9 项工具目录。
- **对话内专属红绿灯结果卡片**：调用任一 `koine_fde_*` 工具时，自动渲染绿灯通过 / 红牌阻断徽章、破坏性与兼容变更计数、可照念给客户听的业务选择题、遗漏约束预警与代码预览。

### 全部 9 项闭环工具

| 工具 | 一句话作用 |
| :--- | :--- |
| `koine_fde_quick_review` | **一键闭环（推荐首试）**：输入客户大白话/字幕 + 老项目路径 + 可选 PPT，一步出建议方案卡、Koine MCP 绿灯校验与遗漏审计 |
| `koine_fde_discover_apis` | **老系统 API 契约扫描**：只读扫描陌生老仓库或在线 URL，列出接口文档可信度、路由清单与核心数据模型 |
| `koine_fde_check_breaking_drift` | **红绿灯门禁校验**：不改源码，用内置真实 Koine MCP 校验候选改动是否触发 `breaking` 红牌阻断 |
| `koine_fde_generate_adapter` | **多语言兼容代码生成**：强制先过红绿灯门禁，再生成 TypeScript / Python / Go / Java 客户端、服务端桩或契约测试（默认 `dryRun=true` 安全预览） |
| `koine_fde_analyze_vague_demand` | 纯大白话模糊需求 → 零破坏建议方案卡 + 可直接照念给客户听的业务选择题话术（严格零抢跑） |
| `koine_fde_parse_deck` | 零依赖解析 `.pptx` / `.md` 演示文稿，提取外部上下游系统、演讲者备注与批注 |
| `koine_fde_signoff_audit` | 会后签发遗漏约束审计 + PPT 范围核对 + 逐条改动绑定发言原话证据链 |
| `koine_fde_meeting_bridge` | 探测本机活跃会议软件（腾讯会议/飞书/钉钉/Zoom/Teams/Meet）或导入 `.vtt`/`.srt`/妙记 |
| `koine_fde_workbench` | 按需启动 / 查询 / 停止本地极简 Web 会议工作台（插件卸载时自动释放端口） |

## 装完就能试的 3 种用法

1. 点击左侧导航栏的 **「Koine 契约门禁」** 盾牌图标，直接在交互式合成台填需求并点 **「发到新对话执行」**。
2. 对话中试一句：*“用 `koine_fde_quick_review` 评估：VIP 大客户急单要优先派单、客服要查是谁取消的、老 App 千万别搞崩、导出报表手机号必须脱敏。”*
3. 对话中试一句：*“用 `koine_fde_discover_apis` 扫描我的老项目，再调用 `koine_fde_generate_adapter` 预览生成 TypeScript 兼容客户端。”*
