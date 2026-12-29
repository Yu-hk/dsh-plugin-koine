/**
 * Koine-FDE 演示资料（PPTX / Markdown / TXT）解析、实时标注与范围审计引擎。
 *
 * 贴合真实 FDE 会议现场：PPT 通常承载系统架构框图、上下游调用关系、业务流程和演示目标，
 * 而非具体字段表。本模块零第三方依赖实现：
 * 1. 基于 Node 内置 `node:zlib` 解析标准 `.pptx`（ZIP + OpenXML），抽取每页标题、形状框图文字、
 *    演讲者备注（notesSlide）与 PowerPoint 批注（comments）；同时支持 `.md` / `.txt` 自动分页。
 * 2. 自动抽取架构图中的外部上下游系统/模块名，反哺专业术语库并供风险与建议方案卡引用。
 * 3. 支持 `fs.watch` 热监听增量 Diff（检测 `Ctrl+S` 新增批注或修改页）与可选多模态视觉 Diff。
 * 4. 在 FDE 会后签发台输出「演示范围核对（已覆盖 / 一期划掉 / 待确认）」与「上下游联动系统清单」。
 *
 * @module koine-fde/deck-engine
 */

import { inflateRawSync } from 'node:zlib'
import { extname } from 'node:path'

/** 支持的标注语义类型元数据。 */
export const ANNOTATION_TAGS = {
  focus: { id: 'focus', label: '🔴 重点落地', short: '重点' },
  out_of_scope: { id: 'out_of_scope', label: '❌ 一期划掉', short: '划掉' },
  downstream: { id: 'downstream', label: '🔗 上下游联动', short: '联动' },
  note: { id: 'note', label: '📝 现场批注', short: '批注' },
}

const KNOWN_SYSTEM_PATTERNS = [
  /\b(?:WMS|ERP|CRM|OMS|TMS|MES|POS|SAP|BI|SSO|IAM|ESB|MQ|Kafka|Redis|OSS|APP|App|H5)\b/g,
  /[\u4e00-\u9fa5A-Za-z0-9]{1,8}(?:系统|中台|平台|网关|服务|引擎|中心|大屏|调度台|工单|仓库|清分|账务|App|小程序)/g,
]

const SYSTEM_NOISE = new Set([
  '本系统', '该系统', '原系统', '现有系统', '老系统', '新系统', '整个系统', '核心系统',
  '这个系统', '那个系统', '业务系统', '系统架构', '系统设计', '系统说明', '演示系统',
])

/** 反转义 XML 常见实体。 */
function decodeXmlEntities(str) {
  return String(str ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&amp;/g, '&')
}

/**
 * 零依赖读取 ZIP 压缩包中的指定条目文本（支持 Store=0 与 Deflate=8）。
 * 按标准 ZIP End-of-Central-Directory (EOCD) 反向扫描定位，避免流式 data-descriptor 坑。
 *
 * @param {Buffer} buf
 * @returns {Map<string, Buffer>}
 */
export function unzipEntries(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) {
    throw new Error('无效的 ZIP/PPTX 文件数据')
  }
  const minPos = Math.max(0, buf.length - 65557)
  let eocdOffset = -1
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset < 0) throw new Error('未找到 ZIP 目录结束标识，文件可能已损坏或非标准 PPTX')

  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  const cdOffset = buf.readUInt32LE(eocdOffset + 16)
  const files = new Map()
  let cursor = cdOffset

  for (let i = 0; i < totalEntries && cursor + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) break
    const method = buf.readUInt16LE(cursor + 10)
    const compSize = buf.readUInt32LE(cursor + 20)
    const nameLen = buf.readUInt16LE(cursor + 28)
    const extraLen = buf.readUInt16LE(cursor + 30)
    const commentLen = buf.readUInt16LE(cursor + 32)
    const localHeaderOffset = buf.readUInt32LE(cursor + 42)
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8').replace(/\\/g, '/')
    cursor += 46 + nameLen + extraLen + commentLen

    if (name.endsWith('/')) continue
    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue
    const lNameLen = buf.readUInt16LE(localHeaderOffset + 26)
    const lExtraLen = buf.readUInt16LE(localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen
    const raw = buf.subarray(dataStart, dataStart + compSize)
    if (method === 0) {
      files.set(name, raw)
    } else if (method === 8) {
      try {
        files.set(name, inflateRawSync(raw))
      } catch {
        // 忽略个别无法解压的二进制媒体文件
      }
    }
  }
  return files
}

