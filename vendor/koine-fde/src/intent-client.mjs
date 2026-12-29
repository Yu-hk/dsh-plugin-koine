/**
 * Koine-FDE 本地 CPU 意图识别路由客户端与确定性基线快答器。
 *
 * 三层漏斗：
 * 1. 规则毫秒快筛（短寒暄、明确技术护栏）
 * 2. 本地 asr-sidecar 的 BGE-small-zh-v1.5 CPU 语义意图模型（POST /v1/intent/classify，15~25 ms，0 MB VRAM）
 * 3. Sidecar 离线时的零依赖本地规则兜底，保证任何环境 100% 可用且契约需求 0 漏检
 *
 * @module koine-fde/intent-client
 */

import { isChitchatOrFiller } from './llm-engine.mjs'
import { extractNomination, extractSelfIntroduction } from './speaker-intro.mjs'

export const INTENT_LABELS = {
  CHITCHAT_ADMIN: '闲聊/排期',
  SPEAKER_INTRO: '人物介绍',
  BASELINE_QA: '基线咨询',
  VAGUE_REQ: '模糊需求',
  CONTRACT_MUTATION: '契约变更',
  DECISION_APPROVAL: '拍板审批',
}

const TECH_MUTATION_GUARD_RE = /(?:`[^`]+`|\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_{}-]+|\b(?:GET|POST|PUT|PATCH|DELETE)\b|新增|加个|加上|增加|删除|去掉|移除|修改|改成|变更|撤回|保留.{0,16}不变|请求头|必填|可选|可空|类型改成|breaking)/i

const ADMIN_CHITCHAT_RE = /(?:排期|值班表|周报|工时|会议室|发群里|群通知|共享.*屏幕|画面清晰|网络有点卡|声音有点卡|喝口水|休息两分钟|散会|开到这里|磁盘满了|文档链接|录屏)/i

const BASELINE_QA_RE = /(?:现在|目前|当前|原有|原系统|老接口|基线|现有).*(?:有哪些|有什么|几个|什么类型|是不是必填|允许为空|长什么样|包含哪些|路径是什么|方法是什么|字段|接口|路由|模型)|(?:查一下|帮我看一下|请问|确认一下).*(?:字段|接口|路由|模型|参数|类型|必填|可空)/i

const APPROVAL_DECISION_RE = /(?:定下来|定稿|拍板|批准|同意.*生成|准备生成|开始生成|生成代码|输出适配|没异议|没有异议|达成一致|进入审批|直接审批|确认通过)/i

/** 从 asrConfig 推导本地 Sidecar 根地址。 */
function resolveSidecarRoot(asrConfig) {
  const raw = String(asrConfig?.baseUrl ?? '').trim().replace(/\/+$/, '')
  if (!raw) return ''
  // 仅向本地/自定义 Sidecar 请求意图模型，不向公网 OpenAI 发无关请求
  if (/^https:\/\/api\.openai\.com\b/i.test(raw)) return ''
  return raw.endsWith('/v1') ? raw.slice(0, -3) : raw
}

/** 检查文本是否命中当前会话的领域专业术语清单。 */
function matchDomainTerms(text, domainTerms = []) {
  if (!Array.isArray(domainTerms) || domainTerms.length === 0) return []
  const raw = String(text ?? '')
  const lower = raw.toLowerCase()
  const hits = []
  for (const t of domainTerms) {
    const term = String(t ?? '').trim()
    if (term.length < 2) continue
    if (/^[A-Za-z0-9_.-]+$/.test(term)) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      if (new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, 'i').test(raw)) hits.push(term)
    } else if (lower.includes(term.toLowerCase())) {
      hits.push(term)
    }
    if (hits.length >= 8) break
  }
  return hits
}

/** Sidecar 离线或超时时的零依赖本地规则意图分类器。 */
function classifyFallbackLocal(text, domainTerms = []) {
  const s = String(text ?? '').trim()
  const matchedDomainTerms = matchDomainTerms(s, domainTerms)
  const hasDomainGuard = matchedDomainTerms.length > 0 && s.length >= 6

  if (isChitchatOrFiller(s) && !hasDomainGuard) {
    return {
      intent: 'CHITCHAT_ADMIN',
      label: INTENT_LABELS.CHITCHAT_ADMIN,
      confidence: 0.99,
      margin: 0.9,
      shouldSkipLlm: true,
      guarded: false,
      domainGuarded: false,
      matchedDomainTerms: [],
      engine: 'rule-fast',
      latencyMs: 0,
    }
  }

  const hasMutationSignal = TECH_MUTATION_GUARD_RE.test(s)

  if (!hasMutationSignal && (extractSelfIntroduction(s) || extractNomination(s))) {
    return {
      intent: 'SPEAKER_INTRO',
      label: INTENT_LABELS.SPEAKER_INTRO,
      confidence: 0.9,
      margin: 0.4,
      shouldSkipLlm: false,
      guarded: false,
      domainGuarded: false,
      matchedDomainTerms: [],
      engine: 'rule-fallback',
      latencyMs: 0,
    }
  }

  if (!hasMutationSignal && !hasDomainGuard && ADMIN_CHITCHAT_RE.test(s)) {
    return {
      intent: 'CHITCHAT_ADMIN',
      label: INTENT_LABELS.CHITCHAT_ADMIN,
      confidence: 0.86,
      margin: 0.35,
      shouldSkipLlm: true,
      guarded: false,
      domainGuarded: false,
      matchedDomainTerms: [],
      engine: 'rule-fallback',
      latencyMs: 0,
    }
  }

  if (!hasMutationSignal && APPROVAL_DECISION_RE.test(s)) {
    return {
      intent: 'DECISION_APPROVAL',
      label: INTENT_LABELS.DECISION_APPROVAL,
      confidence: 0.84,
      margin: 0.3,
      shouldSkipLlm: false,
      guarded: false,
      engine: 'rule-fallback',
      latencyMs: 0,
    }
  }

  const isQuestion = /[？?]|(?:有哪些|有什么|几个|什么类型|是不是|允许为空|长什么样|路径是什么|方法是什么)/.test(s)
  if (isQuestion && !/(?:新增|加个|加上|增加|删除|去掉|移除|改成|修改|撤回)/.test(s) && BASELINE_QA_RE.test(s)) {
    return {
      intent: 'BASELINE_QA',
      label: INTENT_LABELS.BASELINE_QA,
      confidence: 0.82,
      margin: 0.25,
      shouldSkipLlm: false,
      guarded: false,
      engine: 'rule-fallback',
      latencyMs: 0,
    }
  }

  if (hasMutationSignal) {
    return {
      intent: 'CONTRACT_MUTATION',
      label: INTENT_LABELS.CONTRACT_MUTATION,
      confidence: 0.85,
      margin: 0.3,
      shouldSkipLlm: false,
      guarded: false,
      engine: 'rule-fallback',
      latencyMs: 0,
    }
  }

  return {
    intent: 'VAGUE_REQ',
    label: INTENT_LABELS.VAGUE_REQ,
    confidence: hasDomainGuard ? 0.72 : 0.65,
    margin: 0.1,
    shouldSkipLlm: false,
    guarded: hasDomainGuard,
    domainGuarded: hasDomainGuard,
    matchedDomainTerms,
    engine: 'rule-fallback',
    latencyMs: 0,
  }
}

/**
 * 调用本地 CPU 语义意图模型对会议发言做 6 通道意图路由；
 * 短寒暄 0 ms 快筛，Sidecar 不可达时自动无缝回退本地规则；支持传入当前会话专业术语表作为动态护栏。
 */
export async function classifyMeetingIntent({ text, recentMessages = [], asrConfig, domainTerms = [] } = {}) {
  const s = String(text ?? '').trim()
  const localDomainHits = matchDomainTerms(s, domainTerms)
  const hasDomainGuard = localDomainHits.length > 0 && s.length >= 6

  if (isChitchatOrFiller(s) && !hasDomainGuard) {
    return {
      intent: 'CHITCHAT_ADMIN',
      label: INTENT_LABELS.CHITCHAT_ADMIN,
      confidence: 0.99,
      margin: 0.9,
      shouldSkipLlm: true,
      guarded: false,
      domainGuarded: false,
      matchedDomainTerms: [],
      engine: 'rule-fast',
      latencyMs: 0,
    }
  }

  const root = resolveSidecarRoot(asrConfig)
  if (root) {
    try {
      const context = recentMessages.slice(-3).map(m => `${m.speaker}: ${m.content}`)
      const res = await fetch(`${root}/v1/intent/classify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          text: s,
          context,
          ...(domainTerms.length > 0 ? { domain_terms: domainTerms } : {}),
        }),
        signal: AbortSignal.timeout(1500),
      })
      if (res.ok) {
        const data = await res.json().catch(() => null)
        if (data && typeof data.intent === 'string') {
          let intent = data.intent
          let shouldSkipLlm = Boolean(data.shouldSkipLlm)
          let guarded = Boolean(data.guarded)
          let domainGuarded = Boolean(data.domainGuarded)
          const matchedTerms = Array.isArray(data.matchedDomainTerms) && data.matchedDomainTerms.length > 0
            ? data.matchedDomainTerms
            : localDomainHits
          // 双端兜底：即便远端 Sidecar 尚未升级 domain_terms 参数，Node 端也能防止专业术语被静默跳过
          if (hasDomainGuard && intent === 'CHITCHAT_ADMIN' && shouldSkipLlm) {
            intent = 'VAGUE_REQ'
            shouldSkipLlm = false
            guarded = true
            domainGuarded = true
          }
          return {
            intent,
            label: INTENT_LABELS[intent] || data.label || intent,
            confidence: Number(data.confidence ?? 0),
            margin: Number(data.margin ?? 0),
            shouldSkipLlm,
            guarded,
            domainGuarded,
            matchedDomainTerms: matchedTerms,
            engine: String(data.engine || 'neural-bge-cpu'),
            latencyMs: Number(data.latencyMs ?? 0),
          }
        }
      }
    } catch {
      // Sidecar 未启动或繁忙时静默降级，绝不阻断会议流
    }
  }

  return classifyFallbackLocal(s, domainTerms)
}

