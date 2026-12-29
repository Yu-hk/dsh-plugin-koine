/**
 * Koine-FDE 专业术语库（Domain Glossary）与 ASR 谐音/同音纠偏引擎。
 *
 * 解决高密度垂直行业会议（金融清算、工业制造、电商供应链及内部微服务黑话）中的 3 大难题：
 * 1. ASR 听写谐音误听（如“扎差→轧差”“欧德死大特斯→Order.status”“叉泰南特爱迪→X-Tenant-Id”）
 * 2. CPU 轻量意图路由器遇到垂直黑话误判为闲聊静默跳过（动态领域护栏）
 * 3. 本地中小参数 LLM 不懂公司内部缩写或业务术语（Prompt 精准术语释义注入）
 *
 * @module koine-fde/glossary-engine
 */

/** 常见英文工程标识符在中文 ASR（如 SenseVoiceSmall）下的高频谐音映射。 */
const COMMON_TECH_PHONETIC_ALIASES = {
  koine: ['科因', '口音', '可因', '阔因'],
  order: ['欧德', '奥德'],
  status: ['死大特斯', '斯大特斯', '斯塔特斯', '死踏特斯'],
  amount: ['阿芒特', '阿蒙特', '额芒特'],
  customer_id: ['卡斯托默爱迪', '客户爱迪'],
  order_id: ['欧德爱迪', '订单爱迪'],
  priority: ['普莱奥瑞提', '派奥瑞提'],
  currency: ['卡伦西', '科伦西'],
  channel: ['查诺尔', '钱诺'],
  refund: ['瑞方德', '瑞芬德'],
  cancel: ['坎索尔', '肯索'],
  'x-tenant-id': ['叉泰南特爱迪', '叉特南特爱迪', '租户爱迪', 'X租户ID'],
  'idempotency-key': ['爱迪姆波腾西键', '爱登波腾西键', '幂等Key'],
}

