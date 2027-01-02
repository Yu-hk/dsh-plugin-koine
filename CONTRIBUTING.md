# Contributing to `dsh-plugin-koine` (Koine 契约门禁)

感谢你有兴趣参与 **`dsh-plugin-koine`** 的开源共建！无论是反馈一个 Bug、在路线图投票池点个 Reaction、补充新框架的契约抽取，还是优化原生 Web 面板，我们都非常欢迎。

---

## 🚀 2 分钟本地开发与验收

本项目**零第三方 npm 运行时依赖**，只需要 `Node.js >= 24` 与 `git` 即可运行全量代码与测试：

```bash
git clone https://github.com/Yu-hk/dsh-plugin-koine.git
cd dsh-plugin-koine
```

### 核心目录一览

| 路径 | 职责说明 |
| :--- | :--- |
| `lib/index.mjs` | DeepSeek Harness Host 侧 Cordis 插件入口，注册全部 12 项 `koine_fde_*` 工具 |
| `lib/gate-tools.mjs` | 只读 Git 基线快照、本地审阅历史账本、PR Review Markdown 渲染与 10 秒沙盒生成器 |
| `lib/client.js` | DeepSeek Harness 原生 Web 客户端模块（左侧导航面板 + 12 项红绿灯 `tool.call.toolview` 卡片） |
| `lib/koine-mcp-bin.mjs` | 独立 MCP stdio 桥接启动器 |
| `locale/*.json` & `docs/DETAIL*.md` | 插件市场中英展示文案与详情页 |
| `vendor/koine` & `vendor/koine-fde` | 内置自包含的 Koine 确定性契约引擎与 FDE 本地工作台核心模块 |

### 在本地 DeepSeek Harness 中联调

```bash
# 以本地目录链接安装至你的 DSH Web profile
dsh plugin --profile web add ./
```

如果你修改了 `lib/client.js`，务必遵守以下 3 条 DSH 官方规范：
1. 仅通过宿主共享模块表 `require('react')`，**不引入** `@deepseek-ai/dsh-client-ui-primitives` 等内部易变包；
2. 样式全部使用宿主 `--dsw-alias-*` 主题变量，同时验证浅色与深色模式清晰可读、无横向溢出；
3. 所有注册逻辑放进 `ctx.effect(...)` 并返回清理函数，确保卸载时零泄漏。

---

## 🎯 新手推荐切入点 (`good first issue`)

欢迎直接查看仓库带有 [`good first issue`](https://github.com/Yu-hk/dsh-plugin-koine/labels/good%20first%20issue) 标签的任务，并在 Issue 下留言认领，避免重复开发。

## 📝 提交 PR 规范

1. 保持 PR 聚焦单一改动（例如新增一条配置规则或修复一个抽取边界 Case）；
2. 在 PR 描述里贴上本地自测结果（若修改了 UI，建议附浅色/深色对比截图）；
3. 严禁修改现有老系统样本源码或引入重型第三方运行时依赖。

再次感谢你的每一份 Star、Issue 与 PR！
