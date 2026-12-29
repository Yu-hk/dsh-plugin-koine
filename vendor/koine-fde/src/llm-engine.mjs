/**
 * 双模业务讨论分析引擎（OpenAI 兼容接口 + 离线启发式演示模式）。
 *
 * 负责把多人自然语言业务讨论实时翻译为：
 * 1. 业务本体条目（实体 / 操作 / 规则 / 待澄清问题）
 * 2. Koine 结构化契约变更（ChangeOps）
 * 3. FDE Agent 的高情商、强工程依据的实时回复
 *
 * @module koine-fde/llm-engine
 */

import { freemem } from 'node:os'
import { normalizeSuggestedProposal } from './suggestion-engine.mjs'

const CHANGE_OP_GUIDE = `Available ChangeOp formats:
1. {"op":"add_field","model":"ModelName","field":{"name":"fieldName","type":{"kind":"scalar","name":"string|int|double|decimal|boolean|datetime|date|time|uuid|bytes|json"},"required":false,"nullable":true}}
2. {"op":"modify_field","model":"ModelName","fieldName":"fieldName","type":{"kind":"scalar","name":"..."},"required":true,"nullable":false}
3. {"op":"remove_field","model":"ModelName","fieldName":"fieldName"}
4. {"op":"add_model","name":"ModelName","kind":"object","fields":[{"name":"id","type":{"kind":"scalar","name":"string"},"required":true}]}
5. {"op":"add_operation","id":"camelId","method":"POST","path":"/orders/{id}/cancel","summary":"...","params":[{"in":"path","name":"id","type":{"kind":"scalar","name":"string"},"required":true}],"responses":[{"status":200,"type":{"kind":"ref","name":"Order"}}],"errors":[{"status":404,"type":{"kind":"scalar","name":"json"}}]}
6. {"op":"add_param","operationId":"* or opId","param":{"in":"header|query","name":"X-Tenant-Id","type":{"kind":"scalar","name":"string"},"required":true}}
7. {"op":"set_security","scheme":{"name":"bearerAuth","type":"http","scheme":"bearer","param":"Authorization"},"applyDefault":true}`

/** 从基线契约构造精简上下文给 LLM，节省 Token 并保证准确度。 */
function summarizeContract(contract) {
  const models = (contract?.models ?? []).map(m => ({
    name: m.name,
    kind: m.kind ?? 'object',
    fields: (m.fields ?? []).map(f => `${f.name}:${f.type?.name ?? f.type?.kind}${f.required ? '!' : '?'}`),
  }))
  const operations = (contract?.operations ?? []).map(op => ({
    id: op.id,
    method: op.method,
    path: op.path,
    params: (op.params ?? []).map(p => `${p.in}:${p.name}${p.required ? '!' : '?'}`),
  }))
  return { name: contract?.name, models, operations }
}

/** 构造发送给 OpenAI 兼容接口的提示词（含正反 Few-shot 示例与领域术语表，显著提升 4B/8B/30B 专业会议准确度）。 */
function buildMessages({ message, recentMessages, baselineContract, currentOps, glossaryHint = '', deckContext = null }, { disableThinking = false } = {}) {
  const system = [
    '你是 Koine-FDE 的前线部署工程师（Forward Deployed Engineer）智能体，正在实时旁听业务与研发需求讨论。',
    '你的职责是：根据现有原系统基线契约与当前发言，提炼业务本体变更，输出精确的 ChangeOps JSON，或在需求存在歧义（未明确英文准确字段名、类型或必填性）时主动提出清晰问题。',
    '',
    '【强约束规则（必须严格遵守）】',
    '1. 严禁抢跑猜测：若发言只描述业务想法，未明确新字段的英文变量名（如 priority）和明确类型，则 `changeOps` 必须为空数组 `[]`，在 `ontologyItems` 添加一条 `category: "question"`，并在 `openQuestions` 提出具体反问。',
    '2. 破坏性变更如实上报：若发言明确想改老字段类型、删字段、或把可选字段强行改成必填，请忠实生成对应的 `modify_field` / `remove_field`，让 Koine `bridge_check` 触发红牌预警，并在 `agentReply` 中给出向后兼容建议。',
    '3. 撤回旧修改必须用 `dropTargets`：若发言明确要求“保留某老字段不变”或“撤回对 `Model.field` 的修改”，**严禁**再为该字段生成 `modify_field`（否则会篡改原字段的 `required`/`nullable` 属性！），必须把 `"Model.field"` 放入 `dropTargets` 数组，由系统自动还原该字段至基线。',
    '4. 仅输出本轮发言新产生的 `changeOps`（若同时包含撤回、新增字段、新增路由与请求头，请在同一轮一次性完整输出）。',
    '5. 每次新增、修改、移除或撤回某个字段，都要在 ontologyItems 记录一条以 Model.field 为 title 的条目，动作及说明写入 detail，确保后续讨论可以替换旧决策。',
    '6. 面对模糊业务效果/功能诉求（`changeOps` 为 `[]`）时，可额外返回 `suggestedProposal` 字段：包含 `title`、`compatibilityNote`、零破坏候选 `proposedOps`（可选新增字段/接口/请求头）以及 `businessQuestions`（1~3 句给 FDE 照着念给业务方的业务选择题，不要问客户英文变量名）。',
    '',
    CHANGE_OP_GUIDE,
    '',
    '【正反示例】',
    '示例 A（模糊需求 -> 禁止抢跑，changeOps 必须为空）：',
    '输入：我们需要给订单加一个加急优先级字段。',
    '输出：{"summary":"待确认订单优先级字段定义","ontologyItems":[{"category":"question","title":"待澄清：订单优先级字段","detail":"需确认字段英文名、类型及是否必填"}],"changeOps":[],"dropTargets":[],"openQuestions":["请确认优先级字段的英文名（如 priority）、数据类型（string 或 int）以及是否为可选字段？"],"agentReply":"收到业务诉求，落契约前请确认该字段的英文名、类型及是否可选。","recommendedTargets":["typescript-client","go-client","python-server"]}',
    '',
    '示例 B（撤回老字段修改 + 兼容新增 -> 必须用 dropTargets，严禁对 status 发 modify_field）：',
    '输入：保留 Order.status 不变，撤回修改，在 Order 新增可选可空字段 priority (string)，新增 POST /orders/{order_id}/cancel 并要求必填头 X-Tenant-Id。',
    '输出：{"summary":"撤回 Order.status 修改，兼容新增 priority 字段、取消订单接口与租户头","ontologyItems":[{"category":"rule","title":"Order.status","detail":"保留原字段，撤回修改"},{"category":"entity","title":"Order.priority","detail":"新增可选可空字符串字段 priority"},{"category":"operation","title":"POST /orders/{order_id}/cancel","detail":"新增取消订单接口并要求必填头 X-Tenant-Id"}],"changeOps":[{"op":"add_field","model":"Order","field":{"name":"priority","type":{"kind":"scalar","name":"string"},"required":false,"nullable":true}},{"op":"add_operation","id":"cancelOrder","method":"POST","path":"/orders/{order_id}/cancel","summary":"取消指定订单","params":[{"in":"path","name":"order_id","type":{"kind":"scalar","name":"string"},"required":true}],"responses":[{"status":200,"type":{"kind":"ref","name":"Order"}}],"errors":[{"status":404,"type":{"kind":"scalar","name":"json"}}]},{"op":"add_param","operationId":"cancelOrder","param":{"in":"header","name":"X-Tenant-Id","type":{"kind":"scalar","name":"string"},"required":true}}],"dropTargets":["Order.status"],"openQuestions":[],"agentReply":"已撤回 Order.status 的破坏性修改，并合并兼容新增字段、取消订单路由与 X-Tenant-Id 请求头。","recommendedTargets":["typescript-client","go-client","python-server"]}',
    '',
    '必须返回合法 JSON 对象（不要输出任何额外说明文字），字段结构与上述示例一致。',
  ].join('\n')

  const history = recentMessages
    .slice(-8)
    .map(m => `[${m.role}/${m.speaker}]: ${m.content}`)
    .join('\n')

  const user = [
    `原系统基线契约摘要：\n${JSON.stringify(summarizeContract(baselineContract), null, 2)}`,
    ...(glossaryHint ? [`本场会议专业术语与缩写词典（请结合以下行业定义准确理解发言，勿曲解专有名词）：\n${glossaryHint}`] : []),
    ...(deckContext?.promptBlock ? [`当前演示文档与架构上下文（含当前页、外部上下游系统与现场标注；注意：PPT 通常只有架构和演示效果，请用于理解上下游影响范围与补充追问，切勿臆造未确认的正式字段）：\n${deckContext.promptBlock}`] : []),
    `当前已累积的 ChangeOps：\n${JSON.stringify(currentOps, null, 2)}`,
    `近期讨论上下文：\n${history || '(无)'}`,
    `当前最新发言：\n[${message.role}/${message.speaker}]: ${message.content}`,
    ...(disableThinking ? ['/no_think'] : []),
  ].join('\n\n')

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]
}

