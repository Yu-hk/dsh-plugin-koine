/**
 * Koine-FDE 会后复盘引擎（全局决策梳理 × 遗漏需求二次审计 × 30B 意图教师蒸馏）。
 *
 * 双模运行：
 * - 本地 Ollama (Qwen3-30B-A3B / OpenAI 兼容模型) 在线时：带整场完整上下文做上帝视角深度复盘与意图教师复核；
 * - 离线 / 无 LLM 时：由确定性启发式审计引擎无缝兜底产出完整 4 板块结构化复盘与 `MEETING-REVIEW.md`。
 *
 * @module koine-fde/review-engine
 */

import { INTENT_LABELS } from './intent-client.mjs'

const NFR_MISSED_PATTERNS = [
  { re: /(?:超时|timeout|毫秒|ms\b|响应时间|延迟|sla|p99)/i, title: '性能与超时约束', category: 'rule' },
  { re: /(?:脱敏|加密|隐私|手机号|身份证|安全|越权|鉴权|权限|audit|审计日志|pci-dss|合规留痕)/i, title: '安全与数据脱敏约束', category: 'rule' },
  { re: /(?:幂等|idempotency-key|防重|重复提交|并发重试|限流|熔断|降级|并发锁|tcc|柔性事务|补偿)/i, title: '幂等性与高可用约束', category: 'rule' },
  { re: /(?:灰度切流|灰度降级|回滚|双写|兼容老版本|老客户端|兜底方案|字段默认值)/i, title: '平滑迁移与向后兼容约束', category: 'rule' },
  { re: /(?:对账单|对账导出|报表导出|回调通知|事件通知|消息通知|webhook|异步队列|轧差|冲正|备付金|二级子账簿|清分|t\+1)/i, title: '下游集成与清分对账诉求', category: 'operation' },
]

const ACTION_COMMITMENT_RE = /(?:会后|回头|稍后|明天|下周|周[一二三四五]|今天下班前|发群|拉群|补一下|确认一下|核对|同步|跟进|安排|排期|联调|压测|补充|整理)/