/** 从 OpenXML 幻灯片/备注 XML 中按段落抽取出可读文本行（含框图形状与表格文字）。 */
function extractParagraphsFromXml(xmlText) {
  const xml = String(xmlText ?? '')
  const paragraphs = []
  const pMatches = xml.match(/<a:p\b[\s\S]*?<\/a:p>/g) ?? []
  for (const p of pMatches) {
    const runs = []
    const tRe = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g
    let m
    while ((m = tRe.exec(p)) !== null) {
      const piece = decodeXmlEntities(m[1])
      if (piece) runs.push(piece)
    }
    const line = runs.join('').replace(/\s+/g, ' ').trim()
    if (line) paragraphs.push(line)
  }
  // 兜底：若 XML 未采用标准 <a:p> 分段，直接抽 <a:t> 或 <p:text>
  if (paragraphs.length === 0) {
    const fallbackRe = /<(?:a:t|p:text)(?:\s[^>]*)?>([\s\S]*?)<\/(?:a:t|p:text)>/g
    let m
    while ((m = fallbackRe.exec(xml)) !== null) {
      const line = decodeXmlEntities(m[1]).replace(/\s+/g, ' ').trim()
      if (line) paragraphs.push(line)
    }
  }
  return paragraphs
}

/** 从 PowerPoint 批注文件 `ppt/comments/commentN.xml` 中提取批注列表。 */
function extractCommentsFromXml(xmlText) {
  const xml = String(xmlText ?? '')
  const out = []
  const cmRe = /<p:cm\b[^>]*>([\s\S]*?)<\/p:cm>/g
  let m
  while ((m = cmRe.exec(xml)) !== null) {
    const textMatch = /<p:text[^>]*>([\s\S]*?)<\/p:text>/.exec(m[1])
    const text = decodeXmlEntities(textMatch?.[1] ?? '').trim()
    if (text) out.push(text)
  }
  return out
}

/** 从文本中抽取外部系统/架构模块名称（排除通用泛指词）。 */
export function extractExternalSystems(text = '') {
  const raw = String(text ?? '')
  const found = new Map()
  for (const re of KNOWN_SYSTEM_PATTERNS) {
    re.lastIndex = 0
    let m
    while ((m = re.exec(raw)) !== null) {
      let token = m[0].trim()
      // 去掉中文前导虚词（如“与WMS”“把老手机App”“到财务系统”）
      token = token.replace(/^(?:和|与|及|到|从|把|给|向|对|将|通知|调用|对接|同步|写入|推送|上游|下游)+/, '').trim()
      if (token.length < 2 || token.length > 18) continue
      if (SYSTEM_NOISE.has(token)) continue
      const key = token.toLowerCase()
      if (!found.has(key)) found.set(key, token)
    }
  }
  return [...found.values()].slice(0, 16)
}

