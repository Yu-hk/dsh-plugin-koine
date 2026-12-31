/**
 * DeepSeek Harness (DSH) 官方规范 Cordis 插件：`dsh-plugin-koine`（Koine 契约门禁）。
 *
 * 为 DeepSeek Harness Agent 注入 9 项面向真实老系统改造与 FDE 会议交付的核心工具：
 * 1. `koine_fde_parse_deck`          — 零依赖解析 .pptx / .md 演示文稿，提取架构外部系统、备注与批注
 * 2. `koine_fde_analyze_vague_demand`— 纯大白话模糊需求 → 零破坏建议方案卡 + 可照念的业务选择题话术
 * 3. `koine_fde_check_breaking_drift`— 调用真实 Koine MCP 校验候选改动是否触发破坏性漂移（不动源码）
 * 4. `koine_fde_signoff_audit`       — 会后 FDE 签发遗漏约束审计 + PPT 范围核对 + 逐项原话证据链绑定
 * 5. `koine_fde_workbench`           — 按需拉起 / 查看 / 关闭本地极简 Koine-FDE Web 会议工作台（支持 Cordis dispose 回收）
 * 6. `koine_fde_meeting_bridge`      — 探测本机活跃会议软件（腾讯会议/飞书/钉钉/Zoom/Teams/Meet）或导入多平台字幕/妙记并做契约分析
 * 7. `koine_fde_quick_review`        — 一键复合闭环：输入客户大白话/字幕 + 可选老项目与 PPT，一次产出建议方案卡、Koine MCP 红绿灯验证与遗漏审计
 * 8. `koine_fde_discover_apis`       — 扫描陌生老系统目录或在线 URL，自动发现 API 文档、可信度分级、路由清单与核心数据模型结构
 * 9. `koine_fde_generate_adapter`    — 红绿灯门禁通过后，按需生成多语言兼容客户端/服务端桩/契约测试代码（默认 dry-run 安全预览）
 *
 * @module dsh-plugin-koine
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolveKoineMcpServerPath } from './koine-mcp-bin.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = resolve(HERE, '..')

export const name = 'dsh-plugin-koine'
export const inject = ['tools']

/** 自动定位 Koine-FDE 核心源码目录（打包自包含目录优先，开发环境回退上级 src）。 */
function resolveCoreSrcDir() {
  const bundled = join(PLUGIN_ROOT, 'vendor', 'koine-fde', 'src')
  if (existsSync(join(bundled, 'server.mjs'))) return bundled
  const localDev = resolve(PLUGIN_ROOT, '..', 'src')
  if (existsSync(join(localDev, 'server.mjs'))) return localDev
  throw new Error('未找到 Koine-FDE 核心源码目录（vendor/koine-fde/src 或 ../src）')
}

/** 自动定位 Koine 根目录（供 KoineMcpClient 启动真实 bridge_* 工具）。 */
function resolveKoineRoot(configRoot = '') {
  const serverPath = resolveKoineMcpServerPath(configRoot)
  return resolve(dirname(serverPath), '..')
}

/** 动态按需加载 Koine-FDE 内部引擎模块（支持开发环境与自包含打包目录双态运行）。 */
let cachedCore = null
async function loadCore() {
  if (cachedCore) return cachedCore
  const srcDir = resolveCoreSrcDir()
  const imp = file => import(pathToFileURL(join(srcDir, file)).href)
  const [deckMod, suggMod, patchMod, mcpMod, reviewMod, evidenceMod, serverMod, monitorMod, bridgeMod] = await Promise.all([
    imp('deck-engine.mjs'),
    imp('suggestion-engine.mjs'),
    imp('contract-patch.mjs'),
    imp('koine-mcp-client.mjs'),
    imp('review-engine.mjs'),
    imp('approval-evidence.mjs'),
    imp('server.mjs'),
    imp('meeting-monitor.mjs'),
    imp('meeting-bridge.mjs'),
  ])
  cachedCore = { deckMod, suggMod, patchMod, mcpMod, reviewMod, evidenceMod, serverMod, monitorMod, bridgeMod }
  return cachedCore
}

/** 尝试复用宿主环境中的 @deepseek-ai/dsh-tools `defineTool`，缺失时精准编译为标准 ToolDefinition。 */
async function resolveDefineTool() {
  try {
    const mod = await import('@deepseek-ai/dsh-tools')
    if (typeof mod?.defineTool === 'function') return mod.defineTool
  } catch {
    // 独立离线环境未安装 @deepseek-ai/dsh-tools 时，按相同规范编译成 JSON Schema ToolDefinition
  }
  return spec => {
    const properties = {}
    const required = []
    for (const [key, prop] of Object.entries(spec.parameters || {})) {
      const { required: isReq, ...rest } = prop
      properties[key] = rest
      if (isReq === true) required.push(key)
    }
    return {
      ...spec,
      parameters: {
        type: 'object',
        properties,
        ...(required.length > 0 ? { required } : {}),
      },
    }
  }
}

/** 抽取给定老系统目录/OpenAPI 路径的基线契约（复用临时 Koine MCP 握手）。 */
async function extractBaselineViaMcp(mcp, sourcePath, framework = 'auto') {
  const raw = String(sourcePath || '').trim()
  const isUrl = /^https?:\/\//i.test(raw)
  const resolvedSource = isUrl ? raw : resolve(raw)
  const work = mkdtempSync(join(tmpdir(), 'dsh-koine-'))
  try {
    const outFile = join(work, 'baseline.json')
    let chosenFramework = framework
    if (!isUrl && (!chosenFramework || chosenFramework === 'auto')) {
      const disc = await mcp.discover({ projectDir: resolvedSource })
      const first = disc.structuredContent?.candidates?.[0]
      chosenFramework = first?.framework || 'fastapi'
    }
    const extRes = await mcp.extract({
      ...(isUrl ? { url: resolvedSource } : { projectDir: resolvedSource, framework: chosenFramework }),
      outFile,
    })
    if (extRes.isError || !existsSync(outFile)) {
      throw new Error(`抽取基线契约失败：${extRes.text || '未知错误'}`)
    }
    const contract = JSON.parse(readFileSync(outFile, 'utf8'))
    return { framework: isUrl ? 'openapi' : chosenFramework, contract }
  } finally {
    try { rmSync(work, { recursive: true, force: true }) } catch {}
  }
}

