/**
 * FDE 模糊业务需求翻译与「建议方案卡（Suggested Proposal Card）」引擎。
 *
 * 解决真实 FDE 现场的核心痛点：
 * 客户/业务老板不会口述英文变量名和 HTTP 路由，而是描述“VIP 急单要排前面、客服查不到取消原因、老 App 不能崩”等模糊效果。
 * 本模块在不违背「零抢跑（不擅自改动正式契约草案）」红线的前提下，主动替 FDE 推演：
 * 1. 对齐原系统命名风格（snake_case / camelCase）的向后兼容候选 ChangeOps；
 * 2. 可直接照着念给客户听的「大白话业务选择题」追问话术；
 * 3. FDE 在会议中一眼确认，勾选后点击「采纳进草案」即刻进入 Koine 门禁校验与代码生成。
 *
 * @module koine-fde/suggestion-engine
 */

import { randomUUID } from 'node:crypto'

/** 探测原系统主实体模型（优先 Order 或首个非 Request/Response 实体）。 */
function detectPrimaryModel(baselineContract) {
  const models = (baselineContract?.models ?? []).filter(m => !m.kind || m.kind === 'object')
  return models.find(m => !/request|input|response/i.test(m.name)) ?? models[0] ?? null
}

/** 探测原系统字段命名风格（snake_case vs camelCase），让建议字段与老库 100% 一致。 */
function detectNamingStyle(baselineContract) {
  let snake = 0
  let camel = 0
  for (const m of baselineContract?.models ?? []) {
    for (const f of m.fields ?? []) {
      const n = String(f?.name ?? '')
      if (n.includes('_')) snake++
      else if (/[a-z][A-Z]/.test(n)) camel++
    }
  }
  return camel > snake ? 'camel' : 'snake'
}

function formatFieldName(snakeName, style) {
  if (style !== 'camel') return snakeName
  return snakeName.replace(/_([a-z])/g, (_, ch) => ch.toUpperCase())
}

/** 探测基线中用于路径的主键名（如 order_id / id）。 */
function detectIdParamName(baselineContract, modelName) {
  for (const op of baselineContract?.operations ?? []) {
    const p = (op.params ?? []).find(x => x.in === 'path')
    if (p?.name) return p.name
  }
  return `${String(modelName || 'order').toLowerCase()}_id`
}

/** 探测基线资源路径前缀（如 /orders）。 */
function detectResourcePrefix(baselineContract, modelName) {
  for (const op of baselineContract?.operations ?? []) {
    const seg = String(op.path ?? '').split('/').filter(Boolean)[0]
    if (seg && !seg.startsWith('{')) return `/${seg}`
  }
  return `/${String(modelName || 'order').toLowerCase()}s`
}

/** 校验某字段是否已存在于基线或当前已累积草案中，避免重复建议。 */
function isFieldAlreadyPresent(modelName, fieldName, baselineContract, currentOps = []) {
  const m = (baselineContract?.models ?? []).find(x => x.name === modelName)
  if (m?.fields?.some(f => f.name.toLowerCase() === fieldName.toLowerCase())) return true
  return currentOps.some(op => op.op === 'add_field' && op.model === modelName && op.field?.name?.toLowerCase() === fieldName.toLowerCase())
}

function isRouteAlreadyPresent(method, path, baselineContract, currentOps = []) {
  const up = method.toUpperCase()
  if ((baselineContract?.operations ?? []).some(o => o.method?.toUpperCase() === up && o.path === path)) return true
  return currentOps.some(op => op.op === 'add_operation' && op.method?.toUpperCase() === up && op.path === path)
}

function isHeaderAlreadyPresent(headerName, baselineContract, currentOps = []) {
  const low = headerName.toLowerCase()
  if ((baselineContract?.operations ?? []).some(o => (o.params ?? []).some(p => p.in === 'header' && p.name?.toLowerCase() === low))) {
    return true
  }
  return currentOps.some(op => op.op === 'add_param' && op.param?.in === 'header' && op.param?.name?.toLowerCase() === low)
}

