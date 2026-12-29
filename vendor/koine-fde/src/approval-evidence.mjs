/**
 * 会后方案审批与会议内容证据链关联引擎。
 *
 * 为 FDE 会后签发台中的每一条待审批契约改动（ChangeOp），自动关联：
 * 1. 直接决策溯源（ontologyItems 绑定的发言原话、说话人与时间戳）
 * 2. 相关会议上下文（命中字段/路径/语义关键词的讨论发言、紧随其后的业务拍板与 ⭐ 标星重点）
 * 3. 完整会议录音跳转锚点（recordingId + audioOffsetMs，支持审批时一键回听原声）
 * 4. 关联的演示文稿页码（PPT 第 N 页）与现场标注/截屏证据（红圈/联动/批注）
 *
 * @module koine-fde/approval-evidence
 */

/** 将 Koine 字段类型（字符串或 AST 对象）格式化为可读文本。 */
export function formatOpType(type) {
  if (!type) return 'string'
  if (typeof type === 'string') return type
  if (typeof type === 'object') {
    if (type.kind === 'primitive' && type.name) return type.name
    if (type.kind === 'scalar' && type.name) return type.name
    if (type.kind === 'array') return `array<${formatOpType(type.item || type.items)}>`
    if (type.kind === 'ref' && (type.target || type.name)) return type.target || type.name
    if (type.name) return String(type.name)
    if (type.type) return formatOpType(type.type)
  }
  return 'string'
}

/** 生成单条 ChangeOp 的人类可读中文标题与标准键名。 */
export function describeApprovalOp(op) {
  if (!op || typeof op !== 'object') return { key: '', label: '未知改动', tokens: [] }
  switch (op.op) {
    case 'add_field': {
      const name = op.field?.name || ''
      const key = `${op.model}.${name}`
      return {
        key,
        label: `新增字段 ${key} (${formatOpType(op.field?.type)}${op.field?.required ? '，必填' : '，可选'})`,
        tokens: buildSemanticTokens(name, op.model, op.field?.description),
      }
    }
    case 'modify_field': {
      const key = `${op.model}.${op.fieldName}`
      return {
        key,
        label: `修改字段 ${key}`,
        tokens: buildSemanticTokens(op.fieldName, op.model),
      }
    }
    case 'remove_field': {
      const key = `${op.model}.${op.fieldName}`
      return {
        key,
        label: `删除字段 ${key}`,
        tokens: buildSemanticTokens(op.fieldName, op.model),
      }
    }
    case 'add_model':
      return {
        key: op.name || '',
        label: `新增模型 ${op.name}`,
        tokens: buildSemanticTokens(op.name),
      }
    case 'add_operation': {
      const method = String(op.method || 'POST').toUpperCase()
      const key = `${method} ${op.path}`
      return {
        key,
        label: `新增接口 ${key}${op.summary ? `（${op.summary}）` : ''}`,
        tokens: buildSemanticTokens(op.path, op.id, op.summary),
      }
    }
    case 'add_param': {
      const pName = op.param?.name || ''
      const scope = op.operationId === '*' ? '全部接口' : (op.operationId || op.path || '接口')
      return {
        key: `Header ${pName}`,
        label: `为 ${scope} 新增参数 ${pName}`,
        tokens: buildSemanticTokens(pName, op.operationId, op.path),
      }
    }
    case 'set_security':
      return {
        key: op.scheme?.name || 'security',
        label: `调整鉴权方案 ${op.scheme?.name || ''}`,
        tokens: buildSemanticTokens(op.scheme?.name, '鉴权', '认证', 'token'),
      }
    default:
      return {
        key: op.op,
        label: op.op,
        tokens: [op.op],
      }
  }
}