/** 内置 3 套企业高频垂直行业术语预设包，支持在工作台一键导入。 */
export const GLOSSARY_PRESETS = {
  'fintech-clearing': {
    id: 'fintech-clearing',
    name: '金融支付与清算风控',
    description: '覆盖 T+1 轧差、冲正、备付金、清分、二级子账簿、PCI-DSS、TCC 与幂等键等高频支付术语。',
    terms: [
      {
        term: '轧差',
        aliases: ['扎差', '闸差', '杂差', '渣差'],
        definition: '多笔应收与应付资金相互抵消后按净额完成清算。',
        category: 'domain',
      },
      {
        term: '冲正',
        aliases: ['重正', '充正', '崇正'],
        definition: '对已记账的异常或差错交易发起反向记账以抵消原分录。',
        category: 'domain',
      },
      {
        term: '备付金',
        aliases: ['被付金', '备付今', '贝付金'],
        definition: '支付机构预存并受监管专户托管的客户待结算资金。',
        category: 'domain',
      },
      {
        term: '二级子账簿',
        aliases: ['二级子账本', '二级子账号', '二级子账目'],
        definition: '清分结算体系下按商户或资金用途细分的独立明细账簿。',
        category: 'domain',
      },
      {
        term: 'T+1',
        aliases: ['踢加一', '提加一', 'T加1', 't加一', 'T加一'],
        definition: '交易日后的第 1 个工作日完成资金清算与划付。',
        category: 'acronym',
      },
      {
        term: '清分',
        aliases: ['清芬', '轻分', '倾分'],
        definition: '按约定费率与分润规则将一笔收单资金拆分为多方应收金额。',
        category: 'domain',
      },
      {
        term: 'Idempotency-Key',
        aliases: ['爱迪姆波腾西键', '爱登波腾西键', '幂等键', '幂等Key', '幂等key'],
        definition: '防并发重试导致重复扣款或重复退款的唯一幂等请求头/标识。',
        category: 'contract',
      },
      {
        term: 'PCI-DSS',
        aliases: ['皮西爱迪艾斯艾斯', 'PCIDSS', 'pci dss', 'PCI DSS'],
        definition: '支付卡行业数据安全标准，要求敏感卡号与手机号脱敏及访问审计。',
        category: 'nfr',
      },
      {
        term: 'TCC',
        aliases: ['提西西', '踢西西'],
        definition: 'Try-Confirm-Cancel 分布式事务补偿协议，保障跨账务服务最终一致。',
        category: 'acronym',
      },
      {
        term: '风控规则引擎',
        aliases: ['风控引擎', '风险规则引擎'],
        definition: '实时执行反欺诈、反洗钱与额度校验的规则决策系统。',
        category: 'domain',
      },
    ],
  },
  'manufacturing-mes': {
    id: 'manufacturing-mes',
    name: '工业制造 / MES / ERP',
    description: '覆盖 BOM 料号、MES、SPC、OPC-UA、工单报工与不良品追溯等车间产线术语。',
    terms: [
      {
        term: 'BOM',
        aliases: ['波姆', '爆姆', '物料清单'],
        definition: 'Bill of Materials，产品物料清单及多级装配配比结构。',
        category: 'acronym',
      },
      {
        term: 'MES',
        aliases: ['迈斯', '麦斯', '制造执行系统'],
        definition: 'Manufacturing Execution System，车间生产排程、报工与品质追溯系统。',
        category: 'acronym',
      },
      {
        term: 'SPC',
        aliases: ['艾斯皮西', '统计过程控制'],
        definition: 'Statistical Process Control，产线良率与工艺参数实时统计控制。',
        category: 'acronym',
      },
      {
        term: 'OPC-UA',
        aliases: ['欧皮西优诶', 'OPCUA', 'opc ua'],
        definition: '工业现场设备、PLC 与上位机互联通信协议标准。',
        category: 'acronym',
      },
      {
        term: '料号',
        aliases: ['料好', '廖号', '物料号'],
        definition: '工厂对原材料、半成品及成品分配的唯一编码标识。',
        category: 'domain',
      },
      {
        term: '工单',
        aliases: ['工但', '宫单'],
        definition: '驱动车间排产、领料与工序报工流转的生产作业单。',
        category: 'domain',
      },
      {
        term: '不良品',
        aliases: ['不凉品', '不良件'],
        definition: '质检未达标需隔离、返修或报废处理的工件记录。',
        category: 'domain',
      },
    ],
  },
  'ecommerce-supplychain': {
    id: 'ecommerce-supplychain',
    name: '电商供应链与仓配履约',
    description: '覆盖 SKU、WMS、OMS、履约、拆单与波次拣货等供应链核心术语。',
    terms: [
      {
        term: 'SKU',
        aliases: ['艾斯凯优', '死开优', '最小存货单位'],
        definition: 'Stock Keeping Unit，商品最小规格库存管理单元。',
        category: 'acronym',
      },
      {
        term: 'WMS',
        aliases: ['达布溜艾姆艾斯', '仓储管理系统'],
        definition: 'Warehouse Management System，仓库库位、上架、拣货与出库作业系统。',
        category: 'acronym',
      },
      {
        term: 'OMS',
        aliases: ['欧艾姆艾斯', '订单履约系统'],
        definition: 'Order Management System，全渠道订单寻源、拆单与履约调度系统。',
        category: 'acronym',
      },
      {
        term: '履约',
        aliases: ['屡约', '旅约', '铝约'],
        definition: '订单从锁库、仓内作业到干线配送与签收的端到端交付过程。',
        category: 'domain',
      },
      {
        term: '拆单',
        aliases: ['差单', '柴单'],
        definition: '按仓网分布、温层或承运商将父订单拆分为多个子履约单。',
        category: 'domain',
      },
      {
        term: '波次拣货',
        aliases: ['波次捡货', '播次拣货'],
        definition: '按截单时效和巷道货位聚合多笔订单批量拣选的仓内作业模式。',
        category: 'domain',
      },
    ],
  },
}

/** 列出内置行业预设摘要（供前端一键导入菜单使用）。 */
export function listGlossaryPresets() {
  return Object.values(GLOSSARY_PRESETS).map(p => ({
    id: p.id,
    name: p.name,
    description: p.description,
    count: p.terms.length,
  }))
}

/** 清洗单条术语输入，确保字段规范且别名去重。 */
export function sanitizeGlossaryEntry(raw = {}) {
  const term = String(raw.term ?? '').trim()
  if (!term) return null
  const rawAliases = Array.isArray(raw.aliases)
    ? raw.aliases
    : String(raw.aliases ?? '').split(/[,，、;；]/g)
  const aliases = [...new Set(
    rawAliases
      .map(a => String(a ?? '').trim())
      .filter(a => a.length >= 2 && a.toLowerCase() !== term.toLowerCase()),
  )]
  const definition = String(raw.definition ?? '').trim()
  const category = ['contract', 'domain', 'acronym', 'nfr'].includes(String(raw.category ?? ''))
    ? String(raw.category)
    : 'domain'
  const source = ['auto_baseline', 'manual', 'preset'].includes(String(raw.source ?? ''))
    ? String(raw.source)
    : 'manual'
  return { term, aliases, definition, category, source }
}