/** 人类可读的单条建议变更描述（用于卡片 UI 勾选列表）。 */
export function describeProposedOp(op) {
  if (!op || typeof op !== 'object') return ''
  if (op.op === 'add_field') {
    const f = op.field ?? {}
    const typeName = f.type?.name ?? f.type?.kind ?? 'string'
    const reqText = f.required ? '必填' : '可选可空'
    return `在 ${op.model} 新增${reqText}字段 ${f.name} (${typeName})`
  }
  if (op.op === 'add_operation') {
    return `新增接口 ${String(op.method || 'POST').toUpperCase()} ${op.path}${op.summary ? `（${op.summary}）` : ''}`
  }
  if (op.op === 'add_param') {
    const p = op.param ?? {}
    const scope = op.operationId && op.operationId !== '*' ? `接口 ${op.operationId}` : '接口'
    return `为${scope}新增${p.required ? '必填' : '可选'}请求头 ${p.name}`
  }
  if (op.op === 'set_security') {
    return `启用安全鉴权方案 ${op.scheme?.name || 'bearerAuth'}`
  }
  if (op.op === 'modify_field') {
    return `调整既有字段 ${op.model}.${op.fieldName}（注意兼容风险）`
  }
  if (op.op === 'remove_field') {
    return `删除既有字段 ${op.model}.${op.fieldName}（存在破坏风险）`
  }
  return `${op.op}`
}

/**
 * 确定性 FDE 业务效果 → 零破坏技术方案推演器。
 * 覆盖真实客户会议中最常见的 10 大类“纯大白话功能/效果需求”。
 */