/** 将单条纠偏样本热推送到本地 Sidecar 自定义原型库，无需重新训练即刻生效。 */
export async function pushIntentPrototypeRemote({ asrConfig, intent, text }) {
  const root = resolveSidecarRoot(asrConfig)
  if (!root || !intent || !text) return { synced: false }
  try {
    const res = await fetch(`${root}/v1/intent/prototype`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ intent, text }),
      signal: AbortSignal.timeout(3000),
    })
    const data = await res.json().catch(() => ({}))
    return { synced: res.ok && data.ok !== false, data }
  } catch {
    return { synced: false }
  }
}

/** 通知本地 Sidecar 热重载最新微调后的意图分类头与主干权重。 */
export async function reloadIntentRouterRemote({ asrConfig }) {
  const root = resolveSidecarRoot(asrConfig)
  if (!root) return { reloaded: false }
  try {
    const res = await fetch(`${root}/v1/intent/reload`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(8000),
    })
    const data = await res.json().catch(() => ({}))
    return { reloaded: res.ok && data.ok !== false, data }
  } catch {
    return { reloaded: false }
  }
}

/**
 * 确定性基线问答器：直接检索 Koine 提取的原系统基线契约回答现状咨询，
 * 0 显存消耗、0 幻觉、且绝不修改当前契约草案。
 *
 * @returns {string | null} 命中基线事实返回 Markdown 回答，否则返回 null 交由主模型兜底
 */