/**
 * 解析极简文本格式术语表（每行一条：`标准术语 | 别名1,别名2 | 解释` 或 `标准术语 = 别名1,别名2`）。
 */
export function parseGlossaryText(rawText) {
  const lines = String(rawText ?? '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('#'))
  const entries = []
  for (const line of lines) {
    let term = ''
    let aliases = ''
    let definition = ''
    if (line.includes('|')) {
      const parts = line.split('|').map(s => s.trim())
      term = parts[0] ?? ''
      aliases = parts[1] ?? ''
      definition = parts.slice(2).join(' | ').trim()
    } else if (line.includes('=') || line.includes('：') || line.includes(':')) {
      const m = /^([^=:：]+)[=:：]\s*(.+)$/.exec(line)
      if (m) {
        term = m[1].trim()
        aliases = m[2].trim()
      }
    } else {
      term = line
    }
    const clean = sanitizeGlossaryEntry({ term, aliases, definition, category: 'domain', source: 'manual' })
    if (clean) entries.push(clean)
  }
  return entries
}

/**
 * 从原系统基线契约（Koine 抽取结果）自动零配置生成会话初始术语表：
 * 包含所有模型名、字段名、Model.field、关键请求头以及高频中文 ASR 谐音别名。
 */
export function extractContractGlossary(baselineContract) {
  const out = []
  const seen = new Set()
  const push = entry => {
    const clean = sanitizeGlossaryEntry({ ...entry, source: 'auto_baseline' })
    if (!clean) return
    const key = clean.term.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    out.push(clean)
  }

  // 平台自身常用契约与租户头谐音保护
  push({
    term: 'Koine',
    aliases: COMMON_TECH_PHONETIC_ALIASES.koine,
    definition: '契约校验、漂移检测与跨语言代码生成门禁引擎。',
    category: 'acronym',
  })
  push({
    term: 'X-Tenant-Id',
    aliases: COMMON_TECH_PHONETIC_ALIASES['x-tenant-id'],
    definition: '多租户隔离请求头标识。',
    category: 'contract',
  })

  for (const model of baselineContract?.models ?? []) {
    const modelName = String(model?.name ?? '').trim()
    if (!modelName) continue
    const modelPhonetics = COMMON_TECH_PHONETIC_ALIASES[modelName.toLowerCase()] ?? []
    push({
      term: modelName,
      aliases: modelPhonetics,
      definition: `原系统基线数据模型（含 ${(model.fields ?? []).length} 个字段）。`,
      category: 'contract',
    })
    for (const f of model.fields ?? []) {
      const fieldName = String(f?.name ?? '').trim()
      if (!fieldName || fieldName.length < 2) continue
      const fieldPhonetics = COMMON_TECH_PHONETIC_ALIASES[fieldName.toLowerCase()] ?? []
      const typeName = f.type?.name ?? f.type?.kind ?? 'any'
      // 组合 Model.field 常见中英混读谐音（例如“欧德的死大特斯” -> Order.status）
      const comboAliases = []
      for (const mp of modelPhonetics) {
        for (const fp of fieldPhonetics) {
          comboAliases.push(`${mp}的${fp}`, `${mp}${fp}`, `${mp}.${fp}`)
        }
      }
      if (comboAliases.length > 0) {
        push({
          term: `${modelName}.${fieldName}`,
          aliases: comboAliases,
          definition: `基线模型 ${modelName} 字段 ${fieldName}（类型 ${typeName}，${f.required ? '必填' : '可选'}）。`,
          category: 'contract',
        })
      }
      if (fieldName.length >= 3) {
        push({
          term: fieldName,
          aliases: fieldPhonetics,
          definition: `模型 ${modelName} 既有字段（类型 ${typeName}，${f.required ? '必填' : '可选'}）。`,
          category: 'contract',
        })
      }
    }
  }

  for (const op of baselineContract?.operations ?? []) {
    for (const param of op.params ?? []) {
      const pName = String(param?.name ?? '').trim()
      if (!pName || pName.length < 3) continue
      push({
        term: pName,
        aliases: COMMON_TECH_PHONETIC_ALIASES[pName.toLowerCase()] ?? [],
        definition: `接口 ${op.method} ${op.path} 的 ${param.in} 参数（${param.required ? '必填' : '可选'}）。`,
        category: 'contract',
      })
    }
  }

  return out
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isPureAsciiIdentifier(str) {
  return /^[A-Za-z0-9_.-]+$/.test(str)
}

/**
 * 在发言进入意图路由和 LLM 前，执行毫秒级术语谐音纠偏与领域术语命中扫描。
 *
 * 原则：
 * - 长别名优先替换，防止短词破坏长复合术语；
 * - 英文纯 ASCII 别名严格检查词边界，避免破坏英文单词子串；
 * - 全程保留 originalText 与 corrections 明细，绝不黑箱篡改。
 */
export function normalizeTranscriptWithGlossary(rawText, glossary = []) {
  const originalText = String(rawText ?? '')
  if (!originalText.trim() || !Array.isArray(glossary) || glossary.length === 0) {
    return {
      text: originalText,
      originalText,
      changed: false,
      corrections: [],
      matchedTerms: [],
    }
  }

  // 1. 构建按别名长度降序排列的纠偏规则表
  const rules = []
  for (const item of glossary) {
    const term = String(item?.term ?? '').trim()
    if (!term) continue
    for (const alias of item.aliases ?? []) {
      const a = String(alias ?? '').trim()
      if (a.length < 2 || a.toLowerCase() === term.toLowerCase()) continue
      rules.push({
        alias: a,
        term,
        termId: item.id ?? null,
        category: item.category ?? 'domain',
        definition: item.definition ?? '',
      })
    }
  }
  rules.sort((a, b) => b.alias.length - a.alias.length)

  let text = originalText
  const corrections = []
  for (const rule of rules) {
    const escaped = escapeRegExp(rule.alias)
    const pattern = isPureAsciiIdentifier(rule.alias)
      ? new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, 'gi')
      : new RegExp(escaped, 'gi')
    let hit = false
    text = text.replace(pattern, matched => {
      if (matched === rule.term) return matched
      hit = true
      return rule.term
    })
    if (hit) {
      corrections.push({
        from: rule.alias,
        to: rule.term,
        termId: rule.termId,
        category: rule.category,
      })
    }
  }

  // 2. 扫描纠偏后文本中命中的所有标准专业术语（含原话已念准的术语）
  const matchedTerms = []
  const seenMatched = new Set()
  const sortedTerms = [...glossary]
    .filter(item => String(item?.term ?? '').trim().length >= 2)
    .sort((a, b) => String(b.term).length - String(a.term).length)

  for (const item of sortedTerms) {
    const term = String(item.term).trim()
    const key = term.toLowerCase()
    if (seenMatched.has(key)) continue
    const escaped = escapeRegExp(term)
    const re = isPureAsciiIdentifier(term)
      ? new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, 'i')
      : new RegExp(escaped, 'i')
    if (re.test(text)) {
      seenMatched.add(key)
      matchedTerms.push({
        id: item.id ?? null,
        term,
        category: item.category ?? 'domain',
        definition: item.definition ?? '',
        source: item.source ?? 'manual',
      })
    }
  }

  return {
    text,
    originalText,
    changed: text !== originalText,
    corrections,
    matchedTerms,
  }
}