export function buildDeterministicSuggestion({ text, baselineContract, currentOps = [], deckContext = null }) {
  const raw = String(text ?? '').trim()
  if (raw.length < 4) return null

  const primaryModel = detectPrimaryModel(baselineContract)
  const modelName = primaryModel?.name ?? 'Order'
  const style = detectNamingStyle(baselineContract)
  const idParam = detectIdParamName(baselineContract, modelName)
  const prefix = detectResourcePrefix(baselineContract, modelName)

  const goals = []
  const proposedOps = []
  const businessQuestions = []
  const addedFieldSet = new Set()
  const addedRouteSet = new Set()
  const addedHeaderSet = new Set()

  const pushField = (snakeName, scalarType, summaryHint) => {
    const fname = formatFieldName(snakeName, style)
    const key = `${modelName}.${fname}`.toLowerCase()
    if (addedFieldSet.has(key) || isFieldAlreadyPresent(modelName, fname, baselineContract, currentOps)) return
    addedFieldSet.add(key)
    proposedOps.push({
      op: 'add_field',
      model: modelName,
      field: {
        name: fname,
        type: { kind: 'scalar', name: scalarType },
        required: false,
        nullable: true,
      },
      rationale: summaryHint,
    })
  }

  const pushPostAction = (actionSlug, opId, summary) => {
    const path = `${prefix}/{${idParam}}/${actionSlug}`
    const key = `POST ${path}`
    if (addedRouteSet.has(key) || isRouteAlreadyPresent('POST', path, baselineContract, currentOps)) return null
    addedRouteSet.add(key)
    const op = {
      op: 'add_operation',
      id: opId,
      method: 'POST',
      path,
      summary,
      params: [{ in: 'path', name: idParam, type: { kind: 'scalar', name: 'string' }, required: true }],
      responses: [{ status: 200, type: { kind: 'ref', name: modelName } }],
      errors: [
        { status: 404, type: { kind: 'scalar', name: 'json' } },
        { status: 409, type: { kind: 'scalar', name: 'json' } },
      ],
    }
    proposedOps.push(op)
    return op
  }

  const pushHeader = (headerName, required, targetOpId = '*') => {
    const key = headerName.toLowerCase()
    if (addedHeaderSet.has(key) || isHeaderAlreadyPresent(headerName, baselineContract, currentOps)) return
    addedHeaderSet.add(key)
    proposedOps.push({
      op: 'add_param',
      operationId: targetOpId,
      param: {
        in: 'header',
        name: headerName,
        type: { kind: 'scalar', name: 'string' },
        required,
      },
    })
  }

  let cancelOp = null
  let refundOp = null

  // 1. VIP / 急单 / 置顶 / 优先级派单
  if (/(?:加急|急单|优先级|置顶|优先派单|催单|vip|大客户.*优先)/i.test(raw)) {
    goals.push('急单/VIP 优先派单标识')
    pushField('priority', 'string', '记录订单优先级档位（如 normal / urgent / vip）')
    if (/(?:vip|大客户)/i.test(raw)) {
      pushField('vip_tier', 'string', '区分大客户等级')
    }
    businessQuestions.push('优先级分成「普通 / 加急 / VIP」三档够用吗，还是需要按数字权重排序？')
  }

  // 2. 取消订单 / 查谁取消的 / 取消原因
  if (/(?:取消(?:订单|原因|人)|谁取消|退单原因|撤单)/.test(raw)) {
    goals.push('取消订单操作与原因追溯')
    pushField('cancel_reason', 'string', '保存客服或用户取消订单的具体原因')
    if (/(?:谁取消|操作人|哪个客服|是谁)/.test(raw)) {
      pushField('cancelled_by', 'string', '记录发起取消的操作人或客服账号')
    }
    cancelOp = pushPostAction('cancel', 'cancelOrder', '取消指定订单并记录原因')
    businessQuestions.push('已发货或已出库的订单，允许直接取消吗？还是只能转售后退款？')
  }

  // 3. 渠道来源 / 投放归因
  if (/(?:渠道|投放|来源|归因|推广渠道)/.test(raw)) {
    goals.push('订单来源渠道归因')
    pushField('channel', 'string', '标记订单来源渠道，支撑归因报表')
    businessQuestions.push('渠道标识是采用固定枚举（如 app / miniapp / web），还是允许投放侧自由传入编码？')
  }

  // 4. 风控等级 / 高风险拦截 / 人工复核
  if (/(?:风控|风险等级|高风险|防刷|反欺诈|拦截|人工复核)/.test(raw)) {
    goals.push('风控风险等级与拦截标识')
    pushField('risk_level', 'string', '标记订单风控等级（low / medium / high）')
    businessQuestions.push('命中高风险时是自动拒单，还是先挂起流转到风控人工复核？')
  }

  // 5. 海外站 / 多币种结算
  if (/(?:海外|币种|货币|外币|美元|汇率|多币种)/.test(raw)) {
    goals.push('多币种跨境结算支持')
    pushField('currency', 'string', 'ISO-4217 结算币种编码（默认 CNY）')
    businessQuestions.push('老业务不传币种时默认按 CNY 处理可以吗？首批海外站需要支持哪些币种？')
  }

  // 6. 退款 / 冲正 / 售后进度
  if (/(?:退款|售后|冲正)/.test(raw)) {
    const isReverse = /冲正/.test(raw)
    goals.push(isReverse ? '资金冲正与差错处理' : '退款申请与状态查询')
    pushField('refund_status', 'string', '跟踪退款/冲正处理进度')
    refundOp = pushPostAction(
      isReverse ? 'reverse' : 'refund',
      isReverse ? 'reverseOrder' : 'refundOrder',
      isReverse ? '发起资金冲正' : '发起订单退款申请',
    )
    businessQuestions.push(isReverse ? '冲正仅支持整笔全额冲正，还是允许部分金额冲正？' : '一期需要支持部分退款，还是先只支持整单全额退款？')
  }

  // 7. 清算 / T+1 轧差 / 二级子账簿
  if (/(?:轧差|子账簿|备付金|清分|t\+1)/i.test(raw)) {
    goals.push('清分轧差与子账簿归集')
    if (/(?:轧差|t\+1)/i.test(raw)) pushField('is_netting', 'boolean', '标识是否参与 T+1 净额轧差清算')
    if (/(?:子账簿|账簿)/.test(raw)) pushField('sub_ledger_id', 'string', '关联清分二级子账簿编号')
    businessQuestions.push('二级子账簿是按“商户维度”建账，还是按“通道 + 币种”拆分子账簿？')
  }

  // 8. 多租户隔离 / 商户隔离
  if (/(?:多租户|租户隔离|不同商户|串数据)/.test(raw)) {
    goals.push('多租户数据隔离')
    const targetId = cancelOp?.id || refundOp?.id || '*'
    pushHeader('X-Tenant-Id', targetId !== '*', targetId)
    businessQuestions.push('租户标识是先只在新接口强制校验（兼容老客户），还是全量老接口同步要求携带？')
  }

  // 9. 防重复提交 / 并发防重 / 幂等
  if (/(?:防重|重复提交|幂等|扣两次|并发重试)/.test(raw)) {
    goals.push('并发防重幂等保护')
    const targetId = cancelOp?.id || refundOp?.id || '*'
    pushHeader('Idempotency-Key', targetId !== '*', targetId)
    businessQuestions.push('同一个幂等键在 24 小时内重复提交时，期望直接返回上次成功结果还是返回 409 冲突？')
  }

  // 10. 审批备注 / 运营标签 / 优惠券
  if (/(?:审批备注|备注|留言)/.test(raw)) {
    goals.push('业务/审批备注信息')
    pushField('remark', 'string', '保存审批或运营备注说明')
    businessQuestions.push('备注字段是仅内部后台可见，还是需要展示给终端客户？')
  } else if (/(?:标签|打标)/.test(raw)) {
    goals.push('订单业务标签')
    pushField('tags', 'string', '记录订单运营标签（逗号分隔或枚举）')
    businessQuestions.push('单笔订单是单标签还是多标签？是否需要后台按标签筛选？')
  } else if (/(?:优惠券|代金券|满减)/.test(raw)) {
    goals.push('优惠券核销关联')
    pushField('coupon_code', 'string', '关联下单使用的优惠券编码')
    businessQuestions.push('一笔订单最多允许叠加几张优惠券？取消订单时券是否自动退回？')
  }

  if (proposedOps.length === 0) return null

  const mentionsLegacyCompat = /(?:老版本|老\s*app|老客户端|不(?:能|要)(?:挂|崩|炸|影响)|向后兼容)/i.test(raw)
  const deckSystems = (deckContext?.externalSystems ?? []).slice(0, 3)
  if (deckSystems.length > 0 && businessQuestions.length < 3) {
    businessQuestions.push(`结合演示架构图（第 ${deckContext.activeSlideNumber} 页），本次改动是否需要同步透传或通知外部系统（${deckSystems.join('、')}）？`)
  }
  const uniqueQuestions = [...new Set(businessQuestions)].slice(0, 3)

  return {
    id: randomUUID(),
    title: `建议方案：${goals.slice(0, 3).join(' + ')}`,
    goalSummary: goals.join('、'),
    strategy: 'additive_safe',
    ...(deckContext ? { referenceSlide: `PPT 第 ${deckContext.activeSlideNumber} 页 · ${deckContext.activeSlideTitle}` } : {}),
    compatibilityNote: mentionsLegacyCompat
      ? '已按要求采用零破坏向后兼容方案：保留既有字段不变，新字段全设为可选可空，老 App 升级前完全无感。'
      : `遵循原系统 ${style === 'camel' ? 'camelCase' : 'snake_case'} 风格，所有建议新增均设为可选可空（breaking = 0）。`,
    proposedOps: proposedOps.map(op => ({ ...op, description: describeProposedOp(op) })),
    businessQuestions: uniqueQuestions,
    adopted: false,
    dismissed: false,
  }
}