/** 常见工程英文标识与中文业务词双向语义锚点，帮助纯大白话会议发言也能精准匹配到具体字段改动。 */
const SEMANTIC_ALIASES = [
  { re: /priority|urgent|vip_tier|vip/i, words: ['急单', '优先', '置顶', 'vip', '加急', '三档', '大客户'] },
  { re: /cancel|cancelled_by|cancel_reason/i, words: ['取消', '退单', '撤单', '谁取消', '取消原因', '已发货', '售后退款'] },
  { re: /channel/i, words: ['渠道', '来源', '归因', '投放'] },
  { re: /risk/i, words: ['风控', '风险', '拦截', '复核'] },
  { re: /currency/i, words: ['币种', '多币种', '海外', '美元', '汇率'] },
  { re: /refund|reverse/i, words: ['退款', '冲正', '售后'] },
  { re: /netting|sub_ledger/i, words: ['轧差', '子账簿', '清分', 't+1'] },
  { re: /tenant/i, words: ['租户', '多租户', '商户隔离'] },
  { re: /idempotency/i, words: ['幂等', '防重', '重复提交'] },
  { re: /remark|tag|coupon/i, words: ['备注', '标签', '优惠券'] },
]

function buildSemanticTokens(...parts) {
  const tokens = new Set()
  const joined = parts.filter(Boolean).join(' ')
  for (const raw of parts) {
    const str = String(raw ?? '').trim()
    if (!str) continue
    if (str.length >= 2) tokens.add(str.toLowerCase())
    for (const seg of str.split(/[/{}.\s_-]+/)) {
      if (seg.length >= 3 && !['orders', 'order', 'post', 'get', 'put', 'delete', 'id'].includes(seg.toLowerCase())) {
        tokens.add(seg.toLowerCase())
      }
    }
  }
  for (const group of SEMANTIC_ALIASES) {
    if (group.re.test(joined)) {
      for (const w of group.words) tokens.add(w.toLowerCase())
    }
  }
  return [...tokens]
}

/**
 * 为当前提案的全部 ChangeOps 构建「待审批改动 ↔ 会议内容（原话/上下文/录音/PPT页/标注）」证据链。
 */