/** 判断是否指向本地 Ollama / Qwen3 低延迟实时场景。 */
function isLocalOllamaThinkingModel(llmConfig) {
  const url = String(llmConfig?.baseUrl ?? '').toLowerCase()
  const model = String(llmConfig?.model ?? '').toLowerCase()
  const isLocalOllama = url.includes('127.0.0.1:11434') || url.includes('localhost:11434')
  return isLocalOllama && (model.includes('qwen3') || model.includes('qwen4'))
}

/** 本地推理连续超时/连接失败熔断器（避免内存不足或冷加载卡死时每轮白等 60s 反复触发加载死循环）。 */
const llmCircuitState = new Map()
const CIRCUIT_FAIL_THRESHOLD = 2
const CIRCUIT_COOLDOWN_MS = 60_000

function circuitKeyOf(llmConfig) {
  return `${String(llmConfig?.baseUrl ?? '').trim().toLowerCase()}|${String(llmConfig?.model ?? '').trim().toLowerCase()}`
}

/** 重置 LLM 超时熔断器（切换模型、重启 Ollama 或测试隔离时调用）。 */
export function resetLlmCircuitBreaker(llmConfig) {
  if (!llmConfig) {
    llmCircuitState.clear()
    return
  }
  llmCircuitState.delete(circuitKeyOf(llmConfig))
}

function isRetryableInfraError(error) {
  const name = String(error?.name ?? '')
  const msg = String(error?.message ?? '').toLowerCase()
  return name === 'TimeoutError' || name === 'AbortError'
    || msg.includes('aborted due to timeout')
    || msg.includes('fetch failed')
    || msg.includes('econnrefused')
    || msg.includes('econnreset')
}

/** 调用 OpenAI 兼容 `/chat/completions` 接口。 */
async function callOpenAiCompatible(llmConfig, payload) {
  const endpoint = `${llmConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`
  const localFast = isLocalOllamaThinkingModel(llmConfig)
  const timeoutMs = Number.isFinite(Number(llmConfig?.timeoutMs)) && Number(llmConfig.timeoutMs) >= 5_000
    ? Number(llmConfig.timeoutMs)
    : 60_000
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${llmConfig.apiKey}`,
    },
    body: JSON.stringify({
      model: llmConfig.model,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      ...(localFast ? { reasoning_effort: 'none' } : {}),
      messages: payload,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) {
    const errText = await response.text().catch(() => '')
    throw new Error(`HTTP ${response.status}: ${errText.slice(0, 200)}`)
  }
  const data = await response.json()
  const rawContent = data?.choices?.[0]?.message?.content
  if (typeof rawContent !== 'string' || !rawContent.trim()) throw new Error('模型未返回分析结果')
  // 兼容 Qwen3 / DeepSeek-R1 等思考模型输出的 <think>...</think> 前缀
  const cleaned = rawContent
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/```\s*$/, '')
    .trim()
  const result = JSON.parse(cleaned)
  // 在写入 SQLite 或合并变更前拦截缺字段/错误结构，沿用离线回退。
  if (!result || typeof result !== 'object' || Array.isArray(result)
    || !Array.isArray(result.changeOps) || result.changeOps.some(op => typeof op?.op !== 'string')
    || !Array.isArray(result.openQuestions ?? []) || result.openQuestions?.some(q => typeof q !== 'string' || !q.trim())
    || !Array.isArray(result.dropTargets ?? []) || result.dropTargets?.some(f => typeof f !== 'string' || !f.trim())
    || !Array.isArray(result.ontologyItems ?? []) || result.ontologyItems?.some(item =>
      typeof item?.title !== 'string' || !item.title.trim()
      || typeof (item.category ?? '') !== 'string' || typeof (item.detail ?? '') !== 'string')) {
    throw new Error('模型返回的契约变更或本体条目格式无效')
  }
  return result
}

