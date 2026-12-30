![Koine 契约门禁实景工作台](preview.png)

## 为什么装 Koine 契约门禁？

改客户老系统（FastAPI / Spring Boot / Flask / OpenAPI）最怕两件事：
1. **客户开会只讲大白话**，AI 直接抢跑改代码，结果把老 App / 老客户端搞崩；
2. **会后签发漏掉口头约束**（手机号脱敏、30 分钟关单、WMS 上下游联动），上线才返工。

**Koine 契约门禁**把确定性 **Koine MCP 契约红绿灯** 与 **FDE 会议交付闭环** 封装成 7 个零外部依赖的 DeepSeek Harness 工具：

| 工具 | 一句话作用 |
| :--- | :--- |
| `koine_fde_quick_review` | **一键闭环（推荐首试）**：输入客户大白话/字幕 + 老项目路径 + 可选 PPT，一步出建议方案卡、Koine MCP 绿灯校验与遗漏审计 |
| `koine_fde_analyze_vague_demand` | 纯大白话模糊需求 → 零破坏建议方案卡 + 可直接照念给客户听的业务选择题话术（严格零抢跑） |
| `koine_fde_check_breaking_drift` | 不改源码，用内置真实 Koine MCP 校验候选改动是否触发 `breaking` 红牌阻断 |
| `koine_fde_parse_deck` | 零依赖解析 `.pptx` / `.md` 演示文稿，提取外部上下游系统、演讲者备注与批注 |
| `koine_fde_signoff_audit` | 会后签发遗漏约束审计 + PPT 范围核对 + 逐条改动绑定发言原话证据链 |
| `koine_fde_meeting_bridge` | 探测本机活跃会议软件（腾讯会议/飞书/钉钉/Zoom/Teams/Meet）或导入 `.vtt`/`.srt`/妙记 |
| `koine_fde_workbench` | 按需启动 / 查询 / 停止本地极简 Web 会议工作台（插件卸载时自动释放端口） |

## 装完就能试的 3 句话

- *“用 `koine_fde_quick_review` 帮我评估这个需求：VIP 大客户急单要排最前面、客服要查谁取消的、老 App 千万别搞崩，顺便检查有没有漏掉隐性约束。”*
- *“用 `koine_fde_check_breaking_drift` 检查把 `Order.status` 从 `string` 改成 `int` 会不会触发破坏性漂移。”*
- *“启动 Koine 本地会议工作台，或者用 `koine_fde_meeting_bridge` 检测我本机正在开的会议软件。”*