/** 格式化毫秒偏移为 MM:SS。 */
function formatOffset(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(Number(ms))) return ''
  const totalSec = Math.max(0, Math.floor(Number(ms) / 1000))
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** 构造整场会议的离线确定性复盘（零依赖、可作为 30B 复盘的基础锚点与离线兜底）。 */
function buildHeuristicReview({ session, messages, ontologyItems, proposal }) {
  const humanMsgs = (messages ?? []).filter(m => ['business', 'engineer', 'fde'].includes(m.role))
  const msgById = new Map(humanMsgs.map(m => [m.id, m]))
  const activeOnt = (ontologyItems ?? []).filter(i => i.status === 'active')
  const supersededOnt = (ontologyItems ?? []).filter(i => i.status === 'superseded')
  const openQuestions = activeOnt.filter(i => i.category === 'question')

  const counts = proposal?.drift?.counts ?? { breaking: 0, additive: 0, cosmetic: 0 }
  const removed = proposal?.drift?.removed ?? { routes: 0, models: 0 }
  const breakingTotal = Number(counts.breaking || 0) + Number(removed.routes || 0) + Number(removed.models || 0)
  const speakers = [...new Set(humanMsgs.map(m => m.speaker).filter(Boolean))]

  // 1. 决策清单（区分最终采纳 vs 已被推翻的旧方案）
  const decisions = []
  for (const item of activeOnt.filter(i => i.category !== 'question')) {
    const src = item.provenanceMessageId ? msgById.get(item.provenanceMessageId) : null
    decisions.push({
      title: item.title,
      detail: item.detail,
      status: 'adopted',
      owner: item.provenanceSpeaker || src?.speaker || '参会团队',
      messageId: src?.id || item.provenanceMessageId || null,
      recordingId: src?.meta?.recordingId || null,
      audioOffsetMs: src?.meta?.audioOffsetMs ?? null,
    })
  }
  for (const item of supersededOnt.slice(-5)) {
    const src = item.provenanceMessageId ? msgById.get(item.provenanceMessageId) : null
    decisions.push({
      title: item.title,
      detail: `已撤回/替代：${item.detail}`,
      status: 'superseded',
      owner: item.provenanceSpeaker || src?.speaker || '参会团队',
      messageId: src?.id || item.provenanceMessageId || null,
      recordingId: src?.meta?.recordingId || null,
      audioOffsetMs: src?.meta?.audioOffsetMs ?? null,
    })
  }

  // 2. 会后待办事项（未闭环问题 + 发言中的承诺跟进）
  const actionItems = []
  const seenActionMsg = new Set()
  for (const q of openQuestions) {
    const src = q.provenanceMessageId ? msgById.get(q.provenanceMessageId) : null
    if (src?.id) seenActionMsg.add(src.id)
    actionItems.push({
      task: `待澄清闭环：${q.title} — ${q.detail}`,
      owner: q.provenanceSpeaker || '业务方 / FDE',
      priority: 'high',
      messageId: src?.id || null,
      recordingId: src?.meta?.recordingId || null,
      audioOffsetMs: src?.meta?.audioOffsetMs ?? null,
    })
  }
  for (const m of humanMsgs) {
    if (seenActionMsg.has(m.id)) continue
    if (ACTION_COMMITMENT_RE.test(m.content) && m.content.length >= 10) {
      seenActionMsg.add(m.id)
      actionItems.push({
        task: m.content.slice(0, 90),
        owner: m.speaker,
        priority: /(?:必须|紧急|今天|明天|上线|红牌|阻断)/.test(m.content) ? 'high' : 'medium',
        messageId: m.id,
        recordingId: m.meta?.recordingId || null,
        audioOffsetMs: m.meta?.audioOffsetMs ?? null,
      })
    }
  }
  if (breakingTotal > 0) {
    actionItems.unshift({
      task: `消除 ${breakingTotal} 项 Koine Breaking 破坏性漂移后再进入审批生成`,
      owner: '研发架构 / FDE',
      priority: 'high',
      messageId: null,
      recordingId: null,
      audioOffsetMs: null,
    })
  }

  // 3. 遗漏需求二次审计（扫描被静默跳过或未被正式本体覆盖的隐含约束；未闭环的 question 不算已覆盖）
  const coveredMsgIds = new Set(
    (ontologyItems ?? [])
      .filter(i => i.status === 'active' && i.category !== 'question')
      .map(i => i.provenanceMessageId)
      .filter(Boolean),
  )
  const missedRequirements = []
  const intentDistillation = []

  for (const m of humanMsgs) {
    const text = String(m.content ?? '').trim()
    const predIntent = m.meta?.intent?.intent || ''
    const wasSkipped = Boolean(m.meta?.intent?.shouldSkipLlm)
    // 开场自我介绍与纯只读基线查询不属于遗漏的工程约束，跳过静态审计误报
    if (predIntent === 'SPEAKER_INTRO' || predIntent === 'BASELINE_QA') continue

    // 扫描隐含非功能约束（超时/脱敏/幂等/灰度/对账）或被静默跳过的业务线索
    for (const pat of NFR_MISSED_PATTERNS) {
      if (pat.re.test(text) && !coveredMsgIds.has(m.id)) {
        missedRequirements.push({
          title: pat.title,
          reason: wasSkipped
            ? '该条发言在会中被意图路由静默跳过，但包含关键工程/业务约束，建议复核补录。'
            : '发言提及了隐含的非功能或集成约束，当前尚未沉淀到契约变更清单中。',
          speaker: m.speaker,
          quote: text,
          suggestedPrompt: `请根据「${m.speaker}」在会中提到的要求补充契约规则：${text}`,
          messageId: m.id,
          recordingId: m.meta?.recordingId || null,
          audioOffsetMs: m.meta?.audioOffsetMs ?? null,
        })
        // 若当时被误标为闲聊静默，同时生成一条高价值意图蒸馏纠偏候选！
        if (predIntent === 'CHITCHAT_ADMIN') {
          intentDistillation.push({
            messageId: m.id,
            speaker: m.speaker,
            text,
            predictedIntent: predIntent,
            suggestedIntent: 'VAGUE_REQ',
            reason: `包含「${pat.title}」业务/工程诉求，不应被静默归为闲聊`,
          })
        }
        break
      }
    }

    // 扫描显式契约变更动作却未被判成 CONTRACT_MUTATION 的潜在意图分歧（严格排除只读基线问句 BASELINE_QA）
    const isReadOnlyQuestion = predIntent === 'BASELINE_QA'
      && /[？?]|(?:有哪些|什么类型|是不是|允许为空|确认一下|查一下|帮我看一下)/.test(text)
      && !/(?:新增字段|删除字段|去掉字段|改成|修改字段|撤回)/.test(text)
    if (
      predIntent
      && predIntent !== 'CONTRACT_MUTATION'
      && !isReadOnlyQuestion
      && /(?:新增字段|加个字段|删除字段|去掉字段|移除字段|改成|修改字段|撤回|请求头|POST \/|PUT \/|PATCH \/|DELETE \/|`[A-Za-z_][\w.-]*`)/.test(text)
    ) {
      if (!intentDistillation.some(d => d.messageId === m.id)) {
        intentDistillation.push({
          messageId: m.id,
          speaker: m.speaker,
          text,
          predictedIntent: predIntent,
          suggestedIntent: 'CONTRACT_MUTATION',
          reason: '包含明确字段/路由或契约结构变更表达，应路由至契约变更通道',
        })
      }
    }
  }

  const summary = [
    `本场「${session.title}」共 ${speakers.length} 位参会人、${humanMsgs.length} 条有效发言；`,
    `沉淀 ${decisions.filter(d => d.status === 'adopted').length} 项采纳结论`,
    `（契约变更 ${proposal?.changeOps?.length ?? 0} 项，Breaking=${breakingTotal}，Additive=${counts.additive ?? 0}），`,
    `识别出 ${actionItems.length} 项会后待办、${missedRequirements.length} 项潜在遗漏约束`,
    intentDistillation.length > 0 ? `与 ${intentDistillation.length} 条意图模型难样本。` : '。',
  ].join('')

  return {
    engine: 'heuristic',
    summary,
    stats: {
      speakersCount: speakers.length,
      humanMessages: humanMsgs.length,
      adoptedDecisions: decisions.filter(d => d.status === 'adopted').length,
      openActions: actionItems.length,
      missedCount: missedRequirements.length,
      distillationCount: intentDistillation.length,
      breakingCount: breakingTotal,
      additiveCount: Number(counts.additive || 0),
    },
    decisions,
    actionItems,
    missedRequirements,
    intentDistillation,
  }
}

