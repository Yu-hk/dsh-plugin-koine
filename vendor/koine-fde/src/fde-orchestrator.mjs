/**
 * Koine-FDE 核心实时编排引擎。
 *
 * 将“业务讨论流 → 实时本体抽取 → 确定性契约合并 → Koine MCP 校验/漂移预警
 * → 人工审批门 → 多语言适配生成与原系统改造方案”串成一条完整的事件驱动闭环，
 * 并通过 SSE 总线实时广播给所有订阅该会话的 Web 客户端。
 *
 * @module koine-fde/orchestrator
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, watch, writeFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { applyChangeOps, buildAdaptationPlan, mergeChangeOps } from './contract-patch.mjs'
import { supportsSidecar } from './config.mjs'
import {
  DIAGRAM_VIEWS,
  buildProjectDiagramModel,
  renderDiagramMermaid,
  renderDiagramSvg,
  renderStandaloneArchifyHtml,
} from './archify-engine.mjs'
import {
  buildPrDescriptionMd,
  loadConnectorsConfig,
  parseCalendarOrRoster,
  sendWebhookNotification,
} from './connectors.mjs'
import { DEMO_SCRIPT, ensureDemoLegacyProject } from './demo-fixture.mjs'
import { analyzeDiscussion } from './llm-engine.mjs'
import { enrollVoiceprintRemote, renameVoiceprintRemote, transcribeAudio } from './asr-engine.mjs'
import {
  INTENT_LABELS,
  answerBaselineQuestion,
  classifyMeetingIntent,
  pushIntentPrototypeRemote,
} from './intent-client.mjs'
import { generateMeetingReview } from './review-engine.mjs'
import { extractNomination, extractSelfIntroduction, isAnonymousSpeakerName } from './speaker-intro.mjs'
import { describeProposedOp } from './suggestion-engine.mjs'
import { buildApprovalEvidence } from './approval-evidence.mjs'
import {
  BridgeDedupeCache,
  normalizeBridgeEvent,
  parseMeetingTranscript,
} from './meeting-bridge.mjs'
import {
  ANNOTATION_TAGS,
  analyzeAnnotationSnapshot,
  buildDeckPromptContext,
  buildDeckScopeAudit,
  diffDeckUpdates,
  extractDeckGlossaryEntries,
  extractExternalSystems,
  parsePptxBuffer,
  parseTextDeck,
} from './deck-engine.mjs'
import {
  GLOSSARY_PRESETS,
  extractContractGlossary,
  extractDomainGuardTerms,
  formatGlossaryForPrompt,
  listGlossaryPresets,
  normalizeTranscriptWithGlossary,
  parseGlossaryText,
  sanitizeGlossaryEntry,
} from './glossary-engine.mjs'

/** 所有支持的 Koine 生成目标元数据。 */
export const AVAILABLE_TARGETS = [
  { id: 'typescript-client', label: 'TypeScript 客户端 (fetch)', side: 'client' },
  { id: 'go-client', label: 'Go 客户端 (stdlib)', side: 'client' },
  { id: 'java-client', label: 'Java 客户端 (RestClient)', side: 'client' },
  { id: 'python-client', label: 'Python 客户端 (stdlib)', side: 'client' },
  { id: 'python-async-client', label: 'Python 异步客户端 (httpx)', side: 'client' },
  { id: 'python-server', label: 'FastAPI 服务端骨架', side: 'server' },
  { id: 'java-server', label: 'Spring MVC 服务端骨架', side: 'server' },
  { id: 'typescript-server', label: 'TypeScript Fetch 服务端骨架', side: 'server' },
  { id: 'python-contract-tests', label: '服务端契约测试套件', side: 'test' },
  { id: 'python-client-tests', label: '客户端请求断言测试', side: 'test' },
]

function hasBreakingChanges(drift) {
  return drift.tripped === true || drift.counts?.breaking > 0
    || drift.removed?.routes > 0 || drift.removed?.models > 0
}

export class FdeOrchestrator {
  #sessionQueues = new Map()
  #speechQueues = new Map()
  #captionSequence = 0
  #capture = null
  /** 本机演示文档（PPTX / MD / TXT）热监听句柄：sessionId -> { watcher, timer, filePath } */
  #deckWatchers = new Map()