/** 校验并规范化来自 LLM 的 suggestedProposal，缺省时无缝回退确定性建议器。 */
export function normalizeSuggestedProposal(llmSuggestion, { text, baselineContract, currentOps = [], deckContext = null }) {
  const det = buildDeterministicSuggestion({ text, baselineContract, currentOps, deckContext })
  if (!llmSuggestion || typeof llmSuggestion !== 'object' || !Array.isArray(llmSuggestion.proposedOps) || llmSuggestion.proposedOps.length === 0) {
    return det
  }

  // 只允许安全的增量/非覆盖类建议操作，杜绝模型在建议卡里夹带破坏性或非法结构
  const safeOps = llmSuggestion.proposedOps
    .filter(op => op && typeof op.op === 'string' && ['add_field', 'add_operation', 'add_param', 'set_security'].includes(op.op))
    .map(op => {
      if (op.op === 'add_field' && op.field) {
        return {
          ...op,
          field: {
            ...op.field,
            required: false,
            nullable: true,
          },
          description: describeProposedOp({ ...op, field: { ...op.field, required: false, nullable: true } }),
        }
      }
      return { ...op, description: describeProposedOp(op) }
    })

  if (safeOps.length === 0) return det

  const mergedQuestions = [
    ...(Array.isArray(llmSuggestion.businessQuestions) ? llmSuggestion.businessQuestions.filter(q => typeof q === 'string' && q.trim()) : []),
    ...(det?.businessQuestions ?? []),
  ]

  return {
    id: randomUUID(),
    title: String(llmSuggestion.title || det?.title || 'FDE 建议兼容方案'),
    goalSummary: String(llmSuggestion.goalSummary || det?.goalSummary || '基于本轮业务诉求推演的零破坏落地方案'),
    strategy: 'additive_safe',
    compatibilityNote: String(llmSuggestion.compatibilityNote || det?.compatibilityNote || '所有建议新增均设为可选可空，确保老版本客户端零破坏兼容。'),
    proposedOps: safeOps,
    businessQuestions: [...new Set(mergedQuestions)].slice(0, 3),
    adopted: false,
    dismissed: false,
  }
}