const SCALAR_TOKEN = /\b(string|int|integer|decimal|double|float|bool|boolean|date|time|datetime|timestamp|uuid|bytes|json)\b/i

/** 仅采纳明确的类型，避免把“改成必填”等指令误解为改成 string。 */
function inferScalarType(text) {
  const name = SCALAR_TOKEN.exec(text)?.[1].toLowerCase()
  if (name) return ({ integer: 'int', float: 'double', bool: 'boolean', timestamp: 'datetime' })[name] ?? name
  if (/整型|整数|数字/.test(text)) return 'int'
  if (/浮点|小数/.test(text)) return 'double'
  if (/布尔/.test(text)) return 'boolean'
  if (/日期时间|时间戳/.test(text)) return 'datetime'
  if (/字符串|文本类型/.test(text)) return 'string'
}

function inferRequired(text) {
  if (/可选|非必填|不必填|无需必填|\boptional\b/i.test(text)) return false
  if (/必填|必须(?:填写|传入|提供|携带)|强制(?:填写|传入)|\brequired\b/i.test(text)) return true
}

function inferNullable(text) {
  if (/不可空|不(?:可|能|允许)为(?:空|\s*null)|非空|not null/i.test(text)) return false
  if (/可空|允许为空|\bnull(?:able)?\b/i.test(text)) return true
}

/** 从基线契约中寻找最匹配的模型名（默认首选主实体模型如 Order）。 */
function pickTargetModel(text, baselineContract, fallback) {
  const models = (baselineContract?.models ?? []).filter(m => !m.kind || m.kind === 'object')
  for (const word of text.match(/[A-Za-z_]\w*/g) ?? []) {
    const model = models.find(m => m.name.toLowerCase() === word.toLowerCase())
    if (model) return model.name
  }
  return fallback ?? models.find(m => !/request|input|response/i.test(m.name))?.name ?? models[0]?.name ?? 'Order'
}

/** 同时支持口述/粘贴的 Model.field、字段 priority 和带反引号的标识符。 */
function extractIdentifierCandidates(text, baselineContract) {
  const models = new Map((baselineContract?.models ?? []).map(m => [m.name.toLowerCase(), m.name]))
  const found = []
  const pattern = /\b([A-Za-z_]\w*)\.([A-Za-z_]\w*)\b|`([A-Za-z_][\w-]*)`|(?:字段|属性)\s*([A-Za-z_]\w*)(?![\w.-])|\b([A-Za-z_]\w*)\s*(?:字段|属性)/g
  for (const m of text.matchAll(pattern)) {
    if (m[1]) {
      const model = models.get(m[1].toLowerCase())
      if (model) found.push({ model, field: m[2] })
      continue
    }
    const token = m[3] ?? m[4] ?? m[5]
    if (models.has(token.toLowerCase()) || /^x-/i.test(token) || SCALAR_TOKEN.test(token)) continue
    found.push({ field: token })
  }
  return found
}

// 只在修改、保留已有字段时用中文名称查找基线。新增字段的英文名必须由参会人提供。
const SPOKEN_FIELDS = new Map([
  ['状态', 'status'], ['标题', 'title'], ['名称', 'name'], ['金额', 'amount'],
  ['数量', 'quantity'], ['价格', 'price'], ['优先级', 'priority'], ['描述', 'description'],
])
function qualifySpokenFields(text, baselineContract) {
  return text.replace(/[^，,。；;\n]+/g, clause => {
    if (!/保留|维持|撤回|不动|不改|改成|改为|变更为|换成|调整为/.test(clause)
      || extractIdentifierCandidates(clause, baselineContract).length) return clause
    const names = [...SPOKEN_FIELDS.keys()].filter(name => clause.includes(name))
    if (names.length !== 1) return clause
    const name = names[0]
    const field = SPOKEN_FIELDS.get(name)
    const models = baselineContract?.models ?? []
    const ids = clause.match(/[A-Za-z_]\w*/g) ?? []
    const named = models.filter(m => ids.includes(m.name))
    const candidates = (named.length ? named : models).filter(m => m.fields?.some(f => f.name === field))
    if (candidates.length !== 1) return clause
    return clause.replace(name, () => candidates[0].name + '.' + field)
  })
}

const FIELD_ADD = /新增|增加|加上|添加|补充|加个|加一个|加一项/
const FIELD_MODIFY = /改成|改为|变更为|换成|调整为/
const NEGATED_ACTION = /(?:不要|不能|无需|禁止|不建议|不|别)(?:再|直接)?\s*(?:(?:把|将)[^，,。；;\n]*?)?(?:删除|去掉|移除|改成|改为|变更为|换成|调整为|新增|增加|添加|保留|撤回)/
const FIELD_QUESTION = '请确认目标模型、字段英文名、类型及是否必填。'

/**
 * 离线启发式业务讨论分析（零外部 API Key 时也能完整演示 FDE 闭环）。
 */