/** 构造单页结构化演示模型。 */
function buildSlideObject(number, lines, { notes = '', comments = [] } = {}) {
  const cleanLines = [...new Set(lines.map(l => String(l ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean))]
  const title = (cleanLines[0] || `第 ${number} 页`).slice(0, 60)
  const bullets = cleanLines.slice(1, 18)
  const combined = [title, ...bullets, notes, ...comments].filter(Boolean).join('\n')
  const systems = extractExternalSystems(combined)
  const kind = /架构|拓扑|调用|上下游|模块|组件|交互|网关|中台/.test(combined)
    ? 'architecture'
    : /流程|状态|流转|泳道|时序/.test(combined)
      ? 'workflow'
      : /排期|二期|规划|里程碑|风险|兼容/.test(combined)
        ? 'roadmap'
        : 'demo'
  return {
    number,
    title,
    bullets,
    notes: String(notes ?? '').trim(),
    comments: [...new Set((comments ?? []).map(c => String(c).trim()).filter(Boolean))],
    systems,
    kind,
    excerpt: combined.slice(0, 420),
  }
}

/**
 * 解析 `.pptx` 演示文稿 Buffer 为按页结构化对象。
 *
 * @param {Buffer} buffer
 * @param {{ filename?: string, title?: string }} [meta]
 */
export function parsePptxBuffer(buffer, { filename = 'presentation.pptx', title = '' } = {}) {
  const entries = unzipEntries(buffer)
  const slideNums = []
  for (const name of entries.keys()) {
    const m = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(name)
    if (m) slideNums.push(Number(m[1]))
  }
  slideNums.sort((a, b) => a - b)
  if (slideNums.length === 0) {
    throw new Error('PPTX 中未找到可读取的幻灯片页面（ppt/slides/slide*.xml）')
  }

  // 解析每页的 rels 以精准映射 notesSlide 与 comment（无 rels 时按同序号回退）
  const slides = slideNums.map((num, idx) => {
    const slideXml = entries.get(`ppt/slides/slide${num}.xml`)?.toString('utf8') ?? ''
    const relsXml = entries.get(`ppt/slides/_rels/slide${num}.xml.rels`)?.toString('utf8') ?? ''

    let notesPath = `ppt/notesSlides/notesSlide${num}.xml`
    let commentPath = `ppt/comments/comment${num}.xml`
    const relNotes = /Target="[^"]*?(notesSlides\/notesSlide\d+\.xml)"/i.exec(relsXml)
    if (relNotes) notesPath = `ppt/${relNotes[1]}`
    const relCm = /Target="[^"]*?(comments\/comment\d+\.xml)"/i.exec(relsXml)
    if (relCm) commentPath = `ppt/${relCm[1]}`

    const lines = extractParagraphsFromXml(slideXml)
    const notesXml = entries.get(notesPath)?.toString('utf8') ?? ''
    const notesLines = extractParagraphsFromXml(notesXml).filter(l => !/^\d+$/.test(l))
    const commentXml = entries.get(commentPath)?.toString('utf8') ?? ''
    const comments = extractCommentsFromXml(commentXml)

    return buildSlideObject(idx + 1, lines, {
      notes: notesLines.join('；'),
      comments,
    })
  })

  const allSystems = [...new Set(slides.flatMap(s => s.systems))]
  return {
    title: title.trim() || slides[0]?.title || filename.replace(/\.[^.]+$/, ''),
    filename,
    format: 'pptx',
    slides,
    systems: allSystems,
  }
}

/**
 * 解析 Markdown / 纯文本演示提纲为按页结构化对象。
 * 支持 `---` 分页符或 `#` / `##` 标题自动分页。
 */