  // 一场会议共用候选契约文件及提案版本。串行执行读改写，失败不阻塞后续发言。
  #inSession(sessionId, work) {
    const previous = this.#sessionQueues.get(sessionId) ?? Promise.resolve()
    const result = previous.then(work)
    this.#trackQueue(this.#sessionQueues, sessionId, result)
    return result
  }

  #trackQueue(queues, sessionId, result) {
    const release = () => {
      if (queues.get(sessionId) === tail) queues.delete(sessionId)
    }
    const tail = result.then(release, release)
    queues.set(sessionId, tail)
  }

  // 入队时就预留正式发言的位置，审批、改名和文字消息都不能插到它前面。
  // 每场会议只同时识别一个切片。上一轮仍在推理时，下一段识别结果可以先显示为临时字幕。
  #queueSpeech(sessionId, recognize, commit) {
    let waiting = true
    const previous = this.#speechQueues.get(sessionId) ?? Promise.resolve()
    const ready = previous.then(recognize).then(batch => {
      for (const item of batch.utterances) {
        item.captionId = ++this.#captionSequence
        if (waiting || batch.utterances.length > 1) {
          // 声纹映射在正式处理时才确定，预览不提前绑定姓名或写入会话。
          this.broadcast(sessionId, 'transcript_preview', { captionId: item.captionId, text: item.text })
        }
      }
      return batch
    })
    const saved = this.#inSession(sessionId, async () => {
      waiting = false
      return commit(await ready)
    })
    // 涉及声纹更新的轮次需等待身份落库，后续 ASR 才能使用最新的说话人参考。
    const barrier = ready.then(({ utterances }) => {
      if (this.pendingNominations.get(sessionId)?.expiresAt >= Date.now()
        || utterances.some(u => extractSelfIntroduction(u.text) || extractNomination(u.text))) return saved
    })
    this.#trackQueue(this.#speechQueues, sessionId, barrier)
    return saved
  }

  /**
   * @param {{ config: object, store: import('./store.mjs').FdeStore, mcp: import('./koine-mcp-client.mjs').KoineMcpClient }} deps
   */
  constructor({ config, store, mcp }) {
    this.config = config
    this.store = store
    this.mcp = mcp
    /** @type {Map<string, Set<import('node:http').ServerResponse>>} */
    this.subscribers = new Map()
    this.demoCursor = new Map()
    /** 主持人点名待认领队列（按会话隔离，90 秒内且在接下来 2 条人类发言内由未实名新声纹自动认领）。 */
    this.pendingNominations = new Map()
  }

  /** 启动 Koine MCP 客户端并准备内置示例遗留系统。 */
  async init() {
    ensureDemoLegacyProject(this.config.dataDir)
    await this.mcp.connect()
  }

  /** 会话专属制品目录（存放基线契约、候选契约、生成物与改造方案）。 */
  sessionWorkspace(sessionId) {
    const dir = join(this.config.dataDir, 'sessions', sessionId)
    mkdirSync(dir, { recursive: true })
    return dir
  }

  /** 会话完整会议录音落盘目录。 */
  recordingsDir(sessionId) {
    const dir = join(this.sessionWorkspace(sessionId), 'recordings')
    mkdirSync(dir, { recursive: true })
    return dir
  }

  /** 按 MIME 或文件名推导安全的音频文件扩展名。 */
  #resolveAudioExt(mimeType = '', filename = '') {
    const ext = extname(String(filename || '')).toLowerCase()
    if (['.webm', '.wav', '.mp3', '.m4a', '.ogg', '.mp4'].includes(ext)) return ext
    const lower = String(mimeType || '').toLowerCase()
    if (lower.includes('wav')) return '.wav'
    if (lower.includes('mpeg') || lower.includes('mp3')) return '.mp3'
    if (lower.includes('mp4') || lower.includes('m4a')) return '.m4a'
    if (lower.includes('ogg')) return '.ogg'
    return '.webm'
  }

  /** 启动一段新的完整会议录音归档。 */
  startRecording(sessionId, { mimeType = 'audio/webm', filename } = {}) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    const id = randomUUID()
    const cleanMime = String(mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm'
    const ext = this.#resolveAudioExt(cleanMime, filename)
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const safeName = (typeof filename === 'string' && filename.trim().length > 0)
      ? filename.trim().replace(/[\\/:*?"<>|]+/g, '_')
      : `meeting-${stamp}${ext}`
    const filePath = join(this.recordingsDir(sessionId), `${id}${ext}`)
    writeFileSync(filePath, Buffer.alloc(0))

    const rec = this.store.createRecording(sessionId, {
      id,
      filename: safeName,
      mimeType: cleanMime,
      filePath,
      sizeBytes: 0,
      durationMs: 0,
      status: 'recording',
    })
    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return { recording: this.store.toPublicRecording(rec), snapshot }
  }

  /** 追加写入完整录音的增量分片，防止长会议中途断电/崩溃丢录音。 */
  appendRecordingChunk(sessionId, recordingId, chunkBuffer, { durationMs } = {}) {
    const rec = this.store.getRecording(recordingId)
    if (!rec || rec.sessionId !== sessionId) throw new Error(`录音记录不存在: ${recordingId}`)
    if (rec.status !== 'recording') throw new Error('录音已结束，不能继续追加分片')
    if (!Buffer.isBuffer(chunkBuffer) || chunkBuffer.length === 0) {
      return { recording: this.store.toPublicRecording(rec) }
    }
    appendFileSync(rec.filePath, chunkBuffer)
    const sizeBytes = statSync(rec.filePath).size
    const nextDuration = Number.isFinite(Number(durationMs)) && Number(durationMs) >= 0
      ? Math.max(rec.durationMs, Math.round(Number(durationMs)))
      : rec.durationMs
    const updated = this.store.updateRecording(recordingId, { sizeBytes, durationMs: nextDuration })
    return { recording: this.store.toPublicRecording(updated) }
  }

  /** 结束完整会议录音并广播更新会话快照。 */
  finishRecording(sessionId, recordingId, { durationMs, failed = false } = {}) {
    const rec = this.store.getRecording(recordingId)
    if (!rec || rec.sessionId !== sessionId) throw new Error(`录音记录不存在: ${recordingId}`)
    if (rec.status !== 'recording') {
      return { recording: this.store.toPublicRecording(rec), snapshot: this.store.getSessionSnapshot(sessionId) }
    }
    const sizeBytes = existsSync(rec.filePath) ? statSync(rec.filePath).size : 0
    const nextDuration = Number.isFinite(Number(durationMs)) && Number(durationMs) >= 0
      ? Math.max(rec.durationMs, Math.round(Number(durationMs)))
      : rec.durationMs
    const updated = this.store.updateRecording(recordingId, {
      sizeBytes,
      durationMs: nextDuration,
      status: failed === true || !sizeBytes ? 'failed' : 'ready',
      endedAt: new Date().toISOString(),
    })
    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return { recording: this.store.toPublicRecording(updated), snapshot }
  }

  /** 彻底删除单场完整录音文件及数据库记录。 */
  deleteRecording(sessionId, recordingId) {
    const rec = this.store.getRecording(recordingId)
    if (!rec || rec.sessionId !== sessionId) throw new Error(`录音记录不存在: ${recordingId}`)
    if (rec.filePath && existsSync(rec.filePath)) {
      rmSync(rec.filePath, { force: true })
    }
    this.store.deleteRecording(recordingId)
    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return { ok: true, snapshot }
  }

  /** 订阅某个会话的 SSE 事件流。 */
  subscribe(sessionId, res) {
    let set = this.subscribers.get(sessionId)
    if (!set) {
      set = new Set()
      this.subscribers.set(sessionId, set)
    }
    set.add(res)
    const snapshot = this.store.getSessionSnapshot(sessionId)
    if (snapshot) {
      this.#writeSse(res, 'snapshot', snapshot)
    }
    res.on('close', () => {
      set.delete(res)
      if (set.size === 0) this.subscribers.delete(sessionId)
    })
  }

  closeSubscriptions() {
    for (const clients of this.subscribers.values()) {
      for (const client of clients) client.end()
    }
    this.subscribers.clear()
    for (const entry of this.#deckWatchers.values()) {
      if (entry.timer) clearTimeout(entry.timer)
      try { entry.watcher?.close() } catch { /* ignore */ }
    }
    this.#deckWatchers.clear()
  }

  /** 向会话的所有 SSE 订阅者广播事件。 */
  broadcast(sessionId, event, data) {
    const set = this.subscribers.get(sessionId)
    if (!set || set.size === 0) return
    for (const res of set) {
      this.#writeSse(res, event, data)
    }
  }

  #writeSse(res, event, data) {
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    } catch {
      // 忽略已断开的连接
    }
  }

  /**
   * 创建新 FDE 会话：挂载原系统目录或 URL，调用 Koine MCP 发现并抽取基线契约。
   */
  async createSession({ title, sourcePath, framework = 'auto', useDemo = false } = {}) {
    const sessionId = randomUUID()
    const workspace = this.sessionWorkspace(sessionId)
    const targetSource = useDemo
      ? ensureDemoLegacyProject(this.config.dataDir)
      : String(sourcePath ?? '').trim()

    if (targetSource.length === 0) {
      throw new Error('请提供原系统目录路径或 HTTP 服务地址，或开启示例项目')
    }

    const isUrl = /^https?:\/\//i.test(targetSource)
    const resolvedSource = isUrl ? targetSource : resolve(targetSource)
    if (!isUrl && !existsSync(resolvedSource)) {
      throw new Error(`原系统路径不存在: ${resolvedSource}`)
    }

    // 1. Koine bridge_discover：带证据发现候选 API 文档
    const disc = await this.mcp.discover(isUrl ? { url: resolvedSource } : { projectDir: resolvedSource })
    const candidates = disc.structuredContent?.candidates ?? []

    // 2. Koine bridge_extract：写入会话专属目录，避免污染原系统工作区
    const baselinePath = join(workspace, 'baseline-contract.json')
    const ext = await this.mcp.extract({
      ...(isUrl ? { url: resolvedSource } : { projectDir: resolvedSource, framework }),
      outFile: baselinePath,
    })

    const baselineContract = JSON.parse(readFileSync(baselinePath, 'utf8'))
    const detectedFramework = ext.structuredContent?.framework ?? framework
    const sessionTitle = (typeof title === 'string' && title.trim().length > 0)
      ? title.trim()
      : `${baselineContract.name || 'legacy-service'} 适配会话`

    const session = this.store.createSession({
      id: sessionId,
      title: sessionTitle,
      sourcePath: resolvedSource,
      framework: detectedFramework,
      discover: candidates,
      baselineContract,
    })

    // 自动从原系统基线契约提取模型/字段/参数与常见英文谐音术语表，零配置冷启动
    const autoGlossary = extractContractGlossary(baselineContract)
    if (autoGlossary.length > 0) {
      this.store.upsertGlossaryTerms(sessionId, autoGlossary)
    }

    // 仅内置示例会话预置演示人名；真实项目会话保持空白，直接从开场人物介绍自动录入并锁定声纹
    if (useDemo) {
      this.store.upsertSpeaker(sessionId, { speakerKey: 'Speaker A', displayName: '王总（业务方）', role: 'business' })
      this.store.upsertSpeaker(sessionId, { speakerKey: 'Speaker B', displayName: '李工（后端架构）', role: 'engineer' })
      this.store.upsertSpeaker(sessionId, { speakerKey: 'Speaker C', displayName: '张工（FDE）', role: 'fde' })
    }

    this.store.addMessage(sessionId, {
      speaker: 'Koine-FDE 智能体',
      role: 'system',
      kind: 'chat',
      content: `已连接原系统 \`${resolvedSource}\`（框架识别：\`${detectedFramework}\`），Koine 已提取基线契约：${baselineContract.operations?.length ?? 0} 条路由、${baselineContract.models?.length ?? 0} 个模型。无需会前提前录音：点击「🎙 开始实时听会」后，参会人在开场正常自我介绍即可自动锁定个人声纹与姓名。`,
      meta: { candidatesCount: candidates.length },
    })

    return this.store.getSessionSnapshot(session.id)
  }

  /**
   * 核心实时闭环：接收讨论发言 → 提取变更 → Koine 校验与漂移检查 → 预警/澄清/准备审批。
   */
  postMessage(sessionId, payload) {
    return this.#inSession(sessionId, () => this.#postMessage(sessionId, payload))
  }

  async #postMessage(sessionId, { speaker = '业务方', role = 'business', content, kind = 'chat', meta = {}, skipAnalysis = false }) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    const rawText = String(content ?? '').trim()
    if (rawText.length === 0) throw new Error('发言内容不能为空')

    // 0. 专业术语库毫秒级谐音/同音纠偏与领域术语扫描（保留 originalContent，绝不黑箱篡改）
    const glossary = this.store.listGlossaryTerms(sessionId)
    const norm = normalizeTranscriptWithGlossary(rawText, glossary)
    const text = norm.text
    const domainGuardTerms = extractDomainGuardTerms(glossary)

    // 1. CPU 轻量语义意图路由（15~25 ms，0 MB GPU 显存）：为发言打上 6 通道意图标签并附动态领域护栏
    const safeMeta = meta && typeof meta === 'object' ? { ...meta } : {}
    if (safeMeta.recordingId && this.store.getRecording(safeMeta.recordingId)?.sessionId !== sessionId) {
      throw new Error('未找到本场会议的录音')
    }
    if (norm.changed) {
      safeMeta.originalContent = rawText
      safeMeta.glossaryCorrections = norm.corrections
    }
    if (norm.matchedTerms.length > 0) {
      safeMeta.glossaryMatches = norm.matchedTerms.map(t => t.term)
    }

    const recentBefore = this.store.listMessages(sessionId)
    const intentInfo = skipAnalysis
      ? {
          intent: 'SPEAKER_INTRO',
          label: '人物介绍',
          confidence: 0.99,
          margin: 0.9,
          shouldSkipLlm: true,
          guarded: false,
          domainGuarded: false,
          matchedDomainTerms: [],
          engine: 'speaker-intro',
          latencyMs: 0,
        }
      : await classifyMeetingIntent({
          text,
          recentMessages: recentBefore,
          asrConfig: this.config.asr,
          domainTerms: domainGuardTerms,
        })
    safeMeta.intent = intentInfo

    // 记录人类发言（纠偏后文本 + 原始原话/术语纠偏明细 + 意图标签）并推送 SSE
    const userMsg = this.store.addMessage(sessionId, { speaker, role, content: text, kind, meta: safeMeta })
    this.broadcast(sessionId, 'message', userMsg)

    // 通道 A：纯开场自我介绍、高置信闲聊/排期协调，或已实名参会人中后段误触 SPEAKER_INTRO（无契约/领域术语）→ 静默留痕
    const hasContractSignal = /(?:[A-Za-z_]\w*\.[A-Za-z_]\w*|\/[a-z0-9_-]+|`[^`]+`|字段|接口|路由|模型|删除|去掉|移除|新增|修改|改成|变更|必填|可选|可空|类型|兼容|撤回|保留|请求头|鉴权|超时|幂等|脱敏)/i.test(text)
      || norm.matchedTerms.length > 0
    const redundantIntroSkip = intentInfo.intent === 'SPEAKER_INTRO'
      && !isAnonymousSpeakerName(speaker)
      && !hasContractSignal
    if (skipAnalysis || redundantIntroSkip || (intentInfo.intent === 'CHITCHAT_ADMIN' && intentInfo.shouldSkipLlm)) {
      const snapshot = this.store.getSessionSnapshot(sessionId)
      this.broadcast(sessionId, 'snapshot', snapshot)
      return snapshot
    }

    // 通道 B：只读基线咨询（BASELINE_QA）→ 确定性检索 Koine 基线快答，0 显存、0 幻觉、不改草案
    if (intentInfo.intent === 'BASELINE_QA') {
      const qaAnswer = answerBaselineQuestion(text, session.baselineContract)
      if (qaAnswer) {
        const qaMsg = this.store.addMessage(sessionId, {
          speaker: 'Koine-FDE 智能体',
          role: 'agent',
          kind: 'qa',
          content: qaAnswer,
          meta: { engine: `intent-qa:${intentInfo.engine}`, intent: intentInfo.intent },
        })
        const snapshot = this.store.getSessionSnapshot(sessionId)
        this.broadcast(sessionId, 'message', qaMsg)
        this.broadcast(sessionId, 'snapshot', snapshot)
        return snapshot
      }
    }

    const recentMessages = this.store.listMessages(sessionId)
    const active = this.store.getOpenProposal(sessionId)

    // 通道 C：拍板审批意图（DECISION_APPROVAL）→ 若已有变更草案，直接汇总并引导至右侧审批门；
    // 若校验通过且无破坏性变更，自动收口残余历史非阻断提问并置为 pending_approval，避免聊天提示可批准但审批按钮被误锁。
    if (intentInfo.intent === 'DECISION_APPROVAL' && active && (active.changeOps?.length ?? 0) > 0) {
      const counts = active.drift?.counts ?? { breaking: 0, additive: 0 }
      const removed = active.drift?.removed ?? { routes: 0, models: 0 }
      const breakingTotal = Number(counts.breaking || 0) + Number(removed.routes || 0) + Number(removed.models || 0)
      const isSafe = breakingTotal === 0 && active.validation?.ok !== false
      if (isSafe && (active.status !== 'pending_approval' || active.validation?.hasOpenQuestions)) {
        this.store.resolveAllOpenQuestions(sessionId)
        const nextValidation = { ...(active.validation ?? { ok: true, errors: [] }), hasOpenQuestions: false }
        this.store.updateProposal(active.id, {
          status: 'pending_approval',
          validation: nextValidation,
        })
      }
      const hintMsg = this.store.addMessage(sessionId, {
        speaker: 'Koine-FDE 智能体',
        role: 'agent',
        kind: isSafe ? 'approval_hint' : 'alert',
        content: isSafe
          ? `✅ **收到拍板定案信号**：当前草案累计 **${active.changeOps.length} 条变更**，Koine 校验通过（\`breaking = 0\`，\`additive = ${counts.additive ?? 0}\`）。请在右侧「审批门 & 生成」勾选目标语言并点击批准生成适配代码与 PR 描述。`
          : `⛔ **暂无法直接审批生成**：当前草案仍存在 **${breakingTotal} 项 Breaking 破坏性漂移**（或校验未通过），请先在讨论中确认向后兼容方案，或在右侧「审批门」显式勾选强制放行。`,
        meta: {
          engine: `intent-approval:${intentInfo.engine}`,
          intent: intentInfo.intent,
          readyToApprove: isSafe,
          proposalId: active.id,
        },
      })
      const snapshot = this.store.getSessionSnapshot(sessionId)
      this.broadcast(sessionId, 'message', hintMsg)
      this.broadcast(sessionId, 'snapshot', snapshot)
      return snapshot
    }

    // 2. 通道 D/E（模糊需求 / 契约变更）：进入主推理引擎提取本体与 ChangeOps + Koine 门禁（附本场专业术语释义与当前演示页上下文）
    const glossaryHint = formatGlossaryForPrompt(glossary, norm.matchedTerms)
    const deck = this.store.getDeck(sessionId)
    const annotations = this.store.listAnnotations(sessionId)
    const deckContext = buildDeckPromptContext({ deck, annotations, messageText: text })
    const analysis = await analyzeDiscussion({
      message: userMsg,
      recentMessages,
      baselineContract: session.baselineContract,
      currentOps: active?.changeOps ?? [],
      llmConfig: this.config.llm,
      glossaryHint,
      deckContext,
    })

    if (analysis.skipped) {
      const snapshot = this.store.getSessionSnapshot(sessionId)
      this.broadcast(sessionId, 'snapshot', snapshot)
      return snapshot
    }

    // 先完成 MCP 调用，避免工具故障时留下半次更新的本体和提案。
    const nextOps = mergeChangeOps(active?.changeOps ?? [], analysis.changeOps, analysis.dropTargets ?? [])
    const { contract: proposedContract, appliedCount } = applyChangeOps(session.baselineContract, nextOps)
    const { validation, drift } = await this.#inspectContract(session, proposedContract)
    if (appliedCount !== nextOps.length) {
      validation.errors.push(`有 ${nextOps.length - appliedCount} 条变更未能应用，请核对目标模型、字段和接口。`)
    } else if (nextOps.length && isDeepStrictEqual(proposedContract, applyChangeOps(session.baselineContract).contract)) {
      validation.errors.push('变更未产生实际契约差异。')
    }
    validation.ok = validation.ok && validation.errors.length === 0
    const hasBreaking = hasBreakingChanges(drift)
    const proposal = active ?? this.store.getOrCreateActiveProposal(sessionId)
    const hasNewChanges = analysis.changeOps.length > 0 || (analysis.dropTargets?.length ?? 0) > 0
    if (hasNewChanges && validation.ok) {
      this.store.resolveOpenQuestions(sessionId, analysis.changeOps, analysis.dropTargets)
    }

    // 写入带有讨论原话溯源的本体条目
    for (const item of analysis.ontologyItems) {
      this.store.supersedeOntologyByTitle(sessionId, item.title)
      this.store.addOntologyItem(sessionId, {
        category: item.category ?? 'entity',
        title: item.title,
        detail: item.detail ?? '',
        action: { proposalId: proposal.id, ...(item.requiresAddition === true ? { requiresAddition: true } : {}) },
        provenanceMessageId: userMsg.id,
        provenanceSpeaker: speaker,
        provenanceQuote: text,
      })
    }

    const allOntology = this.store.listOntologyItems(sessionId)
    validation.hasOpenQuestions = analysis.openQuestions.length > 0
      || allOntology.some(i => i.category === 'question' && i.status === 'active')
      || (!hasNewChanges && proposal.validation.hasOpenQuestions === true)
    let nextStatus = 'draft'
    if (validation.hasOpenQuestions || !validation.ok || hasBreaking) {
      nextStatus = 'needs_clarification'
    } else if (nextOps.length > 0) {
      nextStatus = 'pending_approval'
    }

    const updatedProposal = this.store.updateProposal(proposal.id, {
      status: nextStatus,
      summary: analysis.summary || proposal.summary,
      changeOps: nextOps,
      proposedContract,
      validation,
      drift,
      adaptationPlanMd: buildAdaptationPlan({
        session,
        proposal,
        drift,
        ontologyItems: allOntology,
        changeOps: nextOps,
        generatedOutputs: proposal.generatedOutputs,
      }),
    })
    this.store.updateSessionContract(sessionId, proposedContract)

    // 5. 生成高价值的 Agent 实时反馈（红牌预警 / 主动反问澄清 / 就绪待批）
    let agentKind = 'chat'
    let agentContent = analysis.agentReply
    if (!validation.ok) {
      agentKind = 'alert'
      agentContent = `⚠️ **Koine 契约校验未通过**\n${validation.errors.map(e => `- ${e}`).join('\n')}`
    } else if (hasBreaking) {
      agentKind = 'alert'
      agentContent = [
        `🚨 **红牌预警（Koine 检测到 Breaking 破坏性漂移）**`,
        `${analysis.agentReply}`,
        '',
        'Koine `bridge_check` 实时门禁阻断详情：',
        ...drift.details.map(d => `- ${d}`),
        '',
        '💡 **FDE 兼容建议**：建议保留现有字段/类型不变，通过新增可选字段（`required: false`）或新接口完成业务诉求，待消除 breaking 后即可进入审批生成阶段。',
      ].join('\n')
    } else if (validation.hasOpenQuestions) {
      agentKind = 'question'
    } else if (nextStatus === 'pending_approval') {
      agentContent = `${analysis.agentReply}\n\n✅ Koine 校验通过（breaking=0，additive=${drift.counts.additive}），适配方案已准备就绪，请在右侧「人工审批门」确认生成目标后执行适配改造。`
    }

    const agentMsg = this.store.addMessage(sessionId, {
      speaker: 'Koine-FDE 智能体',
      role: 'agent',
      kind: agentKind,
      content: agentContent,
      meta: {
        engine: analysis.engine,
        driftCounts: drift.counts,
        removed: drift.removed,
        tripped: hasBreaking,
        recommendedTargets: analysis.recommendedTargets,
        ...(analysis.suggestedProposal
          ? {
              suggestedProposal: {
                ...analysis.suggestedProposal,
                sourceMessageId: userMsg.id,
                sourceSpeaker: speaker,
                sourceQuote: text,
              },
            }
          : {}),
      },
    })

    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'message', agentMsg)
    this.broadcast(sessionId, 'proposal', updatedProposal)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return snapshot
  }

  /**
   * 批量导入多行会议转写文本（支持 `发言人: 内容` 格式），逐条流式分析。
   */
  async ingestTranscript(sessionId, { text }) {
    const lines = String(text ?? '')
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean)
    if (lines.length === 0) throw new Error('转写内容为空')

    let snapshot
    for (const line of lines) {
      const match = /^([^:：]{1,24})[:：]\s*(.+)$/.exec(line)
      const speaker = match ? match[1].trim() : '参会成员'
      const body = match ? match[2].trim() : line
      const role = /(?:架构|后端|研发|开发|engineer|dev)/i.test(speaker)
        ? 'engineer'
        : /(?:fde)/i.test(speaker) ? 'fde' : 'business'
      snapshot = await this.postMessage(sessionId, { speaker, role, content: body, kind: 'transcript' })
    }
    return snapshot
  }

  /** 重命名时同步刷新待审方案，已经交付的文件和历史审批记录保持原样。 */
  #renameSpeakerHistory(sessionId, options) {
    const changed = this.store.renameSpeakerHistory(sessionId, options)
    if (changed.updatedOntology) {
      const proposal = this.store.getOpenProposal(sessionId)
      if (proposal) {
        this.store.updateProposal(proposal.id, {
          adaptationPlanMd: buildAdaptationPlan({
            session: this.store.getSession(sessionId),
            proposal, drift: proposal.drift, changeOps: proposal.changeOps,
            ontologyItems: this.store.listOntologyItems(sessionId),
          }),
        })
      }
    }
    return changed
  }

  /**
   * 开场人物介绍与主持人点名自动认人：
   * 1) 发言人主动自我介绍（“大家好我是王强，负责订单业务”）→ 立即绑定该声纹槽位并同步本地 CAM++ 与历史记录；
   * 2) 主持人点名（“先请财务的赵总介绍一下”）→ 20 秒内下一位未实名新声纹开口时自动认领身份。
   */
  async #autoIdentifyFromUtterance(
    sessionId,
    { speakerKey, currentSpeaker, currentRole, text, voiceprintBase64, voiceprintMime },
  ) {
    let resolvedSpeaker = currentSpeaker
    let resolvedRole = currentRole
    let autoEnrolled = null
    let skipAnalysis = false

    const isAnon = isAnonymousSpeakerName(currentSpeaker)
    const intro = extractSelfIntroduction(text)

    if (intro && (isAnon || !currentSpeaker.includes(intro.name))) {
      const oldNames = [currentSpeaker, speakerKey]
      const updated = this.store.upsertSpeaker(sessionId, {
        speakerKey,
        displayName: intro.displayName,
        role: intro.role,
        ...(voiceprintBase64 ? { voiceprintBase64, voiceprintMime } : {}),
      })
      const hist = this.#renameSpeakerHistory(sessionId, {
        speakerKey,
        oldDisplayNames: oldNames,
        newDisplayName: updated.displayName,
        newRole: updated.role,
      })
      if (this.config.asr?.enabled !== false) {
        const renamed = await renameVoiceprintRemote({
          asrConfig: this.config.asr,
          sessionId,
          speakerKey,
          displayName: updated.displayName,
          source: 'auto_intro',
        })
        if (!renamed.synced && voiceprintBase64) {
          await enrollVoiceprintRemote({
            asrConfig: this.config.asr,
            sessionId,
            speakerKey,
            displayName: updated.displayName,
            role: updated.role,
            voiceprintBase64,
            voiceprintMime,
          })
        }
      }
      resolvedSpeaker = updated.displayName
      resolvedRole = updated.role
      skipAnalysis = intro.isPureIntro
      autoEnrolled = {
        method: 'self_intro',
        speakerKey,
        previousName: currentSpeaker,
        displayName: updated.displayName,
        role: updated.role,
        retroactiveMessages: hist.updatedMessages,
      }
      this.pendingNominations.delete(sessionId)
      const notice = this.store.addMessage(sessionId, {
        speaker: '发言人识别',
        role: 'system',
        kind: 'intro_enrolled',
        content: `根据自我介绍，已将发言人标记为 **${updated.displayName}**${hist.updatedMessages > 0 ? `，已更新此前 ${hist.updatedMessages} 条发言` : ''}。`,
        meta: autoEnrolled,
      })
      this.broadcast(sessionId, 'message', notice)
    } else if (isAnon) {
      // 未做显式自我介绍时，检查是否命中 90 秒内（或下 2 条人类发言内）主持人点名槽位
      const pending = this.pendingNominations.get(sessionId)
      if (pending && pending.nominatedByKey !== speakerKey) {
        const stillValid = Date.now() <= pending.expiresAt || (pending.remainingTurns ?? 0) > 0
        if (stillValid) {
          this.pendingNominations.delete(sessionId)
          const oldNames = [currentSpeaker, speakerKey]
          const updated = this.store.upsertSpeaker(sessionId, {
            speakerKey,
            displayName: pending.displayName,
            role: pending.role,
            ...(voiceprintBase64 ? { voiceprintBase64, voiceprintMime } : {}),
          })
          const hist = this.#renameSpeakerHistory(sessionId, {
            speakerKey,
            oldDisplayNames: oldNames,
            newDisplayName: updated.displayName,
            newRole: updated.role,
          })
          if (this.config.asr?.enabled !== false) {
            const renamed = await renameVoiceprintRemote({
              asrConfig: this.config.asr,
              sessionId,
              speakerKey,
              displayName: updated.displayName,
              source: 'auto_nomination',
            })
            if (!renamed.synced && voiceprintBase64) {
              await enrollVoiceprintRemote({
                asrConfig: this.config.asr,
                sessionId,
                speakerKey,
                displayName: updated.displayName,
                role: updated.role,
                voiceprintBase64,
                voiceprintMime,
              })
            }
          }
          resolvedSpeaker = updated.displayName
          resolvedRole = updated.role
          autoEnrolled = {
            method: 'nomination',
            speakerKey,
            previousName: currentSpeaker,
            displayName: updated.displayName,
            role: updated.role,
            retroactiveMessages: hist.updatedMessages,
          }
          const notice = this.store.addMessage(sessionId, {
            speaker: '发言人识别',
            role: 'system',
            kind: 'intro_enrolled',
            content: `根据主持人点名，已将发言人标记为 **${updated.displayName}**。点击发言人姓名可以修正。`,
            meta: autoEnrolled,
          })
          this.broadcast(sessionId, 'message', notice)
        } else {
          this.pendingNominations.delete(sessionId)
        }
      }
    } else {
      // 若已被实名参会人插话，递减待认领轮次配额，不立即丢弃，避免插话导致下一位新人点名失效
      const pending = this.pendingNominations.get(sessionId)
      if (pending && pending.nominatedByKey !== speakerKey) {
        pending.remainingTurns = Math.max(0, (pending.remainingTurns ?? 1) - 1)
        if (pending.remainingTurns <= 0 && Date.now() > pending.expiresAt) {
          this.pendingNominations.delete(sessionId)
        }
      }
    }

    // 检查当前发言是否点名邀请了下一位参会人（供下一位陌生声纹自动认领，90 秒或 2 轮发言内有效）
    const nom = extractNomination(text)
    if (nom && !resolvedSpeaker.includes(nom.name)) {
      this.pendingNominations.set(sessionId, {
        ...nom,
        nominatedByKey: speakerKey,
        expiresAt: Date.now() + 90_000,
        remainingTurns: 2,
      })
    }

    return { speaker: resolvedSpeaker, role: resolvedRole, autoEnrolled, skipAnalysis }
  }

  /**
   * 实时会议音频摄入：调用 ASR 语音识别与说话人分离，将识别出的多说话人发言送入讨论流。
   * 支持关联完整录音 ID 与时间偏移，并在开场人物介绍时自动完成声纹录入与锁定。
   */
  ingestAudio(sessionId, payload) {
    return this.#queueSpeech(sessionId,
      () => this.#transcribeAudio(sessionId, payload),
      batch => this.#commitAudio(sessionId, batch))
  }

  async #transcribeAudio(
    sessionId,
    { audioBuffer, filename, mimeType, speakerHint, recordingId, recordingOffsetMs = 0, saveRecording = false } = {},
  ) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)

    let effectiveRecordingId = typeof recordingId === 'string' && recordingId.trim().length > 0
      ? recordingId.trim()
      : undefined
    const baseOffsetMs = Number.isFinite(Number(recordingOffsetMs)) && Number(recordingOffsetMs) >= 0
      ? Math.round(Number(recordingOffsetMs))
      : 0

    if (effectiveRecordingId && this.store.getRecording(effectiveRecordingId)?.sessionId !== sessionId) {
      throw new Error('未找到本场会议的录音')
    }
    // 整段上传已经包含完整音频。即便后续识别或分析失败，也要完成用户选择的归档。
    const archiveUpload = !effectiveRecordingId && saveRecording && Buffer.isBuffer(audioBuffer) && audioBuffer.length > 0
    if (archiveUpload) {
      const started = this.startRecording(sessionId, { mimeType, filename })
      effectiveRecordingId = started.recording.id
      this.appendRecordingChunk(sessionId, effectiveRecordingId, audioBuffer)
    }

    const knownSpeakers = this.store.listSpeakers(sessionId, { includeVoiceprint: true })
    let result
    try {
      result = await transcribeAudio({
        sessionId, audioBuffer, filename, mimeType,
        asrConfig: this.config.asr, speakerHint, knownSpeakers,
      })
    } finally {
      if (archiveUpload && this.store.getRecording(effectiveRecordingId)) {
        const maxEndSec = (result?.utterances ?? []).reduce((end, item) =>
          Number.isFinite(item.end) ? Math.max(end, item.end) : end, 0)
        this.finishRecording(sessionId, effectiveRecordingId, { durationMs: Math.round(maxEndSec * 1000) })
      }
    }

    // 若该段切片中仅有一位说话人，可直接把该段原始音频作为自我介绍声纹样本保存
    const singleSpeakerSliceB64 = result.utterances.length === 1 && Buffer.isBuffer(audioBuffer) && audioBuffer.length > 0 && audioBuffer.length <= 2 * 1024 * 1024
      ? audioBuffer.toString('base64')
      : ''
    return {
      ...result, baseOffsetMs, effectiveRecordingId, singleSpeakerSliceB64, mimeType,
      utterances: result.utterances.filter(item => item.text.length >= 2),
    }
  }

  async #commitAudio(sessionId, result) {
    const { effectiveRecordingId, baseOffsetMs, singleSpeakerSliceB64, mimeType } = result
    if (effectiveRecordingId && this.store.getRecording(effectiveRecordingId)?.sessionId !== sessionId) {
      throw new Error('未找到本场会议的录音')
    }
    const resolvedUtterances = []
    let snapshot = this.store.getSessionSnapshot(sessionId)
    for (const item of result.utterances) {
      const text = item.text
      const mapped = this.store.resolveSpeaker(sessionId, item.speakerKey)
      const identified = await this.#autoIdentifyFromUtterance(sessionId, {
        speakerKey: mapped.speakerKey,
        currentSpeaker: mapped.speaker,
        currentRole: mapped.role,
        text,
        voiceprintBase64: singleSpeakerSliceB64,
        voiceprintMime: mimeType || 'audio/webm',
      })
      const startSec = Number.isFinite(Number(item.start)) ? Math.max(0, Number(item.start)) : 0
      const endSec = Number.isFinite(Number(item.end)) ? Math.max(startSec, Number(item.end)) : startSec

      const audioOffsetMs = effectiveRecordingId ? Math.round(baseOffsetMs + startSec * 1000) : undefined
      const audioEndMs = effectiveRecordingId ? Math.round(baseOffsetMs + endSec * 1000) : undefined
      const entry = {
        speakerKey: mapped.speakerKey,
        speaker: identified.speaker,
        role: identified.role,
        text,
        start: item.start,
        end: item.end,
        ...(identified.autoEnrolled ? { autoEnrolled: identified.autoEnrolled } : {}),
        ...(effectiveRecordingId ? { recordingId: effectiveRecordingId, audioOffsetMs, audioEndMs } : {}),
      }
      resolvedUtterances.push(entry)
      this.broadcast(sessionId, 'transcript_live', { ...entry, captionId: item.captionId })
      snapshot = await this.#postMessage(sessionId, {
        speaker: identified.speaker,
        role: identified.role,
        content: text,
        kind: 'transcript',
        skipAnalysis: identified.skipAnalysis,
        meta: {
          speakerKey: mapped.speakerKey,
          ...(identified.autoEnrolled ? { autoEnrolled: identified.autoEnrolled } : {}),
          ...(effectiveRecordingId ? { recordingId: effectiveRecordingId, audioOffsetMs, audioEndMs } : {}),
        },
      })
    }

    return {
      provider: result.provider,
      model: result.model,
      recordingId: effectiveRecordingId,
      utterances: resolvedUtterances,
      snapshot,
    }
  }

  /** 新增或修改会话说话人映射（支持原地改名自动同步本地 CAM++ 声纹库与回溯修正本场历史消息）。 */
  upsertSpeaker(sessionId, payload) {
    const saved = this.#inSession(sessionId, () => this.#upsertSpeaker(sessionId, payload))
    this.#trackQueue(this.#speechQueues, sessionId, saved)
    return saved
  }

  async #upsertSpeaker(sessionId, payload) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    const existingList = this.store.listSpeakers(sessionId)
    const oldEntry = existingList.find(s => s.speakerKey === payload?.speakerKey)
    const speaker = this.store.upsertSpeaker(sessionId, payload)

    const oldNames = [oldEntry?.displayName, payload?.previousDisplayName, speaker.speakerKey].filter(Boolean)
    const historyUpdated = payload?.retroactive === false
      ? { updatedMessages: 0, updatedOntology: 0 }
      : this.#renameSpeakerHistory(sessionId, {
          speakerKey: speaker.speakerKey,
          oldDisplayNames: oldNames,
          newDisplayName: speaker.displayName,
          newRole: speaker.role,
        })

    let remoteEnroll = { synced: false }
    if (this.config.asr?.enabled !== false) {
      if (payload?.voiceprintBase64) {
        remoteEnroll = await enrollVoiceprintRemote({
          asrConfig: this.config.asr,
          sessionId,
          speakerKey: speaker.speakerKey,
          displayName: speaker.displayName,
          role: speaker.role,
          voiceprintBase64: payload.voiceprintBase64,
          voiceprintMime: payload.voiceprintMime,
        })
      } else {
        remoteEnroll = await renameVoiceprintRemote({
          asrConfig: this.config.asr,
          sessionId,
          speakerKey: speaker.speakerKey,
          displayName: speaker.displayName,
          source: 'manual',
        })
      }
    }
    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return { speaker, historyUpdated, remoteEnroll, snapshot }
  }

  /** 推进内置演示剧本的下一条发言，便于现场零门槛体验。 */
  async runNextDemoStep(sessionId) {
    const cursor = this.demoCursor.get(sessionId) ?? 0
    if (cursor >= DEMO_SCRIPT.length) {
      return { done: true, step: cursor, total: DEMO_SCRIPT.length, snapshot: this.store.getSessionSnapshot(sessionId) }
    }
    const step = DEMO_SCRIPT[cursor]
    this.demoCursor.set(sessionId, cursor + 1)
    const snapshot = await this.postMessage(sessionId, step)
    return { done: cursor + 1 >= DEMO_SCRIPT.length, step: cursor + 1, total: DEMO_SCRIPT.length, snapshot }
  }

  /** 讨论及最终审批都以数据库中的基线和候选契约为准。 */
  async #inspectContract(session, contract) {
    const workspace = this.sessionWorkspace(session.id)
    const baselinePath = join(workspace, 'baseline-contract.json')
    const proposedPath = join(workspace, 'proposed-contract.json')
    writeFileSync(baselinePath, `${JSON.stringify(session.baselineContract, null, 2)}\n`, 'utf8')
    writeFileSync(proposedPath, `${JSON.stringify(contract, null, 2)}\n`, 'utf8')
    const valRes = await this.mcp.validate({ contract: proposedPath })
    const validation = {
      ok: !valRes.isError && valRes.structuredContent?.ok === true,
      errors: [...(valRes.structuredContent?.errors ?? [])],
      text: valRes.text,
    }
    if (!validation.ok) {
      if (!validation.errors.length) validation.errors.push(valRes.text || 'Koine 校验未通过')
      return { validation, drift: {}, proposedPath }
    }
    const check = await this.mcp.check({ contractA: baselinePath, contractB: proposedPath, failOn: 'breaking' })
    const drift = { ...check.structuredContent, text: check.text }
    // bridge_check 正常拦截 breaking 时也会返回 isError。
    if (typeof drift.tripped !== 'boolean' || !Number.isInteger(drift.counts?.breaking)
        || !Number.isInteger(drift.removed?.routes) || !Number.isInteger(drift.removed?.models)
        || (check.isError && !drift.tripped)) {
      throw new Error(`Koine 漂移检查失败: ${check.text || '未收到完整检查结果'}`)
    }
    drift.details ??= []
    return { validation, drift, proposedPath }
  }

  #reviewProposal(sessionId, proposalId, expectedUpdatedAt) {
    const proposal = this.store.getOpenProposal(sessionId)
    if (!proposal || proposal.id !== proposalId) throw new Error('提案已结束或不属于当前会议')
    if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== proposal.updatedAt) {
      throw new Error('提案已更新，请重新确认最新变更')
    }
    return proposal
  }

  /** 结束会议并进入「FDE 会后签发台」：锁定会中草案并默认自动完成会后复盘与遗漏约束审计。 */
  concludeMeeting(sessionId, options = {}) {
    return this.#inSession(sessionId, () => this.#concludeMeeting(sessionId, options))
  }

  async #concludeMeeting(sessionId, { autoReview = true, pushWebhook = false, baseUrl = '' } = {}) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    this.store.updateSessionStatus(sessionId, 'concluded')

    let reviewResult = null
    if (autoReview !== false) {
      reviewResult = await this.generateReview(sessionId, { pushWebhook, baseUrl })
    }

    const activeProp = this.store.getOpenProposal(sessionId)
    const opsCount = activeProp?.changeOps?.length ?? 0
    const missedCount = reviewResult?.review?.missedRequirements?.length
      ?? this.store.getLatestReview(sessionId)?.missedRequirements?.length
      ?? 0

    const concludeMsg = this.store.addMessage(sessionId, {
      speaker: 'Koine-FDE 智能体',
      role: 'agent',
      kind: 'approval_hint',
      content: [
        '🏁 **会议已结束，已进入 FDE 会后签发台**',
        opsCount > 0
          ? `- 本场待签发契约改动：**${opsCount} 项**（可在右侧「签发」页安静核对后再拍板生成代码）`
          : '- 当前尚无待生成代码的契约改动，可对照复盘纪要与标星原话补录需求。',
        missedCount > 0
          ? `- 🔍 会后遗漏审计发现 **${missedCount} 条**可能漏记的口头约束，建议签发前顺手确认或一键补录。`
          : '- ✅ 会后遗漏审计已完成，未发现漏记的口头约束。',
      ].join('\n'),
      meta: { phase: 'concluded', opsCount, missedCount },
    })

    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'message', concludeMsg)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return {
      ok: true,
      session: snapshot.session,
      review: reviewResult?.review ?? snapshot.latestReview ?? null,
      webhookResult: reviewResult?.webhookResult ?? null,
      snapshot,
    }
  }

  /** 重新回到会中状态，继续听会或补充讨论（不丢失已有草案与复盘记录）。 */
  reopenMeeting(sessionId) {
    return this.#inSession(sessionId, () => {
      const session = this.store.getSession(sessionId)
      if (!session) throw new Error(`会话不存在: ${sessionId}`)
      this.store.updateSessionStatus(sessionId, 'active')
      const msg = this.store.addMessage(sessionId, {
        speaker: 'Koine-FDE 智能体',
        role: 'system',
        kind: 'chat',
        content: '↩ 已切换回「会议进行中」模式，可继续听会讨论并补充草案；散会后再进入 FDE 签发台拍板出代码。',
        meta: { phase: 'active' },
      })
      const snapshot = this.store.getSessionSnapshot(sessionId)
      this.broadcast(sessionId, 'message', msg)
      this.broadcast(sessionId, 'snapshot', snapshot)
      return { ok: true, session: snapshot.session, snapshot }
    })
  }

  /** 人工审批门：批准提案并调用 Koine MCP 生成多语言适配代码 + 改造清单。 */
  approveAndAdapt(sessionId, proposalId, options = {}) {
    return this.#inSession(sessionId, () => this.#approveAndAdapt(sessionId, proposalId, options))
  }

  async #approveAndAdapt(sessionId, proposalId, {
    approvedBy = 'FDE 负责人', targets = ['typescript-client', 'go-client', 'python-server'],
    outDir, force = false, expectedUpdatedAt,
    enforcePostMeeting = false, allowInMeeting = false, signoffNote = '',
  }) {
    const proposal = this.#reviewProposal(sessionId, proposalId, expectedUpdatedAt)
    const session = this.store.getSession(sessionId)
    if (enforcePostMeeting === true && session?.status !== 'concluded' && allowInMeeting !== true) {
      throw Object.assign(
        new Error('当前仍在会议进行中：改造现有代码需先点「结束会议」进入 FDE 会后签发台复核确认后再拍板（沙箱演示可显式勾选允许会中直接生成）。'),
        { statusCode: 409 },
      )
    }
    if (!proposal.changeOps.length || !proposal.validation.ok) {
      throw new Error('没有可批准的变更，请先完成澄清并通过契约校验')
    }
    const nonBlockingOpenQuestionsOnly = proposal.validation.hasOpenQuestions === true
      && !hasBreakingChanges(proposal.drift)
      && proposal.changeOps.length > 0
      && proposal.validation.ok === true
    if (proposal.status !== 'pending_approval' && !hasBreakingChanges(proposal.drift) && !nonBlockingOpenQuestionsOnly) {
      throw new Error('没有可批准的变更，请先完成澄清并通过契约校验')
    }
    if (nonBlockingOpenQuestionsOnly) {
      this.store.resolveAllOpenQuestions(sessionId)
    }
    if (!Array.isArray(targets) || targets.length === 0 || targets.some(t => !AVAILABLE_TARGETS.some(a => a.id === t))) {
      throw new Error('请至少选择一个有效的 Koine 生成目标')
    }
    if (typeof approvedBy !== 'string' || !approvedBy.trim()) throw new Error('审批人不能为空')
    const selectedTargets = [...new Set(targets)]
    const { validation, drift, proposedPath } = await this.#inspectContract(session, proposal.proposedContract)
    if (!validation.ok) throw new Error(`契约校验未通过，禁止生成代码: ${validation.errors.join('; ')}`)
    if ((hasBreakingChanges(drift) || hasBreakingChanges(proposal.drift)) && force !== true) {
      throw new Error('当前草案仍包含 breaking 破坏性变更，请先兼容收敛或显式勾选强制放行')
    }
    const baseOutDir = outDir && String(outDir).trim().length > 0
      ? resolve(String(outDir).trim())
      : join(this.sessionWorkspace(sessionId), 'generated')
    mkdirSync(baseOutDir, { recursive: true })

    // 2. 依次调用 Koine MCP bridge_generate 生成全部目标语言产物
    const generatedOutputs = []
    for (const target of selectedTargets) {
      const targetOut = join(baseOutDir, target)
      const genRes = await this.mcp.generate({
        contract: proposedPath,
        target,
        outDir: targetOut,
        serviceName: session.baselineContract?.name ?? 'service',
        overwrite: true,
      })
      if (genRes.isError || !genRes.structuredContent?.files?.length || !genRes.structuredContent.manifestPath) {
        throw new Error(`Koine 生成 ${target} 失败: ${genRes.text || '缺少产物或清单'}`)
      }
      generatedOutputs.push({
        target,
        outDir: targetOut,
        files: genRes.structuredContent?.files ?? [],
        manifestPath: genRes.structuredContent?.manifestPath ?? '',
        notes: genRes.structuredContent?.notes ?? [],
      })
    }

    // 3. 写出带有决策溯源的原系统改造指南及交互式项目架构流程图（Archify 原生能力）
    const allOntology = this.store.listOntologyItems(sessionId)
    const adaptationPlanMd = buildAdaptationPlan({
      session,
      proposal: { ...proposal, approvedBy },
      drift,
      ontologyItems: allOntology,
      changeOps: proposal.changeOps,
      generatedOutputs,
    })
    const planFile = join(baseOutDir, 'ADAPTATION-PLAN.md')
    writeFileSync(planFile, adaptationPlanMd, 'utf8')

    const diagramBundle = {
      session,
      proposal: { ...proposal, approvedBy, generatedOutputs, drift, status: 'applied' },
      ontologyItems: allOntology,
      messages: this.store.listMessages(sessionId),
    }
    const archHtmlFile = join(baseOutDir, 'ARCHITECTURE-FLOW.html')
    const archMmdFile = join(baseOutDir, 'ARCHITECTURE-FLOW.mmd')
    const archMmdText = renderDiagramMermaid(buildProjectDiagramModel({ ...diagramBundle, view: 'architecture' }))
    writeFileSync(archHtmlFile, renderStandaloneArchifyHtml(diagramBundle, { defaultView: 'architecture' }), 'utf8')
    writeFileSync(archMmdFile, archMmdText, 'utf8')

    const prFile = join(baseOutDir, 'PR-DESCRIPTION.md')
    const deckForPr = this.store.getDeck(sessionId)
    const annsForPr = this.store.listAnnotations(sessionId)
    const recsForPr = this.store.listRecordings(sessionId)
    const deckAuditForPr = buildDeckScopeAudit({
      deck: deckForPr,
      messages: diagramBundle.messages,
      ontologyItems: allOntology,
      changeOps: proposal.changeOps,
      annotations: annsForPr,
    })
    const approvalEvidenceForPr = buildApprovalEvidence({
      changeOps: proposal.changeOps,
      messages: diagramBundle.messages,
      ontologyItems: allOntology,
      deck: deckForPr,
      annotations: annsForPr,
      recordings: recsForPr,
    })
    writeFileSync(
      prFile,
      buildPrDescriptionMd({
        session,
        proposal: diagramBundle.proposal,
        ontologyItems: allOntology,
        mermaid: archMmdText,
        deckAudit: deckAuditForPr,
        annotations: annsForPr,
        approvalEvidence: approvalEvidenceForPr,
      }),
      'utf8',
    )

    const updated = this.store.updateProposal(proposalId, {
      status: 'applied',
      drift,
      validation,
      approvedBy,
      adaptationPlanMd,
      generatedOutputs,
    })

    const isPostMeetingSignoff = session.status === 'concluded'
    const cleanNote = String(signoffNote ?? '').trim()
    const adaptMsg = this.store.addMessage(sessionId, {
      speaker: 'Koine-FDE 智能体',
      role: 'agent',
      kind: 'adaptation',
      content: [
        isPostMeetingSignoff
          ? `🚀 **已完成 FDE 会后签发并生成全套适配代码、架构图与 PR 描述**（签发人：${approvedBy}）`
          : `🚀 **已完成审批并生成全套适配代码、架构图与 PR 描述**（${allowInMeeting ? '会中沙箱模式 · ' : ''}审批人：${approvedBy}）`,
        ...(cleanNote ? [`- FDE 签发备注：${cleanNote}`] : []),
        `- 输出根目录：\`${baseOutDir}\``,
        `- 改造清单：\`${planFile}\``,
        `- 交互式架构流程图：\`${archHtmlFile}\`（附 Mermaid：\`${archMmdFile}\`）`,
        `- Git PR 描述模板：\`${prFile}\``,
        ...generatedOutputs.map(o => `- \`${o.target}\`：已写入 ${o.files.length} 个文件`),
      ].join('\n'),
      meta: { baseOutDir, planFile, archHtmlFile, archMmdFile, prFile, generatedOutputs, isPostMeetingSignoff, signoffNote: cleanNote },
    })

    // 若配置了审批完成自动 Webhook 通知，静默推送卡片至群聊
    const connCfg = loadConnectorsConfig(this.config.dataDir)
    if (connCfg.webhook.enabled && connCfg.webhook.autoNotifyOnApproval && connCfg.webhook.url) {
      this.notifyWebhook(sessionId, { event: 'approved' }).catch(() => { /* 不阻断审批主流程 */ })
    }

    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'message', adaptMsg)
    this.broadcast(sessionId, 'adaptation', updated)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return snapshot
  }

  /** 生成当前会话的交互式架构/流程图数据、矢量 SVG 与 Mermaid 源码（含节点关联会议内容）。 */
  getDiagram(sessionId, { view = 'architecture', theme = 'dark', animate = true } = {}) {
    const snapshot = this.store.getSessionSnapshot(sessionId)
    if (!snapshot) throw new Error(`会话不存在: ${sessionId}`)
    const safeView = DIAGRAM_VIEWS.some(v => v.id === view) ? view : 'architecture'
    const graph = buildProjectDiagramModel({
      session: snapshot.session,
      proposal: snapshot.activeProposal,
      ontologyItems: snapshot.ontologyItems,
      messages: snapshot.messages,
      view: safeView,
    })
    return {
      view: safeView,
      views: DIAGRAM_VIEWS,
      graph,
      svg: renderDiagramSvg(graph, { theme: theme === 'light' ? 'light' : 'dark', animate }),
      mermaid: renderDiagramMermaid(graph),
    }
  }

  /** 导出独立可交互 HTML、矢量 SVG 或 Mermaid 源码文件。 */
  exportDiagram(sessionId, { format = 'html', view = 'architecture', theme = 'dark' } = {}) {
    const snapshot = this.store.getSessionSnapshot(sessionId)
    if (!snapshot) throw new Error(`会话不存在: ${sessionId}`)
    const safeView = DIAGRAM_VIEWS.some(v => v.id === view) ? view : 'architecture'
    const safeTheme = theme === 'light' ? 'light' : 'dark'
    if (format === 'svg') {
      const graph = buildProjectDiagramModel({
        session: snapshot.session,
        proposal: snapshot.activeProposal,
        ontologyItems: snapshot.ontologyItems,
        messages: snapshot.messages,
        view: safeView,
      })
      return {
        contentType: 'image/svg+xml; charset=utf-8',
        filename: `${safeView}-flow.svg`,
        content: renderDiagramSvg(graph, { theme: safeTheme, animate: true }),
      }
    }
    if (format === 'mermaid' || format === 'mmd') {
      const graph = buildProjectDiagramModel({
        session: snapshot.session,
        proposal: snapshot.activeProposal,
        ontologyItems: snapshot.ontologyItems,
        messages: snapshot.messages,
        view: safeView,
      })
      return {
        contentType: 'text/plain; charset=utf-8',
        filename: `${safeView}-flow.mmd`,
        content: renderDiagramMermaid(graph),
      }
    }
    return {
      contentType: 'text/html; charset=utf-8',
      filename: 'ARCHITECTURE-FLOW.html',
      content: renderStandaloneArchifyHtml(
        {
          session: snapshot.session,
          proposal: snapshot.activeProposal,
          ontologyItems: snapshot.ontologyItems,
          messages: snapshot.messages,
        },
        { defaultView: safeView, theme: safeTheme },
      ),
    }
  }

  /** 获取本地 ASR Sidecar 根地址（用于系统级双轨无感收音控制）。 */
  #sidecarBaseUrl() {
    const raw = String(this.config.asr?.baseUrl ?? 'http://127.0.0.1:8001/v1').replace(/\/+$/, '')
    return raw.endsWith('/v1') ? raw.slice(0, -3) : raw
  }

  /** 探测本机 Windows WASAPI 扬声器环回与麦克风设备。 */
  async probeCaptureDevices() {
    if (!supportsSidecar(this.config.asr)) return { available: false, reason: '请先配置本地语音 Sidecar' }
    const base = this.#sidecarBaseUrl()
    try {
      const res = await fetch(`${base}/v1/capture/devices`, { signal: AbortSignal.timeout(4000) })
      if (!res.ok) return { available: false, reason: `Sidecar HTTP ${res.status}` }
      return await res.json()
    } catch (err) {
      return { available: false, reason: `未连接本地语音 Sidecar (${base}): ${err.message}` }
    }
  }

  /** 查询系统级双轨无感收音实时状态。 */
  async getCaptureStatus() {
    if (!this.#capture && !supportsSidecar(this.config.asr)) return { running: false }
    const base = this.#capture?.sidecar ?? this.#sidecarBaseUrl()
    try {
      const res = await fetch(`${base}/v1/capture/status`, { signal: AbortSignal.timeout(3000) })
      if (!res.ok) return { running: false }
      return await res.json()
    } catch {
      return { running: false }
    }
  }

  /** 启动系统级双轨无感收音（远端扬声器环回 + 本地麦克风，免共享标签页、通吃所有会议软件）。 */
  async startSystemCapture(
    sessionId,
    { baseUrl, localSpeakerName = '本地参会人', captureSystem = true, captureMic = true, saveRecording = true } = {},
  ) {
    if (!supportsSidecar(this.config.asr)) throw new Error('请先配置本地语音 Sidecar')
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    const sidecar = this.#sidecarBaseUrl()

    let recordingId = ''
    let recordingChunkUrl = ''
    let recordingFinishUrl = ''
    if (saveRecording) {
      const started = this.startRecording(sessionId, {
        mimeType: 'audio/wav',
        filename: `system-dual-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.wav`,
      })
      recordingId = started.recording.id
      recordingChunkUrl = `${baseUrl}/api/sessions/${sessionId}/recordings/${recordingId}/chunk`
      recordingFinishUrl = `${baseUrl}/api/sessions/${sessionId}/recordings/${recordingId}/finish`
    }

    try {
      const res = await fetch(`${sidecar}/v1/capture/start`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          session_id: sessionId,
          callback_url: `${baseUrl}/api/sessions/${sessionId}/capture/utterance`,
          local_speaker_name: localSpeakerName,
          recording_id: recordingId,
          recording_chunk_url: recordingChunkUrl,
          recording_finish_url: recordingFinishUrl,
          capture_system: Boolean(captureSystem),
          capture_mic: Boolean(captureMic),
          language: this.config.asr?.language || 'zh',
        }),
        signal: AbortSignal.timeout(15000),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data.running !== true || data.session_id !== sessionId) {
        throw Object.assign(new Error(data.detail ?? data.error ?? `启动系统收音失败 (HTTP ${res.status})`),
          { statusCode: res.status === 409 ? 409 : 400 })
      }
      // 收音过程中即使保存了新的 ASR 地址，也要向原设备发送停止请求。
      this.#capture = { sessionId, sidecar }
      return { capture: data, recordingId, snapshot: this.store.getSessionSnapshot(sessionId) }
    } catch (error) {
      const rec = recordingId && this.store.getRecording(recordingId)
      if (rec && rec.sizeBytes === 0 && rec.status === 'recording') this.deleteRecording(sessionId, recordingId)
      throw error
    }
  }

  /** 停止系统级双轨无感收音并归档完整混音录音。 */
  async stopSystemCapture(sessionId) {
    if (!this.store.getSession(sessionId)) throw new Error('会话不存在')
    if (this.#capture && this.#capture.sessionId !== sessionId) {
      throw Object.assign(new Error('正在收音的会议与请求不匹配'), { statusCode: 409 })
    }
    if (!this.#capture && !supportsSidecar(this.config.asr)) throw new Error('未配置本地语音 Sidecar')
    const capture = this.#capture
    const sidecar = capture?.sidecar ?? this.#sidecarBaseUrl()
    const res = await fetch(`${sidecar}/v1/capture/stop?session_id=${encodeURIComponent(sessionId)}`, {
      method: 'POST', signal: AbortSignal.timeout(120000),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || data.running !== false) {
      throw Object.assign(new Error(data.detail ?? data.error ?? `停止系统收音失败 (HTTP ${res.status})`),
        { statusCode: res.status === 409 ? 409 : 400 })
    }
    if (capture === this.#capture) this.#capture = null
    if (data.last_error && data.recording_id && data.session_id === sessionId) {
      const rec = this.store.getRecording(data.recording_id)
      if (rec?.sessionId === sessionId && rec.status === 'recording') {
        this.finishRecording(sessionId, rec.id, { failed: true })
      }
    }
    return {
      capture: data,
      snapshot: this.store.getSessionSnapshot(sessionId),
    }
  }

  /** 获取当前会话的专业术语库与内置行业预设词包。 */
  getGlossary(sessionId) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    return {
      terms: this.store.listGlossaryTerms(sessionId),
      presets: listGlossaryPresets(),
    }
  }

  /** 新增、批量文本导入或一键载入行业预设术语表，即时生效于后续 ASR 纠偏、意图护栏与 LLM 推理。 */
  upsertGlossary(sessionId, payload = {}) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    const toSave = []

    if (typeof payload.presetId === 'string' && payload.presetId.trim()) {
      const preset = GLOSSARY_PRESETS[payload.presetId.trim()]
      if (!preset) throw new Error(`未知行业术语预设: ${payload.presetId}`)
      for (const item of preset.terms) {
        const clean = sanitizeGlossaryEntry({ ...item, source: 'preset' })
        if (clean) toSave.push(clean)
      }
    }

    if (typeof payload.text === 'string' && payload.text.trim()) {
      toSave.push(...parseGlossaryText(payload.text))
    }

    if (Array.isArray(payload.entries)) {
      for (const item of payload.entries) {
        const clean = sanitizeGlossaryEntry(item)
        if (clean) toSave.push(clean)
      }
    }

    if (typeof payload.term === 'string' && payload.term.trim()) {
      const clean = sanitizeGlossaryEntry(payload)
      if (clean) toSave.push(clean)
    }

    if (toSave.length === 0) {
      throw new Error('请提供至少一条有效术语、批量文本或行业预设')
    }

    const saved = this.store.upsertGlossaryTerms(sessionId, toSave)
    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return {
      ok: true,
      savedCount: saved.length,
      terms: snapshot.glossary,
      presets: listGlossaryPresets(),
      snapshot,
    }
  }

  /** 删除单条会话专业术语。 */
  deleteGlossaryTerm(sessionId, termId) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    const deleted = this.store.deleteGlossaryTerm(sessionId, termId)
    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return { ok: true, deleted, terms: snapshot.glossary, snapshot }
  }

  /** 实时试跑一段含谐音错字的专业口述，预览术语纠错与领域护栏命中效果。 */
  testGlossaryNormalization(sessionId, { text = '' } = {}) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    const glossary = this.store.listGlossaryTerms(sessionId)
    return normalizeTranscriptWithGlossary(String(text ?? ''), glossary)
  }

  /**
   * 会中一键快捷纠词：将“听错词 → 标准词”即时写入本场术语库，
   * 并默认回溯修正本场已有讨论流中的同类听错，同时完整保留原听写溯源。
   */
  quickFixTerm(sessionId, { wrongText, standardTerm, definition = '', retroactive = true } = {}) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    const wrong = String(wrongText ?? '').trim()
    const std = String(standardTerm ?? '').trim()
    if (wrong.length < 2 || std.length < 1) {
      throw new Error('请填写至少 2 个字的听错词以及对应的标准词')
    }
    if (wrong.toLowerCase() === std.toLowerCase()) {
      throw new Error('听错词与标准词相同，无需纠偏')
    }

    const saved = this.store.upsertGlossaryTerm(sessionId, {
      term: std,
      aliases: [wrong],
      definition: String(definition ?? '').trim(),
      category: 'domain',
      source: 'manual',
    })

    let updatedMessages = 0
    if (retroactive !== false) {
      const escaped = wrong.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const re = /^[A-Za-z0-9_.-]+$/.test(wrong)
        ? new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, 'gi')
        : new RegExp(escaped, 'gi')
      const msgs = this.store.listMessages(sessionId)
      for (const m of msgs) {
        if (!['business', 'engineer', 'fde'].includes(m.role)) continue
        if (!re.test(m.content)) continue
        re.lastIndex = 0
        const nextContent = m.content.replace(re, std)
        if (nextContent === m.content) continue
        const prevCorr = Array.isArray(m.meta?.glossaryCorrections) ? m.meta.glossaryCorrections : []
        const prevMatches = Array.isArray(m.meta?.glossaryMatches) ? m.meta.glossaryMatches : []
        this.store.updateMessage(sessionId, m.id, {
          content: nextContent,
          meta: {
            originalContent: m.meta?.originalContent || m.content,
            glossaryCorrections: [...prevCorr, { from: wrong, to: std, termId: saved.id, category: saved.category, quickFix: true }],
            glossaryMatches: [...new Set([...prevMatches, std])],
          },
        })
        updatedMessages++
      }
    }

    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return { ok: true, term: saved, updatedMessages, snapshot }
  }

  /**
   * 会中人工标星重点 / 取消标星：
   * 标星后高亮该条发言，并自动在右侧「需求」清单与会后「复盘」中沉淀一条带原声时间戳的重点记录。
   */
  toggleMessagePin(sessionId, messageId, { pinned, note = '' } = {}) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    const msg = this.store.getMessage(sessionId, messageId)
    if (!msg) throw new Error(`消息不存在: ${messageId}`)

    const nextPinned = typeof pinned === 'boolean' ? pinned : !Boolean(msg.meta?.pinned)
    const cleanNote = String(note ?? '').trim()
    const updatedMsg = this.store.updateMessage(sessionId, messageId, {
      meta: {
        pinned: nextPinned,
        pinnedAt: nextPinned ? new Date().toISOString() : undefined,
        ...(cleanNote ? { pinNote: cleanNote } : {}),
      },
    })

    if (nextPinned) {
      const existingOnt = this.store.listOntologyItems(sessionId).some(
        i => i.provenanceMessageId === messageId && i.status === 'active' && i.action?.pinnedHighlight === true,
      )
      if (!existingOnt) {
        const snippet = msg.content.length > 26 ? `${msg.content.slice(0, 26)}…` : msg.content
        const activeProp = this.store.getOpenProposal(sessionId)
        this.store.addOntologyItem(sessionId, {
          category: 'rule',
          title: `⭐ 重点：${cleanNote || snippet}`,
          detail: cleanNote ? `${cleanNote}（原话：${msg.content}）` : msg.content,
          action: { pinnedHighlight: true, ...(activeProp ? { proposalId: activeProp.id } : {}) },
          provenanceMessageId: msg.id,
          provenanceSpeaker: msg.speaker,
          provenanceQuote: msg.content,
        })
      }
    } else {
      this.store.supersedePinnedOntologyForMessage(sessionId, messageId)
    }

    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return { ok: true, pinned: nextPinned, message: updatedMsg, snapshot }
  }

  /**
   * FDE 一键采纳（或忽略）模糊业务需求生成的「建议方案卡」：
   * 将 FDE 勾选确认的候选 ChangeOps 正式合并进草案、触发 Koine MCP 校验与漂移检查，
   * 并以客户原始业务原话作为决策溯源沉淀进业务本体清单。
   */
  adoptSuggestion(sessionId, messageId, options = {}) {
    return this.#inSession(sessionId, () => this.#adoptSuggestion(sessionId, messageId, options))
  }

  async #adoptSuggestion(sessionId, messageId, { selectedIndices, ops, dismiss = false, adoptedBy = 'FDE（现场确认）' } = {}) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    const msg = this.store.getMessage(sessionId, messageId)
    if (!msg) throw new Error(`消息不存在: ${messageId}`)
    const suggestion = msg.meta?.suggestedProposal
    if (!suggestion || !Array.isArray(suggestion.proposedOps)) {
      throw new Error('该条消息不包含可采纳的建议方案')
    }

    if (dismiss === true) {
      this.store.updateMessage(sessionId, messageId, {
        meta: {
          suggestedProposal: { ...suggestion, dismissed: true, dismissedAt: new Date().toISOString() },
        },
      })
      const snapshot = this.store.getSessionSnapshot(sessionId)
      this.broadcast(sessionId, 'snapshot', snapshot)
      return { ok: true, dismissed: true, snapshot }
    }

    let rawChosen = []
    if (Array.isArray(ops) && ops.length > 0) {
      rawChosen = ops
    } else if (Array.isArray(selectedIndices) && selectedIndices.length > 0) {
      rawChosen = selectedIndices
        .map(idx => suggestion.proposedOps[Number(idx)])
        .filter(Boolean)
    } else {
      rawChosen = suggestion.proposedOps
    }

    // 剥离前端展示用的 description / rationale 辅助字段，仅保留严格符合 Koine 规范的 ChangeOp
    const cleanOps = rawChosen.map(op => {
      const { description, rationale, ...pure } = op
      return pure
    })
    if (cleanOps.length === 0) {
      throw new Error('请至少勾选一条建议改动后再采纳')
    }

    const active = this.store.getOpenProposal(sessionId)
    const nextOps = mergeChangeOps(active?.changeOps ?? [], cleanOps, [])
    const { contract: proposedContract, appliedCount } = applyChangeOps(session.baselineContract, nextOps)
    const { validation, drift } = await this.#inspectContract(session, proposedContract)
    if (appliedCount !== nextOps.length) {
      validation.errors.push(`有 ${nextOps.length - appliedCount} 条建议变更未能应用，请核对模型与字段定义。`)
    }
    validation.ok = validation.ok && validation.errors.length === 0
    const hasBreaking = hasBreakingChanges(drift)
    const proposal = active ?? this.store.getOrCreateActiveProposal(sessionId)

    if (validation.ok) {
      this.store.resolveOpenQuestions(sessionId, cleanOps, [])
      if (!hasBreaking) this.store.resolveAllOpenQuestions(sessionId)
    }

    const provMsgId = suggestion.sourceMessageId || msg.id
    const provSpeaker = suggestion.sourceSpeaker || adoptedBy
    const provQuote = suggestion.sourceQuote || suggestion.title

    for (const op of cleanOps) {
      const title = op.op === 'add_field' ? `${op.model}.${op.field?.name}`
        : op.op === 'add_operation' ? `${String(op.method || 'POST').toUpperCase()} ${op.path}`
          : op.op === 'add_param' ? `Header ${op.param?.name}`
            : (op.scheme?.name || op.name || op.op)
      const category = op.op === 'add_field' ? 'entity'
        : op.op === 'add_operation' ? 'operation' : 'rule'
      this.store.supersedeOntologyByTitle(sessionId, title)
      this.store.addOntologyItem(sessionId, {
        category,
        title,
        detail: `${describeProposedOp(op)}（由 FDE 采纳建议方案转正）`,
        action: { proposalId: proposal.id, adoptedFromSuggestion: suggestion.id },
        provenanceMessageId: provMsgId,
        provenanceSpeaker: provSpeaker,
        provenanceQuote: provQuote,
      })
    }

    const allOntology = this.store.listOntologyItems(sessionId)
    validation.hasOpenQuestions = allOntology.some(i => i.category === 'question' && i.status === 'active')
    const nextStatus = (!validation.ok || hasBreaking || validation.hasOpenQuestions)
      ? 'needs_clarification'
      : (nextOps.length > 0 ? 'pending_approval' : 'draft')

    const updatedProposal = this.store.updateProposal(proposal.id, {
      status: nextStatus,
      summary: suggestion.title || proposal.summary,
      changeOps: nextOps,
      proposedContract,
      validation,
      drift,
      adaptationPlanMd: buildAdaptationPlan({
        session,
        proposal,
        drift,
        ontologyItems: allOntology,
        changeOps: nextOps,
        generatedOutputs: proposal.generatedOutputs,
      }),
    })
    this.store.updateSessionContract(sessionId, proposedContract)

    // 更新建议卡状态为“已采纳”
    this.store.updateMessage(sessionId, messageId, {
      meta: {
        suggestedProposal: {
          ...suggestion,
          adopted: true,
          dismissed: false,
          adoptedAt: new Date().toISOString(),
          adoptedCount: cleanOps.length,
        },
      },
    })

    const confirmMsg = this.store.addMessage(sessionId, {
      speaker: 'Koine-FDE 智能体',
      role: 'agent',
      kind: hasBreaking || !validation.ok ? 'alert' : 'chat',
      content: hasBreaking || !validation.ok
        ? `⚠️ 已采纳 ${cleanOps.length} 项建议改动，但 Koine 检测到异常或兼容风险，请在右侧「兼容」页核查。`
        : `✅ **已采纳 ${cleanOps.length} 项建议改动并写入本场契约草案**：\n${cleanOps.map(op => `- ${describeProposedOp(op)}`).join('\n')}\n\nKoine 兼容门禁通过（\`breaking = 0\`，\`additive = ${drift.counts?.additive ?? 0}\`）。当前仅锁定草案不动真实代码，待散会后点击顶部「结束会议 · 进入签发」由 FDE 复核后再拍板出代码。`,
      meta: {
        engine: 'fde-suggestion-adopted',
        adoptedFromMessageId: messageId,
        driftCounts: drift.counts,
        tripped: hasBreaking,
      },
    })

    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'message', confirmMsg)
    this.broadcast(sessionId, 'proposal', updatedProposal)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return { ok: true, adoptedCount: cleanOps.length, proposal: updatedProposal, snapshot }
  }

  /** 停止某会话的本机演示文件热监听。 */
  #stopDeckWatcher(sessionId) {
    const existing = this.#deckWatchers.get(sessionId)
    if (!existing) return
    if (existing.timer) clearTimeout(existing.timer)
    try { existing.watcher?.close() } catch { /* ignore */ }
    this.#deckWatchers.delete(sessionId)
  }

  /** 启动本机演示文档热监听（PowerPoint 按 Ctrl+S 保存批注/墨迹或 Markdown 更新时自动同步进会议流）。 */
  #startDeckWatcher(sessionId, filePath) {
    this.#stopDeckWatcher(sessionId)
    if (!filePath || !existsSync(filePath)) return
    const entry = { watcher: null, timer: null, filePath }
    const triggerReload = () => {
      if (entry.timer) clearTimeout(entry.timer)
      entry.timer = setTimeout(() => {
        this.#reloadWatchedDeck(sessionId, filePath).catch(() => {})
      }, 450)
      entry.timer.unref?.()
    }
    try {
      entry.watcher = watch(filePath, () => triggerReload())
      entry.watcher.on?.('error', () => {})
      this.#deckWatchers.set(sessionId, entry)
    } catch {
      // 个别文件系统不支持 watch 时静默降级
    }
  }

  /** 重新解析已变更的本机演示文档，增量 Diff 新增批注/更新页并实时推入讨论流。 */
  async #reloadWatchedDeck(sessionId, filePath) {
    const prevDeck = this.store.getDeck(sessionId)
    if (!prevDeck || !existsSync(filePath)) return
    let parsed
    const ext = extname(filePath).toLowerCase()
    try {
      if (ext === '.pptx') {
        parsed = parsePptxBuffer(readFileSync(filePath), { filename: prevDeck.filename, title: prevDeck.title })
      } else {
        parsed = parseTextDeck(readFileSync(filePath, 'utf8'), { filename: prevDeck.filename, title: prevDeck.title })
      }
    } catch {
      return
    }
    const diff = diffDeckUpdates(prevDeck, parsed)
    if (!diff.hasChanges) return

    const updatedDeck = this.store.upsertDeck(sessionId, {
      ...parsed,
      sourcePath: filePath,
      activeSlide: prevDeck.activeSlide,
    })

    if (diff.addedSystems.length > 0) {
      const entries = extractDeckGlossaryEntries({ ...updatedDeck, systems: diff.addedSystems })
      if (entries.length > 0) this.store.upsertGlossaryTerms(sessionId, entries)
    }

    for (const cm of diff.addedComments) {
      const ann = this.store.addAnnotation(sessionId, {
        deckId: updatedDeck.id,
        slideNumber: cm.slideNumber,
        tag: /划掉|不做|暂缓|二期|取消/.test(cm.text) ? 'out_of_scope' : 'note',
        note: cm.text,
        source: 'deck_comment',
        relatedSystems: extractExternalSystems(cm.text),
      })
      this.store.addMessage(sessionId, {
        speaker: '演示文档同步',
        role: 'system',
        kind: 'annotation',
        content: `📝 检测到演示文档新增批注（第 ${cm.slideNumber} 页「${cm.slideTitle}」）：${cm.text}`,
        meta: { annotationId: ann.id, slideNumber: cm.slideNumber, tag: ann.tag, source: 'file_watch' },
      })
    }

    if (diff.addedComments.length === 0 && diff.changedSlides.length > 0) {
      this.store.addMessage(sessionId, {
        speaker: '演示文档同步',
        role: 'system',
        kind: 'annotation',
        content: `🔄 检测到本机演示文档已更新：${diff.changedSlides.map(s => `第 ${s.number} 页「${s.title}」`).join('、')}${diff.addedSystems.length ? `；新识别外部系统：${diff.addedSystems.join('、')}` : ''}。`,
        meta: { source: 'file_watch', changedSlides: diff.changedSlides, addedSystems: diff.addedSystems },
      })
    }

    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'snapshot', snapshot)
  }

  /**
   * 载入会议演示资料（支持上传 `.pptx` / `.md` / `.txt` 或绑定本机路径开启 Ctrl+S 实时热监听）：
   * 自动抽取架构框图模块名与上下游系统并同步进专业术语库。
   */
  uploadDeck(sessionId, { filename = 'presentation.pptx', contentBase64 = '', textContent = '', localFilePath = '', title = '' } = {}) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)

    let resolvedPath = ''
    let parsed
    if (localFilePath && String(localFilePath).trim()) {
      resolvedPath = resolve(String(localFilePath).trim())
      if (!existsSync(resolvedPath) || !statSync(resolvedPath).isFile()) {
        throw new Error(`找不到本机演示文件：${resolvedPath}`)
      }
      const ext = extname(resolvedPath).toLowerCase()
      const baseName = resolvedPath.split(/[\\/]/).pop() || filename
      if (ext === '.pptx') {
        parsed = parsePptxBuffer(readFileSync(resolvedPath), { filename: baseName, title })
      } else {
        parsed = parseTextDeck(readFileSync(resolvedPath, 'utf8'), { filename: baseName, title })
      }
    } else if (contentBase64 && String(contentBase64).trim()) {
      const cleanB64 = String(contentBase64).replace(/^data:[^;]+;base64,/i, '').trim()
      const buf = Buffer.from(cleanB64, 'base64')
      const ext = extname(filename).toLowerCase()
      if (ext === '.pptx' || (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50)) {
        parsed = parsePptxBuffer(buf, { filename, title })
      } else {
        parsed = parseTextDeck(buf.toString('utf8'), { filename, title })
      }
    } else if (textContent && String(textContent).trim()) {
      parsed = parseTextDeck(textContent, { filename: filename || 'slides.md', title })
    } else {
      throw new Error('请上传 .pptx / .md / .txt 文件，或填写本机演示文档路径')
    }

    const deck = this.store.upsertDeck(sessionId, {
      ...parsed,
      sourcePath: resolvedPath,
      activeSlide: 1,
    })

    const glossaryEntries = extractDeckGlossaryEntries(deck)
    const addedGlossary = glossaryEntries.length > 0 ? this.store.upsertGlossaryTerms(sessionId, glossaryEntries) : []

    for (const slide of deck.slides) {
      for (const cm of slide.comments ?? []) {
        this.store.addAnnotation(sessionId, {
          deckId: deck.id,
          slideNumber: slide.number,
          tag: /划掉|不做|暂缓|二期|取消/.test(cm) ? 'out_of_scope' : 'note',
          note: cm,
          source: 'deck_comment',
          relatedSystems: extractExternalSystems(cm),
        })
      }
    }

    if (resolvedPath) {
      this.#startDeckWatcher(sessionId, resolvedPath)
    } else {
      this.#stopDeckWatcher(sessionId)
    }

    const infoMsg = this.store.addMessage(sessionId, {
      speaker: 'Koine-FDE 智能体',
      role: 'system',
      kind: 'annotation',
      content: [
        `📎 **已载入演示资料《${deck.title}》**（共 ${deck.slides.length} 页${resolvedPath ? ' · 已开启本机 Ctrl+S 批注热监听' : ''}）`,
        ...(deck.systems.length > 0 ? [`- 架构图/页面识别到外部关联系统：**${deck.systems.slice(0, 8).join('、')}**（已自动写入本场术语库）`] : []),
        '- 会中翻页或用 `Ctrl+V` 贴入屏幕标注截图时，将自动同步给建议方案卡与会后签发台。',
      ].join('\n'),
      meta: { deckId: deck.id, slideCount: deck.slides.length, systems: deck.systems, watched: Boolean(resolvedPath) },
    })

    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'message', infoMsg)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return { ok: true, deck, addedGlossaryCount: addedGlossary.length, watched: Boolean(resolvedPath), snapshot }
  }

  /** 切换当前正在演示的 PPT 页码。 */
  setActiveSlide(sessionId, { slideNumber } = {}) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    const deck = this.store.setDeckActiveSlide(sessionId, slideNumber)
    if (!deck) throw new Error('当前会议尚未载入演示资料')
    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return { ok: true, deck, snapshot }
  }

  /**
   * 写入一条会中实时标注（工作台语义点标 / Ctrl+V 屏幕截图粘贴 / 抓屏 Diff）：
   * 同步更新讨论流、本体范围/联动条目，并在开启多模态模型时自动执行轻量视觉标注 Diff。
   */
  async addAnnotation(sessionId, {
    slideNumber,
    tag = 'note',
    note = '',
    imageBase64 = '',
    imageMime = 'image/png',
    relatedSystems = [],
    source = 'manual',
    runVisionDiff = true,
  } = {}) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    const deck = this.store.getDeck(sessionId)
    const resolvedSlide = Number(slideNumber) || deck?.activeSlide || 1
    let cleanTag = Object.hasOwn(ANNOTATION_TAGS, tag) ? tag : 'note'
    const cleanNote = String(note ?? '').trim()

    let imagePath = ''
    let cleanMime = String(imageMime || 'image/png').split(';')[0].trim() || 'image/png'
    let rawImgB64 = ''
    const annId = randomUUID()
    if (imageBase64 && String(imageBase64).trim()) {
      const m = /^data:([^;]+);base64,(.+)$/i.exec(String(imageBase64).trim())
      if (m) {
        cleanMime = m[1]
        rawImgB64 = m[2]
      } else {
        rawImgB64 = String(imageBase64).trim()
      }
      const imgBuf = Buffer.from(rawImgB64, 'base64')
      if (imgBuf.length > 0) {
        const ext = cleanMime.includes('jpeg') || cleanMime.includes('jpg') ? '.jpg'
          : cleanMime.includes('webp') ? '.webp' : '.png'
        const dir = join(this.sessionWorkspace(sessionId), 'annotations')
        mkdirSync(dir, { recursive: true })
        imagePath = join(dir, `${annId}${ext}`)
        writeFileSync(imagePath, imgBuf)
      }
    }

    if (!cleanNote && !imagePath && cleanTag === 'note') {
      throw new Error('请填写标注说明或粘贴一张屏幕截图')
    }

    let aiSummary = ''
    let aiSystems = []
    if (rawImgB64 && runVisionDiff !== false) {
      const prevAnns = this.store.listAnnotations(sessionId)
      const prevImgAnn = [...prevAnns].reverse().find(a => a.hasImage && a.slideNumber === resolvedSlide)
      let prevB64 = ''
      if (prevImgAnn) {
        const fullPrev = this.store.getAnnotation(sessionId, prevImgAnn.id)
        if (fullPrev?.imagePath && existsSync(fullPrev.imagePath)) {
          prevB64 = readFileSync(fullPrev.imagePath).toString('base64')
        }
      }
      const recentTranscript = this.store.listMessages(sessionId)
        .filter(m => ['business', 'engineer', 'fde'].includes(m.role))
        .slice(-3)
        .map(m => `${m.speaker}：${m.content}`)
        .join('\n')
      const slideContext = buildDeckPromptContext({ deck, annotations: prevAnns, messageText: `第${resolvedSlide}页` })
      const vision = await analyzeAnnotationSnapshot({
        imageBase64: rawImgB64,
        imageMime: cleanMime,
        previousImageBase64: prevB64,
        slideContext,
        recentTranscript,
        llmConfig: this.config.llm,
      })
      if (vision) {
        aiSummary = vision.summary || ''
        aiSystems = vision.relatedSystems ?? []
        if (!cleanNote && tag === 'note' && vision.tag) cleanTag = vision.tag
      }
    }

    const slideObj = deck?.slides?.find(s => s.number === resolvedSlide)
    const detectedSystems = [...new Set([
      ...(Array.isArray(relatedSystems) ? relatedSystems : []),
      ...extractExternalSystems(`${cleanNote} ${aiSummary}`),
      ...aiSystems,
      ...(cleanTag === 'downstream' ? (slideObj?.systems ?? []) : []),
    ])].filter(Boolean).slice(0, 10)

    const tagMeta = ANNOTATION_TAGS[cleanTag] ?? ANNOTATION_TAGS.note
    const slideTitle = slideObj ? `第 ${resolvedSlide} 页「${slideObj.title}」` : `第 ${resolvedSlide} 页`
    const summaryText = cleanNote || aiSummary || (imagePath ? '已抓取现场带标注演示画面' : `已标记 ${slideTitle}`)

    const msg = this.store.addMessage(sessionId, {
      speaker: 'FDE 演示标注',
      role: 'fde',
      kind: 'annotation',
      content: `${tagMeta.label}（${slideTitle}）：${summaryText}${detectedSystems.length ? `\n关联外部系统：${detectedSystems.join('、')}` : ''}`,
      meta: {
        annotationId: annId,
        slideNumber: resolvedSlide,
        tag: cleanTag,
        hasImage: Boolean(imagePath),
        imageUrl: imagePath ? `/api/sessions/${sessionId}/annotations/${annId}/image` : '',
        relatedSystems: detectedSystems,
        aiSummary,
        source,
      },
    })

    const annotation = this.store.addAnnotation(sessionId, {
      id: annId,
      deckId: deck?.id || '',
      slideNumber: resolvedSlide,
      tag: cleanTag,
      note: cleanNote || aiSummary,
      source: imagePath ? (source === 'manual' ? 'screenshot_paste' : source) : source,
      imagePath,
      imageMime: cleanMime,
      relatedSystems: detectedSystems,
      relatedMessageId: msg.id,
      aiSummary,
    })

    if (detectedSystems.length > 0) {
      this.store.upsertGlossaryTerms(sessionId, detectedSystems.map(s => ({
        term: s,
        aliases: [],
        definition: `会中演示标注提及的关联系统（${slideTitle}）`,
        category: 'domain',
        source: 'manual',
      })))
    }
    if (cleanTag === 'out_of_scope' || cleanTag === 'downstream' || cleanTag === 'focus') {
      this.store.addOntologyItem(sessionId, {
        category: 'rule',
        title: `${tagMeta.label}：${slideObj?.title || `P${resolvedSlide}`}`,
        detail: `${summaryText}${detectedSystems.length ? `（关联系统：${detectedSystems.join('、')}）` : ''}`,
        action: { annotationId: annId, annotationTag: cleanTag, slideNumber: resolvedSlide },
        provenanceMessageId: msg.id,
        provenanceSpeaker: 'FDE 演示标注',
        provenanceQuote: summaryText,
      })
    }

    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'message', msg)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return { ok: true, annotation, snapshot }
  }

  /** 删除一条现场演示标注及其本地截图文件。 */
  deleteAnnotation(sessionId, annotationId) {
    const ann = this.store.getAnnotation(sessionId, annotationId)
    if (!ann) throw new Error(`标注不存在: ${annotationId}`)
    if (ann.imagePath && existsSync(ann.imagePath)) {
      try { rmSync(ann.imagePath, { force: true }) } catch { /* ignore */ }
    }
    this.store.deleteAnnotation(sessionId, annotationId)
    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return { ok: true, snapshot }
  }

  /**
   * 导出当前会话的「客户资产包 (.koine-pack.json)」：
   * 打包专业术语库、轻量参会人名单（不含裸声纹音频）与意图纠偏样本，供换项目或下次复会 1 秒复用。
   */
  exportCustomerPack(sessionId) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    const glossary = this.store.listGlossaryTerms(sessionId).map(t => ({
      term: t.term,
      aliases: t.aliases ?? [],
      definition: t.definition ?? '',
      category: t.category ?? 'domain',
      source: t.source ?? 'manual',
    }))
    const speakers = this.store.listSpeakers(sessionId)
      .filter(s => !isAnonymousSpeakerName(s.displayName))
      .map(s => ({
        speakerKey: s.speakerKey,
        displayName: s.displayName,
        role: s.role,
      }))
    const intentFeedback = this.store.listSessionIntentFeedback(sessionId)
    const safeName = String(session.title || 'customer').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 40)
    return {
      filename: `${safeName}.koine-pack.json`,
      pack: {
        format: 'koine-fde-customer-pack',
        version: 1,
        exportedAt: new Date().toISOString(),
        sourceSessionTitle: session.title,
        framework: session.framework,
        glossary,
        speakers,
        intentFeedback,
      },
    }
  }

  /**
   * 导入「客户资产包 (.koine-pack.json)」：
   * 一键恢复该客户的专业术语库、参会人名单与历史意图纠偏样本（并热推送至本地 Sidecar 意图原型库）。
   */
  async importCustomerPack(sessionId, payload = {}) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    const rawPack = typeof payload.rawJson === 'string'
      ? JSON.parse(payload.rawJson)
      : (payload.pack && typeof payload.pack === 'object' ? payload.pack : payload)
    if (!rawPack || typeof rawPack !== 'object') {
      throw new Error('客户资产包内容无效，请提供合法的 .koine-pack.json')
    }

    const toGlossary = []
    for (const item of rawPack.glossary ?? []) {
      const clean = sanitizeGlossaryEntry({
        ...item,
        source: item?.source === 'auto_baseline' ? 'preset' : (item?.source || 'manual'),
      })
      if (clean) toGlossary.push(clean)
    }
    const savedTerms = toGlossary.length > 0 ? this.store.upsertGlossaryTerms(sessionId, toGlossary) : []

    let importedSpeakers = 0
    for (const sp of rawPack.speakers ?? []) {
      const key = String(sp?.speakerKey ?? '').trim()
      const name = String(sp?.displayName ?? '').trim()
      if (!key || !name) continue
      this.store.upsertSpeaker(sessionId, {
        speakerKey: key,
        displayName: name,
        role: ['business', 'engineer', 'fde'].includes(sp?.role) ? sp.role : 'business',
      })
      importedSpeakers++
    }

    const fbList = Array.isArray(rawPack.intentFeedback) ? rawPack.intentFeedback : []
    const importedFeedback = this.store.importIntentFeedbackBatch(sessionId, fbList)
    for (const fb of fbList.slice(0, 30)) {
      const intent = String(fb?.correctedIntent ?? fb?.intent ?? '').trim()
      const text = String(fb?.text ?? '').trim()
      if (intent && text && INTENT_LABELS[intent]) {
        await pushIntentPrototypeRemote({ asrConfig: this.config.asr, intent, text }).catch(() => {})
      }
    }

    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return {
      ok: true,
      importedGlossary: savedTerms.length,
      importedSpeakers,
      importedFeedback,
      snapshot,
    }
  }

  /** 接收本地双轨无感收音实时推送的单条发言，自动从开场人物介绍锁定声纹后写入讨论流并触发实时契约分析。 */
  ingestCaptureUtterance(sessionId, payload = {}) {
    return this.#queueSpeech(sessionId, () => {
      if (!this.store.getSession(sessionId)) throw new Error('会话不存在')
      if (payload.recordingId && this.store.getRecording(payload.recordingId)?.sessionId !== sessionId) {
        throw new Error('未找到本场会议的录音')
      }
      const text = String(payload.text ?? '').trim()
      return { utterances: text.length < 2 ? [] : [{ ...payload, text }] }
    }, ({ utterances }) => utterances.length
      ? this.#ingestCaptureUtterance(sessionId, utterances[0])
      : { skipped: true })
  }

  async #ingestCaptureUtterance(sessionId, { source = 'remote', captionId, speakerKey, text, similarity, recordingId, audioOffsetMs, audioEndMs }) {
    if (recordingId && this.store.getRecording(recordingId)?.sessionId !== sessionId) {
      throw new Error('未找到本场会议的录音')
    }
    const mapped = this.store.resolveSpeaker(sessionId, speakerKey || (source === 'local' ? '本地参会人' : 'Speaker A'))
    const identified = await this.#autoIdentifyFromUtterance(sessionId, {
      speakerKey: mapped.speakerKey,
      currentSpeaker: mapped.speaker,
      currentRole: mapped.role,
      text,
    })
    this.broadcast(sessionId, 'transcript_live', {
      captionId,
      source,
      speakerKey: mapped.speakerKey,
      speaker: identified.speaker,
      role: identified.role,
      text,
      ...(identified.autoEnrolled ? { autoEnrolled: identified.autoEnrolled } : {}),
      recordingId,
      audioOffsetMs,
    })
    const snapshot = await this.#postMessage(sessionId, {
      speaker: identified.speaker,
      role: identified.role,
      content: text,
      kind: 'transcript',
      skipAnalysis: identified.skipAnalysis,
      meta: {
        speakerKey: mapped.speakerKey,
        captureSource: source,
        ...(identified.autoEnrolled ? { autoEnrolled: identified.autoEnrolled } : {}),
        ...(similarity !== undefined ? { similarity } : {}),
        ...(recordingId ? { recordingId, audioOffsetMs, audioEndMs } : {}),
      },
    })
    return { ok: true, speaker: identified.speaker, autoEnrolled: identified.autoEnrolled, snapshot }
  }

  /** 上游生态连接器：从 `.ics` 日历邀请或飞书/腾讯会议名单批量导入参会人至声纹花名册。 */
  importRoster(sessionId, { rawText } = {}) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    const parsed = parseCalendarOrRoster(rawText)
    if (parsed.attendees.length === 0) {
      throw new Error('未识别到有效参会人，请粘贴 .ics 日历内容或每行一个姓名')
    }
    const existing = this.store.listSpeakers(sessionId)
    const existingNames = new Set(existing.map(s => s.displayName))
    const usedKeys = new Set(existing.map(s => s.speakerKey))
    let seq = existing.length
    const imported = []

    for (const att of parsed.attendees) {
      if (existingNames.has(att.displayName)) continue
      let key = `Speaker ${String.fromCharCode(65 + (seq % 26))}`
      while (usedKeys.has(key)) {
        seq++
        key = seq < 26 ? `Speaker ${String.fromCharCode(65 + seq)}` : `Speaker ${seq + 1}`
      }
      usedKeys.add(key)
      seq++
      imported.push(this.store.upsertSpeaker(sessionId, {
        speakerKey: key,
        displayName: att.displayName,
        role: att.role,
      }))
    }
    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return { meetingTitle: parsed.meetingTitle, importedCount: imported.length, imported, snapshot }
  }

  /**
   * 会议桥接器实时事件接入：接收来自 Chrome/Edge 会议字幕扩展、本机监听桥或企业 Webhook 的标准化事件。
   * 支持字幕发言（utterance）、会议聊天（chat_message）、参会人入会（participant_join）、
   * 共享屏幕截图（slide_snapshot）与散会通知（meeting_ended），内置滑动窗口去重。
   */
  async ingestBridgeEvents(sessionId, rawEvents = [], { dedupeCache = null } = {}) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    const list = Array.isArray(rawEvents) ? rawEvents : [rawEvents]
    const cache = dedupeCache ?? (this._bridgeDedupe ??= new BridgeDedupeCache())
    let accepted = 0
    let deduplicated = 0
    let meetingEndedNotified = false

    for (const raw of list) {
      const ev = normalizeBridgeEvent(raw)
      if (ev.type === 'meeting_ended') {
        meetingEndedNotified = true
        this.broadcast(sessionId, 'meeting_bridge_ended', {
          platform: ev.platform,
          meetingTitle: ev.meetingTitle || session.title,
          timestamp: ev.timestamp,
        })
        accepted++
        continue
      }

      if (ev.type === 'participant_join') {
        if (ev.speaker && ev.speaker !== '参会人') {
          const existing = this.store.listSpeakers(sessionId)
          if (!existing.some(s => s.displayName === ev.speaker)) {
            const key = `Bridge-${existing.length + 1}`
            this.store.upsertSpeaker(sessionId, { speakerKey: key, displayName: ev.speaker, role: ev.role })
          }
        }
        accepted++
        continue
      }

      if (ev.type === 'slide_snapshot' && ev.imageBase64) {
        if (cache.isDuplicate(sessionId, ev.dedupeKey)) {
          deduplicated++
          continue
        }
        await this.addAnnotation(sessionId, {
          slideNumber: ev.slideNumber || session.activeSlideNumber || 1,
          tag: 'emphasis',
          note: ev.text || `来自 ${ev.platform} 的共享画面标注`,
          author: ev.speaker,
          source: 'bridge',
          imageBase64: ev.imageBase64,
        })
        accepted++
        continue
      }

      if (!ev.text || ev.text.length < 2) continue
      if (cache.isDuplicate(sessionId, ev.dedupeKey)) {
        deduplicated++
        continue
      }

      this.broadcast(sessionId, 'transcript_live', {
        source: ev.type === 'chat_message' ? 'chat' : 'bridge',
        platform: ev.platform,
        speaker: ev.speaker,
        role: ev.role,
        text: ev.text,
        audioOffsetMs: ev.audioOffsetMs,
      })

      await this.#postMessage(sessionId, {
        speaker: ev.speaker,
        role: ev.role,
        content: ev.text,
        kind: ev.type === 'chat_message' ? 'chat' : 'transcript',
        meta: {
          bridgePlatform: ev.platform,
          bridgeType: ev.type,
          ...(ev.audioOffsetMs !== undefined ? { audioOffsetMs: ev.audioOffsetMs } : {}),
        },
      })
      accepted++
    }

    const snapshot = this.store.getSessionSnapshot(sessionId)
    return { ok: true, accepted, deduplicated, meetingEndedNotified, snapshot }
  }

  /**
   * 导入多平台会议字幕 / 智能纪要（Zoom/Teams .vtt、腾讯会议/飞书妙记/钉钉闪记 .srt/.txt/.json）。
   * 自动登记参会人花名册、逐条写入讨论流并按需触发 FDE 建议方案卡与契约分析。
   */
  async importMeetingTranscript(sessionId, { rawText = '', format = 'auto', filename = '', platformHint = '', analyze = true } = {}) {
    const session = this.store.getSession(sessionId)
    if (!session) throw new Error(`会话不存在: ${sessionId}`)
    const parsed = parseMeetingTranscript(rawText, { format, filename, platformHint })
    if (parsed.utterances.length === 0) {
      throw new Error('未解析出有效会议发言，请确认文件为 .vtt / .srt / 飞书妙记 / 腾讯会议 / 钉钉闪记或标准 JSON 格式')
    }

    // 1. 自动同步参会人至花名册
    const existing = this.store.listSpeakers(sessionId)
    const existingNames = new Set(existing.map(s => s.displayName))
    let seq = existing.length
    for (const sp of parsed.speakers) {
      if (existingNames.has(sp.displayName)) continue
      seq++
      this.store.upsertSpeaker(sessionId, {
        speakerKey: `Import-${seq}`,
        displayName: sp.displayName,
        role: sp.role,
      })
      existingNames.add(sp.displayName)
    }

    // 2. 逐条写入讨论流；大批量导入时对纯寒暄短句跳过重复模型调用，关键句和末句触发完整分析
    const signalRe = /(?:加|新增|改|删除|不要|脱敏|超时|优先|急单|取消|退款|字段|接口|兼容|别搞崩|老\s*app|一期|二期|导出|权限|对账|限流|报错|卡顿|太慢)/i
    const total = parsed.utterances.length
    let analyzedCount = 0
    for (let i = 0; i < total; i++) {
      const u = parsed.utterances[i]
      const shouldAnalyze = analyze && (total <= 12 || signalRe.test(u.text) || i === total - 1)
      if (shouldAnalyze) analyzedCount++
      await this.#postMessage(sessionId, {
        speaker: u.speaker,
        role: u.role,
        content: u.text,
        kind: 'transcript',
        skipAnalysis: !shouldAnalyze,
        meta: {
          bridgePlatform: parsed.platform,
          bridgeType: 'imported_transcript',
          importFormat: parsed.format,
          ...(u.startMs !== undefined ? { audioOffsetMs: u.startMs } : {}),
          ...(u.endMs !== undefined ? { audioEndMs: u.endMs } : {}),
        },
      })
    }

    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return {
      ok: true,
      format: parsed.format,
      platform: parsed.platform,
      importedCount: total,
      analyzedCount,
      speakers: parsed.speakers,
      snapshot,
    }
  }

  /** 下游生态连接器：将当前会话摘要、红牌门禁状态与架构图推送至飞书/企微/钉钉/通用 Webhook。 */
  async notifyWebhook(sessionId, { event = 'summary', baseUrl = '' } = {}) {
    const snapshot = this.store.getSessionSnapshot(sessionId)
    if (!snapshot) throw new Error(`会话不存在: ${sessionId}`)
    const cfg = loadConnectorsConfig(this.config.dataDir)
    const prop = snapshot.activeProposal
    const counts = prop?.drift?.counts ?? { breaking: 0, additive: 0, cosmetic: 0 }
    const activeOnt = (snapshot.ontologyItems ?? []).filter(i => i.status !== 'superseded').slice(-5)
    const title = event === 'approved'
      ? `✅ [Koine-FDE] ${snapshot.session.title} 已审批生成适配代码`
      : `📋 [Koine-FDE] ${snapshot.session.title} 会议契约复盘摘要`

    const lines = [
      `**原系统**：\`${snapshot.session.sourcePath}\`（${snapshot.session.framework}）`,
      `**门禁状态**：Breaking = ${counts.breaking ?? 0}，Additive = ${counts.additive ?? 0}，状态 = \`${prop?.status ?? 'draft'}\``,
      `**会议记录**：共 ${snapshot.messages?.length ?? 0} 条发言，完整录音 ${snapshot.recordings?.length ?? 0} 段`,
      ...(activeOnt.length > 0
        ? ['', '**核心业务结论**：', ...activeOnt.map(i => `- [${i.category}] ${i.title}：${i.detail}`)]
        : []),
      ...(baseUrl ? ['', `交互式架构流程图：${baseUrl}/api/sessions/${sessionId}/diagram/export?format=html`] : []),
    ]

    return await sendWebhookNotification({
      webhookConfig: cfg.webhook,
      title,
      markdownBody: lines.join('\n'),
      sessionId,
      event,
      extra: { counts, status: prop?.status ?? 'draft' },
    })
  }

  /** 人工或教师模型纠偏某条发言的意图分类，落库并热同步至本地 Sidecar 原型库即时生效。 */
  async correctMessageIntent(sessionId, messageId, { intent, source = 'manual' } = {}) {
    const cleanIntent = String(intent ?? '').trim()
    if (!Object.hasOwn(INTENT_LABELS, cleanIntent)) {
      throw new Error(`不支持的意图类别: ${cleanIntent}`)
    }
    const feedback = this.store.upsertIntentFeedback(sessionId, {
      messageId,
      correctedIntent: cleanIntent,
      label: INTENT_LABELS[cleanIntent],
      source: source === 'teacher_30b' ? 'teacher_30b' : 'manual',
    })
    const remote = await pushIntentPrototypeRemote({
      asrConfig: this.config.asr,
      intent: cleanIntent,
      text: feedback.text,
    })
    const stats = this.store.getIntentFeedbackStats()
    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return { ok: true, feedback, stats, remote, snapshot }
  }

  /** 生成并持久化本场会议的会后深度复盘报告（决策待办、遗漏审计与 30B 意图教师蒸馏）。 */
  async generateReview(sessionId, { pushWebhook = false, baseUrl = '' } = {}) {
    const snapshot = this.store.getSessionSnapshot(sessionId)
    if (!snapshot) throw new Error(`会话不存在: ${sessionId}`)
    const generated = await generateMeetingReview({
      session: snapshot.session,
      messages: snapshot.messages,
      ontologyItems: snapshot.ontologyItems,
      proposal: snapshot.activeProposal,
      llmConfig: this.config.llm,
    })

    const saved = this.store.saveReview(sessionId, {
      engine: generated.engine,
      summary: generated.summary,
      review: {
        stats: generated.stats,
        decisions: generated.decisions,
        actionItems: generated.actionItems,
        missedRequirements: generated.missedRequirements,
        intentDistillation: generated.intentDistillation,
      },
      markdown: generated.markdown,
    })

    const workspace = this.sessionWorkspace(sessionId)
    const reviewFile = join(workspace, 'MEETING-REVIEW.md')
    writeFileSync(reviewFile, generated.markdown, 'utf8')

    let webhookResult = null
    if (pushWebhook) {
      try {
        const cfg = loadConnectorsConfig(this.config.dataDir)
        if (cfg.webhook.enabled && cfg.webhook.url) {
          webhookResult = await sendWebhookNotification({
            webhookConfig: cfg.webhook,
            title: `📋 [Koine-FDE 会后复盘] ${snapshot.session.title}`,
            markdownBody: generated.markdown.slice(0, 3500),
            sessionId,
            event: 'review',
            extra: { stats: generated.stats, baseUrl },
          })
        }
      } catch (err) {
        webhookResult = { ok: false, error: err.message }
      }
    }

    const nextSnapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'snapshot', nextSnapshot)
    return { ok: true, review: saved, reviewFile, webhookResult, snapshot: nextSnapshot }
  }

  /** 批量采纳会后复盘发现的 30B 意图教师蒸馏难样本，落库并热同步至 Sidecar 原型库。 */
  async applyReviewDistillation(sessionId, { items = [] } = {}) {
    if (!this.store.getSession(sessionId)) throw new Error(`会话不存在: ${sessionId}`)
    const applied = []
    for (const item of (Array.isArray(items) ? items : [])) {
      const msgId = String(item?.messageId ?? '').trim()
      const intent = String(item?.intent ?? item?.suggestedIntent ?? '').trim()
      if (!msgId || !Object.hasOwn(INTENT_LABELS, intent)) continue
      try {
        const fb = this.store.upsertIntentFeedback(sessionId, {
          messageId: msgId,
          correctedIntent: intent,
          label: INTENT_LABELS[intent],
          source: 'teacher_30b',
        })
        await pushIntentPrototypeRemote({
          asrConfig: this.config.asr,
          intent,
          text: fb.text,
        })
        applied.push(fb)
      } catch {
        // 单条消息缺失不阻断整批蒸馏入库
      }
    }
    const stats = this.store.getIntentFeedbackStats()
    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return { ok: true, appliedCount: applied.length, applied, stats, snapshot }
  }

  /** 将复盘审计发现的潜在遗漏需求一键补录进当前契约分析流。 */
  async backfillMissedRequirement(sessionId, { speaker = 'FDE 复盘补录', quote, title = '' } = {}) {
    const cleanQuote = String(quote ?? '').trim()
    if (!cleanQuote) throw new Error('补录内容不能为空')
    const content = title ? `[会后复盘补录 · ${title}] ${cleanQuote}` : `[会后复盘补录] ${cleanQuote}`
    return this.postMessage(sessionId, {
      speaker,
      role: 'fde',
      content,
      kind: 'chat',
      meta: { backfilledFromReview: true },
    })
  }

  /** 驳回当前提案并创建新空白草案。 */
  rejectProposal(sessionId, proposalId, options = {}) {
    return this.#inSession(sessionId, () => this.#rejectProposal(sessionId, proposalId, options))
  }

  #rejectProposal(sessionId, proposalId, { reason = '研发团队否决当前变更方向', expectedUpdatedAt }) {
    this.#reviewProposal(sessionId, proposalId, expectedUpdatedAt)
    const { baselineContract } = this.store.getSession(sessionId)
    writeFileSync(join(this.sessionWorkspace(sessionId), 'proposed-contract.json'), `${JSON.stringify(baselineContract, null, 2)}\n`, 'utf8')
    this.store.rejectAndReset(sessionId, proposalId)
    const msg = this.store.addMessage(sessionId, {
      speaker: 'FDE 审批门',
      role: 'fde',
      kind: 'approval',
      content: `已驳回当前适配草案（原因：${reason}）。后续讨论将基于原系统基线重新收敛。`,
    })
    const snapshot = this.store.getSessionSnapshot(sessionId)
    this.broadcast(sessionId, 'message', msg)
    this.broadcast(sessionId, 'snapshot', snapshot)
    return snapshot
  }
}