/**
 * Cordis 插件主入口。
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {import('./index.d.ts').KoineFdePluginConfig} [config]
 */
export async function apply(ctx, config = {}) {
  const logger = ctx?.logger ?? console
  const koineRoot = resolveKoineRoot(config.koineRoot || '')
  const workbenchState = { app: null, starting: null }

  const stopWorkbench = async () => {
    if (!workbenchState.app) return { stopped: false, message: 'Koine-FDE 工作台当前未运行' }
    const running = workbenchState.app
    workbenchState.app = null
    await running.close()
    return { stopped: true, message: '已安全关闭 Koine-FDE 本地工作台并释放端口' }
  }

  // 注册 Cordis 可逆生命周期：卸载插件或关闭 DSH 时自动清理工作台与 MCP 子进程
  if (typeof ctx?.effect === 'function') {
    ctx.effect(() => () => {
      stopWorkbench().catch(() => {})
    })
  } else if (typeof ctx?.on === 'function') {
    ctx.on('dispose', () => {
      stopWorkbench().catch(() => {})
    })
  }

  const defineTool = await resolveDefineTool()
  const register = spec => {
    if (!ctx?.tools || typeof ctx.tools.register !== 'function') {
      throw new Error('当前 Cordis 上下文缺少 ctx.tools.register，请确保已在 DeepSeek Harness 中启用 @deepseek-ai/dsh-tools')
    }
    return ctx.tools.register(defineTool(spec))
  }

    // 1. 解析 PPTX / Markdown 演示资料并提取架构外部系统
    register({
      name: 'koine_fde_parse_deck',
      description: '零依赖解析 .pptx 或 .md/.txt 会议演示文稿，提取每页架构框图要点、演讲者备注、批注及外部上下游系统清单（不编造字段）。',
      parameters: {
        filePath: { type: 'string', description: '本机 .pptx / .md / .txt 文件路径' },
        markdownText: { type: 'string', description: '直接传入的 Markdown/文本演示提纲（与 filePath 二选一）' },
        title: { type: 'string', description: '可选演示标题' },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
      },
      presentCall(args) {
        const target = args?.filePath || args?.title || 'Markdown 演示提纲'
        return {
          card: 'generic',
          kind: 'read',
          title: `解析演示文稿：${String(target).split(/[\\/]/).pop()}`,
          ...(args?.filePath ? { locations: [{ path: String(args.filePath) }] } : {}),
        }
      },
      async execute(args) {
        const { deckMod } = await loadCore()
        let parsed
        if (args?.filePath) {
          const abs = resolve(String(args.filePath).trim())
          if (!existsSync(abs)) throw new Error(`演示文件不存在：${abs}`)
          const baseName = abs.split(/[\\/]/).pop() || 'presentation.pptx'
          if (extname(abs).toLowerCase() === '.pptx') {
            parsed = deckMod.parsePptxBuffer(readFileSync(abs), { filename: baseName, title: args.title || '' })
          } else {
            parsed = deckMod.parseTextDeck(readFileSync(abs, 'utf8'), { filename: baseName, title: args.title || '' })
          }
        } else if (args?.markdownText) {
          parsed = deckMod.parseTextDeck(args.markdownText, { filename: 'slides.md', title: args.title || '' })
        } else {
          throw new Error('请提供 filePath 或 markdownText')
        }
        return {
          title: parsed.title,
          format: parsed.format,
          slideCount: parsed.slides.length,
          externalSystems: parsed.systems,
          glossarySeeds: deckMod.extractDeckGlossaryEntries(parsed),
          slides: parsed.slides,
        }
      },
    })

    // 2. 纯大白话模糊业务需求 -> FDE 零破坏建议方案卡 + 业务追问话术
    register({
      name: 'koine_fde_analyze_vague_demand',
      description: '将客户纯大白话模糊需求翻译为零破坏候选技术建议（建议方案卡，不改源码不抢跑）以及可直接照念给客户听的业务选择题追问话术。',
      parameters: {
        demandText: { type: 'string', required: true, description: '客户原话或模糊业务效果描述' },
        sourcePath: { type: 'string', description: '可选：老系统代码目录或 OpenAPI 路径，用于自动探测主模型和命名风格' },
        framework: { type: 'string', description: '可选框架类型（auto/fastapi/spring/flask/openapi）' },
        externalSystems: { type: 'array', description: '可选：从 PPT 架构图识别到的外部关联系统名称数组' },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
      },
      presentCall(args) {
        const snippet = String(args?.demandText || '').replace(/\s+/g, ' ').slice(0, 36)
        return {
          card: 'generic',
          kind: 'other',
          title: `分析模糊业务需求：${snippet}${String(args?.demandText || '').length > 36 ? '…' : ''}`,
          ...(args?.sourcePath ? { locations: [{ path: String(args.sourcePath) }] } : {}),
        }
      },
      async execute(args) {
        const { suggMod, mcpMod } = await loadCore()
        let baselineContract = {
          name: 'legacy-service',
          models: [{ name: 'Order', kind: 'object', fields: [{ name: 'id' }, { name: 'customer_id' }, { name: 'status' }, { name: 'amount' }] }],
          operations: [{ id: 'getOrder', method: 'GET', path: '/orders/{order_id}' }],
        }
        if (args?.sourcePath) {
          const mcp = new mcpMod.KoineMcpClient({ koineRoot })
          await mcp.connect()
          try {
            const extracted = await extractBaselineViaMcp(mcp, args.sourcePath, args.framework || 'auto')
            baselineContract = extracted.contract
          } finally {
            mcp.close()
          }
        }
        const deckContext = Array.isArray(args?.externalSystems) && args.externalSystems.length > 0
          ? { activeSlideNumber: 1, activeSlideTitle: '架构上下文', externalSystems: args.externalSystems }
          : null
        const suggestion = suggMod.buildDeterministicSuggestion({
          text: String(args?.demandText ?? ''),
          baselineContract,
          currentOps: [],
          deckContext,
        })
        return {
          zeroPrematurePolicy: '严格零抢跑：以下均为未落盘建议方案，须在会后由 FDE 确认后才可生成或改动代码。',
          suggestion,
        }
      },
    })

    // 3. 确定性契约红绿灯门禁（真实 Koine MCP bridge_validate + bridge_check，不改源码）
    register({
      name: 'koine_fde_check_breaking_drift',
      description: '对照现有老系统（FastAPI / Spring Boot / Flask / OpenAPI）运行真实 Koine MCP 校验与漂移检查，立即识别会搞崩老客户端的 breaking 破坏性变更（不修改现有代码）。',
      parameters: {
        sourcePath: { type: 'string', required: true, description: '老系统代码目录或 OpenAPI 文件路径' },
        framework: { type: 'string', description: '框架类型（默认 auto 自动探测）' },
        changeOps: { type: 'array', required: true, description: '候选契约变更指令数组（add_field / modify_field / remove_field / add_operation / add_param）' },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
      },
      presentCall(args) {
        const opsCount = Array.isArray(args?.changeOps) ? args.changeOps.length : 0
        return {
          card: 'generic',
          kind: 'execute',
          title: `Koine 契约红绿灯检查（${opsCount} 项候选变更）`,
          ...(args?.sourcePath ? { locations: [{ path: String(args.sourcePath) }] } : {}),
        }
      },
      async execute(args) {
        const { patchMod, mcpMod } = await loadCore()
        const ops = Array.isArray(args?.changeOps) ? args.changeOps : []
        const mcp = new mcpMod.KoineMcpClient({ koineRoot })
        await mcp.connect()
        const work = mkdtempSync(join(tmpdir(), 'dsh-koine-gate-'))
        try {
          const { framework, contract: baselineContract } = await extractBaselineViaMcp(mcp, args.sourcePath, args.framework || 'auto')
          const { contract: proposedContract, appliedCount } = patchMod.applyChangeOps(baselineContract, ops)
          const baseFile = join(work, 'baseline.json')
          const propFile = join(work, 'proposed.json')
          writeFileSync(baseFile, `${JSON.stringify(baselineContract, null, 2)}\n`, 'utf8')
          writeFileSync(propFile, `${JSON.stringify(proposedContract, null, 2)}\n`, 'utf8')

          const valRes = await mcp.validate({ contract: propFile })
          const validationOk = !valRes.isError && valRes.structuredContent?.ok === true
          if (!validationOk) {
            return {
              framework,
              gatePassed: false,
              tripped: true,
              validationOk: false,
              errors: valRes.structuredContent?.errors ?? [valRes.text || '校验未通过'],
            }
          }
          const chkRes = await mcp.check({ contractA: baseFile, contractB: propFile, failOn: 'breaking' })
          const drift = chkRes.structuredContent ?? {}
          const breakingCount = Number(drift.counts?.breaking ?? 0) + Number(drift.removed?.routes ?? 0) + Number(drift.removed?.models ?? 0)
          const tripped = drift.tripped === true || breakingCount > 0
          return {
            framework,
            appliedCount,
            gatePassed: !tripped,
            tripped,
            verdict: tripped ? '🚨 红牌阻断：存在破坏老客户端的变更，请收敛为零破坏兼容方案' : '✅ 绿灯通过：零破坏向后兼容，可进入会后 FDE 签发台',
            counts: drift.counts ?? { breaking: 0, additive: 0, cosmetic: 0 },
            removed: drift.removed ?? { routes: 0, models: 0 },
            details: drift.details ?? [],
          }
        } finally {
          mcp.close()
          try { rmSync(work, { recursive: true, force: true }) } catch {}
        }
      },
    })

    // 4. 会后 FDE 签发遗漏约束审计 + PPT 范围核对 + 逐项原话证据链
    register({
      name: 'koine_fde_signoff_audit',
      description: '执行会后 FDE 签发前审查：自动捞出会议中漏记的隐性约束（脱敏、超时、对账、限流等），对照 PPT 演示页做范围核对，并为每条待签发改动绑定发言原话证据链。',
      parameters: {
        transcriptLines: { type: 'array', required: true, description: '会议发言数组，元素为 { speaker, role, content, pinned? } 或 "说话人: 内容" 字符串' },
        changeOps: { type: 'array', description: '待签发的契约变更指令数组' },
        deckPath: { type: 'string', description: '可选：本机 .pptx / .md 演示文件路径，用于范围与外部联动核对' },
        excludedSlides: { type: 'array', description: '可选：会中已标为一期划掉的页码数组，如 [3]' },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
      },
      presentCall(args) {
        const lineCount = Array.isArray(args?.transcriptLines) ? args.transcriptLines.length : 0
        return {
          card: 'generic',
          kind: 'search',
          title: `会后 FDE 签发审计（${lineCount} 条会议发言）`,
          ...(args?.deckPath ? { locations: [{ path: String(args.deckPath) }] } : {}),
        }
      },
      async execute(args) {
        const { reviewMod, deckMod, evidenceMod } = await loadCore()
        const rawLines = Array.isArray(args?.transcriptLines) ? args.transcriptLines : []
        const messages = rawLines.map((item, idx) => {
          if (typeof item === 'string') {
            const m = /^([^:：]{1,24})[:：]\s*(.+)$/.exec(item.trim())
            const speaker = m ? m[1].trim() : '参会人'
            const content = m ? m[2].trim() : item.trim()
            return { id: `m-${idx + 1}`, speaker, role: 'business', content, createdAt: new Date().toISOString(), meta: {} }
          }
          return {
            id: item.id || `m-${idx + 1}`,
            speaker: item.speaker || '参会人',
            role: item.role || 'business',
            content: String(item.content || ''),
            createdAt: item.createdAt || new Date().toISOString(),
            meta: { pinned: Boolean(item.pinned) },
          }
        })
        const changeOps = Array.isArray(args?.changeOps) ? args.changeOps : []
        const review = await reviewMod.generateMeetingReview({
          session: { title: 'DSH 会后签发审计', sourcePath: '', framework: 'auto' },
          messages,
          ontologyItems: [],
          proposal: { status: 'pending_approval', changeOps, drift: { counts: { breaking: 0, additive: changeOps.length } } },
          llmConfig: { mode: 'heuristic', apiKey: '' },
        })

        let deck = null
        if (args?.deckPath && existsSync(resolve(String(args.deckPath)))) {
          const abs = resolve(String(args.deckPath))
          const baseName = abs.split(/[\\/]/).pop() || 'deck.pptx'
          deck = extname(abs).toLowerCase() === '.pptx'
            ? deckMod.parsePptxBuffer(readFileSync(abs), { filename: baseName })
            : deckMod.parseTextDeck(readFileSync(abs, 'utf8'), { filename: baseName })
        }
        const annotations = (Array.isArray(args?.excludedSlides) ? args.excludedSlides : []).map((num, idx) => ({
          id: `ann-${idx + 1}`,
          slideNumber: Number(num),
          tag: 'out_of_scope',
          note: '会中已划掉（一期不做）',
          relatedSystems: [],
        }))

        const deckAudit = deckMod.buildDeckScopeAudit({ deck, messages, ontologyItems: [], changeOps, annotations })
        const approvalEvidence = evidenceMod.buildApprovalEvidence({
          changeOps,
          messages,
          ontologyItems: [],
          deck,
          annotations,
          recordings: [],
        })

        return {
          signoffReady: (review.missedRequirements?.length ?? 0) === 0 && (deckAudit.unaddressedSlides?.length ?? 0) === 0,
          missedRequirements: review.missedRequirements ?? [],
          deckAudit,
          approvalEvidence,
          summary: review.summary,
        }
      },
    })

    // 5. 按需启动 / 查询 / 关闭完整 Koine-FDE 本地极简 Web 会议室工作台
    register({
      name: 'koine_fde_workbench',
      description: '在本地按需启动、查询或停止完整的 Koine-FDE 极简 Web 会议工作台（支持实时语音听会、PPT 跟页、Ctrl+V 红圈贴图、会后签发台与 4 列架构图）。',
      parameters: {
        action: { type: 'string', required: true, description: '执行动作：start | status | stop' },
        port: { type: 'number', description: '可选监听端口（默认采用插件配置 workbenchPort 或 4173）' },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
      },
      presentCall(args) {
        const act = String(args?.action || 'status').toLowerCase()
        const labels = { start: '启动 Koine 本地会议工作台', stop: '关闭 Koine 本地会议工作台', status: '查询 Koine 本地工作台状态' }
        return { card: 'generic', kind: 'execute', title: labels[act] || `Koine 工作台 (${act})` }
      },
      async execute(args) {
        const action = String(args?.action || 'status').toLowerCase()
        if (action === 'stop') {
          return await stopWorkbench()
        }
        if (action === 'status') {
          return workbenchState.app
            ? { running: true, url: workbenchState.app.baseUrl }
            : { running: false, url: '' }
        }
        if (action === 'start') {
          if (workbenchState.app) {
            return { running: true, alreadyRunning: true, url: workbenchState.app.baseUrl }
          }
          if (!workbenchState.starting) {
            workbenchState.starting = (async () => {
              const { serverMod } = await loadCore()
              const port = args?.port !== undefined ? Number(args.port) : Number(config.workbenchPort ?? 4173)
              const app = await serverMod.createApp({
                host: '127.0.0.1',
                port,
                koineRoot,
                ...(config.dataDir ? { dataDir: config.dataDir } : {}),
                manageLocalAsr: false,
                enableOllamaWatchdog: false,
              })
              workbenchState.app = app
              return app
            })().finally(() => {
              workbenchState.starting = null
            })
          }
          const app = await workbenchState.starting
          logger.info?.(`[dsh-plugin-koine] 本地工作台已就绪: ${app.baseUrl}`)
          return { running: true, url: app.baseUrl, message: `请在浏览器打开 ${app.baseUrl} 进入 Koine-FDE 会议工作台` }
        }
        throw new Error(`不支持的操作: ${action}（请使用 start / status / stop）`)
      },
    })

    // 6. 本机会议监听雷达 & 多平台会议字幕/智能纪要导入桥（腾讯会议/飞书/钉钉/Zoom/Teams/Meet）
    register({
      name: 'koine_fde_meeting_bridge',
      description: '探测本机正在运行的会议软件（腾讯会议、飞书、钉钉、企业微信、Zoom、Teams、Google Meet），或直接解析导入多平台导出的 .vtt/.srt/飞书妙记/腾讯会议/钉钉闪记转写稿并产出契约分析与遗漏约束审计。',
      parameters: {
        action: { type: 'string', required: true, description: '执行动作：detect（探测本机活跃会议软件）| import_transcript（解析会议字幕或智能纪要）' },
        filePath: { type: 'string', description: '可选：本机 .vtt / .srt / .txt / .json 会议字幕文件路径' },
        rawText: { type: 'string', description: '可选：直接粘贴的会议字幕或飞书妙记/腾讯会议纪要文本' },
        platformHint: { type: 'string', description: '可选平台提示（tencent_meeting / feishu / dingtalk / zoom / teams）' },
        runAudit: { type: 'boolean', description: '解析后是否自动顺带执行模糊需求建议与遗漏约束审计（默认 true）' },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
      },
      presentCall(args) {
        const act = String(args?.action || 'detect').toLowerCase()
        return {
          card: 'generic',
          kind: act === 'detect' ? 'search' : 'read',
          title: act === 'detect' ? '雷达探测本机活跃会议软件' : `导入会议字幕/妙记${args?.filePath ? `：${String(args.filePath).split(/[\\/]/).pop()}` : ''}`,
          ...(args?.filePath ? { locations: [{ path: String(args.filePath) }] } : {}),
        }
      },
      async execute(args) {
        const { monitorMod, bridgeMod, suggMod, reviewMod } = await loadCore()
        const action = String(args?.action || 'detect').toLowerCase()
        if (action === 'detect') {
          const monitor = monitorMod.createLocalMeetingMonitor()
          const snap = await monitor.detect({ force: true })
          return {
            ...snap,
            nextStep: snap.hasActiveMeeting
              ? `检测到正在进行「${snap.primaryMeeting.label}」，可调用 koine_fde_workbench(action="start") 打开工作台并一键开启本机双轨监听。`
              : '当前未检测到活跃会议软件窗口；也可直接用 action="import_transcript" 导入 .vtt/.srt/飞书妙记/腾讯会议纪要。',
          }
        }
        if (action === 'import_transcript') {
          let rawText = String(args?.rawText ?? '')
          let filename = ''
          if (!rawText && args?.filePath) {
            const abs = resolve(String(args.filePath).trim())
            if (!existsSync(abs)) throw new Error(`会议字幕文件不存在：${abs}`)
            rawText = readFileSync(abs, 'utf8')
            filename = abs.split(/[\\/]/).pop() || ''
          }
          if (!rawText.trim()) throw new Error('请提供 filePath 或 rawText')
          const parsed = bridgeMod.parseMeetingTranscript(rawText, {
            filename,
            platformHint: args?.platformHint || '',
          })
          const out = {
            format: parsed.format,
            platform: parsed.platform,
            utteranceCount: parsed.utterances.length,
            speakers: parsed.speakers,
            utterances: parsed.utterances,
          }
          if (args?.runAudit !== false && parsed.utterances.length > 0) {
            const combinedDemand = parsed.utterances
              .filter(u => u.role === 'business' || /(?:急单|优先|取消|脱敏|老\s*app|不要|新增|兼容|超时)/i.test(u.text))
              .map(u => `${u.speaker}：${u.text}`)
              .join('\n') || parsed.utterances.map(u => u.text).join('\n')
            const baselineContract = {
              name: 'legacy-service',
              models: [{ name: 'Order', kind: 'object', fields: [{ name: 'id' }, { name: 'customer_id' }, { name: 'status' }, { name: 'amount' }] }],
              operations: [{ id: 'getOrder', method: 'GET', path: '/orders/{order_id}' }],
            }
            out.suggestion = suggMod.buildDeterministicSuggestion({
              text: combinedDemand,
              baselineContract,
              currentOps: [],
            })
            const review = await reviewMod.generateMeetingReview({
              session: { title: `会议导入分析（${parsed.platform}）`, sourcePath: '', framework: 'auto' },
              messages: parsed.utterances.map((u, idx) => ({
                id: `imp-${idx + 1}`,
                speaker: u.speaker,
                role: u.role,
                content: u.text,
                createdAt: new Date().toISOString(),
                meta: {},
              })),
              ontologyItems: [],
              proposal: { status: 'pending_approval', changeOps: [], drift: { counts: { breaking: 0, additive: 0 } } },
              llmConfig: { mode: 'heuristic', apiKey: '' },
            })
            out.missedRequirements = review.missedRequirements ?? []
          }
          return out
        }
        throw new Error(`不支持的操作: ${action}（请使用 detect / import_transcript）`)
      },
    })

    // 7. 一键复合审阅工作流（推荐首试）：需求/字幕 + 可选老项目 + 可选 PPT -> 建议方案卡 + Koine MCP 红绿灯 + 遗漏审计
    register({
      name: 'koine_fde_quick_review',
      description: '一键串联老系统改造全流程（推荐首试）：输入客户大白话需求或会议字幕，自动解析可选 PPT 上下游系统、生成零破坏建议方案卡与业务追问话术、用真实 Koine MCP 校验是否触发 breaking 漂移（若提供 sourcePath），并同步输出会后遗漏约束审计与证据链。',
      parameters: {
        demandText: { type: 'string', description: '客户原话、需求描述或会议讨论文本（与 transcriptFilePath 二选一或同时提供）' },
        transcriptFilePath: { type: 'string', description: '可选：本机 .vtt / .srt / .txt / .json 会议字幕或妙记文件路径' },
        sourcePath: { type: 'string', description: '可选：老系统项目目录或 OpenAPI 路径，传入后将运行真实 Koine MCP 契约门禁校验' },
        framework: { type: 'string', description: '可选老系统框架（auto / fastapi / spring / flask / openapi）' },
        deckPath: { type: 'string', description: '可选：本机 .pptx / .md 演示架构文档路径' },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => {
          const ops = value?.suggestion?.proposedOps ?? []
          const qs = value?.suggestion?.businessQuestions ?? []
          const missed = value?.missedRequirements ?? []
          const ext = value?.deck?.externalSystems ?? []
          const lines = [
            `### 🛡️ Koine 契约门禁一键审阅结果`,
            `- **零抢跑策略**：未修改任何现有业务源码，以下改动均为待确认建议草案。`,
            `- **契约门禁结论**：${value?.contractGate?.verdict || '未提供老系统目录（已基于默认基线生成零破坏候选方案）'}`,
            ...(ext.length > 0 ? [`- **PPT 外部上下游联动系统**：${ext.join('、')}`] : []),
            `- **建议向后兼容变更（${ops.length} 项）**：${ops.length ? ops.map(o => `${o.op}:${o.model || ''}${o.field?.name ? '.' + o.field.name : (o.operation?.path || '')}`).join('，') : '暂无直接字段改动'}`,
            ...(qs.length > 0 ? ['', '**建议直接照念给客户确认的业务选择题：**', ...qs.map((q, i) => `${i + 1}. ${q}`)] : []),
            ...(missed.length > 0 ? ['', `**会后遗漏隐性约束预警（${missed.length} 条）：**`, ...missed.map(m => `- ${m.title || m.category || '隐性约束'}：${m.detail || m.quote || ''}`)] : []),
            '',
            '```json',
            JSON.stringify(value, null, 2),
            '```',
          ]
          return [{ type: 'text', text: lines.join('\n') }]
        },
      },
      presentCall(args) {
        const parts = []
        if (args?.sourcePath) parts.push(`项目:${String(args.sourcePath).split(/[\\/]/).pop()}`)
        if (args?.deckPath) parts.push(`PPT:${String(args.deckPath).split(/[\\/]/).pop()}`)
        if (args?.transcriptFilePath) parts.push(`字幕:${String(args.transcriptFilePath).split(/[\\/]/).pop()}`)
        return {
          card: 'generic',
          kind: 'execute',
          title: `Koine 一键改造审阅${parts.length ? `（${parts.join(' · ')}）` : ''}`,
          locations: [args?.sourcePath, args?.deckPath, args?.transcriptFilePath]
            .filter(Boolean)
            .map(p => ({ path: String(p) })),
        }
      },
      async execute(args) {
        const { deckMod, bridgeMod, suggMod, patchMod, mcpMod, reviewMod, evidenceMod } = await loadCore()

        let deck = null
        if (args?.deckPath) {
          const absDeck = resolve(String(args.deckPath).trim())
          if (!existsSync(absDeck)) throw new Error(`演示文稿不存在：${absDeck}`)
          const baseName = absDeck.split(/[\\/]/).pop() || 'deck.pptx'
          deck = extname(absDeck).toLowerCase() === '.pptx'
            ? deckMod.parsePptxBuffer(readFileSync(absDeck), { filename: baseName })
            : deckMod.parseTextDeck(readFileSync(absDeck, 'utf8'), { filename: baseName })
        }

        const messages = []
        if (args?.transcriptFilePath) {
          const absTx = resolve(String(args.transcriptFilePath).trim())
          if (!existsSync(absTx)) throw new Error(`会议字幕文件不存在：${absTx}`)
          const parsedTx = bridgeMod.parseMeetingTranscript(readFileSync(absTx, 'utf8'), {
            filename: absTx.split(/[\\/]/).pop() || '',
          })
          for (const u of parsedTx.utterances) {
            messages.push({
              id: `tx-${messages.length + 1}`,
              speaker: u.speaker,
              role: u.role,
              content: u.text,
              createdAt: new Date().toISOString(),
              meta: {},
            })
          }
        }
        const demandInput = String(args?.demandText ?? '').trim()
        if (demandInput) {
          messages.push({
            id: `dm-${messages.length + 1}`,
            speaker: '客户业务方',
            role: 'business',
            content: demandInput,
            createdAt: new Date().toISOString(),
            meta: { pinned: true },
          })
        }
        if (messages.length === 0) {
          throw new Error('请至少提供 demandText 或 transcriptFilePath')
        }

        const combinedText = messages.map(m => `${m.speaker}：${m.content}`).join('\n')

        let baselineContract = {
          name: 'legacy-service',
          models: [{ name: 'Order', kind: 'object', fields: [{ name: 'id' }, { name: 'customer_id' }, { name: 'status' }, { name: 'amount' }] }],
          operations: [{ id: 'getOrder', method: 'GET', path: '/orders/{order_id}' }],
        }
        let detectedFramework = args?.framework || 'auto'
        let mcp = null
        if (args?.sourcePath) {
          mcp = new mcpMod.KoineMcpClient({ koineRoot })
          await mcp.connect()
          const extracted = await extractBaselineViaMcp(mcp, args.sourcePath, detectedFramework)
          baselineContract = extracted.contract
          detectedFramework = extracted.framework
        }

        try {
          const deckContext = deck && deck.systems?.length > 0
            ? { activeSlideNumber: 1, activeSlideTitle: deck.slides?.[0]?.title || deck.title, externalSystems: deck.systems }
            : null
          const suggestion = suggMod.buildDeterministicSuggestion({
            text: combinedText,
            baselineContract,
            currentOps: [],
            deckContext,
          })
          const candidateOps = suggestion?.proposedOps ?? []

          let contractGate = {
            checked: false,
            gatePassed: true,
            verdict: '未传入 sourcePath，跳过源码基线校验（建议方案已按零破坏原则生成）',
          }
          if (mcp && candidateOps.length > 0) {
            const work = mkdtempSync(join(tmpdir(), 'dsh-koine-quick-'))
            try {
              const { contract: proposedContract } = patchMod.applyChangeOps(baselineContract, candidateOps)
              const baseFile = join(work, 'baseline.json')
              const propFile = join(work, 'proposed.json')
              writeFileSync(baseFile, `${JSON.stringify(baselineContract, null, 2)}\n`, 'utf8')
              writeFileSync(propFile, `${JSON.stringify(proposedContract, null, 2)}\n`, 'utf8')
              const valRes = await mcp.validate({ contract: propFile })
              const chkRes = await mcp.check({ contractA: baseFile, contractB: propFile, failOn: 'breaking' })
              const drift = chkRes.structuredContent ?? {}
              const breakingCount = Number(drift.counts?.breaking ?? 0) + Number(drift.removed?.routes ?? 0) + Number(drift.removed?.models ?? 0)
              const tripped = valRes.isError || valRes.structuredContent?.ok !== true || drift.tripped === true || breakingCount > 0
              contractGate = {
                checked: true,
                framework: detectedFramework,
                gatePassed: !tripped,
                tripped,
                verdict: tripped
                  ? '🚨 红牌阻断：候选方案触发破坏性变更，需进一步收敛'
                  : `✅ 绿灯通过（${detectedFramework}）：${candidateOps.length} 项建议改动 100% 向后兼容`,
                counts: drift.counts ?? { breaking: 0, additive: candidateOps.length, cosmetic: 0 },
              }
            } finally {
              try { rmSync(work, { recursive: true, force: true }) } catch {}
            }
          }

          const review = await reviewMod.generateMeetingReview({
            session: { title: 'Koine 一键改造审阅', sourcePath: args?.sourcePath || '', framework: detectedFramework },
            messages,
            ontologyItems: [],
            proposal: { status: 'pending_approval', changeOps: candidateOps, drift: { counts: { breaking: 0, additive: candidateOps.length } } },
            llmConfig: { mode: 'heuristic', apiKey: '' },
          })
          const approvalEvidence = evidenceMod.buildApprovalEvidence({
            changeOps: candidateOps,
            messages,
            ontologyItems: [],
            deck,
            annotations: [],
            recordings: [],
          })

          return {
            zeroPrematurePolicy: '严格零抢跑：未修改现有源码，请确认业务选择题并在会后签发。',
            deck: deck ? { title: deck.title, slideCount: deck.slides.length, externalSystems: deck.systems } : null,
            suggestion,
            contractGate,
            missedRequirements: review.missedRequirements ?? [],
            approvalEvidence,
          }
        } finally {
          mcp?.close()
        }
      },
    })

    // 8. 老系统 API 文档与模型雷达扫描（只读发现，不修改源码）
    register({
      name: 'koine_fde_discover_apis',
      description: '自动扫描陌生老系统代码目录或运行中服务的 URL，发现 OpenAPI/Swagger/代码框架接口定义，返回可信度排序候选清单，并可选抽取路由数与核心模型字段摘要（纯只读）。',
      parameters: {
        sourcePath: { type: 'string', required: true, description: '老系统本地目录路径或在线 OpenAPI/服务 URL' },
        framework: { type: 'string', description: '可选框架提示（auto / fastapi / spring / flask / openapi）' },
        includeSummary: { type: 'boolean', description: '是否顺带抽取路由与核心数据模型字段摘要（默认 true）' },
        keywords: { type: 'array', description: '可选关键词过滤数组（如 ["order", "payment"]）' },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
      },
      presentCall(args) {
        const target = String(args?.sourcePath || '')
        const isUrl = /^https?:\/\//i.test(target)
        return {
          card: 'generic',
          kind: 'search',
          title: `扫描老系统 API 契约：${isUrl ? target : target.split(/[\\/]/).pop() || target}`,
          ...(!isUrl && target ? { locations: [{ path: target }] } : {}),
        }
      },
      async execute(args) {
        const { mcpMod } = await loadCore()
        const raw = String(args?.sourcePath || '').trim()
        if (!raw) throw new Error('请提供 sourcePath（老系统目录路径或在线 URL）')
        const isUrl = /^https?:\/\//i.test(raw)
        const resolved = isUrl ? raw : resolve(raw)
        const mcp = new mcpMod.KoineMcpClient({ koineRoot })
        await mcp.connect()
        try {
          const disc = await mcp.discover({
            ...(isUrl ? { url: resolved } : { projectDir: resolved }),
            ...(Array.isArray(args?.keywords) && args.keywords.length > 0 ? { keywords: args.keywords } : {}),
          })
          const candidates = disc.structuredContent?.candidates ?? []
          let summary = null
          if (args?.includeSummary !== false) {
            try {
              const extracted = await extractBaselineViaMcp(mcp, raw, args?.framework || 'auto')
              const c = extracted.contract
              summary = {
                framework: extracted.framework,
                serviceName: c.name || 'legacy-service',
                operationCount: (c.operations || []).length,
                modelCount: (c.models || []).length,
                operations: (c.operations || []).slice(0, 20).map(op => ({
                  id: op.id,
                  method: op.method,
                  path: op.path,
                })),
                models: (c.models || []).slice(0, 15).map(m => ({
                  name: m.name,
                  fieldCount: (m.fields || []).length,
                  fields: (m.fields || []).slice(0, 12).map(f => ({
                    name: f.name,
                    type: f.type?.name || f.type?.kind || 'any',
                    required: f.required !== false,
                  })),
                })),
                warnings: (c.warnings || []).slice(0, 10),
              }
            } catch (err) {
              summary = { extractError: err.message }
            }
          }
          return {
            source: resolved,
            isUrl,
            candidateCount: candidates.length,
            candidates: candidates.slice(0, 12),
            summary,
          }
        } finally {
          mcp.close()
        }
      },
    })

    // 9. 红绿灯门禁通过后一键生成多语言兼容客户端 / 服务端桩 / 契约测试（默认 dryRun 安全预览）
    register({
      name: 'koine_fde_generate_adapter',
      description: '在真实 Koine MCP 红绿灯门禁校验零破坏后，从老系统契约（可选叠加候选兼容变更）生成多语言强类型客户端、服务端桩或契约测试（支持 typescript-client / python-client / python-async-client / go-client / java-client / typescript-server / python-server / java-server / python-contract-tests）。默认 dryRun=true 仅预览不写磁盘，确认后传 outDir 写出。',
      parameters: {
        sourcePath: { type: 'string', required: true, description: '老系统目录路径或在线 OpenAPI URL' },
        target: { type: 'string', required: true, description: '生成目标：typescript-client | python-client | python-async-client | go-client | java-client | typescript-server | python-server | java-server | python-contract-tests | python-client-tests' },
        framework: { type: 'string', description: '可选老系统框架（默认 auto 自动探测）' },
        changeOps: { type: 'array', description: '可选：叠加到基线契约上的候选兼容变更指令数组（将强制先过红绿灯门禁）' },
        outDir: { type: 'string', description: '写出目录路径（仅在 dryRun=false 时写入真实目录）' },
        dryRun: { type: 'boolean', description: '是否仅安全预览不写入用户目录（默认 true，严格遵守零抢跑原则）' },
        overwrite: { type: 'boolean', description: '写出目录非空时是否允许覆盖（默认 false）' },
        serviceName: { type: 'string', description: '可选服务名称覆盖' },
        baseUrl: { type: 'string', description: '可选客户端默认 Base URL' },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
      },
      presentCall(args) {
        const target = String(args?.target || 'typescript-client')
        const isDry = args?.dryRun !== false
        return {
          card: 'generic',
          kind: isDry ? 'read' : 'execute',
          title: `${isDry ? '预览生成' : '生成'} Koine 适配代码：${target}`,
          locations: [args?.sourcePath, args?.outDir].filter(Boolean).map(p => ({ path: String(p) })),
        }
      },
      async execute(args) {
        const { patchMod, mcpMod } = await loadCore()
        const validTargets = new Set([
          'typescript-client', 'python-client', 'python-async-client', 'go-client', 'java-client',
          'typescript-server', 'python-server', 'java-server',
          'python-contract-tests', 'python-client-tests',
        ])
        const target = String(args?.target || 'typescript-client').trim()
        if (!validTargets.has(target)) {
          throw new Error(`不支持的生成目标: ${target}。可选值：${[...validTargets].join(', ')}`)
        }
        const dryRun = args?.dryRun !== false
        if (!dryRun && !args?.outDir) {
          throw new Error('dryRun=false 时必须指定 outDir 输出目录')
        }
        const ops = Array.isArray(args?.changeOps) ? args.changeOps : []
        const mcp = new mcpMod.KoineMcpClient({ koineRoot })
        await mcp.connect()
        const work = mkdtempSync(join(tmpdir(), 'dsh-koine-gen-'))
        try {
          const { framework, contract: baselineContract } = await extractBaselineViaMcp(mcp, args.sourcePath, args.framework || 'auto')
          const { contract: finalContract, appliedCount } = ops.length > 0
            ? patchMod.applyChangeOps(baselineContract, ops)
            : { contract: baselineContract, appliedCount: 0 }

          const baseFile = join(work, 'baseline.json')
          const finalFile = join(work, 'final.json')
          writeFileSync(baseFile, `${JSON.stringify(baselineContract, null, 2)}\n`, 'utf8')
          writeFileSync(finalFile, `${JSON.stringify(finalContract, null, 2)}\n`, 'utf8')

          const valRes = await mcp.validate({ contract: finalFile })
          const validationOk = !valRes.isError && valRes.structuredContent?.ok === true
          if (!validationOk) {
            return {
              blocked: true,
              gatePassed: false,
              framework,
              target,
              dryRun,
              verdict: '🚨 红牌阻断：契约校验未通过，已停止代码生成',
              errors: valRes.structuredContent?.errors ?? [valRes.text || '校验失败'],
            }
          }

          let gateCounts = { breaking: 0, additive: 0, cosmetic: 0 }
          if (ops.length > 0) {
            const chkRes = await mcp.check({ contractA: baseFile, contractB: finalFile, failOn: 'breaking' })
            const drift = chkRes.structuredContent ?? {}
            gateCounts = drift.counts ?? gateCounts
            const breakingCount = Number(drift.counts?.breaking ?? 0) + Number(drift.removed?.routes ?? 0) + Number(drift.removed?.models ?? 0)
            if (drift.tripped === true || breakingCount > 0) {
              return {
                blocked: true,
                gatePassed: false,
                framework,
                target,
                dryRun,
                verdict: '🚨 红牌阻断：候选变更包含破坏老客户端的 breaking 改动，已拒绝生成代码',
                counts: gateCounts,
                details: drift.details ?? [],
              }
            }
          }

          const destDir = dryRun ? join(work, 'preview-out') : resolve(String(args.outDir).trim())
          const genRes = await mcp.generate({
            contract: finalFile,
            target,
            outDir: destDir,
            overwrite: dryRun ? true : args?.overwrite === true,
            ...(args?.serviceName ? { serviceName: String(args.serviceName) } : {}),
            ...(args?.baseUrl ? { baseUrl: String(args.baseUrl) } : {}),
          })
          if (genRes.isError) {
            throw new Error(`代码生成失败：${genRes.text || '未知错误'}`)
          }
          const files = genRes.structuredContent?.files ?? []
          const previews = []
          for (const rel of files.slice(0, 4)) {
            const fullPath = join(destDir, rel)
            if (existsSync(fullPath)) {
              const content = readFileSync(fullPath, 'utf8')
              previews.push({
                file: rel,
                lines: content.split(/\r?\n/).length,
                excerpt: content.length > 1400 ? `${content.slice(0, 1400)}\n// ... (已截断，完整内容请查看落盘文件)` : content,
              })
            }
          }
          return {
            blocked: false,
            gatePassed: true,
            dryRun,
            framework,
            target,
            appliedOpsCount: appliedCount,
            counts: gateCounts,
            outDir: dryRun ? '(dry-run 预览模式，未写入用户目录)' : destDir,
            fileCount: files.length,
            files,
            notes: genRes.structuredContent?.notes ?? [],
            previews,
            verdict: dryRun
              ? `✅ 绿灯预览就绪（${target}）：共 ${files.length} 个文件，确认后设 dryRun=false 并传入 outDir 即可写出`
              : `✅ 绿灯生成完成（${target}）：已写出 ${files.length} 个文件至 ${destDir}`,
          }
        } finally {
          mcp.close()
          try { rmSync(work, { recursive: true, force: true }) } catch {}
        }
      },
    })

    if (config.autoStartWorkbench === true) {
      try {
        const { serverMod } = await loadCore()
        workbenchState.app = await serverMod.createApp({
          host: '127.0.0.1',
          port: Number(config.workbenchPort ?? 4173),
          koineRoot,
          ...(config.dataDir ? { dataDir: config.dataDir } : {}),
          manageLocalAsr: false,
          enableOllamaWatchdog: false,
        })
      } catch (err) {
        logger.warn?.(`[dsh-plugin-koine] 自动启动工作台失败: ${err.message}`)
      }
    }
}

export default { name, inject, apply }