export function answerBaselineQuestion(text, baselineContract) {
  const s = String(text ?? '').trim()
  const models = baselineContract?.models ?? []
  const operations = baselineContract?.operations ?? []
  if (models.length === 0 && operations.length === 0) return null

  const lower = s.toLowerCase()
  const lines = []

  // 1. 检查是否明确点名了某个具体模型或字段
  const matchedModels = models.filter(m => lower.includes(String(m.name ?? '').toLowerCase()))
  const matchedFields = []
  for (const m of models) {
    for (const f of (m.fields ?? [])) {
      const fname = String(f.name ?? '').toLowerCase()
      if (fname.length >= 2 && lower.includes(fname)) {
        matchedFields.push({ model: m.name, field: f })
      }
    }
  }

  if (matchedFields.length > 0) {
    lines.push('🔎 **原系统基线字段核对（只读查询，未修改草案）**：')
    for (const { model, field } of matchedFields.slice(0, 6)) {
      const typeName = field.type?.name ?? field.type?.kind ?? 'any'
      const req = field.required ? '必填 (`required: true`)' : '可选 (`required: false`)'
      const nul = field.nullable ? '允许为空' : '不可为空'
      lines.push(`- \`${model}.${field.name}\`：类型 \`${typeName}\`，${req}，${nul}`)
    }
  }

  if (matchedModels.length > 0) {
    if (lines.length === 0) lines.push('🔎 **原系统基线数据模型现状（只读查询，未修改草案）**：')
    for (const m of matchedModels.slice(0, 3)) {
      const desc = (m.fields ?? [])
        .map(f => `\`${f.name}\`: ${f.type?.name ?? f.type?.kind ?? 'any'}${f.required ? '*' : '?'}`)
        .join('、')
      lines.push(`- 模型 **\`${m.name}\`**（${(m.fields ?? []).length} 个字段）：${desc || '无字段'}`)
    }
  }

  // 2. 检查是否在询问路由/接口列表
  const asksRoutes = /(?:路由|接口|api|endpoint|路径|方法)/i.test(s)
  if (asksRoutes || (lines.length === 0 && /(?:字段|模型|结构|基线|清单)/.test(s))) {
    if (lines.length === 0) lines.push(`🔎 **原系统基线契约总览（\`${baselineContract?.name || 'service'}\`，只读查询）**：`)
    if (operations.length > 0) {
      lines.push(`- **基线路由（${operations.length} 条）**：`)
      for (const op of operations.slice(0, 8)) {
        const params = (op.params ?? []).map(p => `${p.in}:${p.name}${p.required ? '*' : ''}`).join(', ')
        lines.push(`  - \`${op.method} ${op.path}\`（\`${op.id}\`${params ? `，参数: ${params}` : ''}）`)
      }
    }
    if (matchedModels.length === 0 && models.length > 0) {
      lines.push(`- **基线模型（${models.length} 个）**：${models.map(m => `\`${m.name}\`(${(m.fields ?? []).length}字段)`).join('、')}`)
    }
  }

  return lines.length > 0 ? lines.join('\n') : null
}