/** 提取用于 CPU 意图路由器动态护栏的领域关键词列表（长度 >= 2）。 */
export function extractDomainGuardTerms(glossary = []) {
  const out = []
  const seen = new Set()
  for (const item of glossary) {
    const term = String(item?.term ?? '').trim()
    if (term.length < 2) continue
    // 排除极通用的短词，保留有区分度的领域词与契约标识
    if (/^(?:id|ok|no|yes)$/i.test(term)) continue
    const key = term.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(term)
  }
  return out.slice(0, 120)
}

/**
 * 为 LLM Prompt 格式化精简术语表：优先包含本轮命中的专业术语及其释义，
 * 辅以会话核心业务/非功能术语，避免超长污染上下文。
 */
export function formatGlossaryForPrompt(glossary = [], matchedTerms = []) {
  if (!Array.isArray(glossary) || glossary.length === 0) return ''
  const selected = []
  const seen = new Set()
  const add = item => {
    const term = String(item?.term ?? '').trim()
    if (!term) return
    const key = term.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    selected.push({
      term,
      definition: String(item.definition ?? '').trim(),
      category: item.category ?? 'domain',
    })
  }
  for (const m of matchedTerms ?? []) add(m)
  // 补充非自动基线的手动/行业专业术语（基线字段已在合同摘要里，不重复浪费 Token）
  for (const item of glossary) {
    if (selected.length >= 20) break
    if (item.source !== 'auto_baseline' && item.definition) add(item)
  }
  if (selected.length === 0) return ''
  return selected
    .map(item => `- ${item.term}${item.definition ? `：${item.definition}` : ''}`)
    .join('\n')
}