export function buildApprovalEvidence({
  changeOps = [],
  messages = [],
  ontologyItems = [],
  deck = null,
  annotations = [],
  recordings = [],
} = {}) {
  if (!Array.isArray(changeOps) || changeOps.length === 0) return []

  const msgById = new Map(messages.map(m => [m.id, m]))
  const msgIdxById = new Map(messages.map((m, idx) => [m.id, idx]))
  const playableRecIds = new Set(
    (recordings ?? []).filter(r => r.status === 'ready' && r.sizeBytes > 0).map(r => r.id),
  )
  const humanMsgs = messages.filter(m => ['business', 'engineer', 'fde'].includes(m.role))

  const toEvidenceMsg = (m, matchReason) => {
    const recId = m.meta?.recordingId
    const hasAudio = Boolean(recId && playableRecIds.has(recId) && Number.isFinite(Number(m.meta?.audioOffsetMs)))
    return {
      messageId: m.id,
      speaker: m.speaker,
      role: m.role,
      content: m.content,
      createdAt: m.createdAt,
      pinned: Boolean(m.meta?.pinned),
      matchReason,
      ...(hasAudio ? { recordingId: recId, audioOffsetMs: Number(m.meta.audioOffsetMs) } : {}),
    }
  }

  return changeOps.map((op, opIndex) => {
    const info = describeApprovalOp(op)
    const keyLower = info.key.toLowerCase()
    const picked = new Map() // messageId -> evidenceMsg

    // 1. 直接溯源：命中同标题的 active 本体条目
    const matchedOnts = ontologyItems.filter(i => {
      if (i.status === 'superseded') return false
      const t = String(i.title ?? '').toLowerCase()
      return t === keyLower || (keyLower.length >= 4 && t.includes(keyLower))
    })

    for (const ont of matchedOnts) {
      if (ont.provenanceMessageId && msgById.has(ont.provenanceMessageId)) {
        const m = msgById.get(ont.provenanceMessageId)
        if (!picked.has(m.id)) picked.set(m.id, toEvidenceMsg(m, '直接决策溯源'))
      }
    }

    // 2. 建议方案卡上下文与紧随拍板发言：如果某条直接溯源是客户提出模糊需求，把其后 4 条内的标星/拍板也关联上
    for (const evId of [...picked.keys()]) {
      const idx = msgIdxById.get(evId)
      if (idx === undefined) continue
      for (let j = idx + 1; j < Math.min(messages.length, idx + 7); j++) {
        const follow = messages[j]
        if (!['business', 'engineer', 'fde'].includes(follow.role)) continue
        const low = follow.content.toLowerCase()
        const hitToken = info.tokens.some(tk => low.includes(tk))
        if (follow.meta?.pinned && hitToken && !picked.has(follow.id)) {
          picked.set(follow.id, toEvidenceMsg(follow, '⭐ 标星拍板口径'))
        } else if (hitToken && /(?:确认|拍板|可以|够用|不能|只能|兼容|就按|同意|没问题)/.test(follow.content) && !picked.has(follow.id)) {
          picked.set(follow.id, toEvidenceMsg(follow, '业务确认/拍板'))
        }
      }
    }

    // 3. 语义关键词扫描：补充全会议中提及该字段/接口/业务语义的讨论发言（优先标星）
    const semanticHits = []
    for (const m of humanMsgs) {
      if (picked.has(m.id)) continue
      const low = m.content.toLowerCase()
      const hitCount = info.tokens.filter(tk => low.includes(tk)).length
      if (hitCount > 0) {
        semanticHits.push({ msg: m, score: hitCount + (m.meta?.pinned ? 3 : 0) })
      }
    }
    semanticHits.sort((a, b) => b.score - a.score)
    for (const h of semanticHits.slice(0, 3)) {
      if (picked.size >= 5) break
      picked.set(h.msg.id, toEvidenceMsg(h.msg, h.msg.meta?.pinned ? '⭐ 关联重点发言' : '相关讨论上下文'))
    }

    // 按会议发生时间排序，直接溯源与标星清晰标注
    const relatedMessages = [...picked.values()].sort(
      (a, b) => (msgIdxById.get(a.messageId) ?? 0) - (msgIdxById.get(b.messageId) ?? 0),
    )

    // 4. 关联演示文档页（PPT 第 N 页）与现场标注/截图
    const relatedSlides = []
    if (deck?.slides?.length) {
      for (const slide of deck.slides) {
        const slideCorpus = `${slide.title}\n${(slide.bullets ?? []).join('\n')}\n${slide.notes ?? ''}`.toLowerCase()
        if (info.tokens.some(tk => slideCorpus.includes(tk))) {
          relatedSlides.push({
            number: slide.number,
            title: slide.title,
            systems: slide.systems ?? [],
            notes: slide.notes || '',
          })
        }
      }
    }

    const slideNums = new Set(relatedSlides.map(s => s.number))
    const relatedAnnotations = (annotations ?? [])
      .filter(a => {
        if (a.tag === 'out_of_scope') return false
        const annText = `${a.note || ''} ${a.aiSummary || ''} ${(a.relatedSystems ?? []).join(' ')}`.toLowerCase()
        return info.tokens.some(tk => annText.includes(tk))
          || (a.tag === 'downstream' && slideNums.has(Number(a.slideNumber)))
          || (a.hasImage && slideNums.has(Number(a.slideNumber)))
      })
      .slice(0, 3)

    const primary = relatedMessages[0] ?? null
    return {
      opIndex,
      opKey: info.key,
      opLabel: info.label,
      hasPinned: relatedMessages.some(m => m.pinned),
      primarySpeaker: primary?.speaker || matchedOnts[0]?.provenanceSpeaker || '',
      primaryQuote: primary?.content || matchedOnts[0]?.provenanceQuote || '',
      primaryMessageId: primary?.messageId || matchedOnts[0]?.provenanceMessageId || '',
      relatedMessages,
      relatedSlides: relatedSlides.slice(0, 2),
      relatedAnnotations,
    }
  })
}