/** 调用本地 Ollama / OpenAI 兼容模型做全局上帝视角会后复盘与意图教师蒸馏。 */
async function enhanceReviewWithLlm({ session, messages, proposal, baseReview, llmConfig }) {
  const useOpenAi = llmConfig?.mode === 'openai'
    || (llmConfig?.mode === 'auto' && typeof llmConfig?.apiKey === 'string' && llmConfig.apiKey.length > 0)
  if (!useOpenAi) return baseReview

  const humanMsgs = (messages ?? []).filter(m => ['business', 'engineer', 'fde'].includes(m.role)).slice(-40)
  if (humanMsgs.length === 0) return baseReview

  const url = String(llmConfig.baseUrl ?? '').toLowerCase()
  const model = String(llmConfig.model ?? '').toLowerCase()
  const isLocalQwen3 = (url.includes('127.0.0.1:11434') || url.includes('localhost:11434')) && model.includes('qwen3')

  const transcriptLines = humanMsgs.map((m, idx) => {
    const pred = m.meta?.intent?.intent || 'UNKNOWN'
    return `[#${idx + 1} id=${m.id} pred_intent=${pred}] ${m.speaker}: ${m.content}`
  }).join('\n')

  const systemPrompt = [
    '你是 Koine-FDE 的资深架构复盘专家，同时担任轻量意图分类模型（6 通道）的离线教师模型。',
    '请基于整场会议完整对话、当前契约草案和初步统计，输出一份严格 JSON 格式的会后深度复盘：',
    '合法意图仅限：CHITCHAT_ADMIN, SPEAKER_INTRO, BASELINE_QA, VAGUE_REQ, CONTRACT_MUTATION, DECISION_APPROVAL。',
    'JSON 字段结构：',
    '{',
    '  "summary": "2~3 句简洁精准的全局会议复盘总结",',
    '  "actionItems": [{"task": "具体会后待办", "owner": "责任人", "priority": "high|medium", "messageId": "对应id或null"}],',
    '  "missedRequirements": [{"title": "潜在遗漏需求或隐含约束标题", "reason": "为何重要及为何可能漏掉", "messageId": "对应id"}],',
    '  "intentDistillation": [{"messageId": "原预测有误的发言id", "suggestedIntent": "正确6分类之一", "reason": "简短纠偏理由"}]',
    '}',
    '规则：仅在原 pred_intent 明显有误时才填入 intentDistillation；严禁编造不存在的 messageId；仅输出合法 JSON。',
  ].join('\n')

  const userPrompt = [
    `项目会话：${session.title}（框架：${session.framework}）`,
    `当前契约 ChangeOps 数量：${proposal?.changeOps?.length ?? 0}，Drift：${JSON.stringify(proposal?.drift?.counts ?? {})}`,
    `完整会议记录：\n${transcriptLines}`,
    ...(isLocalQwen3 ? ['/no_think'] : []),
  ].join('\n\n')

  try {
    const endpoint = `${String(llmConfig.baseUrl).replace(/\/+$/, '')}/chat/completions`
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${llmConfig.apiKey || 'ollama'}`,
      },
      body: JSON.stringify({
        model: llmConfig.model,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        ...(isLocalQwen3 ? { reasoning_effort: 'none' } : {}),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(45_000),
    })
    if (!response.ok) return baseReview
    const data = await response.json()
    const raw = String(data?.choices?.[0]?.message?.content ?? '{}')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/^```json\s*/i, '')
      .replace(/```\s*$/, '')
      .trim()
    const parsed = JSON.parse(raw)

    const msgById = new Map(humanMsgs.map(m => [m.id, m]))

    // 合并 LLM 发现的新待办、遗漏需求与教师意图蒸馏纠偏（全部做严格字段与 messageId 校验）
    const mergedActions = [...baseReview.actionItems]
    for (const a of (Array.isArray(parsed.actionItems) ? parsed.actionItems : [])) {
      const task = String(a?.task ?? '').trim()
      if (!task || mergedActions.some(x => x.task === task)) continue
      const src = a.messageId ? msgById.get(String(a.messageId)) : null
      mergedActions.push({
        task,
        owner: String(a.owner || src?.speaker || '参会团队'),
        priority: a.priority === 'high' ? 'high' : 'medium',
        messageId: src?.id || null,
        recordingId: src?.meta?.recordingId || null,
        audioOffsetMs: src?.meta?.audioOffsetMs ?? null,
      })
    }

    const mergedMissed = [...baseReview.missedRequirements]
    for (const m of (Array.isArray(parsed.missedRequirements) ? parsed.missedRequirements : [])) {
      const src = m?.messageId ? msgById.get(String(m.messageId)) : null
      const title = String(m?.title ?? '').trim()
      if (!title || !src) continue
      if (mergedMissed.some(x => x.messageId === src.id)) continue
      mergedMissed.push({
        title,
        reason: String(m.reason || '本地大模型全局复盘发现的潜在遗漏约束'),
        speaker: src.speaker,
        quote: src.content,
        suggestedPrompt: `请根据「${src.speaker}」在会中提到的要求补充契约规则：${src.content}`,
        messageId: src.id,
        recordingId: src.meta?.recordingId || null,
        audioOffsetMs: src.meta?.audioOffsetMs ?? null,
      })
    }

    const mergedDistill = [...baseReview.intentDistillation]
    for (const d of (Array.isArray(parsed.intentDistillation) ? parsed.intentDistillation : [])) {
      const src = d?.messageId ? msgById.get(String(d.messageId)) : null
      const suggested = String(d?.suggestedIntent ?? '').trim()
      if (!src || !Object.hasOwn(INTENT_LABELS, suggested)) continue
      const predicted = String(src.meta?.intent?.intent ?? '')
      if (predicted === suggested) continue
      if (mergedDistill.some(x => x.messageId === src.id)) continue
      mergedDistill.push({
        messageId: src.id,
        speaker: src.speaker,
        text: src.content,
        predictedIntent: predicted,
        suggestedIntent: suggested,
        reason: String(d.reason || `${llmConfig.model} 全局复核建议纠偏`),
      })
    }

    return {
      ...baseReview,
      engine: `teacher-llm:${llmConfig.model}`,
      summary: typeof parsed.summary === 'string' && parsed.summary.trim().length > 8
        ? parsed.summary.trim()
        : baseReview.summary,
      actionItems: mergedActions,
      missedRequirements: mergedMissed,
      intentDistillation: mergedDistill,
      stats: {
        ...baseReview.stats,
        openActions: mergedActions.length,
        missedCount: mergedMissed.length,
        distillationCount: mergedDistill.length,
      },
    }
  } catch {
    return baseReview
  }
}

/** 渲染结构化复盘为可导出/推送的 Markdown 文档（MEETING-REVIEW.md）。 */
export function renderReviewMarkdown(session, review) {
  const lines = [
    `# 会后工程复盘报告 · ${session.title}`,
    '',
    `- **原系统**：\`${session.sourcePath}\`（框架：\`${session.framework}\`）`,
    `- **复盘引擎**：\`${review.engine}\``,
    `- **统计概览**：参会人 ${review.stats?.speakersCount ?? 0} 位 · 发言 ${review.stats?.humanMessages ?? 0} 条 · 采纳决策 ${review.stats?.adoptedDecisions ?? 0} 项 · Breaking ${review.stats?.breakingCount ?? 0} / Additive ${review.stats?.additiveCount ?? 0}`,
    '',
    '## 1. 执行摘要',
    review.summary || '（无）',
    '',
    '## 2. 会议决策与演进结论',
  ]

  if ((review.decisions ?? []).length === 0) {
    lines.push('- 暂无已沉淀的契约与业务本体结论。')
  } else {
    for (const d of review.decisions) {
      const ts = d.audioOffsetMs !== null && d.audioOffsetMs !== undefined ? ` [原声 ${formatOffset(d.audioOffsetMs)}]` : ''
      const tag = d.status === 'superseded' ? '~~已撤回~~' : '✅ 已采纳'
      lines.push(`- ${tag} **${d.title}**（${d.owner}${ts}）：${d.detail}`)
    }
  }

  lines.push('', '## 3. 会后待办与未闭环事项')
  if ((review.actionItems ?? []).length === 0) {
    lines.push('- 本场会议全部需求已闭环，无遗留待办。')
  } else {
    for (const a of review.actionItems) {
      const pri = a.priority === 'high' ? '🔴 高' : '🟡 中'
      const ts = a.audioOffsetMs !== null && a.audioOffsetMs !== undefined ? ` [原声 ${formatOffset(a.audioOffsetMs)}]` : ''
      lines.push(`- [ ] [${pri}] **${a.owner}**${ts}：${a.task}`)
    }
  }

  lines.push('', '## 4. 遗漏需求二次审计（防漏检复核）')
  if ((review.missedRequirements ?? []).length === 0) {
    lines.push('- 未检测到被静默跳过或遗漏的隐含工程约束。')
  } else {
    for (const m of review.missedRequirements) {
      const ts = m.audioOffsetMs !== null && m.audioOffsetMs !== undefined ? ` [原声 ${formatOffset(m.audioOffsetMs)}]` : ''
      lines.push(`- ⚠️ **${m.title}**（${m.speaker}${ts}）：${m.reason}`)
      lines.push(`  > 原话：“${m.quote}”`)
    }
  }

  lines.push('', '## 5. 意图模型教师蒸馏候选（反哺本地 CPU 路由）')
  if ((review.intentDistillation ?? []).length === 0) {
    lines.push('- 本场 CPU 意图路由与全局复盘高度一致，无需纠偏样本。')
  } else {
    for (const d of review.intentDistillation) {
      const fromLabel = INTENT_LABELS[d.predictedIntent] || d.predictedIntent || '未知'
      const toLabel = INTENT_LABELS[d.suggestedIntent] || d.suggestedIntent
      lines.push(`- 🎯 \`${fromLabel}\` → **\`${toLabel}\`**（${d.reason}）：「${d.text}」`)
    }
  }

  lines.push('', '---', '*Generated locally by **Koine-FDE** — Contract-gated meeting-to-code workbench.*')
  return `${lines.join('\n')}\n`
}

/**
 * 为指定会议生成完整会后复盘报告（支持 30B 深度复核与离线确定性兜底）。
 */
export async function generateMeetingReview({ session, messages, ontologyItems, proposal, llmConfig }) {
  const baseReview = buildHeuristicReview({ session, messages, ontologyItems, proposal })
  const finalReview = await enhanceReviewWithLlm({
    session,
    messages,
    proposal,
    baseReview,
    llmConfig,
  })
  const markdown = renderReviewMarkdown(session, finalReview)
  return {
    ...finalReview,
    markdown,
  }
}