export function parseTextDeck(text, { filename = 'slides.md', title = '' } = {}) {
  const raw = String(text ?? '').replace(/\r\n/g, '\n').trim()
  if (!raw) throw new Error('演示文档内容为空')

  let chunks = []
  if (/^\s*---\s*$/m.test(raw)) {
    chunks = raw.split(/^\s*---\s*$/m).map(s => s.trim()).filter(Boolean)
  } else if (/^#{1,2}\s+/m.test(raw)) {
    chunks = raw.split(/(?=^#{1,2}\s+)/m).map(s => s.trim()).filter(Boolean)
  } else {
    chunks = raw.split(/\n{2,}/).map(s => s.trim()).filter(Boolean)
  }
  if (chunks.length === 0) chunks = [raw]

  const slides = chunks.slice(0, 60).map((block, idx) => {
    const rawLines = block.split('\n').map(l => l.trim()).filter(Boolean)
    const noteLines = []
    const bodyLines = []
    for (const l of rawLines) {
      if (/^>\s*(?:备注|note|notes)[：:]\s*/i.test(l)) {
        noteLines.push(l.replace(/^>\s*(?:备注|note|notes)[：:]\s*/i, '').trim())
      } else {
        bodyLines.push(l.replace(/^#{1,4}\s+/, '').replace(/^[-*+]\s+/, '').trim())
      }
    }
    return buildSlideObject(idx + 1, bodyLines, { notes: noteLines.join('；') })
  })

  const allSystems = [...new Set(slides.flatMap(s => s.systems))]
  const ext = extname(filename).toLowerCase()
  return {
    title: title.trim() || slides[0]?.title || filename.replace(/\.[^.]+$/, ''),
    filename,
    format: ext === '.md' || ext === '.markdown' ? 'md' : 'txt',
    slides,
    systems: allSystems,
  }
}

/**
 * 对比同一份演示文档前后两次保存（如本机 PowerPoint 按 `Ctrl+S` 保留批注/墨迹）的增量差异。
 */
export function diffDeckUpdates(prevDeck, nextDeck) {
  const prevSlides = new Map((prevDeck?.slides ?? []).map(s => [s.number, s]))
  const prevSystems = new Set((prevDeck?.systems ?? []).map(s => s.toLowerCase()))
  const addedComments = []
  const changedSlides = []

  for (const slide of nextDeck?.slides ?? []) {
    const old = prevSlides.get(slide.number)
    if (!old) {
      changedSlides.push({ number: slide.number, title: slide.title, reason: '新增演示页' })
      for (const c of slide.comments ?? []) {
        addedComments.push({ slideNumber: slide.number, slideTitle: slide.title, text: c })
      }
      continue
    }
    const oldCommentSet = new Set(old.comments ?? [])
    for (const c of slide.comments ?? []) {
      if (!oldCommentSet.has(c)) {
        addedComments.push({ slideNumber: slide.number, slideTitle: slide.title, text: c })
      }
    }
    const oldSig = `${old.title}\n${(old.bullets ?? []).join('\n')}\n${old.notes ?? ''}`
    const newSig = `${slide.title}\n${(slide.bullets ?? []).join('\n')}\n${slide.notes ?? ''}`
    if (oldSig !== newSig) {
      changedSlides.push({ number: slide.number, title: slide.title, reason: '更新内容或备注' })
    }
  }

  const addedSystems = (nextDeck?.systems ?? []).filter(s => !prevSystems.has(s.toLowerCase()))
  return {
    hasChanges: addedComments.length > 0 || changedSlides.length > 0 || addedSystems.length > 0,
    addedComments,
    changedSlides,
    addedSystems,
  }
}

/**
 * 从解析后的演示资料中提取适合自动导入「专业术语库」的专属系统与模块名称。
 */
export function extractDeckGlossaryEntries(deck) {
  const entries = []
  const seen = new Set()
  for (const sys of deck?.systems ?? []) {
    const clean = String(sys ?? '').trim()
    if (clean.length < 2 || seen.has(clean.toLowerCase())) continue
    seen.add(clean.toLowerCase())
    const pages = (deck.slides ?? [])
      .filter(s => (s.systems ?? []).includes(clean))
      .map(s => `P${s.number}`)
      .slice(0, 4)
    entries.push({
      term: clean,
      aliases: [],
      definition: `演示架构/文档提及的关联系统或模块（${pages.join('、') || deck.title}）`,
      category: 'domain',
      source: 'preset',
    })
  }
  return entries.slice(0, 24)
}

/**
 * 根据发言中点名的页码（如“第 3 页”“P5”“上一页”）或当前激活页，
 * 构造精炼的演示文档上下文，注入 LLM 推理与 FDE 建议方案卡引擎。
 */
export function buildDeckPromptContext({ deck, annotations = [], messageText = '' } = {}) {
  if (!deck || !Array.isArray(deck.slides) || deck.slides.length === 0) return null

  const text = String(messageText ?? '')
  let targetNum = Number(deck.activeSlide) || 1
  const pageMatch = /(?:第\s*(\d{1,2})\s*页|[Pp]\s*(\d{1,2})\b|slide\s*(\d{1,2}))/.exec(text)
  if (pageMatch) {
    const parsed = Number(pageMatch[1] || pageMatch[2] || pageMatch[3])
    if (parsed >= 1 && parsed <= deck.slides.length) targetNum = parsed
  }

  const activeSlide = deck.slides.find(s => s.number === targetNum) ?? deck.slides[0]
  const pageAnns = annotations.filter(a => Number(a.slideNumber) === activeSlide.number)
  const outOfScopeSlides = annotations
    .filter(a => a.tag === 'out_of_scope')
    .map(a => ({ slideNumber: a.slideNumber, note: a.note }))

  const externalSystems = [...new Set([
    ...(activeSlide.systems ?? []),
    ...(deck.systems ?? []),
    ...annotations.flatMap(a => a.relatedSystems ?? []),
  ])].slice(0, 12)

  const lines = [
    `演示文稿：《${deck.title}》（共 ${deck.slides.length} 页）`,
    `当前参考页：第 ${activeSlide.number} 页「${activeSlide.title}」`,
    ...(activeSlide.bullets?.length ? [`页面要点：${activeSlide.bullets.slice(0, 6).join('；')}`] : []),
    ...(activeSlide.notes ? [`演讲者备注：${activeSlide.notes}`] : []),
    ...(activeSlide.comments?.length ? [`文档批注：${activeSlide.comments.join('；')}`] : []),
    ...(externalSystems.length ? [`架构图识别的外部上下游系统：${externalSystems.join('、')}`] : []),
    ...(pageAnns.length
      ? [`本页现场标注：${pageAnns.map(a => `[${ANNOTATION_TAGS[a.tag]?.short || a.tag}] ${a.note || a.aiSummary || '已标注'}`).join('；')}`]
      : []),
    ...(outOfScopeSlides.length
      ? [`本场已划掉（一期不做）：${outOfScopeSlides.map(x => `第${x.slideNumber}页(${x.note || '暂缓'})`).join('、')}`]
      : []),
  ]

  return {
    deckId: deck.id,
    deckTitle: deck.title,
    activeSlideNumber: activeSlide.number,
    activeSlideTitle: activeSlide.title,
    activeSlide,
    externalSystems,
    pageAnnotations: pageAnns,
    outOfScopeSlides,
    promptBlock: lines.join('\n'),
  }
}

/**
 * 计算「演示范围与上下游联动审计」：
 * 供 FDE 会后签发台一屏对照哪些演示页已覆盖、哪些已被划掉（一期不做）、哪些尚未讨论，
 * 并汇总需同步通知的外部系统清单写入改造方案与 PR 描述。
 */
export function buildDeckScopeAudit({ deck, messages = [], ontologyItems = [], changeOps = [], annotations = [] } = {}) {
  if (!deck || !Array.isArray(deck.slides) || deck.slides.length === 0) {
    const looseSystems = [...new Set(annotations.flatMap(a => a.relatedSystems ?? []))]
    return {
      hasDeck: false,
      totalSlides: 0,
      coveredSlides: [],
      excludedSlides: [],
      unaddressedSlides: [],
      externalSystems: looseSystems,
      annotationsCount: annotations.length,
    }
  }

  const corpus = [
    ...messages.filter(m => ['business', 'engineer', 'fde'].includes(m.role)).map(m => m.content),
    ...ontologyItems.filter(i => i.status === 'active').map(i => `${i.title} ${i.detail}`),
    ...changeOps.map(op => JSON.stringify(op)),
  ].join('\n').toLowerCase()

  const coveredSlides = []
  const excludedSlides = []
  const unaddressedSlides = []

  for (const slide of deck.slides) {
    // 封面/目录/致谢页不计入业务范围漏项
    const isCoverOrToc = (slide.number === 1 && slide.bullets.length <= 2 && /汇报|方案|评审|目录|背景|议程|欢迎/.test(slide.title))
      || /^(?:目录|议程|谢谢|致谢|q&a|qa|thanks)/i.test(slide.title)
    const slideAnns = annotations.filter(a => Number(a.slideNumber) === slide.number)
    const excludedAnn = slideAnns.find(a => a.tag === 'out_of_scope')

    if (excludedAnn) {
      excludedSlides.push({
        number: slide.number,
        title: slide.title,
        reason: excludedAnn.note || excludedAnn.aiSummary || '会中已标为一期划掉',
      })
      continue
    }

    const focusAnn = slideAnns.find(a => a.tag === 'focus' || a.tag === 'downstream')
    // 抽取该页高信号关键词用于匹配会中是否已覆盖
    const tokens = [
      ...(slide.systems ?? []),
      ...(slide.title.match(/[\u4e00-\u9fa5]{2,4}|[A-Za-z_]{3,}/g) ?? []),
      ...slide.bullets.slice(0, 5).flatMap(b => b.match(/[\u4e00-\u9fa5]{2,4}|[A-Za-z_]{3,}/g) ?? []),
    ]
      .map(t => t.toLowerCase())
      .filter(t => !['系统', '架构', '演示', '方案', '需求', '说明', '模块', '功能', '页面', '流程', '改造', '问题'].includes(t))
    const uniqueTokens = [...new Set(tokens)]
    const hits = uniqueTokens.filter(t => corpus.includes(t))
    const mentionedPage = new RegExp(`(?:第\\s*${slide.number}\\s*页|p\\s*${slide.number}\\b)`).test(corpus)

    if (isCoverOrToc || focusAnn || mentionedPage || hits.length >= 2) {
      coveredSlides.push({
        number: slide.number,
        title: slide.title,
        kind: slide.kind,
        systems: slide.systems ?? [],
        annotationCount: slideAnns.length,
        isCoverOrToc,
      })
    } else {
      unaddressedSlides.push({
        number: slide.number,
        title: slide.title,
        kind: slide.kind,
        systems: slide.systems ?? [],
        hint: slide.bullets[0] || slide.notes || 'PPT 已展示此页，但会上未形成明确结论或划掉标记',
      })
    }
  }

  const externalSystems = [...new Set([
    ...(deck.systems ?? []),
    ...annotations.flatMap(a => a.relatedSystems ?? []),
  ])].slice(0, 16)

  return {
    hasDeck: true,
    deckTitle: deck.title,
    totalSlides: deck.slides.length,
    coveredSlides: coveredSlides.filter(s => !s.isCoverOrToc),
    excludedSlides,
    unaddressedSlides,
    externalSystems,
    annotationsCount: annotations.length,
  }
}

/**
 * 可选多模态视觉标注 Diff：
 * 当用户配置了支持视觉的 OpenAI 兼容模型（如 Gemini / GPT-4o / Qwen-VL）时，
 * 将本次粘贴/抓取的带标注截图（以及可选上一帧原图）+ 最近 15 秒语音发一次轻量识别，
 * 抽取红圈/打叉/连线意图；若处于离线规则模式或模型不支持图像，优雅降级返回 null，零报错。
 */
export async function analyzeAnnotationSnapshot({
  imageBase64,
  imageMime = 'image/png',
  previousImageBase64 = '',
  slideContext = null,
  recentTranscript = '',
  llmConfig = null,
} = {}) {
  if (!imageBase64 || !llmConfig || llmConfig.mode === 'heuristic') return null
  const apiKey = String(llmConfig.apiKey ?? '').trim()
  const baseUrl = String(llmConfig.baseUrl ?? '').replace(/\/+$/, '')
  const model = String(llmConfig.model ?? '').trim()
  if (!baseUrl || !model) return null
  // 仅当显式开启云端多模态或已知视觉模型名称时发起识图，避免把本地纯文本模型（如 qwen3-4b）卡死
  const isLikelyVision = /vl|vision|gpt-4o|gemini|claude|pixtral|llava|minicpm-v/i.test(model)
  if (!isLikelyVision || (!apiKey && !/^https?:\/\/(?:127\.0\.0\.1|localhost)/i.test(baseUrl))) {
    return null
  }

  const content = [
    {
      type: 'text',
      text: [
        '你是 FDE 会议视觉助手。请分析用户刚抓取/粘贴的演示屏幕截图（如提供了上一帧原图，重点识别新画上去的红圈、删除叉、箭头或手写批注）。',
        slideContext ? `当前 PPT 页上下文：\n${slideContext.promptBlock}` : '',
        recentTranscript ? `最近 15 秒语音讨论：\n${recentTranscript}` : '',
        '仅输出合法 JSON：{"tag":"focus|out_of_scope|downstream|note","summary":"不超过50字的中文摘要","relatedSystems":["关联外部系统名"]}',
      ].filter(Boolean).join('\n\n'),
    },
  ]
  if (previousImageBase64) {
    content.push({ type: 'image_url', image_url: { url: `data:${imageMime};base64,${previousImageBase64}` } })
  }
  content.push({ type: 'image_url', image_url: { url: `data:${imageMime};base64,${imageBase64}` } })

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 260,
        messages: [{ role: 'user', content }],
      }),
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok) return null
    const data = await res.json()
    const raw = String(data?.choices?.[0]?.message?.content ?? '')
    const jsonMatch = /\{[\s\S]*\}/.exec(raw)
    if (!jsonMatch) return null
    const parsed = JSON.parse(jsonMatch[0])
    const tag = Object.hasOwn(ANNOTATION_TAGS, parsed.tag) ? parsed.tag : 'note'
    return {
      tag,
      summary: String(parsed.summary ?? '').trim().slice(0, 120),
      relatedSystems: Array.isArray(parsed.relatedSystems)
        ? parsed.relatedSystems.map(s => String(s).trim()).filter(Boolean).slice(0, 8)
        : [],
    }
  } catch {
    return null
  }
}
