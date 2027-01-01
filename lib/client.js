/**
 * DeepSeek Harness (DSH) 原生 Web Client 模块：`dsh-plugin-koine`（Koine 契约门禁）。
 *
 * 严格遵循 DSH v0.4.0+ 官方 Client 插件规范：
 * - 通过 `window.__ModuleLoader__.load({ id, factory })` 注册惰性工厂，仅依赖宿主共享 `react`；
 * - 零第三方前端包依赖，全部样式使用宿主 `--dsw-alias-*` 主题变量自动适配浅色/深色模式；
 * - 注册左侧导航栏入口（`sidebar.panellist`）与全宽可视化工作台（`main` key=`koine-gate`）；
 * - 为全部 9 项 `koine_fde_*` 工具注册对话内专属红绿灯结构化卡片（`tool.call.toolview`）；
 * - 所有副作用通过 `ctx.effect` 注册并在卸载时干净回收。
 */
;(function () {
  if (typeof window === 'undefined' || !window.__ModuleLoader__ || typeof window.__ModuleLoader__.load !== 'function') {
    return
  }

  window.__ModuleLoader__.load({
    id: 'dsh-plugin-koine',
    factory(require) {
      const React = require('react')
      const h = React.createElement
      const { useCallback, useEffect, useMemo, useRef, useState } = React

      const NS = 'koineGate'
      const PANEL_ID = 'koine-gate'

      const KOINE_TOOLS = [
        {
          id: 'koine_fde_check_git_diff',
          category: 'gate',
          safety: 'readonly',
          zhName: 'Git 改动防炸门禁',
          enName: 'Git-diff breaking gate',
          zhDesc: '提交前只读对比 HEAD/main 与当前工作区代码改动，自动拦截改崩老接口并输出 PR Review 报告。',
          enDesc: 'Read-only diff between HEAD/main and working tree to block breaking API drift and output a PR review report.',
        },
        {
          id: 'koine_fde_sandbox_demo',
          category: 'gate',
          safety: 'readonly',
          zhName: '10 秒沙盒一键体验',
          enName: '10s built-in sandbox demo',
          zhDesc: '无需准备项目或 PPT，现场用真实 Koine MCP 演绎「红牌拦截 → 绿灯兼容 → 生成代码预览」，零残留清理。',
          enDesc: 'Zero-setup live demo running real Koine MCP: red-gate block → green-gate pass → TypeScript client preview.',
        },
        {
          id: 'koine_fde_audit_history',
          category: 'gate',
          safety: 'readonly',
          zhName: '审阅历史与 PR 报告',
          enName: 'Audit history & PR report',
          zhDesc: '查看累计红绿灯拦截统计与最近检查记录，一键导出标准 GitHub/GitLab PR Review Markdown 报告。',
          enDesc: 'View cumulative contract-gate stats and export a ready-to-paste GitHub/GitLab PR review Markdown report.',
        },
        {
          id: 'koine_fde_quick_review',
          category: 'gate',
          safety: 'readonly',
          zhName: '一键改造全流程审阅',
          enName: 'One-click full review',
          zhDesc: '输入大白话或字幕 + 可选老项目与 PPT，一次产出建议方案卡、Koine MCP 红绿灯验证与遗漏约束审计。',
          enDesc: 'End-to-end review from vague demand or transcript, optional legacy repo & PPTX, with MCP drift gate and NFR audit.',
        },
        {
          id: 'koine_fde_check_breaking_drift',
          category: 'gate',
          safety: 'readonly',
          zhName: '契约红绿灯门禁校验',
          enName: 'Breaking drift gate',
          zhDesc: '对照 FastAPI / Spring / Flask / OpenAPI 运行真实 Koine MCP 校验，瞬间拦截会搞崩老客户端的变更。',
          enDesc: 'Run deterministic Koine MCP validation and breaking-drift checks without touching source code.',
        },
        {
          id: 'koine_fde_discover_apis',
          category: 'discover',
          safety: 'readonly',
          zhName: '老系统 API 契约扫描',
          enName: 'Legacy API discovery',
          zhDesc: '只读扫描陌生老仓库或在线服务 URL，自动发现接口文档、可信度分级、路由清单与核心数据模型。',
          enDesc: 'Scan a legacy repo or live URL to discover API docs, routes, and core data models (read-only).',
        },
        {
          id: 'koine_fde_generate_adapter',
          category: 'generate',
          safety: 'guarded',
          zhName: '多语言兼容适配代码生成',
          enName: 'Polyglot adapter generator',
          zhDesc: '先强制过红绿灯零破坏门禁，再生成 TS/Python/Go/Java 客户端、服务端桩或契约测试（默认安全预览）。',
          enDesc: 'Gate-checked generation for TS/Python/Go/Java clients, servers, or contract tests (dry-run by default).',
        },
        {
          id: 'koine_fde_analyze_vague_demand',
          category: 'discover',
          safety: 'readonly',
          zhName: '大白话模糊需求翻译',
          enName: 'Vague demand translator',
          zhDesc: '把客户模糊业务效果翻译为零破坏候选方案卡 + 可直接照念给客户听的业务选择题话术。',
          enDesc: 'Translate colloquial requirements into non-breaking proposal cards and business clarification choices.',
        },
        {
          id: 'koine_fde_parse_deck',
          category: 'discover',
          safety: 'readonly',
          zhName: 'PPTX / Markdown 架构解析',
          enName: 'Deck architecture parser',
          zhDesc: '零依赖解析 .pptx 或 .md 演示文稿，自动提取上下游外部系统清单、演讲者备注与批注。',
          enDesc: 'Zero-dependency .pptx / .md parser extracting upstream/downstream systems, notes, and comments.',
        },
        {
          id: 'koine_fde_signoff_audit',
          category: 'gate',
          safety: 'readonly',
          zhName: '会后 FDE 签发遗漏审计',
          enName: 'Post-meeting sign-off audit',
          zhDesc: '捞出会议中漏记的脱敏/超时/对账/限流隐性约束，核对 PPT 范围并为每条改动绑定原话证据链。',
          enDesc: 'Catch missed NFRs (masking, timeout, reconciliation), audit PPT scope, and bind verbatim evidence.',
        },
        {
          id: 'koine_fde_meeting_bridge',
          category: 'meeting',
          safety: 'readonly',
          zhName: '本机会议雷达与字幕桥',
          enName: 'Meeting radar & transcript bridge',
          zhDesc: '探测本机活跃会议软件（腾讯会议/飞书/钉钉/Zoom/Teams），或导入 .vtt/.srt/妙记自动分析。',
          enDesc: 'Detect active local meeting apps or import .vtt/.srt/meeting transcripts for contract review.',
        },
        {
          id: 'koine_fde_workbench',
          category: 'meeting',
          safety: 'local',
          zhName: '本地会议室工作台控制',
          enName: 'Local meeting workbench',
          zhDesc: '按需拉起、查看或关闭 Koine-FDE 本地 Web 工作台（语音听会、PPT 跟页、红圈贴图与签发台）。',
          enDesc: 'Start, inspect, or stop the local Koine-FDE Web workbench (live ASR, slide sync, sign-off desk).',
        },
      ]

      const TOOL_BY_ID = Object.fromEntries(KOINE_TOOLS.map(item => [item.id, item]))

      const TARGET_OPTIONS = [
        { id: 'typescript-client', label: 'TypeScript Client' },
        { id: 'python-client', label: 'Python Client' },
        { id: 'python-async-client', label: 'Python Async Client' },
        { id: 'go-client', label: 'Go Client' },
        { id: 'java-client', label: 'Java Client' },
        { id: 'typescript-server', label: 'TypeScript Server Stub' },
        { id: 'python-server', label: 'Python Server Stub' },
        { id: 'java-server', label: 'Java Server Stub' },
        { id: 'python-contract-tests', label: 'Python Contract Tests' },
      ]

      const DICTIONARIES = {
        zh: {
          'panel.nav': 'Koine 契约门禁',
          'panel.title': 'Koine 契约门禁工作台',
          'panel.subtitle': '面向日常提交防炸与老系统改造的确定性契约门禁：Git 改动拦截、10 秒沙盒演练、多语言适配生成与本机会议雷达',
          'panel.policy': '严格零抢跑护栏：只读比对不擅改源码，每次提交/签发先过红绿灯契约门禁',
          'panel.sandboxBtn': '🧪 10 秒体验红牌拦截',
          'panel.refresh': '刷新本地状态',
          'panel.refreshing': '探测中…',
          'panel.portLabel': '工作台端口',
          'panel.kpi.workbench': '本地会议工作台',
          'panel.kpi.online': '运行中',
          'panel.kpi.offline': '未启动（按需拉起）',
          'panel.kpi.openWorkbench': '打开工作台 ↗',
          'panel.kpi.startWorkbench': '让 Agent 启动工作台',
          'panel.kpi.meeting': '本机会议软件雷达',
          'panel.kpi.meetingActive': '检测到活跃会议',
          'panel.kpi.meetingIdle': '当前无活跃会议',
          'panel.kpi.meetingNeedProbe': '可派 Agent 实时探测本机会议',
          'panel.kpi.detectNow': '雷达探测本机会议',
          'panel.kpi.mcp': 'Koine 契约引擎',
          'panel.kpi.mcpReady': '12 项闭环工具 · Git 防炸 + 沙盒',
          'panel.composer.title': '交互式防炸与改造任务合成台',
          'panel.composer.subtitle': '提交前扫 Git 改动，或填好需求与项目路径，一键发进 DeepSeek Harness 对话执行',
          'panel.composer.mode.gitdiff': '🛡️ Git 改动防炸检查',
          'panel.composer.mode.quick': '一键全流程审阅',
          'panel.composer.mode.generate': '多语言代码生成预览',
          'panel.composer.mode.discover': '老项目 API 扫描',
          'panel.composer.mode.meeting': '字幕导入与会后审计',
          'panel.composer.mode.history': '审阅历史与 PR 报告',
          'panel.composer.baseRef': '对比基线（Git Ref）',
          'panel.composer.baseRefPlaceholder': '例如：HEAD、main 或 origin/main',
          'panel.composer.subPath': '子服务目录（Monorepo 可选）',
          'panel.composer.subPathPlaceholder': '例如：services/orders（单仓留空）',
          'panel.composer.demand': '客户原话 / 变更描述 / 会议字幕片段',
          'panel.composer.demandPlaceholder': '例如：VIP 大客户的急单老被普通单压着，客服还要查是谁取消的，老 App 千万别搞崩，导出报表手机号必须脱敏。',
          'panel.composer.sourcePath': 'Git 仓库 / 老系统目录或 OpenAPI URL',
          'panel.composer.sourcePlaceholder': '例如：D:\\workspace\\legacy-orders 或 http://127.0.0.1:8000/openapi.json',
          'panel.composer.deckPath': 'PPT 架构文稿路径（可选）',
          'panel.composer.deckPlaceholder': '例如：D:\\docs\\orders-v2-arch.pptx',
          'panel.composer.target': '目标生成语言 / 产物',
          'panel.composer.runInChat': '发到新对话执行',
          'panel.composer.copyPrompt': '复制提示词',
          'panel.composer.copied': '已复制到剪贴板',
          'panel.composer.dispatched': '已在新对话输入框中就绪',
          'panel.composer.fallbackCopied': '当前视图不支持自动开对话，已复制提示词，可直接粘贴发送',
          'panel.presets.title': '高频场景一键直达',
          'panel.presets.run': '新对话执行',
          'panel.presets.copy': '复制',
          'panel.tools.title': '全部 12 项 Koine 契约门禁工具',
          'panel.tools.all': '全部',
          'panel.tools.discover': '探查与解析',
          'panel.tools.gate': '红绿灯与审计',
          'panel.tools.generate': '代码生成',
          'panel.tools.meeting': '会议与工作台',
          'panel.safety.readonly': '只读零改动',
          'panel.safety.guarded': '红绿灯护栏 · 默认预览',
          'panel.safety.local': '本地进程 · 卸载自动回收',
          'tool.preparing': '准备调用…',
          'tool.running': '执行中…',
          'tool.stopped': '已中断',
          'tool.error': '调用失败',
          'tool.green': '绿灯通过 · 零破坏',
          'tool.red': '红牌阻断 · 存在破坏性风险',
          'tool.warn': '需补充确认',
          'tool.done': '已完成',
          'tool.showRaw': '展开原始输出',
          'tool.hideRaw': '收起原始输出',
          'tool.inspect': '检查详情',
          'tool.proposedOps': '建议向后兼容变更',
          'tool.questions': '可直接照念给客户的业务选择题',
          'tool.missedNfr': '会后遗漏隐性约束预警',
          'tool.externalSystems': 'PPT 关联外部系统',
          'tool.generatedFiles': '生成文件清单',
          'tool.breakingDetails': '漂移明细',
          'tool.openUrl': '打开工作台 ↗',
          'tool.prReport': 'PR Review Markdown 门禁报告',
          'tool.sandboxSteps': '三步真实 Koine MCP 沙盒演练',
          'tool.recentHistory': '最近门禁审阅记录',
        },
        en: {
          'panel.nav': 'Koine Gate',
          'panel.title': 'Koine Contract Gate Workbench',
          'panel.subtitle': 'Daily Git-diff breaking-API guardrail, 10s built-in sandbox demo, polyglot adapter codegen, and local meeting radar',
          'panel.policy': 'Zero-premature guardrail: read-only checks before commit/sign-off; never edits legacy source silently',
          'panel.sandboxBtn': '🧪 10s Sandbox Demo',
          'panel.refresh': 'Refresh local status',
          'panel.refreshing': 'Probing…',
          'panel.portLabel': 'Workbench port',
          'panel.kpi.workbench': 'Local Meeting Workbench',
          'panel.kpi.online': 'Running',
          'panel.kpi.offline': 'Stopped (on-demand)',
          'panel.kpi.openWorkbench': 'Open workbench ↗',
          'panel.kpi.startWorkbench': 'Ask Agent to start',
          'panel.kpi.meeting': 'Local Meeting Radar',
          'panel.kpi.meetingActive': 'Active meeting detected',
          'panel.kpi.meetingIdle': 'No active meeting',
          'panel.kpi.meetingNeedProbe': 'Dispatch Agent to probe local meeting apps',
          'panel.kpi.detectNow': 'Probe local meetings',
          'panel.kpi.mcp': 'Koine Contract Engine',
          'panel.kpi.mcpReady': '12 tools · Git Gate + Sandbox',
          'panel.composer.title': 'Interactive Gate & Adaptation Composer',
          'panel.composer.subtitle': 'Check uncommitted Git diffs before committing, or launch a review/codegen task in a new chat',
          'panel.composer.mode.gitdiff': '🛡️ Git-diff API gate',
          'panel.composer.mode.quick': 'One-click review',
          'panel.composer.mode.generate': 'Adapter code preview',
          'panel.composer.mode.discover': 'Legacy API scan',
          'panel.composer.mode.meeting': 'Transcript & sign-off',
          'panel.composer.mode.history': 'Audit history & PR report',
          'panel.composer.baseRef': 'Baseline Git ref',
          'panel.composer.baseRefPlaceholder': 'e.g. HEAD, main, or origin/main',
          'panel.composer.subPath': 'Service subpath (optional for monorepo)',
          'panel.composer.subPathPlaceholder': 'e.g. services/orders (leave blank for root)',
          'panel.composer.demand': 'Customer demand / change request / transcript snippet',
          'panel.composer.demandPlaceholder': 'e.g. Prioritize VIP rush orders, let support see who cancelled, never break legacy mobile apps, mask phone numbers in exports.',
          'panel.composer.sourcePath': 'Git repo / legacy directory or OpenAPI URL',
          'panel.composer.sourcePlaceholder': 'e.g. /path/to/legacy-orders or http://127.0.0.1:8000/openapi.json',
          'panel.composer.deckPath': 'PPTX / Markdown deck path (optional)',
          'panel.composer.deckPlaceholder': 'e.g. /path/to/orders-v2-arch.pptx',
          'panel.composer.target': 'Generation target',
          'panel.composer.runInChat': 'Run in new chat',
          'panel.composer.copyPrompt': 'Copy prompt',
          'panel.composer.copied': 'Copied to clipboard',
          'panel.composer.dispatched': 'Ready in a new chat composer',
          'panel.composer.fallbackCopied': 'Prompt copied — paste it into a chat to run',
          'panel.presets.title': 'Quick Workflows',
          'panel.presets.run': 'Run in chat',
          'panel.presets.copy': 'Copy',
          'panel.tools.title': 'All 12 Koine Contract Gate Tools',
          'panel.tools.all': 'All',
          'panel.tools.discover': 'Discover & Parse',
          'panel.tools.gate': 'Gate & Audit',
          'panel.tools.generate': 'Codegen',
          'panel.tools.meeting': 'Meeting & Workbench',
          'panel.safety.readonly': 'Read-only',
          'panel.safety.guarded': 'Gate-checked · Dry-run default',
          'panel.safety.local': 'Local process · Auto-disposed',
          'tool.preparing': 'Preparing…',
          'tool.running': 'Running…',
          'tool.stopped': 'Stopped',
          'tool.error': 'Failed',
          'tool.green': 'Green Gate · Non-breaking',
          'tool.red': 'Red Gate · Breaking change blocked',
          'tool.warn': 'Review required',
          'tool.done': 'Completed',
          'tool.showRaw': 'Show raw output',
          'tool.hideRaw': 'Hide raw output',
          'tool.inspect': 'Inspect',
          'tool.proposedOps': 'Non-breaking proposed changes',
          'tool.questions': 'Business confirmation choices',
          'tool.missedNfr': 'Missed hidden constraints (NFR)',
          'tool.externalSystems': 'PPTX external systems',
          'tool.generatedFiles': 'Generated files',
          'tool.breakingDetails': 'Drift details',
          'tool.openUrl': 'Open workbench ↗',
          'tool.prReport': 'PR Review Markdown Report',
          'tool.sandboxSteps': '3-Step Live Koine MCP Sandbox',
          'tool.recentHistory': 'Recent Gate Checks',
        },
      }

      const PANEL_CSS = `
.kg-page {
  height: 100%;
  overflow-y: auto;
  background: var(--dsw-alias-bg-base, #ffffff);
  color: var(--dsw-alias-label-primary, #0f1115);
  font-family: inherit;
  box-sizing: border-box;
}
.kg-page *, .kg-card * {
  box-sizing: border-box;
}
.kg-inner {
  max-width: 1040px;
  margin: 0 auto;
  padding: 28px 28px 56px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.kg-hero {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 22px;
  border-radius: 16px;
  background: var(--dsw-alias-card-fill, #fafafa);
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
}
.kg-hero-left {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  min-width: 260px;
  flex: 1;
}
.kg-emblem {
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: linear-gradient(135deg, #1d3557 0%, #3b6ef6 55%, #16a34a 100%);
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-shadow: 0 4px 12px rgba(59, 110, 246, 0.22);
}
.kg-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.kg-title {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.kg-version {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--dsw-alias-state-business-tertiary, #e4edfd);
  color: var(--dsw-alias-state-business-primary, #4176e6);
}
.kg-subtitle {
  margin: 6px 0 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary, #61666b);
}
.kg-policy {
  margin-top: 10px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  padding: 5px 10px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-module-platform, #f5f6f7);
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.08));
  color: var(--dsw-alias-label-secondary, #61666b);
}
.kg-hero-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.kg-port-box {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, #61666b);
  padding: 4px 10px;
  border-radius: 10px;
  background: var(--dsw-alias-bg-base, #fff);
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
}
.kg-port-input {
  width: 64px;
  border: none;
  outline: none;
  background: transparent;
  color: var(--dsw-alias-label-primary, #0f1115);
  font-size: 12px;
  font-weight: 600;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.kg-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: 10px;
  padding: 7px 13px;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.2;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.12));
  background: var(--dsw-alias-button-elevated-fill, #ffffff);
  color: var(--dsw-alias-label-primary, #0f1115);
  transition: background-color 120ms ease, border-color 120ms ease, opacity 120ms ease;
  text-decoration: none;
}
.kg-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
}
.kg-btn-primary {
  background: var(--dsw-alias-button-primary-fill, #0f1115);
  color: var(--dsw-alias-label-primary-inverted, #ffffff);
  border-color: transparent;
}
.kg-btn-primary:hover {
  background: var(--dsw-alias-button-primary-hover, #353638);
}
.kg-btn-sm {
  padding: 5px 10px;
  font-size: 12px;
  border-radius: 8px;
}
.kg-kpis {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 12px;
}
.kg-kpi {
  padding: 15px 16px;
  border-radius: 14px;
  background: var(--dsw-alias-card-fill, #fafafa);
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.kg-kpi-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary, #61666b);
}
.kg-kpi-val {
  font-size: 15px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, #0f1115);
  display: flex;
  align-items: center;
  gap: 8px;
}
.kg-kpi-sub {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary, #81858c);
  line-height: 1.4;
}
.kg-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}
.kg-dot-green { background: var(--dsw-alias-state-success-primary, #22c55e); box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.18); }
.kg-dot-amber { background: var(--dsw-alias-state-warn-primary, #f59e0b); box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.18); }
.kg-dot-muted { background: var(--dsw-alias-state-idle-primary, #a2a4a6); }
.kg-section {
  padding: 18px 20px;
  border-radius: 16px;
  background: var(--dsw-alias-card-fill, #fafafa);
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.kg-section-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.kg-section-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.kg-section-sub {
  margin: 0;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, #61666b);
}
.kg-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.kg-tab {
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  background: var(--dsw-alias-bg-base, #ffffff);
  color: var(--dsw-alias-label-secondary, #61666b);
  border-radius: 999px;
  padding: 5px 12px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.kg-tab[data-active="true"] {
  background: var(--dsw-alias-button-primary-fill, #0f1115);
  color: var(--dsw-alias-label-primary-inverted, #ffffff);
  border-color: transparent;
}
.kg-form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 10px;
}
.kg-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.kg-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary, #61666b);
}
.kg-input, .kg-textarea, .kg-select {
  width: 100%;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.14));
  background: var(--dsw-alias-bg-base, #ffffff);
  color: var(--dsw-alias-label-primary, #0f1115);
  padding: 8px 11px;
  font-size: 13px;
  font-family: inherit;
  outline: none;
}
.kg-textarea {
  min-height: 74px;
  resize: vertical;
  line-height: 1.5;
}
.kg-input:focus, .kg-textarea:focus, .kg-select:focus {
  border-color: var(--dsw-alias-state-business-primary, #4176e6);
}
.kg-form-footer {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.kg-toast {
  font-size: 12px;
  color: var(--dsw-alias-state-business-primary, #4176e6);
  font-weight: 500;
}
.kg-grid-cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 12px;
}
.kg-preset {
  padding: 15px 16px;
  border-radius: 12px;
  background: var(--dsw-alias-bg-base, #ffffff);
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 12px;
}
.kg-preset-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, #0f1115);
  display: flex;
  align-items: center;
  gap: 6px;
}
.kg-preset-desc {
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary, #61666b);
}
.kg-preset-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 4px;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(0, 0, 0, 0.05));
}
.kg-code {
  display: inline-block;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--dsw-alias-bg-module-platform, #f5f6f7);
  color: var(--dsw-alias-label-secondary, #61666b);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.kg-tool-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 10px;
}
.kg-tool-item {
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--dsw-alias-bg-base, #ffffff);
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.09));
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.kg-tool-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.kg-tool-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.kg-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 500;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--dsw-alias-bg-module-platform, #f5f6f7);
  color: var(--dsw-alias-label-secondary, #61666b);
  white-space: nowrap;
}
.kg-badge-green {
  background: rgba(34, 197, 94, 0.14);
  color: #15803d;
}
body[data-ds-dark-theme] .kg-badge-green {
  color: #4ade80;
}
.kg-badge-red {
  background: rgba(239, 68, 68, 0.14);
  color: #b91c1c;
}
body[data-ds-dark-theme] .kg-badge-red {
  color: #f87171;
}
.kg-badge-amber {
  background: rgba(245, 158, 11, 0.15);
  color: #b45309;
}
body[data-ds-dark-theme] .kg-badge-amber {
  color: #fbbf24;
}
.kg-badge-blue {
  background: rgba(65, 118, 230, 0.14);
  color: var(--dsw-alias-state-business-primary, #4176e6);
}
`

      const TOOLVIEW_CSS = `
.kg-tcard {
  margin: 4px 0;
  border-radius: 12px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  background: var(--dsw-alias-card-fill, #fafafa);
  color: var(--dsw-alias-label-primary, #0f1115);
  overflow: hidden;
  font-size: 13px;
}
.kg-tcard[data-tone="green"] {
  border-color: rgba(34, 197, 94, 0.38);
}
.kg-tcard[data-tone="red"] {
  border-color: rgba(239, 68, 68, 0.45);
}
.kg-tcard[data-tone="amber"] {
  border-color: rgba(245, 158, 11, 0.42);
}
.kg-thead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 12px;
  cursor: pointer;
  user-select: none;
  background: transparent;
}
.kg-thead:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.05));
}
.kg-thead-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}
.kg-ticon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 7px;
  background: rgba(65, 118, 230, 0.12);
  color: var(--dsw-alias-state-business-primary, #4176e6);
  flex-shrink: 0;
}
.kg-ttitle {
  font-weight: 600;
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kg-tsub {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, #61666b);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kg-thead-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.kg-tpill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--dsw-alias-bg-module-platform, #f5f6f7);
  color: var(--dsw-alias-label-secondary, #61666b);
}
.kg-tpill[data-tone="green"] { background: rgba(34, 197, 94, 0.16); color: #15803d; }
body[data-ds-dark-theme] .kg-tpill[data-tone="green"] { color: #4ade80; }
.kg-tpill[data-tone="red"] { background: rgba(239, 68, 68, 0.16); color: #b91c1c; }
body[data-ds-dark-theme] .kg-tpill[data-tone="red"] { color: #f87171; }
.kg-tpill[data-tone="amber"] { background: rgba(245, 158, 11, 0.16); color: #b45309; }
body[data-ds-dark-theme] .kg-tpill[data-tone="amber"] { color: #fbbf24; }
.kg-tpill[data-tone="blue"] { background: rgba(65, 118, 230, 0.14); color: var(--dsw-alias-state-business-primary, #4176e6); }
.kg-tbody {
  padding: 10px 12px 12px;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(0, 0, 0, 0.06));
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.kg-verdict {
  padding: 8px 10px;
  border-radius: 9px;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.45;
  background: var(--dsw-alias-bg-base, #ffffff);
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.08));
}
.kg-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.kg-chip {
  font-size: 11.5px;
  padding: 2px 8px;
  border-radius: 7px;
  background: var(--dsw-alias-bg-base, #ffffff);
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  color: var(--dsw-alias-label-secondary, #61666b);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.kg-subsec-title {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary, #61666b);
  margin-bottom: 4px;
}
.kg-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12.5px;
  line-height: 1.45;
}
.kg-pre {
  margin: 0;
  padding: 9px 10px;
  border-radius: 9px;
  background: var(--dsw-alias-markdown-code-block, #f9fafb);
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.08));
  color: var(--dsw-alias-label-primary, #0f1115);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.45;
  overflow-x: auto;
  max-height: 260px;
  white-space: pre-wrap;
  word-break: break-word;
}
.kg-tfoot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.kg-tlink {
  background: none;
  border: none;
  padding: 2px 4px;
  font-size: 12px;
  color: var(--dsw-alias-link, #4176e6);
  cursor: pointer;
  text-decoration: none;
}
.kg-tlink:hover {
  text-decoration: underline;
}
`

      /** 盾牌契约图标（直接返回 SVG 以对齐宿主 sidebar.panellist 图标基线）。 */
      function KoineShieldSvg({ size = 18, active = false }) {
        return h('svg', {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.85,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        h('path', {
          d: 'M12 2.8L4.5 5.8v5.7c0 4.9 3.2 8.7 7.5 10.1 4.3-1.4 7.5-5.2 7.5-10.1V5.8L12 2.8z',
          fill: active ? 'currentColor' : 'none',
          fillOpacity: active ? 0.14 : 0,
        }),
        h('path', { d: 'M8.8 12.1l2.2 2.2 4.4-4.6' }))
      }

      function KoineSidebarIcon({ size = 18, active = false }) {
        return h(KoineShieldSvg, { size, active })
      }

      /** 尝试从字符串或带 ```json 围栏的 Markdown 中提取结构化结果对象。 */
      function parseResultPayload(rawText) {
        if (!rawText || typeof rawText !== 'string') return null
        const trimmed = rawText.trim()
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
          try { return JSON.parse(trimmed) } catch {}
        }
        const fence = /```json\s*([\s\S]*?)```/i.exec(trimmed)
        if (fence && fence[1]) {
          try { return JSON.parse(fence[1].trim()) } catch {}
        }
        const lastOpen = trimmed.lastIndexOf('\n{')
        if (lastOpen !== -1) {
          try { return JSON.parse(trimmed.slice(lastOpen + 1)) } catch {}
        }
        return null
      }

      function extractBlockText(block) {
        if (!block || !('kind' in block)) return ''
        const parts = []
        if (Array.isArray(block.content)) {
          for (const item of block.content) {
            if (item && item.type === 'text' && typeof item.text === 'string') {
              parts.push(item.text)
            } else if (item) {
              try { parts.push(JSON.stringify(item, null, 2)) } catch {}
            }
          }
        }
        if (parts.length === 0 && block.error) {
          parts.push(`${block.error.name || 'Error'}: ${block.error.code || block.error.message || ''}`)
        }
        return parts.join('\n')
      }

      function parseArgsSafe(argsRaw) {
        if (!argsRaw || typeof argsRaw !== 'string') return {}
        try {
          const parsed = JSON.parse(argsRaw)
          return parsed && typeof parsed === 'object' ? parsed : {}
        } catch {
          return {}
        }
      }

      function shortPath(p) {
        if (!p || typeof p !== 'string') return ''
        const parts = p.split(/[\\/]/).filter(Boolean)
        return parts.length > 0 ? parts[parts.length - 1] : p
      }

      function isZhLocale(t) {
        const sample = t ? t('panel.nav') : ''
        return /[\u4e00-\u9fa5]/.test(sample)
      }

      /** 为每个 Koine 工具解析红绿灯语气、指标胶囊与关键摘要。 */
      function buildToolViewModel(toolName, args, data, isError, t) {
        const zh = isZhLocale(t)
        const meta = TOOL_BY_ID[toolName]
        const title = meta ? (zh ? meta.zhName : meta.enName) : toolName
        let tone = 'neutral'
        let badge = isError ? t('tool.error') : t('tool.done')
        let verdict = ''
        const chips = []
        let proposedOps = []
        let questions = []
        let missed = []
        let externalSystems = []
        let generatedFiles = []
        let details = []
        let workbenchUrl = ''
        let previewCode = ''
        let prMarkdown = ''
        let sandboxSteps = []
        let historyRecent = []

        if (isError) {
          tone = 'red'
          return { title, tone, badge, verdict, chips, proposedOps, questions, missed, externalSystems, generatedFiles, details, workbenchUrl, previewCode, prMarkdown, sandboxSteps, historyRecent }
        }
        if (!data || typeof data !== 'object') {
          return { title, tone, badge, verdict, chips, proposedOps, questions, missed, externalSystems, generatedFiles, details, workbenchUrl, previewCode, prMarkdown, sandboxSteps, historyRecent }
        }

        if (toolName === 'koine_fde_check_git_diff') {
          const passed = data.gatePassed === true && data.tripped !== true
          tone = passed ? 'green' : 'red'
          badge = passed ? t('tool.green') : t('tool.red')
          verdict = data.verdict || ''
          if (data.baseRef) chips.push(`${data.baseRef}${data.commitSha ? '@' + data.commitSha : ''} → working`)
          if (data.framework) chips.push(`framework:${data.framework}`)
          if (typeof data.changedFileCount === 'number') chips.push(zh ? `改动文件:${data.changedFileCount}` : `files:${data.changedFileCount}`)
          if (data.counts) {
            chips.push(`breaking:${data.counts.breaking ?? 0}`)
            chips.push(`additive:${data.counts.additive ?? 0}`)
            chips.push(`cosmetic:${data.counts.cosmetic ?? 0}`)
          }
          details = Array.isArray(data.details) ? data.details : []
          prMarkdown = typeof data.prReviewMarkdown === 'string' ? data.prReviewMarkdown : ''
        } else if (toolName === 'koine_fde_sandbox_demo') {
          tone = 'green'
          badge = zh ? '红牌拦截 + 绿灯生成演练全通' : 'Sandbox 3-step verified'
          verdict = data.verdict || ''
          if (data.framework) chips.push(`framework:${data.framework}`)
          if (data.target) chips.push(`target:${data.target}`)
          externalSystems = Array.isArray(data.deck?.externalSystems) ? data.deck.externalSystems : []
          if (data.step1RedGate) sandboxSteps.push({ tone: 'red', label: data.step1RedGate.scenario, text: data.step1RedGate.verdict })
          if (data.step2GreenGate) sandboxSteps.push({ tone: 'green', label: data.step2GreenGate.scenario, text: data.step2GreenGate.verdict })
          if (data.step3CodePreview) {
            generatedFiles = Array.isArray(data.step3CodePreview.files) ? data.step3CodePreview.files : []
            if (data.step3CodePreview.excerpt) {
              previewCode = `// ${data.step3CodePreview.previewFile || data.target}\n${data.step3CodePreview.excerpt}`
            }
          }
        } else if (toolName === 'koine_fde_audit_history') {
          const st = data.stats
          if (data.cleared) {
            tone = 'blue'
            badge = zh ? '历史已清空' : 'History cleared'
            verdict = data.message || ''
          } else if (typeof data.prReviewMarkdown === 'string') {
            const passed = data.record?.gatePassed !== false && data.record?.tripped !== true
            tone = passed ? 'green' : 'red'
            badge = zh ? 'PR 报告已生成' : 'PR report ready'
            verdict = data.record?.verdict || ''
            prMarkdown = data.prReviewMarkdown
          } else if (st) {
            tone = st.blockedCount > 0 ? 'amber' : 'green'
            badge = zh ? `累计 ${st.totalChecks} 次 · 拦截 ${st.blockedCount}` : `${st.totalChecks} checks · ${st.blockedCount} blocked`
            chips.push(zh ? `绿灯:${st.passedCount}` : `passed:${st.passedCount}`)
            chips.push(zh ? `红牌:${st.blockedCount}` : `blocked:${st.blockedCount}`)
            chips.push(`breaking:${st.totalBreaking}`)
            chips.push(`additive:${st.totalAdditive}`)
            historyRecent = Array.isArray(data.recent) ? data.recent : []
          }
        } else if (toolName === 'koine_fde_check_breaking_drift') {
          const passed = data.gatePassed === true && data.tripped !== true
          tone = passed ? 'green' : 'red'
          badge = passed ? t('tool.green') : t('tool.red')
          verdict = data.verdict || ''
          if (data.framework) chips.push(`framework:${data.framework}`)
          if (data.counts) {
            chips.push(`breaking:${data.counts.breaking ?? 0}`)
            chips.push(`additive:${data.counts.additive ?? 0}`)
            chips.push(`cosmetic:${data.counts.cosmetic ?? 0}`)
          }
          details = Array.isArray(data.details) ? data.details : []
        } else if (toolName === 'koine_fde_quick_review') {
          const gate = data.contractGate || {}
          const passed = gate.gatePassed !== false && gate.tripped !== true
          missed = Array.isArray(data.missedRequirements) ? data.missedRequirements : []
          tone = !passed ? 'red' : (missed.length > 0 ? 'amber' : 'green')
          badge = !passed ? t('tool.red') : (missed.length > 0 ? `${t('tool.warn')} (${missed.length})` : t('tool.green'))
          verdict = gate.verdict || data.zeroPrematurePolicy || ''
          if (gate.framework) chips.push(`framework:${gate.framework}`)
          if (gate.counts) {
            chips.push(`breaking:${gate.counts.breaking ?? 0}`)
            chips.push(`additive:${gate.counts.additive ?? 0}`)
          }
          proposedOps = Array.isArray(data.suggestion?.proposedOps) ? data.suggestion.proposedOps : []
          questions = Array.isArray(data.suggestion?.businessQuestions) ? data.suggestion.businessQuestions : []
          externalSystems = Array.isArray(data.deck?.externalSystems) ? data.deck.externalSystems : []
        } else if (toolName === 'koine_fde_analyze_vague_demand') {
          proposedOps = Array.isArray(data.suggestion?.proposedOps) ? data.suggestion.proposedOps : []
          questions = Array.isArray(data.suggestion?.businessQuestions) ? data.suggestion.businessQuestions : []
          tone = proposedOps.length > 0 ? 'green' : 'amber'
          badge = zh ? `候选改动 ${proposedOps.length} 项` : `${proposedOps.length} proposed ops`
          verdict = data.zeroPrematurePolicy || ''
        } else if (toolName === 'koine_fde_parse_deck') {
          externalSystems = Array.isArray(data.externalSystems) ? data.externalSystems : []
          tone = 'blue'
          badge = zh ? `${data.slideCount ?? 0} 页幻灯片` : `${data.slideCount ?? 0} slides`
          verdict = data.title ? `${data.title} (${data.format || 'deck'})` : ''
        } else if (toolName === 'koine_fde_signoff_audit') {
          missed = Array.isArray(data.missedRequirements) ? data.missedRequirements : []
          const ready = data.signoffReady === true
          tone = ready ? 'green' : 'amber'
          badge = ready ? (zh ? '可进入签发' : 'Ready for sign-off') : `${t('tool.warn')} (${missed.length})`
          verdict = data.summary || ''
          if (Array.isArray(data.approvalEvidence)) {
            chips.push(zh ? `原话证据链:${data.approvalEvidence.length}` : `evidence:${data.approvalEvidence.length}`)
          }
        } else if (toolName === 'koine_fde_meeting_bridge') {
          if (typeof data.hasActiveMeeting === 'boolean') {
            tone = data.hasActiveMeeting ? 'green' : 'blue'
            badge = data.hasActiveMeeting
              ? (data.primaryMeeting?.label || (zh ? '会议进行中' : 'Meeting active'))
              : (zh ? '未检测到会议' : 'No active meeting')
            verdict = data.nextStep || ''
          } else {
            tone = 'blue'
            badge = `${data.format || 'transcript'} · ${data.utteranceCount ?? 0}`
            proposedOps = Array.isArray(data.suggestion?.proposedOps) ? data.suggestion.proposedOps : []
            questions = Array.isArray(data.suggestion?.businessQuestions) ? data.suggestion.businessQuestions : []
            missed = Array.isArray(data.missedRequirements) ? data.missedRequirements : []
          }
        } else if (toolName === 'koine_fde_workbench') {
          const running = data.running === true
          tone = running ? 'green' : 'neutral'
          badge = running ? (zh ? '工作台运行中' : 'Running') : (zh ? '已停止' : 'Stopped')
          verdict = data.message || (running ? data.url : '')
          if (running && typeof data.url === 'string' && /^https?:\/\/127\.0\.0\.1|^https?:\/\/localhost/i.test(data.url)) {
            workbenchUrl = data.url
          }
        } else if (toolName === 'koine_fde_discover_apis') {
          tone = (data.candidateCount ?? 0) > 0 || data.summary?.operationCount > 0 ? 'green' : 'amber'
          const opCount = data.summary?.operationCount ?? 0
          const modelCount = data.summary?.modelCount ?? 0
          badge = zh ? `候选 ${data.candidateCount ?? 0} · 路由 ${opCount}` : `${data.candidateCount ?? 0} docs · ${opCount} routes`
          if (data.summary?.framework) chips.push(`framework:${data.summary.framework}`)
          if (data.summary?.serviceName) chips.push(`service:${data.summary.serviceName}`)
          if (modelCount > 0) chips.push(`models:${modelCount}`)
          verdict = data.source || ''
        } else if (toolName === 'koine_fde_generate_adapter') {
          const ok = data.blocked !== true && data.gatePassed === true
          tone = ok ? 'green' : 'red'
          badge = ok
            ? (data.dryRun ? (zh ? `绿灯预览 · ${data.fileCount ?? 0} 文件` : `Dry-run · ${data.fileCount ?? 0} files`) : (zh ? `已生成 ${data.fileCount ?? 0} 文件` : `Generated ${data.fileCount ?? 0}`))
            : t('tool.red')
          verdict = data.verdict || ''
          if (data.target) chips.push(`target:${data.target}`)
          if (data.framework) chips.push(`framework:${data.framework}`)
          generatedFiles = Array.isArray(data.files) ? data.files : []
          details = Array.isArray(data.details) ? data.details : []
          if (Array.isArray(data.previews) && data.previews[0]?.excerpt) {
            previewCode = `// ${data.previews[0].file}\n${data.previews[0].excerpt}`
          }
        }

        if (!verdict && args?.sourcePath) {
          chips.push(shortPath(args.sourcePath))
        }

        return { title, tone, badge, verdict, chips, proposedOps, questions, missed, externalSystems, generatedFiles, details, workbenchUrl, previewCode, prMarkdown, sandboxSteps, historyRecent }
      }

      /** 对话内专属红绿灯工具卡片（tool.call.toolview）。 */
      function KoineToolCard(props) {
        const { phase, toolName, block, inspect, t } = props
        const zh = isZhLocale(t)
        const [expanded, setExpanded] = useState(phase === 'result')
        const [showRaw, setShowRaw] = useState(false)

        const settled = phase === 'result' && block && 'kind' in block
        const rawArgs = phase === 'preparing'
          ? ''
          : (settled ? block.call?.argsRaw : block?.argsRaw) || ''
        const args = useMemo(() => parseArgsSafe(rawArgs), [rawArgs])
        const rawText = useMemo(() => (settled ? extractBlockText(block) : ''), [settled, block])
        const parsed = useMemo(() => parseResultPayload(rawText), [rawText])

        const isStopped = settled && block.error?.code === 'interrupted'
        const isError = settled && block.isError === true && !isStopped

        const model = useMemo(() => {
          if (phase === 'preparing') {
            const meta = TOOL_BY_ID[toolName]
            return { title: meta ? (zh ? meta.zhName : meta.enName) : toolName, tone: 'blue', badge: t('tool.preparing') }
          }
          if (!settled) {
            const meta = TOOL_BY_ID[toolName]
            return { title: meta ? (zh ? meta.zhName : meta.enName) : toolName, tone: 'blue', badge: t('tool.running') }
          }
          if (isStopped) {
            const meta = TOOL_BY_ID[toolName]
            return { title: meta ? (zh ? meta.zhName : meta.enName) : toolName, tone: 'amber', badge: t('tool.stopped') }
          }
          return buildToolViewModel(toolName, args, parsed, isError, t)
        }, [phase, settled, isStopped, isError, toolName, args, parsed, t, zh])

        const argHint = useMemo(() => {
          if (args.repoDir) return `${shortPath(args.repoDir)} (${args.baseRef || 'HEAD'})`
          if (args.target) return args.target
          if (args.sourcePath) return shortPath(args.sourcePath)
          if (args.deckPath) return shortPath(args.deckPath)
          if (args.filePath) return shortPath(args.filePath)
          if (args.action) return String(args.action)
          if (args.demandText) return String(args.demandText).slice(0, 34)
          return ''
        }, [args])

        const toggle = useCallback(() => {
          if (settled) setExpanded(v => !v)
        }, [settled])

        const hasStructured = Boolean(
          model.verdict
          || (model.chips && model.chips.length > 0)
          || (model.proposedOps && model.proposedOps.length > 0)
          || (model.questions && model.questions.length > 0)
          || (model.missed && model.missed.length > 0)
          || (model.externalSystems && model.externalSystems.length > 0)
          || (model.generatedFiles && model.generatedFiles.length > 0)
          || (model.details && model.details.length > 0)
          || (model.sandboxSteps && model.sandboxSteps.length > 0)
          || (model.historyRecent && model.historyRecent.length > 0)
          || model.prMarkdown
          || model.workbenchUrl
          || model.previewCode,
        )

        return h('div', { className: 'kg-tcard', 'data-tool': toolName, 'data-tone': model.tone },
          h('style', null, TOOLVIEW_CSS),
          h('div', { className: 'kg-thead', onClick: toggle, role: 'button', tabIndex: 0 },
            h('div', { className: 'kg-thead-left' },
              h('span', { className: 'kg-ticon' }, h(KoineShieldSvg, { size: 14, active: true })),
              h('span', { className: 'kg-ttitle' }, model.title),
              argHint ? h('span', { className: 'kg-tsub' }, `· ${argHint}`) : null,
            ),
            h('div', { className: 'kg-thead-right' },
              h('span', { className: 'kg-tpill', 'data-tone': model.tone }, model.badge),
              settled ? h('span', { style: { fontSize: 11, opacity: 0.6 } }, expanded ? '▾' : '▸') : null,
            ),
          ),
          settled && expanded ? h('div', { className: 'kg-tbody' },
            model.verdict ? h('div', { className: 'kg-verdict' }, model.verdict) : null,
            model.chips && model.chips.length > 0
              ? h('div', { className: 'kg-chips' },
                  model.chips.map((c, idx) => h('span', { key: idx, className: 'kg-chip' }, c)))
              : null,
            model.externalSystems && model.externalSystems.length > 0
              ? h('div', null,
                  h('div', { className: 'kg-subsec-title' }, t('tool.externalSystems')),
                  h('div', { className: 'kg-chips' },
                    model.externalSystems.map((sys, idx) => h('span', { key: idx, className: 'kg-chip' }, sys))))
              : null,
            model.proposedOps && model.proposedOps.length > 0
              ? h('div', null,
                  h('div', { className: 'kg-subsec-title' }, `${t('tool.proposedOps')} (${model.proposedOps.length})`),
                  h('div', { className: 'kg-chips' },
                    model.proposedOps.slice(0, 12).map((op, idx) => {
                      const target = op.field?.name ? `${op.model || ''}.${op.field.name}` : (op.operation?.path || op.fieldName || op.model || '')
                      return h('span', { key: idx, className: 'kg-chip' }, `${op.op}: ${target}`)
                    })))
              : null,
            model.questions && model.questions.length > 0
              ? h('div', null,
                  h('div', { className: 'kg-subsec-title' }, t('tool.questions')),
                  h('ol', { className: 'kg-list' },
                    model.questions.slice(0, 6).map((q, idx) => h('li', { key: idx }, String(q)))))
              : null,
            model.missed && model.missed.length > 0
              ? h('div', null,
                  h('div', { className: 'kg-subsec-title' }, `${t('tool.missedNfr')} (${model.missed.length})`),
                  h('ul', { className: 'kg-list' },
                    model.missed.slice(0, 6).map((m, idx) => h('li', { key: idx }, `${m.title || m.category || 'NFR'}：${m.detail || m.quote || ''}`))))
              : null,
            model.details && model.details.length > 0
              ? h('div', null,
                  h('div', { className: 'kg-subsec-title' }, t('tool.breakingDetails')),
                  h('ul', { className: 'kg-list' },
                    model.details.slice(0, 8).map((d, idx) => h('li', { key: idx }, String(d)))))
              : null,
            model.generatedFiles && model.generatedFiles.length > 0
              ? h('div', null,
                  h('div', { className: 'kg-subsec-title' }, `${t('tool.generatedFiles')} (${model.generatedFiles.length})`),
                  h('div', { className: 'kg-chips' },
                    model.generatedFiles.slice(0, 12).map((f, idx) => h('span', { key: idx, className: 'kg-chip' }, f))))
              : null,
            model.sandboxSteps && model.sandboxSteps.length > 0
              ? h('div', null,
                  h('div', { className: 'kg-subsec-title' }, t('tool.sandboxSteps')),
                  h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                    model.sandboxSteps.map((st, idx) => h('div', {
                      key: idx,
                      className: 'kg-verdict',
                      style: { borderColor: st.tone === 'red' ? 'rgba(239, 68, 68, 0.4)' : 'rgba(34, 197, 94, 0.4)' },
                    },
                    h('div', { style: { fontWeight: 600, marginBottom: 2 } }, st.label),
                    h('div', null, st.text)))))
              : null,
            model.historyRecent && model.historyRecent.length > 0
              ? h('div', null,
                  h('div', { className: 'kg-subsec-title' }, `${t('tool.recentHistory')} (${model.historyRecent.length})`),
                  h('ul', { className: 'kg-list' },
                    model.historyRecent.slice(0, 8).map((rec, idx) => h('li', { key: idx },
                      `${rec.gatePassed === false || rec.tripped ? '🚨' : '✅'} [${rec.tool}] ${rec.sourceLabel || ''} — ${rec.verdict || ''}`))))
              : null,
            model.prMarkdown
              ? h('div', null,
                  h('div', { className: 'kg-subsec-title' }, t('tool.prReport')),
                  h('pre', { className: 'kg-pre' }, model.prMarkdown))
              : null,
            model.previewCode ? h('pre', { className: 'kg-pre' }, model.previewCode) : null,
            (!hasStructured || showRaw) && rawText ? h('pre', { className: 'kg-pre' }, rawText) : null,
            h('div', { className: 'kg-tfoot' },
              h('div', { style: { display: 'flex', gap: 10, alignItems: 'center' } },
                hasStructured && rawText
                  ? h('button', {
                      type: 'button',
                      className: 'kg-tlink',
                      onClick: () => setShowRaw(v => !v),
                    }, showRaw ? t('tool.hideRaw') : t('tool.showRaw'))
                  : null,
                model.workbenchUrl
                  ? h('a', {
                      className: 'kg-tlink',
                      href: model.workbenchUrl,
                      target: '_blank',
                      rel: 'noopener noreferrer',
                    }, t('tool.openUrl'))
                  : null,
              ),
              inspect
                ? h('button', { type: 'button', className: 'kg-tlink', onClick: inspect }, t('tool.inspect'))
                : null,
            ),
          ) : null,
        )
      }

      /** 构建发送给 Agent 的结构化自然语言任务指令。 */
      function buildPromptForMode({ mode, demandText, sourcePath, deckPath, baseRef, subPath, target, zh }) {
        const src = (sourcePath || '').trim()
        const deck = (deckPath || '').trim()
        const demand = (demandText || '').trim()
        const ref = (baseRef || 'HEAD').trim() || 'HEAD'
        const sub = (subPath || '').trim()
        if (mode === 'gitdiff') {
          return zh
            ? `请调用 koine_fde_check_git_diff（repoDir="${src || '.'}"，baseRef="${ref}"${sub ? `，subPath="${sub}"` : ''}）检查当前工作区改动相对 ${ref} 是否存在破坏老客户端的 breaking 变更，并输出可直接粘贴进 PR 评论的 Markdown 契约门禁报告（绝不修改代码）。`
            : `Call koine_fde_check_git_diff(repoDir="${src || '.'}", baseRef="${ref}"${sub ? `, subPath="${sub}"` : ''}) to verify whether current working-tree edits introduce breaking API drift against ${ref}, and return a ready-to-paste PR review Markdown report without modifying files.`
        }
        if (mode === 'history') {
          return zh
            ? '请调用 koine_fde_audit_history(action="summary") 汇总我本机累计的 Koine 契约门禁检查统计与最近记录；如果有记录，再顺带用 action="export_markdown" 导出最新一条的标准 PR Review Markdown 报告。'
            : 'Call koine_fde_audit_history(action="summary") to summarize local Koine contract-gate stats and recent checks, then run action="export_markdown" for the latest entry.'
        }
        if (mode === 'discover') {
          return zh
            ? `请调用 koine_fde_discover_apis 扫描老系统接口文档与核心模型：sourcePath="${src || '请在此填入老项目目录或 OpenAPI URL'}"，includeSummary=true。请总结框架类型、总路由数、核心数据模型与字段结构，不修改源码。`
            : `Call koine_fde_discover_apis on sourcePath="${src || '<legacy-dir-or-openapi-url>'}" with includeSummary=true. Summarize detected framework, routes, and core models without editing source code.`
        }
        if (mode === 'generate') {
          return zh
            ? `请调用 koine_fde_generate_adapter 为老系统（sourcePath="${src || '请在此填入老项目目录或 OpenAPI URL'}"）生成 "${target}" 兼容适配代码，先保持 dryRun=true 做红绿灯门禁检查与代码预览${demand ? `，并叠加如下零破坏需求变更：${demand}` : ''}。`
            : `Call koine_fde_generate_adapter for sourcePath="${src || '<legacy-dir-or-openapi-url>'}" with target="${target}" and dryRun=true to pass the breaking-drift gate and preview generated code${demand ? ` with non-breaking changes: ${demand}` : ''}.`
        }
        if (mode === 'meeting') {
          return zh
            ? `请调用 koine_fde_meeting_bridge(action="import_transcript", runAudit=true) 解析以下会议字幕/纪要，并产出建议方案卡与会后遗漏隐性约束审计：\n${demand || '（请在此粘贴 .vtt/.srt 字幕、飞书妙记或腾讯会议纪要内容，或改为传入本机字幕 filePath）'}`
            : `Call koine_fde_meeting_bridge(action="import_transcript", runAudit=true) on the following transcript and return non-breaking proposals plus missed NFR audit:\n${demand || '<paste .vtt/.srt/meeting notes or pass filePath>'}`
        }
        // quick
        const extras = []
        if (src) extras.push(`sourcePath="${src}"`)
        if (deck) extras.push(`deckPath="${deck}"`)
        return zh
          ? `请调用 koine_fde_quick_review 执行老系统改造一键审阅${extras.length ? `（${extras.join('，')}）` : ''}，严格遵循零抢跑原则（不改动现有源码），给出建议方案卡、可照念给客户听的业务选择题、红绿灯门禁结论和会后遗漏约束预警：\n${demand || 'VIP 大客户的急单老被普通单压着，客服还要查是谁取消的，老 App 千万别搞崩，导出报表手机号必须脱敏。'}`
          : `Call koine_fde_quick_review${extras.length ? ` (${extras.join(', ')})` : ''} with strict zero-premature policy (no source edits), outputting non-breaking proposals, business confirmation choices, drift gate verdict, and missed NFR alerts:\n${demand || 'Prioritize VIP rush orders, let support inspect cancellation operator, never break legacy apps, mask phone numbers in exports.'}`
      }

      /** 原生全宽可视化主面板（main slot, key='koine-gate'）。 */
      function KoineGatePanel(props) {
        const { t, launchPrompt } = props
        const zh = isZhLocale(t)

        const [port, setPort] = useState('4173')
        const [probing, setProbing] = useState(false)
        const [localStatus, setLocalStatus] = useState({
          checked: false,
          online: false,
          url: 'http://127.0.0.1:4173',
          mcpConnected: false,
          activeMeeting: null,
        })

        const [mode, setMode] = useState('gitdiff')
        const [demandText, setDemandText] = useState('')
        const [sourcePath, setSourcePath] = useState('')
        const [deckPath, setDeckPath] = useState('')
        const [baseRef, setBaseRef] = useState('HEAD')
        const [subPath, setSubPath] = useState('')
        const [target, setTarget] = useState('typescript-client')
        const [toolFilter, setToolFilter] = useState('all')
        const [toast, setToast] = useState('')
        const toastTimerRef = useRef(null)

        const showToast = useCallback((msg) => {
          setToast(msg)
          if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
          toastTimerRef.current = setTimeout(() => setToast(''), 3200)
        }, [])

        useEffect(() => () => {
          if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
        }, [])

        const probeLocalWorkbench = useCallback(async (portStr) => {
          const cleanPort = Number(portStr) > 0 && Number(portStr) < 65536 ? Number(portStr) : 4173
          const baseUrl = `http://127.0.0.1:${cleanPort}`
          setProbing(true)
          const controller = new AbortController()
          const timer = setTimeout(() => controller.abort(), 1800)
          try {
            const stRes = await fetch(`${baseUrl}/api/status`, { signal: controller.signal })
            if (!stRes.ok) throw new Error('offline')
            const stJson = await stRes.json()
            let activeMeeting = null
            try {
              const mtRes = await fetch(`${baseUrl}/api/meetings/local`, { signal: controller.signal })
              if (mtRes.ok) {
                const mtJson = await mtRes.json()
                if (mtJson?.hasActiveMeeting && mtJson.primaryMeeting) {
                  activeMeeting = mtJson.primaryMeeting
                }
              }
            } catch {}
            setLocalStatus({
              checked: true,
              online: true,
              url: baseUrl,
              mcpConnected: Boolean(stJson?.mcp?.connected),
              activeMeeting,
            })
          } catch {
            setLocalStatus({
              checked: true,
              online: false,
              url: baseUrl,
              mcpConnected: false,
              activeMeeting: null,
            })
          } finally {
            clearTimeout(timer)
            setProbing(false)
          }
        }, [])

        useEffect(() => {
          void probeLocalWorkbench(port)
        }, [probeLocalWorkbench])

        const copyText = useCallback(async (text) => {
          try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
              await navigator.clipboard.writeText(text)
              return true
            }
          } catch {}
          return false
        }, [])

        const dispatchPrompt = useCallback(async (promptText) => {
          await copyText(promptText)
          const launched = launchPrompt(promptText)
          if (launched) {
            showToast(t('panel.composer.dispatched'))
          } else {
            showToast(t('panel.composer.fallbackCopied'))
          }
        }, [launchPrompt, copyText, showToast, t])

        const handleCopyComposer = useCallback(async () => {
          const promptText = buildPromptForMode({ mode, demandText, sourcePath, deckPath, baseRef, subPath, target, zh })
          await copyText(promptText)
          showToast(t('panel.composer.copied'))
        }, [mode, demandText, sourcePath, deckPath, baseRef, subPath, target, zh, copyText, showToast, t])

        const handleRunComposer = useCallback(() => {
          const promptText = buildPromptForMode({ mode, demandText, sourcePath, deckPath, baseRef, subPath, target, zh })
          void dispatchPrompt(promptText)
        }, [mode, demandText, sourcePath, deckPath, baseRef, subPath, target, zh, dispatchPrompt])

        const sandboxPrompt = zh
          ? '请直接调用 koine_fde_sandbox_demo(target="typescript-client") 运行 10 秒零门槛沙盒演示，让我直观看到红牌拦截破坏性改类型、绿灯放行向后兼容新增字段以及 TypeScript 客户端代码预览。'
          : 'Call koine_fde_sandbox_demo(target="typescript-client") to run the 10-second zero-setup sandbox demo showing red-gate breaking-change blocking, green-gate additive pass, and TypeScript client preview.'

        const startWorkbenchPrompt = zh
          ? `请调用 koine_fde_workbench(action="start", port=${Number(port) || 4173}) 启动本地 Koine-FDE 会议工作台并返回访问地址。`
          : `Call koine_fde_workbench(action="start", port=${Number(port) || 4173}) to launch the local Koine-FDE workbench and return its URL.`

        const detectMeetingPrompt = zh
          ? '请调用 koine_fde_meeting_bridge(action="detect") 探测我本机当前是否有正在进行的会议软件，并告诉我下一步如何对接。'
          : 'Call koine_fde_meeting_bridge(action="detect") to check active local meeting apps and recommend next steps.'

        const presets = useMemo(() => ([
          {
            key: 'gitdiff',
            icon: '🛡️',
            tool: 'koine_fde_check_git_diff',
            title: zh ? '提交前检查 Git 改动防炸' : 'Pre-commit Git-diff API gate',
            desc: zh
              ? '只读对比当前工作区与 HEAD/main 基线，瞬间拦截改崩老客户端的接口变更并生成 PR Review 报告。'
              : 'Compare working tree against HEAD/main to block breaking API drift and generate a PR review report.',
            prompt: zh
              ? '请调用 koine_fde_check_git_diff(repoDir=".", baseRef="HEAD") 帮我检查当前 Git 工作区的代码改动有没有改崩老接口，并输出标准 PR Review Markdown 报告。'
              : 'Call koine_fde_check_git_diff(repoDir=".", baseRef="HEAD") to check whether uncommitted changes break legacy APIs and output a PR review Markdown report.',
          },
          {
            key: 'sandbox',
            icon: '🧪',
            tool: 'koine_fde_sandbox_demo',
            title: zh ? '10 秒沙盒体验红牌与绿灯' : '10s zero-setup sandbox demo',
            desc: zh
              ? '无需准备任何老项目或 PPT，现场演绎红牌阻断类型破坏 → 绿灯兼容新增字段 → 预览生成 TS 客户端。'
              : 'No repo needed: live Koine MCP walkthrough of red-gate block, green-gate pass, and TS client preview.',
            prompt: sandboxPrompt,
          },
          {
            key: 'quick',
            icon: '🚀',
            tool: 'koine_fde_quick_review',
            title: zh ? '大白话需求一键改造审阅' : 'One-click vague demand review',
            desc: zh
              ? '输入客户大白话需求，零抢跑输出建议方案卡、业务确认选择题与遗漏隐性约束预警。'
              : 'Turn colloquial customer needs into non-breaking proposals, Q&A choices, and NFR alerts.',
            prompt: zh
              ? '请调用 koine_fde_quick_review，分析客户大白话需求：「VIP 大客户的急单老被普通单压着，客服还要查是谁取消的，老 App 千万别搞崩，导出订单报表里客户手机号必须脱敏。」（严格不改源码）'
              : 'Call koine_fde_quick_review for: "Prioritize VIP rush orders, let support see who cancelled, never break legacy mobile apps, mask customer phone numbers in exported reports." (Do not edit source code.)',
          },
          {
            key: 'generate',
            icon: '🧩',
            tool: 'koine_fde_generate_adapter',
            title: zh ? '绿灯生成多语言兼容客户端' : 'Generate polyglot client (dry-run)',
            desc: zh
              ? '先过红绿灯零破坏检查，再预览生成 TypeScript / Python / Go / Java 强类型客户端与契约测试。'
              : 'Pass the breaking gate first, then preview generated TypeScript/Python/Go/Java clients or contract tests.',
            prompt: zh
              ? '请调用 koine_fde_generate_adapter（dryRun=true，target="typescript-client"）先验证老项目契约绿灯，再预览将生成的强类型兼容客户端代码文件。'
              : 'Call koine_fde_generate_adapter with dryRun=true and target="typescript-client" to verify green gate and preview generated files.',
          },
          {
            key: 'history',
            icon: '📋',
            tool: 'koine_fde_audit_history',
            title: zh ? '审阅历史与 PR 报告导出' : 'Audit history & PR report export',
            desc: zh
              ? '汇总本机累计红绿灯拦截统计与最近检查记录，一键导出可粘贴进 PR 的 Markdown 门禁报告。'
              : 'Inspect cumulative red/green gate stats and export the latest report as GitHub/GitLab PR Markdown.',
            prompt: zh
              ? '请调用 koine_fde_audit_history(action="summary") 查看本机累计门禁检查统计，并用 action="export_markdown" 导出最新一条 PR Review 报告。'
              : 'Call koine_fde_audit_history(action="summary") and action="export_markdown" to inspect stats and export the latest PR review report.',
          },
          {
            key: 'discover',
            icon: '🔍',
            tool: 'koine_fde_discover_apis',
            title: zh ? '扫描老仓库 API 与核心模型' : 'Scan legacy repo APIs & models',
            desc: zh
              ? '快速摸清陌生老项目（FastAPI / Spring / Flask / OpenAPI）的接口文档、路由数和字段结构。'
              : 'Inspect a legacy repository or OpenAPI URL to summarize frameworks, routes, and schemas.',
            prompt: zh
              ? '请调用 koine_fde_discover_apis 扫描当前工作区或我指定的老系统目录，输出接口文档可信度列表、路由清单与核心数据模型字段摘要。'
              : 'Call koine_fde_discover_apis on the active workspace or target legacy repo to list API docs, routes, and core data models.',
          },
        ]), [zh, sandboxPrompt])

        const filteredTools = useMemo(() => (
          toolFilter === 'all' ? KOINE_TOOLS : KOINE_TOOLS.filter(item => item.category === toolFilter)
        ), [toolFilter])

        return h('div', { className: 'kg-page', 'data-koine-panel': 'true' },
          h('style', null, PANEL_CSS),
          h('div', { className: 'kg-inner' },

            // 1. 顶部英雄栏
            h('header', { className: 'kg-hero' },
              h('div', { className: 'kg-hero-left' },
                h('div', { className: 'kg-emblem' }, h(KoineShieldSvg, { size: 24, active: true })),
                h('div', null,
                  h('div', { className: 'kg-title-row' },
                    h('h1', { className: 'kg-title' }, t('panel.title')),
                    h('span', { className: 'kg-version' }, 'v0.3.0'),
                  ),
                  h('p', { className: 'kg-subtitle' }, t('panel.subtitle')),
                  h('div', { className: 'kg-policy' },
                    h('span', { className: 'kg-dot kg-dot-green' }),
                    h('span', null, t('panel.policy')),
                  ),
                ),
              ),
              h('div', { className: 'kg-hero-actions' },
                h('button', {
                  type: 'button',
                  className: 'kg-btn kg-btn-primary',
                  onClick: () => void dispatchPrompt(sandboxPrompt),
                }, t('panel.sandboxBtn')),
                h('label', { className: 'kg-port-box' },
                  h('span', null, t('panel.portLabel')),
                  h('input', {
                    className: 'kg-port-input',
                    type: 'text',
                    value: port,
                    onChange: e => setPort(e.target.value.replace(/[^0-9]/g, '').slice(0, 5)),
                    'aria-label': t('panel.portLabel'),
                  }),
                ),
                h('button', {
                  type: 'button',
                  className: 'kg-btn',
                  disabled: probing,
                  onClick: () => void probeLocalWorkbench(port),
                }, probing ? t('panel.refreshing') : t('panel.refresh')),
              ),
            ),

            // 2. 实时状态 KPI 卡片
            h('section', { className: 'kg-kpis' },
              h('div', { className: 'kg-kpi' },
                h('div', { className: 'kg-kpi-head' },
                  h('span', null, t('panel.kpi.workbench')),
                  h('span', { className: `kg-badge ${localStatus.online ? 'kg-badge-green' : ''}` },
                    localStatus.online ? t('panel.kpi.online') : t('panel.kpi.offline')),
                ),
                h('div', { className: 'kg-kpi-val' },
                  h('span', { className: `kg-dot ${localStatus.online ? 'kg-dot-green' : 'kg-dot-muted'}` }),
                  h('span', null, localStatus.url),
                ),
                h('div', { style: { display: 'flex', gap: 8, marginTop: 2 } },
                  localStatus.online
                    ? h('a', {
                        className: 'kg-btn kg-btn-sm kg-btn-primary',
                        href: localStatus.url,
                        target: '_blank',
                        rel: 'noopener noreferrer',
                      }, t('panel.kpi.openWorkbench'))
                    : h('button', {
                        type: 'button',
                        className: 'kg-btn kg-btn-sm',
                        onClick: () => void dispatchPrompt(startWorkbenchPrompt),
                      }, t('panel.kpi.startWorkbench')),
                ),
              ),

              h('div', { className: 'kg-kpi' },
                h('div', { className: 'kg-kpi-head' },
                  h('span', null, t('panel.kpi.meeting')),
                  h('span', { className: `kg-badge ${localStatus.activeMeeting ? 'kg-badge-green' : 'kg-badge-blue'}` },
                    localStatus.activeMeeting ? t('panel.kpi.meetingActive') : t('panel.kpi.meetingIdle')),
                ),
                h('div', { className: 'kg-kpi-val' },
                  h('span', { className: `kg-dot ${localStatus.activeMeeting ? 'kg-dot-green' : 'kg-dot-amber'}` }),
                  h('span', null, localStatus.activeMeeting?.label || t('panel.kpi.meetingNeedProbe')),
                ),
                h('div', { style: { display: 'flex', gap: 8, marginTop: 2 } },
                  h('button', {
                    type: 'button',
                    className: 'kg-btn kg-btn-sm',
                    onClick: () => void dispatchPrompt(detectMeetingPrompt),
                  }, t('panel.kpi.detectNow')),
                ),
              ),

              h('div', { className: 'kg-kpi' },
                h('div', { className: 'kg-kpi-head' },
                  h('span', null, t('panel.kpi.mcp')),
                  h('span', { className: 'kg-badge kg-badge-green' }, 'MCP 2025'),
                ),
                h('div', { className: 'kg-kpi-val' },
                  h('span', { className: 'kg-dot kg-dot-green' }),
                  h('span', null, t('panel.kpi.mcpReady')),
                ),
                h('div', { className: 'kg-kpi-sub' },
                  zh ? '内置 FastAPI / Spring / Flask / OpenAPI 确定性契约抽取与红绿灯校验' : 'Built-in deterministic FastAPI / Spring / Flask / OpenAPI extraction & drift checks'),
              ),
            ),

            // 3. 交互式任务合成台
            h('section', { className: 'kg-section' },
              h('div', { className: 'kg-section-head' },
                h('h2', { className: 'kg-section-title' }, t('panel.composer.title')),
                h('p', { className: 'kg-section-sub' }, t('panel.composer.subtitle')),
              ),
              h('div', { className: 'kg-tabs' },
                ['gitdiff', 'quick', 'generate', 'discover', 'meeting', 'history'].map(m => h('button', {
                  key: m,
                  type: 'button',
                  className: 'kg-tab',
                  'data-active': mode === m ? 'true' : 'false',
                  onClick: () => setMode(m),
                }, t(`panel.composer.mode.${m}`))),
              ),
              (mode === 'quick' || mode === 'generate' || mode === 'meeting') ? h('div', { className: 'kg-field' },
                h('label', { className: 'kg-label' }, t('panel.composer.demand')),
                h('textarea', {
                  className: 'kg-textarea',
                  value: demandText,
                  placeholder: t('panel.composer.demandPlaceholder'),
                  onChange: e => setDemandText(e.target.value),
                }),
              ) : null,
              mode !== 'history' ? h('div', { className: 'kg-form-grid' },
                mode !== 'meeting' ? h('div', { className: 'kg-field' },
                  h('label', { className: 'kg-label' }, t('panel.composer.sourcePath')),
                  h('input', {
                    className: 'kg-input',
                    type: 'text',
                    value: sourcePath,
                    placeholder: t('panel.composer.sourcePlaceholder'),
                    onChange: e => setSourcePath(e.target.value),
                  }),
                ) : null,
                mode === 'gitdiff' ? h('div', { className: 'kg-field' },
                  h('label', { className: 'kg-label' }, t('panel.composer.baseRef')),
                  h('input', {
                    className: 'kg-input',
                    type: 'text',
                    value: baseRef,
                    placeholder: t('panel.composer.baseRefPlaceholder'),
                    onChange: e => setBaseRef(e.target.value),
                  }),
                ) : null,
                mode === 'gitdiff' ? h('div', { className: 'kg-field' },
                  h('label', { className: 'kg-label' }, t('panel.composer.subPath')),
                  h('input', {
                    className: 'kg-input',
                    type: 'text',
                    value: subPath,
                    placeholder: t('panel.composer.subPathPlaceholder'),
                    onChange: e => setSubPath(e.target.value),
                  }),
                ) : null,
                mode === 'quick' ? h('div', { className: 'kg-field' },
                  h('label', { className: 'kg-label' }, t('panel.composer.deckPath')),
                  h('input', {
                    className: 'kg-input',
                    type: 'text',
                    value: deckPath,
                    placeholder: t('panel.composer.deckPlaceholder'),
                    onChange: e => setDeckPath(e.target.value),
                  }),
                ) : null,
                mode === 'generate' ? h('div', { className: 'kg-field' },
                  h('label', { className: 'kg-label' }, t('panel.composer.target')),
                  h('select', {
                    className: 'kg-select',
                    value: target,
                    onChange: e => setTarget(e.target.value),
                  }, TARGET_OPTIONS.map(opt => h('option', { key: opt.id, value: opt.id }, opt.label))),
                ) : null,
              ) : null,
              h('div', { className: 'kg-form-footer' },
                h('button', {
                  type: 'button',
                  className: 'kg-btn kg-btn-primary',
                  onClick: handleRunComposer,
                }, t('panel.composer.runInChat')),
                h('button', {
                  type: 'button',
                  className: 'kg-btn',
                  onClick: () => void handleCopyComposer(),
                }, t('panel.composer.copyPrompt')),
                toast ? h('span', { className: 'kg-toast' }, toast) : null,
              ),
            ),

            // 4. 高频场景一键直达
            h('section', { className: 'kg-section' },
              h('div', { className: 'kg-section-head' },
                h('h2', { className: 'kg-section-title' }, t('panel.presets.title')),
              ),
              h('div', { className: 'kg-grid-cards' },
                presets.map(p => h('div', { key: p.key, className: 'kg-preset' },
                  h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                    h('div', { className: 'kg-preset-title' },
                      h('span', null, p.icon),
                      h('span', null, p.title),
                    ),
                    h('span', { className: 'kg-code', style: { alignSelf: 'flex-start' } }, p.tool),
                    h('p', { className: 'kg-preset-desc', style: { margin: 0 } }, p.desc),
                  ),
                  h('div', { className: 'kg-preset-foot' },
                    h('button', {
                      type: 'button',
                      className: 'kg-btn kg-btn-sm',
                      onClick: async () => {
                        await copyText(p.prompt)
                        showToast(t('panel.composer.copied'))
                      },
                    }, t('panel.presets.copy')),
                    h('button', {
                      type: 'button',
                      className: 'kg-btn kg-btn-sm kg-btn-primary',
                      onClick: () => void dispatchPrompt(p.prompt),
                    }, t('panel.presets.run')),
                  ),
                )),
              ),
            ),

            // 5. 全部 9 项工具清单
            h('section', { className: 'kg-section' },
              h('div', { className: 'kg-section-head' },
                h('h2', { className: 'kg-section-title' }, t('panel.tools.title')),
                h('div', { className: 'kg-tabs' },
                  ['all', 'discover', 'gate', 'generate', 'meeting'].map(cat => h('button', {
                    key: cat,
                    type: 'button',
                    className: 'kg-tab',
                    'data-active': toolFilter === cat ? 'true' : 'false',
                    onClick: () => setToolFilter(cat),
                  }, t(`panel.tools.${cat}`))),
                ),
              ),
              h('div', { className: 'kg-tool-list' },
                filteredTools.map(item => h('div', { key: item.id, className: 'kg-tool-item' },
                  h('div', { className: 'kg-tool-top' },
                    h('span', { className: 'kg-tool-name' }, zh ? item.zhName : item.enName),
                    h('span', {
                      className: `kg-badge ${item.safety === 'readonly' ? 'kg-badge-green' : item.safety === 'guarded' ? 'kg-badge-amber' : 'kg-badge-blue'}`,
                    }, t(`panel.safety.${item.safety}`)),
                  ),
                  h('span', { className: 'kg-code', style: { alignSelf: 'flex-start' } }, item.id),
                  h('div', { className: 'kg-preset-desc' }, zh ? item.zhDesc : item.enDesc),
                )),
              ),
            ),
          ),
        )
      }

      return {
        inject: ['slots', 'locale'],
        apply(ctx) {
          ctx.effect(() => ctx.locale.register(NS, DICTIONARIES), 'dsh-plugin-koine: dictionaries')
          const t = ctx.locale.bind(NS)

          const launchPrompt = (promptText) => {
            try {
              const ws = typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : ctx.uiWorkspace
              const workspacesSvc = typeof ctx.get === 'function' ? ctx.get('workspaces') : ctx.workspaces
              const firstWsId = workspacesSvc?.list?.getSnapshot?.()?.[0]?.id
              if (ws && typeof ws.startSession === 'function') {
                ws.startSession(firstWsId, { prompt: promptText, whenDraftExists: 'append' })
                return true
              }
            } catch (err) {
              console.warn('[dsh-plugin-koine] startSession unavailable:', err)
            }
            return false
          }

          // 1. 左侧导航栏入口
          ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 28,
            locale: NS,
            label: () => t('panel.nav'),
          }, KoineSidebarIcon)), 'dsh-plugin-koine: sidebar entry')

          // 2. 全宽原生可视化主面板
          ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main',
            key: PANEL_ID,
            locale: NS,
            inject: () => ({ launchPrompt }),
          }, KoineGatePanel)), 'dsh-plugin-koine: main panel')

          // 3. 为全部 9 项 Koine 工具注册对话内专属红绿灯卡片
          for (const item of KOINE_TOOLS) {
            ctx.effect(() => ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
              name: 'tool.call.toolview',
              key: item.id,
              locale: NS,
            }, KoineToolCard)), `dsh-plugin-koine: toolview ${item.id}`)
          }
        },
      }
    },
  })
})()