function analyzeHeuristic({ message, baselineContract, currentOps = [] }) {
  const text = qualifySpokenFields(String(message.content ?? '').trim(), baselineContract)
  const modelName = pickTargetModel(text, baselineContract)
  const modelObj = (baselineContract?.models ?? []).find(m => m.name === modelName)
  const existingFieldNames = new Set((modelObj?.fields ?? []).map(f => f.name))

  const ontologyItems = []
  const changeOps = []
  const dropTargets = []
  const openQuestions = []
  const replies = []

  // 1. 识别“保留原字段不变 / 撤回破坏性修改”
  const keepPattern = /(?:保留|维持|不动|不改|撤回|不要删除|不能删除|不要移除|不要去掉|\bkeep\b)[^A-Za-z_，,。；;\n]*(?:([A-Za-z_]\w*)\.)?([a-z_]\w*)/gi
  for (const keepMatch of text.matchAll(keepPattern)) {
    const before = text.slice(0, keepMatch.index).split(/[，,。；;\n]/).at(-1)
    if (/(?:不要|不能|无需|禁止|不建议|不|别)\s*$/.test(before)) continue
    let owner = keepMatch[1]
    if (!owner) {
      const owners = baselineContract?.models?.filter(m =>
        m.fields?.some(f => f.name.toLowerCase() === keepMatch[2].toLowerCase())) ?? []
      const words = before.toLowerCase().match(/[a-z_]\w*/g) ?? []
      const named = owners.filter(m => words.includes(m.name.toLowerCase()))
      if (owners.length > 1 && named.length !== 1) {
        const detail = `多个模型包含 \`${keepMatch[2]}\`，请用 Model.field 指定要保留的字段。`
        openQuestions.push(detail)
        ontologyItems.push({ category: 'question', title: '待澄清：同名字段 ' + keepMatch[2], detail })
        replies.push(detail)
        continue
      }
      owner = named[0]?.name ?? owners[0]?.name
    }
    const model = baselineContract?.models?.find(m => m.name.toLowerCase() === (owner ?? modelName).toLowerCase())
    if (!model) continue
    const mod = model.name
    const matchField = name => name?.toLowerCase() === keepMatch[2].toLowerCase()
    const added = currentOps.find(op => op.op === 'add_field' && op.model === mod && matchField(op.field?.name))
    if (added && !keepMatch[0].startsWith('撤回')) continue
    const fld = added?.field.name ?? model.fields?.find(f => matchField(f.name))?.name
    if (!fld) continue
    if (/^(?:不要|不能)/.test(keepMatch[0])
      && !currentOps.some(op => op.op === 'remove_field' && op.model === mod && op.fieldName === fld)) continue
    const fullName = `${mod}.${fld}`
    // 只撤回当前模型的字段，避免误撤其他模型的同名字段或接口参数。
    if (dropTargets.includes(fullName)) continue
    dropTargets.push(fullName)
    const detail = added
      ? `已撤回新增字段 \`${fullName}\` 的提议。`
      : `保留 \`${fullName}\` 的原类型与语义，撤回对该字段的变更。`
    ontologyItems.push({ category: 'rule', title: fullName, detail })
    replies.push(detail)
  }

  // 2. 识别明确 HTTP 接口新增，例如 `POST /orders/{order_id}/cancel`
  const routeMatch = /\b(GET|POST|PUT|PATCH|DELETE)\s+(\/[A-Za-z0-9_/{}-]+)/i.exec(text)
  const routes = [...(baselineContract?.operations ?? []), ...currentOps.filter(op => op.op === 'add_operation')]
  // 提到已有路由通常是在限定请求头的作用范围，不能覆盖其参数、响应及源码位置。
  let route = routeMatch && routes.find(op => op.method === routeMatch[1].toUpperCase() && op.path === routeMatch[2])
  if (routeMatch && !route) {
    const method = routeMatch[1].toUpperCase()
    const path = routeMatch[2]
    const pathParams = [...path.matchAll(/\{([A-Za-z_]\w*)\}/g)].map(m => ({
      in: 'path',
      name: m[1],
      type: { kind: 'scalar', name: 'string' },
      required: true,
    }))
    const rawId = `${method.toLowerCase()}_${path.replace(/\{[^}]+\}/g, '').replace(/[^A-Za-z0-9]+/g, '_')}`
    const cleanSegments = path.split('/').filter(s => s && !s.startsWith('{'))
    const actionWord = cleanSegments[cleanSegments.length - 1] ?? 'action'
    const resourceWord = cleanSegments[0] ?? 'item'
    const baseId = method === 'POST'
      ? `${actionWord}${resourceWord.charAt(0).toUpperCase()}${resourceWord.slice(1).replace(/s$/, '')}`
      : rawId.replace(/_+/g, '_')
    let id = baseId
    const usedIds = new Set(routes.map(op => op.id))
    for (let i = 2; usedIds.has(id); i++) id = `${baseId}_${i}`

    route = {
      op: 'add_operation',
      id,
      method,
      path,
      summary: text.slice(0, 80),
      params: pathParams,
      responses: [{ status: 200, type: existingFieldNames.size > 0 ? { kind: 'ref', name: modelName } : { kind: 'scalar', name: 'json' } }],
      errors: [
        { status: 404, type: { kind: 'scalar', name: 'json' } },
        { status: 409, type: { kind: 'scalar', name: 'json' } },
      ],
    }
    changeOps.push(route)
    ontologyItems.push({
      category: 'operation',
      title: `${method} ${path}`,
      detail: `新增业务操作 \`${id}\`，含 ${pathParams.length} 个路径参数与 404/409 声明错误。`,
    })
    replies.push(`已记录新接口 \`${method} ${path}\`（操作 ID \`${id}\`）。`)
  }

  // 3. 识别请求头参数，例如 `X-Tenant-Id`、`Idempotency-Key` 或显式“请求头 Header-Name”
  // “新增字段 priority，类型为 string，可选”是同一项定义。
  const clauses = text.split(/[。；;\n]|[，,](?!\s*(?:类型|(?:可选|非?必填|不可空|可空|非空)\s*(?:[，,。；;\n]|$)))/)
  const headerRe = /\b(X-[A-Za-z0-9-]+|Idempotency-Key|Request-Id|Trace-Id|Correlation-Id)\b|请求头\s*`?([A-Za-z][A-Za-z0-9-]{2,32})`?/i
  const headerClause = clauses.find(part => headerRe.test(part))
  const headerMatch = headerClause?.match(headerRe)
  if (headerMatch) {
    const headerName = headerMatch[1] || headerMatch[2]
    const required = inferRequired(headerClause) ?? /校验|要求/.test(headerClause)
    changeOps.push({
      op: 'add_param',
      ...(route && !route.id ? { method: route.method, path: route.path } : { operationId: route?.id ?? '*' }),
      param: {
        in: 'header',
        name: headerName,
        type: { kind: 'scalar', name: 'string' },
        required,
      },
    })
    ontologyItems.push({
      category: 'rule',
      title: `Header ${headerName}`,
      detail: `要求在请求头携带 \`${headerName}\`（${required ? '必填' : '可选'}）。`,
    })
    replies.push(`已将请求头 \`${headerName}\`（${required ? '必填' : '可选'}）纳入契约。`)
  }

  // 4. 识别鉴权要求（Bearer / API Key）
  if (/(?:bearer|jwt|token鉴权|加上鉴权)/i.test(text)) {
    changeOps.push({
      op: 'set_security',
      scheme: { name: 'bearerAuth', type: 'http', scheme: 'bearer', param: 'Authorization' },
      applyDefault: true,
    })
    ontologyItems.push({
      category: 'rule',
      title: 'Bearer Token 鉴权',
      detail: '契约默认启用 HTTP Bearer 鉴权方案（Authorization 头）。',
    })
    replies.push('已将 `bearerAuth` 安全方案加入契约默认策略。')
  }

  // 5. 识别已有字段的破坏性变更（改类型 / 删字段 / 改必填）
  // 按分句判断意图，防止同一条发言的“必填请求头”影响可选字段。
  const idCandidates = clauses.flatMap(clause =>
    extractIdentifierCandidates(clause, baselineContract).map(cand => ({ ...cand, clause })))

  for (const cand of idCandidates) {
    const { clause } = cand
    if (NEGATED_ACTION.test(clause) || /\b(?:not|never|don't|avoid)\s+(?:add|remove|delete)\b/i.test(clause)) continue
    const modify = FIELD_MODIFY.exec(clause)
    const isRemove = /删除|去掉|移除|^\s*(?:please\s+)?(?:delete|remove)\s+(?!\/)/i.test(clause)
    const isAddField = FIELD_ADD.test(clause) || /\badd\b/i.test(clause)
    const targetMod = cand.model ?? pickTargetModel(clause, baselineContract, modelName)
    const targetModelObj = (baselineContract?.models ?? []).find(m => m.name === targetMod)
    const added = currentOps.some(op => op.op === 'add_field' && op.model === targetMod && op.field?.name === cand.field)
    const hasField = added || (targetModelObj?.fields ?? []).some(f => f.name === cand.field)
    const fullName = `${targetMod}.${cand.field}`

    // 如果已经在本句被判定为“保留不变”，跳过破坏性解析
    if (dropTargets.some(d => d.toLowerCase() === fullName.toLowerCase())) continue

    if (isRemove && hasField) {
      changeOps.push({ op: 'remove_field', model: targetMod, fieldName: cand.field })
      ontologyItems.push({
        category: 'entity',
        title: fullName,
        detail: `讨论提议删除既有字段 \`${targetMod}.${cand.field}\`。`,
      })
      replies.push(`已记录移除字段 \`${fullName}\` 的提议。`)
    } else if (modify && hasField) {
      const next = clause.slice(modify.index + modify[0].length)
      const nextType = inferScalarType(next)
      const required = inferRequired(next)
      const nullable = inferNullable(next)
      if (!nextType && required === undefined && nullable === undefined) {
        const detail = `请确认 \`${fullName}\` 要调整的类型、必填性或可空性。`
        openQuestions.push(detail)
        ontologyItems.push({ category: 'question', title: `待澄清：${fullName}`, detail })
        replies.push(detail)
        continue
      }
      changeOps.push({
        op: 'modify_field',
        model: targetMod,
        fieldName: cand.field,
        ...(nextType ? { type: { kind: 'scalar', name: nextType } } : {}),
        ...(required !== undefined ? { required } : {}),
        ...(nullable !== undefined ? { nullable } : {}),
      })
      const attributes = [
        nextType, required === undefined ? '' : required ? '必填' : '可选',
        nullable === undefined ? '' : nullable ? '可空' : '不可空',
      ].filter(Boolean)
      const detail = `提议将 \`${fullName}\` 调整为 ${attributes.join('、')}。`
      ontologyItems.push({ category: 'entity', title: fullName, detail })
      replies.push(detail)
    } else if (isAddField && (!hasField || added)) {
      const scalarName = inferScalarType(clause)
      const required = inferRequired(clause)
      const explicitModel = cand.model || (clause.match(/[A-Za-z_]\w*/g) ?? [])
        .some(word => word.toLowerCase() === targetMod.toLowerCase())
      if (!explicitModel && baselineContract?.models?.filter(m => !m.kind || m.kind === 'object').length > 1) {
        const detail = `请明确字段 \`${cand.field}\` 所属的模型，并确认类型及是否必填。`
        openQuestions.push(detail)
        ontologyItems.push({ category: 'question', title: '待澄清：新增字段 ' + cand.field, detail, requiresAddition: true })
        replies.push(detail)
        continue
      }
      if (!scalarName || required === undefined || !targetModelObj) {
        const detail = `请确认 \`${fullName}\` 的目标模型、字段类型及是否必填。`
        openQuestions.push(detail)
        ontologyItems.push({ category: 'question', title: `待澄清：${fullName}`, detail })
        replies.push(detail)
        continue
      }
      const nullable = inferNullable(clause) ?? !required
      changeOps.push({
        op: 'add_field',
        model: targetMod,
        field: {
          name: cand.field,
          type: { kind: 'scalar', name: scalarName },
          required,
          nullable,
        },
      })
      ontologyItems.push({
        category: 'entity',
        title: fullName,
        detail: `新增类型为 \`${scalarName}\` 的字段（${required ? '必填' : '可选'}${nullable ? '，可为 null' : ''}）。`,
      })
      replies.push(`已在模型 \`${targetMod}\` 中新增${required ? '必填' : '可选'}字段 \`${cand.field}: ${scalarName}${nullable ? ' | null' : ''}\`。`)
    }
  }

  // 6. 识别模糊业务需求（提到“加字段/改接口/风控/审计”，但没给出具体英文标识）
  const unnamedAddition = clauses.some(c => /(?:加|新增|添加|补充).*(?:字段|属性)/.test(c)
    && !NEGATED_ACTION.test(c) && !extractIdentifierCandidates(c, baselineContract).length)
  if (openQuestions.length === 0 && (unnamedAddition || (changeOps.length === 0
    && !dropTargets.length && /(?:修改|改一下|支持|加上|增加|新增).*(?:字段|属性|状态)|(?:字段|属性).*(?:改成|改为|调整为)/i.test(text)))) {
    openQuestions.push(FIELD_QUESTION)
    ontologyItems.push({
      category: 'question',
      title: unnamedAddition ? '待澄清：新增字段定义' : '待澄清：字段命名与兼容策略',
      ...(unnamedAddition ? { requiresAddition: true } : {}),
      detail: FIELD_QUESTION,
    })
    replies.push(FIELD_QUESTION)
  } else if (!changeOps.length && !openQuestions.length && !dropTargets.length
      && /(?:修改|改一下|支持|加上|增加|新增).*(?:风控|标签|接口|校验|审批)/.test(text)) {
    const detail = '请确认要调整的接口、输入参数和预期响应。'
    openQuestions.push(detail)
    ontologyItems.push({ category: 'question', subject: 'operation', title: '待澄清：接口定义', detail })
    replies.push(detail)
  }

  // 检查是否仍有未解决的历史破坏性变更但本轮没提及新 op
  const summary = ontologyItems.map(item => item.title).join('；')
    || (currentOps.length > 0 ? '继续基于现有草案评审' : '旁听记录业务背景信息')

  if (replies.length === 0 && changeOps.length === 0) {
    replies.push('已记录该条业务背景信息，并将持续对照原系统基线监控后续契约变更。')
  }

  return {
    engine: 'heuristic',
    summary,
    ontologyItems,
    changeOps,
    dropTargets,
    openQuestions,
    agentReply: replies.join(' '),
    recommendedTargets: ['typescript-client', 'go-client', 'python-server'],
  }
}

/**
 * 轻量闲聊/寒暄前置节流器：拦截纯语气词与会议开场白，避免无意义唤醒本地高参数 LLM 消耗算力与发热。
 * 只要内容包含英文标识符、路由斜杠或业务/契约关键词，一律放行绝不误伤。
 */
export function isChitchatOrFiller(text) {
  const s = String(text ?? '').trim()
  if (s.length === 0) return true
  if (s.length > 22) return false
  // 含有代码标识符、路径或任何契约/业务动作词，一律进入正式语义分析
  if (/[a-zA-Z_/\\`{}[\]]/.test(s)) return false
  if (/(?:字段|接口|路由|模型|状态|删除|去掉|移除|新增|加个|加上|增加|修改|改成|变更|必填|可选|可空|类型|兼容|撤回|保留|订单|请求头|参数|权限|鉴权|认证|超时|重试|报错|异常|数据|表|库|排期|上线|退款|支付|优先级)/.test(s)) {
    return false
  }
  const pure = s.replace(/[，。！？、；：,.!?\s~～]+/g, '')
  if (pure.length <= 2) return true
  return /^(?:大家好|上午好|下午好|晚上好|你好|哈喽|喂+|喂喂+|听得清吗|能听到吗|听得到吗|可以听到吗|声音正常吗|我共享一下屏幕|共享下屏幕|看到屏幕了吗|稍等一下|等一下|不好意思|不好意思迟到了|好的|好嘞|明白|收到|了解|可以|行|没问题|行没问题|谢谢|辛苦了|再见|拜拜|哈哈+|嗯+|哦+|对+|是的|同意|赞成|继续吧|开始吧|我们可以开始了){1,2}$/.test(pure)
}

const isFieldChange = op => ['add_field', 'modify_field', 'remove_field'].includes(op.op)

// 口述中没有标识符的简单字段请求，直接澄清或对照基线处理，避免等待模型冷启动。
function simpleFieldRequest(text, rules) {
  if (/[a-zA-Z_/]|接口|路由|请求头|鉴权|参数|权限|模型/.test(text)) return false
  return rules.dropTargets.length > 0 || rules.changeOps.some(isFieldChange)
    || (rules.openQuestions.length > 0 && /字段|属性/.test(text))
}

/**
 * 互补合并确定性规则从原文明确提取出的 HTTP 路由（add_operation）与请求头（add_param），
 * 防止 4B/8B 小模型偶发漏抽显式接口或请求头（如 POST /orders/{id}/reverse、Idempotency-Key）。
 */
function mergeDeterministicRouteAndParamOps(baseOps, ruleOps) {
  const merged = [...baseOps]
  const hasRoute = (method, path) => merged.some(op =>
    op.op === 'add_operation'
    && String(op.method || '').toUpperCase() === String(method || '').toUpperCase()
    && String(op.path || '') === String(path || ''))
  const hasHeaderParam = (name) => merged.some(op =>
    op.op === 'add_param'
    && String(op.param?.name || '').toLowerCase() === String(name || '').toLowerCase())

  const added = []
  for (const rOp of ruleOps) {
    if (rOp.op === 'add_operation' && !hasRoute(rOp.method, rOp.path)) {
      merged.push(rOp)
      added.push(rOp)
    } else if (rOp.op === 'add_param' && rOp.param?.name && !hasHeaderParam(rOp.param.name)) {
      // 若本轮模型刚新增了路由，尽量把补录的请求头挂载到同一路由 operationId 上
      const modelRoute = merged.find(op => op.op === 'add_operation' && op.id)
      const normalizedParamOp = modelRoute && rOp.operationId && rOp.operationId !== '*'
        ? { ...rOp, operationId: modelRoute.id }
        : rOp
      merged.push(normalizedParamOp)
      added.push(normalizedParamOp)
    }
  }
  return { merged, added }
}

// 模型的自由文本与操作可能互相矛盾。只将本轮有依据的字段操作和撤回目标合入草案。
// 回复及溯源从同一份操作生成，不能让“已保留”掩盖 remove_field。
function reconcileFields(analysis, rules, baselineContract) {
  const fieldOps = rules.changeOps.filter(isFieldChange)
  const hasModelFields = analysis.changeOps.some(isFieldChange) || analysis.dropTargets.length > 0
  const fieldQuestion = rules.ontologyItems.some(item => item.category === 'question' && item.subject !== 'operation')
  const hasFieldIntent = fieldOps.length || rules.dropTargets.length || fieldQuestion
  const overwritesModel = analysis.changeOps.some(op => op.op === 'add_model'
    && baselineContract?.models?.some(m => m.name === op.name))
  if (overwritesModel || (hasModelFields && !hasFieldIntent)) {
    // 拦截模型胡乱吐出的字段/模型幻觉，但保留确定性规则从原文明确提取出的路由、请求头与鉴权变更
    const safeNonFieldOps = rules.changeOps.filter(op => !isFieldChange(op))
    if (!overwritesModel && safeNonFieldOps.length > 0) {
      const safeItems = rules.ontologyItems.filter(i => i.category === 'operation' || i.category === 'rule')
      return {
        ...analysis,
        changeOps: safeNonFieldOps,
        dropTargets: [],
        ontologyItems: safeItems,
        openQuestions: rules.openQuestions,
        summary: safeItems.map(i => i.title).join('；') || rules.summary,
        agentReply: rules.agentReply,
      }
    }
    const detail = '未能从本轮发言确认字段变更，草案保持不变。请明确目标模型、字段名和具体操作。'
    return {
      ...analysis, changeOps: [], dropTargets: [], summary: '待确认字段变更',
      ontologyItems: [{ category: 'question', title: '待澄清：字段变更', detail }],
      openQuestions: [detail], agentReply: detail,
    }
  }
  if (!hasModelFields && !rules.dropTargets.length && !fieldQuestion) {
    // 补全小模型偶发漏抽的显式 HTTP 路由与请求头（如 POST /orders/...、X-Tenant-Id、Idempotency-Key）
    const { merged, added } = mergeDeterministicRouteAndParamOps(analysis.changeOps, rules.changeOps)
    if (added.length > 0) {
      const extraItems = rules.ontologyItems.filter(i => i.category === 'operation' || i.category === 'rule')
      const mergedItems = [...(analysis.ontologyItems ?? [])]
      for (const it of extraItems) {
        if (!mergedItems.some(x => x.title === it.title)) mergedItems.push(it)
      }
      // 当原文已给出完整路由/请求头定义且确定性规则无未决疑问时，不再让小模型冗余反问锁死草案
      const cleanQuestions = rules.openQuestions.length === 0 ? [] : analysis.openQuestions
      const cleanedItems = cleanQuestions.length === 0
        ? mergedItems.filter(i => i.category !== 'question')
        : mergedItems
      return {
        ...analysis,
        changeOps: merged,
        ontologyItems: cleanedItems,
        openQuestions: cleanQuestions,
        summary: cleanedItems.map(i => i.title).join('；') || analysis.summary,
        agentReply: analysis.agentReply || rules.agentReply,
      }
    }
    // 不允许仅凭一条文字回执宣布已修改、撤回或删除字段。
    if (!analysis.changeOps.length && !analysis.openQuestions.length
      && /(?:已|成功).*(?:撤回|删除|保留|新增|修改|移除|变更|还原)/.test(analysis.agentReply)) {
      return { ...analysis, ontologyItems: [], summary: '未变更', agentReply: '本轮没有提交契约变更，当前草案保持不变。' }
    }
    return analysis
  }

  const rawOtherOps = analysis.changeOps.filter(op => !isFieldChange(op))
  const { merged: otherOps } = mergeDeterministicRouteAndParamOps(rawOtherOps, rules.changeOps)
  const items = rules.ontologyItems.filter(item => item.category === 'question' ||
    rules.dropTargets.includes(item.title) ||
    fieldOps.some(op => item.title === op.model + '.' + (op.field?.name ?? op.fieldName)))
  const replies = items.map(item => item.detail.includes(item.title) || item.category === 'question'
    ? item.detail : item.title + '：' + item.detail)
  for (const op of otherOps) {
    const title = op.op === 'add_operation' ? op.method + ' ' + op.path
      : op.op === 'add_param' ? (op.operationId || op.path) + ' ' + op.param?.name
      : op.name || op.scheme?.name || op.op
    const detail = '提案包含 ' + op.op + ' ' + title + '。'
    items.push({ category: op.op === 'add_operation' ? 'operation' : 'rule', title, detail })
    replies.push(detail)
  }
  const openQuestions = [...new Set([...rules.openQuestions, ...analysis.openQuestions])]
  for (const detail of openQuestions) {
    if (items.some(item => item.category === 'question' && item.detail === detail)) continue
    items.push({ category: 'question', title: '待澄清：' + detail, detail })
    replies.push(detail)
  }
  return {
    ...analysis, changeOps: [...fieldOps, ...otherOps], dropTargets: rules.dropTargets,
    ontologyItems: items, summary: items.map(item => item.title).join('；'),
    openQuestions, agentReply: replies.join('\n'),
  }
}

/** 在未产生正式 ChangeOps 的模糊业务诉求上附加 FDE 建议方案卡（零抢跑，不污染正式草案）。 */
function attachFdeSuggestion(result, { message, baselineContract, currentOps, llmSuggestion = null, deckContext = null }) {
  if (!result || result.skipped) return result
  if ((result.changeOps?.length ?? 0) > 0 || (result.dropTargets?.length ?? 0) > 0) return result
  const suggestion = normalizeSuggestedProposal(llmSuggestion, {
    text: message?.content ?? '',
    baselineContract,
    currentOps,
    deckContext,
  })
  if (!suggestion) return result

  const nextOntology = [...(result.ontologyItems ?? [])]
  const nextQuestions = [...(result.openQuestions ?? [])]
  if (nextQuestions.length === 0 && suggestion.businessQuestions.length > 0) {
    nextQuestions.push(suggestion.businessQuestions[0])
  }
  if (!nextOntology.some(i => i.category === 'question')) {
    nextOntology.push({
      category: 'question',
      title: `待确认方案：${suggestion.goalSummary}`,
      detail: suggestion.businessQuestions[0] || '请确认建议方案并点击采纳进正式草案。',
    })
  }
  const hasFallbackPrefix = /^\[已自动回退离线分析引擎|^\[本地推理熔断冷却中/.test(String(result.agentReply ?? ''))
  const cleanIntro = `💡 已将本轮业务诉求翻译为向后兼容的**建议方案**（尚未写入正式草案，可勾选后一键采纳）。`
  const nextReply = hasFallbackPrefix
    ? `${String(result.agentReply).split('\n')[0]}\n${cleanIntro}`
    : cleanIntro

  return {
    ...result,
    summary: result.summary && !result.summary.includes('旁听') ? result.summary : suggestion.title,
    ontologyItems: nextOntology,
    openQuestions: nextQuestions,
    agentReply: nextReply,
    suggestedProposal: suggestion,
  }
}

/** 分析一条发言。明确字段意图后再将模型结果交给契约层。 */
export async function analyzeDiscussion({ message, recentMessages = [], baselineContract, currentOps = [], llmConfig, glossaryHint = '', deckContext = null }) {
  // 纯寒暄/语气词直接节流跳过，零延迟、不唤醒本地大模型
  if (isChitchatOrFiller(message?.content)) {
    return {
      engine: 'filtered',
      skipped: true,
      summary: '',
      ontologyItems: [],
      changeOps: [],
      dropTargets: [],
      openQuestions: [],
      agentReply: '',
      recommendedTargets: ['typescript-client', 'go-client', 'python-server'],
    }
  }

  const useOpenAi = llmConfig?.mode === 'openai'
    || (llmConfig?.mode === 'auto' && typeof llmConfig?.apiKey === 'string' && llmConfig.apiKey.length > 0)

  const rules = analyzeHeuristic({ message, baselineContract, currentOps })
  if (useOpenAi && !simpleFieldRequest(message.content, rules)) {
    const cKey = circuitKeyOf(llmConfig)
    const cState = llmCircuitState.get(cKey)
    if (cState && cState.openUntil > Date.now()) {
      const waitSec = Math.max(1, Math.ceil((cState.openUntil - Date.now()) / 1000))
      return attachFdeSuggestion({
        ...rules,
        agentReply: `[本地推理熔断冷却中（剩余 ${waitSec}s），已毫秒级走离线规则引擎]\n${rules.agentReply}`,
      }, { message, baselineContract, currentOps, deckContext })
    }
    try {
      const payload = buildMessages(
        { message, recentMessages, baselineContract, currentOps, glossaryHint, deckContext },
        { disableThinking: isLocalOllamaThinkingModel(llmConfig) },
      )
      const parsed = await callOpenAiCompatible(llmConfig, payload)
      llmCircuitState.delete(cKey)
      const reconciled = reconcileFields({
        engine: 'openai',
        summary: String(parsed.summary ?? ''),
        ontologyItems: Array.isArray(parsed.ontologyItems) ? parsed.ontologyItems : [],
        changeOps: Array.isArray(parsed.changeOps) ? parsed.changeOps : [],
        dropTargets: Array.isArray(parsed.dropTargets) ? parsed.dropTargets : [],
        openQuestions: Array.isArray(parsed.openQuestions) ? parsed.openQuestions : [],
        agentReply: String(parsed.agentReply ?? '已更新契约草案。'),
        recommendedTargets: Array.isArray(parsed.recommendedTargets) && parsed.recommendedTargets.length > 0
          ? parsed.recommendedTargets
          : ['typescript-client', 'go-client', 'python-server'],
      }, rules, baselineContract)
      return attachFdeSuggestion(reconciled, {
        message,
        baselineContract,
        currentOps,
        llmSuggestion: parsed.suggestedProposal ?? null,
        deckContext,
      })
    } catch (error) {
      let extraHint = ''
      if (isRetryableInfraError(error)) {
        const prev = llmCircuitState.get(cKey) ?? { failures: 0, openUntil: 0 }
        const failures = prev.failures + 1
        const openUntil = failures >= CIRCUIT_FAIL_THRESHOLD ? Date.now() + CIRCUIT_COOLDOWN_MS : 0
        llmCircuitState.set(cKey, { failures, openUntil })
        const freeGiB = freemem() / (1024 ** 3)
        if (openUntil > 0) {
          extraHint = freeGiB < 6
            ? `；当前剩余内存仅 ${freeGiB.toFixed(1)} GiB，已触发 60s 熔断防止重复卡顿`
            : '；连续超时已触发 60s 熔断冷却，避免阻塞会议'
        }
      }
      return attachFdeSuggestion({
        ...rules,
        agentReply: `[已自动回退离线分析引擎：${error.message}${extraHint}]\n${rules.agentReply}`,
      }, { message, baselineContract, currentOps, deckContext })
    }
  }

  return attachFdeSuggestion(rules, { message, baselineContract, currentOps, deckContext })
}
