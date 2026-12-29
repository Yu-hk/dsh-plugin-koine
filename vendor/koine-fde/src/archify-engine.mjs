/**
 * Koine-FDE 原生项目架构与流程图引擎（借鉴 Archify 交互式视觉说明理念）。
 *
 * 零外部依赖，直接基于真实证据生成多视角交互式架构/流程图：
 * - 源码目录证据扫描（真实文件与模块分层）
 * - Koine 抽取的原系统基线契约 & 演进后候选契约（路由、模型、字段、变更分级）
 * - 业务本体与原话溯源、ChangeOps 指令、多语言适配产物
 *
 * 输出格式：
 * - 结构化图模型（带分层泳道坐标与贝塞尔路径）
 * - 矢量 SVG（支持 Dark/Light 主题、状态高亮、Trace Motion 数据流光点动画）
 * - Mermaid `flowchart LR` 源码
 * - 完全自包含、离线可交互的独立 HTML（缩放平移、点击高亮上下游、搜索、证据抽屉、多格式导出）
 *
 * @module koine-fde/archify-engine
 */

import { existsSync, readdirSync, statSync } from 'node:fs'
import { basename, extname, join, relative } from 'node:path'

const IGNORE_DIRS = new Set([
  '.git', 'node_modules', '.venv', 'venv', '__pycache__', 'dist', 'build', 'target', '.next', '.idea', '.vscode',
])

const CODE_EXTS = new Set([
  '.py', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.java', '.go', '.rs', '.rb', '.php', '.yaml', '.yml', '.json',
])

/** 所有原生支持的流程图视角元数据。 */
export const DIAGRAM_VIEWS = [
  { id: 'architecture', label: '系统架构流转图', desc: '客户端 → API 路由入口 → 领域模型 → 源码/适配产物分层视图' },
  { id: 'workflow', label: 'API 业务流程图', desc: '业务请求入口、认证/头校验、端点处理与模型读写的端到端流转' },
  { id: 'evolution', label: 'FDE 演进决策流', desc: '业务讨论原话 → 领域本体 → ChangeOps → Koine 门禁 → 适配产物' },
]

/** 转义 XML/HTML 特殊字符。 */
function escXml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** 截断过长标签，保证画布节点视觉整洁。 */
function clip(text, max = 30) {
  const s = String(text ?? '').trim()
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

/**
 * 扫描本地原系统目录，提取真实源码模块证据（最多 120 个文件，安全跳过依赖目录）。
 */
export function scanProjectEvidence(sourcePath, maxFiles = 120) {
  if (!sourcePath || /^https?:\/\//i.test(sourcePath) || !existsSync(sourcePath)) {
    return { isLocal: false, modules: [], totalFiles: 0 }
  }
  const files = []
  const walk = (dir, depth = 0) => {
    if (depth > 4 || files.length >= maxFiles) return
    let entries = []
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const ent of entries) {
      if (files.length >= maxFiles) break
      if (IGNORE_DIRS.has(ent.name)) continue
      const full = join(dir, ent.name)
      if (ent.isDirectory()) {
        walk(full, depth + 1)
      } else if (ent.isFile() && CODE_EXTS.has(extname(ent.name).toLowerCase())) {
        try {
          const st = statSync(full)
          files.push({
            rel: relative(sourcePath, full).replace(/\\/g, '/'),
            name: ent.name,
            ext: extname(ent.name).toLowerCase(),
            size: st.size,
          })
        } catch {
          // 忽略不可读文件
        }
      }
    }
  }
  walk(sourcePath, 0)

  // 按顶层目录聚合为模块卡片
  const groups = new Map()
  for (const f of files) {
    const segs = f.rel.split('/')
    const groupKey = segs.length > 1 ? segs[0] : 'root'
    if (!groups.has(groupKey)) groups.set(groupKey, [])
    groups.get(groupKey).push(f)
  }

  const modules = [...groups.entries()].slice(0, 6).map(([name, list]) => ({
    name: name === 'root' ? basename(sourcePath) : name,
    fileCount: list.length,
    samples: list.slice(0, 5).map(f => f.rel),
  }))

  return { isLocal: true, modules, totalFiles: files.length }
}

/** 收集提案中的新增/修改/破坏性目标索引，便于在架构图上直观染色。 */
function analyzeDiffSets(baselineContract, proposedContract, proposal) {
  const baseOps = new Map((baselineContract?.operations ?? []).map(o => [`${o.method} ${o.path}`, o]))
  const baseModels = new Map((baselineContract?.models ?? []).map(m => [m.name, m]))
  const breakingDetails = (proposal?.drift?.details ?? []).filter(d => /breaking|removed|type|required/i.test(String(d)))

  const opStatus = new Map()
  for (const op of (proposedContract?.operations ?? [])) {
    const key = `${op.method} ${op.path}`
    const prev = baseOps.get(key)
    if (!prev) {
      opStatus.set(key, 'added')
    } else if (JSON.stringify(prev) !== JSON.stringify(op)) {
      opStatus.set(key, 'modified')
    } else {
      opStatus.set(key, 'baseline')
    }
  }

  const modelStatus = new Map()
  for (const m of (proposedContract?.models ?? [])) {
    const prev = baseModels.get(m.name)
    const hitBreaking = breakingDetails.some(d => String(d).includes(m.name))
    if (hitBreaking && (proposal?.drift?.counts?.breaking ?? 0) > 0) {
      modelStatus.set(m.name, 'breaking')
    } else if (!prev) {
      modelStatus.set(m.name, 'added')
    } else if (JSON.stringify(prev) !== JSON.stringify(m)) {
      modelStatus.set(m.name, 'modified')
    } else {
      modelStatus.set(m.name, 'baseline')
    }
  }

  return { opStatus, modelStatus, breakingDetails }
}

/** 从操作对象的请求/响应/参数中提取关联的领域模型名。 */
function extractReferencedModels(op, validModelNames) {
  const refs = new Set()
  const inspect = typeObj => {
    if (!typeObj || typeof typeObj !== 'object') return
    if (typeof typeObj.name === 'string' && validModelNames.has(typeObj.name)) refs.add(typeObj.name)
    if (typeof typeObj.ref === 'string' && validModelNames.has(typeObj.ref)) refs.add(typeObj.ref)
    if (typeObj.items) inspect(typeObj.items)
    if (typeObj.elementType) inspect(typeObj.elementType)
  }
  inspect(op.requestBody?.type)
  inspect(op.response?.type)
  for (const r of (op.responses ?? [])) inspect(r.type)
  // 若契约未显式绑定 ref，则按路径关键词智能关联模型
  if (refs.size === 0) {
    const pLower = String(op.path ?? '').toLowerCase()
    for (const name of validModelNames) {
      if (pLower.includes(name.toLowerCase())) refs.add(name)
    }
  }
  return [...refs]
}

/**
 * 基于显式溯源 ID、本体条目、关键词与短时上下文话题继承，
 * 将会议讨论原话精准关联到对应架构图节点，同时输出最近活跃节点与未归类讨论兜底池。
 */
function attachMeetingDiscussions(nodes, { messages = [], ontologyItems = [] } = {}) {
  const cleanEmpty = () => ({
    nodes: nodes.map(n => {
      const { matchKeys, matchKinds, provenanceMessageIds, ...clean } = n
      return { ...clean, relatedMessages: [], isLiveActive: false }
    }),
    activeNodeIds: [],
    unassignedMessages: [],
  })

  if (!Array.isArray(messages) || messages.length === 0) return cleanEmpty()

  const msgById = new Map(messages.map(m => [m.id, m]))
  const candidateMsgs = messages.filter(m => m.role !== 'system')
  const matchedByNode = new Map(nodes.map(n => [n.id, new Map()]))
  const msgHitNodes = new Map() // msgId -> Set<nodeId>

  const toRef = (msg, reason) => ({
    id: msg.id,
    speaker: msg.speaker,
    role: msg.role,
    kind: msg.kind,
    content: msg.content,
    createdAt: msg.createdAt,
    recordingId: msg.meta?.recordingId ?? null,
    audioOffsetMs: msg.meta?.audioOffsetMs ?? null,
    matchReason: reason,
  })

  const bind = (nodeId, msg, reason) => {
    if (!msg) return
    const bucket = matchedByNode.get(nodeId)
    if (!bucket || bucket.has(msg.id)) return
    bucket.set(msg.id, toRef(msg, reason))
    if (!msgHitNodes.has(msg.id)) msgHitNodes.set(msg.id, new Set())
    msgHitNodes.get(msg.id).add(nodeId)
  }

  // 1. 显式溯源、消息类型与关键词直接命中
  for (const node of nodes) {
    for (const mid of (node.provenanceMessageIds ?? [])) {
      const m = msgById.get(mid)
      if (m) bind(node.id, m, '直接溯源')
    }

    const kindFilters = node.matchKinds ?? []
    if (kindFilters.length > 0) {
      for (const m of candidateMsgs) {
        if (kindFilters.includes(m.kind)) {
          bind(node.id, m, m.kind === 'alert' ? '门禁红牌预警' : m.kind === 'adaptation' ? '审批生成记录' : '关联讨论')
        }
      }
    }

    const rawKeys = (node.matchKeys ?? []).map(k => String(k ?? '').trim()).filter(k => k.length >= 2)
    const keysLower = [...new Set(rawKeys.map(k => k.toLowerCase()))]
    if (keysLower.length > 0) {
      for (const ont of ontologyItems) {
        const ontBlob = `${ont.title ?? ''} ${ont.detail ?? ''} ${ont.provenanceQuote ?? ''}`.toLowerCase()
        if (keysLower.some(k => ontBlob.includes(k))) {
          const src = ont.provenanceMessageId ? msgById.get(ont.provenanceMessageId) : null
          if (src) bind(node.id, src, '本体溯源')
        }
      }
      for (const m of candidateMsgs) {
        if (m.role === 'agent' && m.kind === 'chat') continue
        const textLower = String(m.content ?? '').toLowerCase()
        if (keysLower.some(k => textLower.includes(k))) {
          bind(node.id, m, m.kind === 'transcript' ? '会议语音提及' : '会议讨论提及')
        }
      }
    }
  }

  // 2. 上下文话题继承（Carry-Over）：若人类发言含口语指代/延续词且紧随前一条命中发言（120s 内），自动延续归属
  const CARRY_OVER_RE = /(?:这个|那个|它|刚才|上面|这里|顺便|补充|另外|再加|还要|默认值|老接口|老客户端|兼容性|继续|同上|一块|一起改)/
  const humanMsgs = candidateMsgs.filter(m => m.role !== 'agent')
  let lastActiveNodes = []
  let lastActiveTs = 0
  let gapCount = 0

  for (const m of humanMsgs) {
    const ts = Date.parse(m.createdAt) || 0
    const directHits = [...(msgHitNodes.get(m.id) ?? [])]
    if (directHits.length > 0) {
      lastActiveNodes = directHits
      lastActiveTs = ts
      gapCount = 0
      continue
    }
    const withinWindow = lastActiveNodes.length > 0 && gapCount < 2 && (ts === 0 || lastActiveTs === 0 || Math.abs(ts - lastActiveTs) <= 120_000)
    if (withinWindow && CARRY_OVER_RE.test(String(m.content ?? ''))) {
      for (const nid of lastActiveNodes) {
        bind(nid, m, '上下文延续')
      }
      lastActiveTs = ts || lastActiveTs
      gapCount += 1
    } else {
      gapCount += 1
    }
  }

  // 3. 计算最近活跃节点（最近一条命中了节点的人类讨论，用于前端实时呼吸脉冲与自动跟随）
  let activeNodeIds = []
  for (let i = humanMsgs.length - 1; i >= 0; i--) {
    const hits = [...(msgHitNodes.get(humanMsgs[i].id) ?? [])]
    if (hits.length > 0) {
      activeNodeIds = hits
      break
    }
  }
  const activeSet = new Set(activeNodeIds)

  // 4. 收集未被任何节点认领的人类发言，作为「待归类 / 全局会议讨论」兜底池（0 遗漏）
  const unassignedMessages = humanMsgs
    .filter(m => !(msgHitNodes.get(m.id)?.size > 0))
    .map(m => toRef(m, '待归类讨论'))

  const orderIndex = new Map(messages.map((m, idx) => [m.id, idx]))
  const finalNodes = nodes.map(node => {
    const relatedMessages = [...(matchedByNode.get(node.id)?.values() ?? [])]
      .sort((a, b) => (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0))
      .slice(-8)
    const { matchKeys, matchKinds, provenanceMessageIds, ...cleanNode } = node
    return {
      ...cleanNode,
      relatedMessages,
      isLiveActive: activeSet.has(node.id),
    }
  })

  return { nodes: finalNodes, activeNodeIds, unassignedMessages }
}

/** 从路由路径中提取有区分度的业务段关键词（过滤掉过短或纯占位符段）。 */
function pathKeywords(pathStr = '') {
  const clean = String(pathStr ?? '').trim()
  const segs = clean.split('/').filter(s => s && !s.startsWith('{') && s.length >= 3)
  return [clean, ...segs]
}

/**
 * 确定性分层自动布局：按泳道列排布节点并生成平滑三次贝塞尔连线路径。
 */
function layoutGraph({ view, title, subtitle, lanes, nodes, edges, activeNodeIds = [], unassignedMessages = [] }) {
  const nodeW = 228
  const nodeH = 74
  const laneGap = 76
  const lanePadX = 22
  const lanePadTop = 62
  const nodeGapY = 26
  const marginX = 36
  const marginY = 36

  const nodesByLane = new Map(lanes.map(l => [l.id, []]))
  for (const n of nodes) {
    if (!nodesByLane.has(n.lane)) nodesByLane.set(n.lane, [])
    nodesByLane.get(n.lane).push(n)
  }

  const maxCount = Math.max(1, ...[...nodesByLane.values()].map(arr => arr.length))
  const laneW = nodeW + lanePadX * 2
  const laneH = lanePadTop + maxCount * nodeH + Math.max(0, maxCount - 1) * nodeGapY + 28

  const laidLanes = lanes.map((lane, idx) => ({
    ...lane,
    x: marginX + idx * (laneW + laneGap),
    y: marginY,
    w: laneW,
    h: laneH,
  }))
  const laneMap = new Map(laidLanes.map(l => [l.id, l]))

  const laidNodes = []
  for (const lane of laidLanes) {
    const list = nodesByLane.get(lane.id) ?? []
    const totalNodesH = list.length * nodeH + Math.max(0, list.length - 1) * nodeGapY
    const startY = lane.y + lanePadTop + Math.max(0, Math.floor((lane.h - lanePadTop - 28 - totalNodesH) / 2))
    list.forEach((n, idx) => {
      laidNodes.push({
        ...n,
        x: lane.x + lanePadX,
        y: startY + idx * (nodeH + nodeGapY),
        w: nodeW,
        h: nodeH,
      })
    })
  }

  const nodeMap = new Map(laidNodes.map(n => [n.id, n]))
  const laidEdges = []
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i]
    const src = nodeMap.get(e.from)
    const dst = nodeMap.get(e.to)
    if (!src || !dst) continue

    let x1, y1, x2, y2, pathD, lx, ly
    if (src.x < dst.x) {
      x1 = src.x + src.w
      y1 = src.y + src.h / 2
      x2 = dst.x
      y2 = dst.y + dst.h / 2
      const dx = Math.max(42, (x2 - x1) * 0.48)
      pathD = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`
      lx = (x1 + x2) / 2
      ly = (y1 + y2) / 2 - 8
    } else if (src.x > dst.x) {
      x1 = src.x
      y1 = src.y + src.h / 2
      x2 = dst.x + dst.w
      y2 = dst.y + dst.h / 2
      const dx = Math.max(42, (x1 - x2) * 0.48)
      pathD = `M ${x1} ${y1} C ${x1 - dx} ${y1}, ${x2 + dx} ${y2}, ${x2} ${y2}`
      lx = (x1 + x2) / 2
      ly = (y1 + y2) / 2 - 8
    } else {
      // 同泳道纵向连线
      x1 = src.x + src.w / 2
      y1 = src.y + src.h
      x2 = dst.x + dst.w / 2
      y2 = dst.y
      pathD = `M ${x1} ${y1} L ${x2} ${y2}`
      lx = x1 + 12
      ly = (y1 + y2) / 2
    }

    laidEdges.push({
      id: `edge_${i}`,
      from: e.from,
      to: e.to,
      label: e.label ?? '',
      kind: e.kind ?? 'flow',
      pathD,
      labelX: Math.round(lx),
      labelY: Math.round(ly),
    })
  }

  const width = marginX * 2 + laidLanes.length * laneW + Math.max(0, laidLanes.length - 1) * laneGap
  const height = marginY * 2 + laneH

  return {
    view,
    title,
    subtitle,
    width,
    height,
    lanes: laidLanes,
    nodes: laidNodes,
    edges: laidEdges,
    activeNodeIds,
    unassignedMessages,
  }
}

/**
 * 构建指定视角的项目架构/流程图结构化模型（自动关联会议讨论与原声时间轴）。
 */
export function buildProjectDiagramModel({ session, proposal, ontologyItems = [], messages = [], view = 'architecture' }) {
  const baseline = session?.baselineContract ?? { operations: [], models: [] }
  const proposed = proposal?.proposedContract?.operations ? proposal.proposedContract : baseline
  const evidence = scanProjectEvidence(session?.sourcePath)
  const { opStatus, modelStatus, breakingDetails } = analyzeDiffSets(baseline, proposed, proposal)
  const validModels = new Set((proposed.models ?? []).map(m => m.name))

  if (view === 'workflow') {
    const lanes = [
      { id: 'trigger', title: '1. 业务调用方', accent: '#38bdf8' },
      { id: 'gateway', title: '2. 契约边界 & 请求头', accent: '#a78bfa' },
      { id: 'endpoints', title: '3. API 业务端点', accent: '#22c55e' },
      { id: 'models', title: '4. 数据契约读写', accent: '#f59e0b' },
    ]
    const nodes = [
      {
        id: 'caller_web',
        lane: 'trigger',
        title: '业务前端 / 调用服务',
        subtitle: `框架基线：${session?.framework || 'auto'}`,
        badge: 'Caller',
        status: 'baseline',
        evidence: [`原系统源：${session?.sourcePath || '未指定'}`],
        matchKeys: ['前端', '客户端', '调用方', '调度系统'],
      },
    ]
    const edges = []

    // 收集所有涉及的请求头（展示业务新增约束）
    const headerNames = []
    const headerSet = new Set()
    for (const op of (proposed.operations ?? [])) {
      for (const p of (op.params ?? [])) {
        if (p.in === 'header') {
          headerNames.push(p.name)
          headerSet.add(`${p.name}${p.required ? ' *' : ''}`)
        }
      }
      for (const h of (op.headers ?? [])) {
        headerNames.push(h.name)
        headerSet.add(`${h.name}${h.required ? ' *' : ''}`)
      }
    }
    const hasHeaders = headerSet.size > 0
    nodes.push({
      id: 'gw_contract',
      lane: 'gateway',
      title: hasHeaders ? '请求头 & 契约护栏' : 'Koine 契约路由分发',
      subtitle: hasHeaders ? clip([...headerSet].join(', '), 32) : `${(proposed.operations ?? []).length} 条受控路由`,
      badge: hasHeaders ? 'Header Guard' : 'Router',
      status: hasHeaders ? 'added' : 'baseline',
      evidence: hasHeaders
        ? [`检测到契约请求头约束：${[...headerSet].join(', ')}`]
        : ['所有请求经由 Koine 基线契约边界进入服务'],
      matchKeys: hasHeaders ? [...headerNames, '请求头', 'header'] : ['路由', '契约'],
    })
    edges.push({ from: 'caller_web', to: 'gw_contract', label: 'HTTP / JSON', kind: 'flow' })

    const ops = (proposed.operations ?? []).slice(0, 8)
    ops.forEach((op, idx) => {
      const key = `${op.method} ${op.path}`
      const st = opStatus.get(key) ?? 'baseline'
      const nodeId = `op_${idx}`
      nodes.push({
        id: nodeId,
        lane: 'endpoints',
        title: clip(key, 30),
        subtitle: clip(op.summary || op.id || 'API Operation', 32),
        badge: op.method || 'API',
        status: st,
        evidence: [
          `操作 ID: ${op.id || '-'}`,
          `路径: ${key}`,
          `状态: ${st === 'added' ? '本轮会议新增接口' : st === 'modified' ? '本轮会议演进变更' : '原系统基线接口'}`,
        ],
        matchKeys: [key, op.id, ...pathKeywords(op.path)],
      })
      edges.push({ from: 'gw_contract', to: nodeId, label: op.method || '', kind: st === 'added' ? 'added' : 'flow' })

      const refs = extractReferencedModels(op, validModels)
      for (const modelName of refs) {
        edges.push({
          from: nodeId,
          to: `model_${modelName}`,
          label: op.method === 'GET' ? '读取' : '读写',
          kind: st === 'added' ? 'added' : 'data',
        })
      }
    })

    for (const m of (proposed.models ?? []).slice(0, 6)) {
      const st = modelStatus.get(m.name) ?? 'baseline'
      const fields = (m.fields ?? []).map(f => `${f.name}: ${f.type?.name ?? f.type?.kind ?? 'any'}${f.required ? '' : '?'}`)
      const fieldNames = (m.fields ?? []).map(f => f.name)
      nodes.push({
        id: `model_${m.name}`,
        lane: 'models',
        title: m.name,
        subtitle: `${fields.length} 个字段 · ${clip(fields.slice(0, 2).join(', '), 24)}`,
        badge: 'Model',
        status: st,
        evidence: fields.length > 0 ? fields.map(f => `字段 ${f}`) : ['空模型定义'],
        matchKeys: [m.name, ...fieldNames.map(fn => `${m.name}.${fn}`), ...fieldNames.filter(fn => fn.length >= 4)],
      })
    }

    const linked = attachMeetingDiscussions(nodes, { messages, ontologyItems })
    return layoutGraph({
      view: 'workflow',
      title: `${session?.title || 'Koine-FDE'} · API 业务流程图`,
      subtitle: `共 ${ops.length} 条端点 · ${(proposed.models ?? []).length} 个领域模型`,
      lanes,
      nodes: linked.nodes,
      edges,
      activeNodeIds: linked.activeNodeIds,
      unassignedMessages: linked.unassignedMessages,
    })
  }

  if (view === 'evolution') {
    const lanes = [
      { id: 'discussion', title: '1. 业务本体 & 原话', accent: '#38bdf8' },
      { id: 'ops', title: '2. 契约 ChangeOps', accent: '#a78bfa' },
      { id: 'gate', title: '3. Koine 门禁校验', accent: '#f59e0b' },
      { id: 'outputs', title: '4. 多语言适配产物', accent: '#22c55e' },
    ]
    const nodes = []
    const edges = []

    const activeItems = ontologyItems.filter(i => i.status !== 'superseded').slice(-5)
    if (activeItems.length === 0) {
      nodes.push({
        id: 'ont_empty',
        lane: 'discussion',
        title: '等待实时会议输入',
        subtitle: '开启听会或推进示例评审后自动生成',
        badge: 'Listening',
        status: 'baseline',
        evidence: ['Agent 正在旁听业务讨论并准备抽取本体条目'],
      })
    } else {
      activeItems.forEach((item, idx) => {
        nodes.push({
          id: `ont_${idx}`,
          lane: 'discussion',
          title: clip(item.title, 28),
          subtitle: clip(item.provenanceSpeaker || item.category, 30),
          badge: item.category,
          status: item.category === 'question' && item.status === 'active' ? 'modified' : 'added',
          evidence: [
            item.detail || '',
            item.provenanceQuote ? `原话（${item.provenanceSpeaker}）：“${item.provenanceQuote}”` : '',
          ].filter(Boolean),
          provenanceMessageIds: item.provenanceMessageId ? [item.provenanceMessageId] : [],
          matchKeys: [item.title],
        })
      })
    }

    const changeOps = (proposal?.changeOps ?? []).slice(0, 6)
    if (changeOps.length === 0) {
      nodes.push({
        id: 'cop_empty',
        lane: 'ops',
        title: '暂无契约变更指令',
        subtitle: '当前与原系统基线保持一致',
        badge: 'in-sync',
        status: 'baseline',
        evidence: ['当讨论收敛出新增字段、路由或请求头时，确定性 ChangeOps 将显示在此处'],
      })
    } else {
      changeOps.forEach((op, idx) => {
        nodes.push({
          id: `cop_${idx}`,
          lane: 'ops',
          title: clip(`${op.op}: ${op.target || op.path || op.field || ''}`, 28),
          subtitle: clip(op.reason || op.type || '契约演进操作', 30),
          badge: 'ChangeOp',
          status: op.op?.includes('remove') || op.op?.includes('change') ? 'breaking' : 'added',
          evidence: [JSON.stringify(op, null, 2)],
          matchKeys: [op.target, op.path, op.field, op.header, op.name].filter(Boolean),
        })
      })
    }

    const counts = proposal?.drift?.counts ?? { breaking: 0, additive: 0, cosmetic: 0 }
    const hasBreaking = (counts.breaking ?? 0) > 0 || proposal?.drift?.tripped === true
    nodes.push({
      id: 'gate_val',
      lane: 'gate',
      title: proposal?.validation?.ok === false ? 'bridge_validate 失败' : 'bridge_validate 通过',
      subtitle: 'Koine IR v1 结构规范校验',
      badge: 'Validate',
      status: proposal?.validation?.ok === false ? 'breaking' : 'baseline',
      evidence: proposal?.validation?.errors?.length ? proposal.validation.errors : ['符合 Koine IR v1 规范'],
      matchKinds: ['alert'],
    })
    nodes.push({
      id: 'gate_drift',
      lane: 'gate',
      title: hasBreaking ? `红牌阻断 (Breaking=${counts.breaking})` : `兼容放行 (Additive=${counts.additive})`,
      subtitle: `提案状态：${proposal?.status || 'draft'}`,
      badge: 'Drift Gate',
      status: hasBreaking ? 'breaking' : (counts.additive > 0 ? 'added' : 'baseline'),
      evidence: breakingDetails.length > 0 ? breakingDetails : (proposal?.drift?.details ?? ['与基线契约无破坏性冲突']),
      matchKinds: ['alert', 'question'],
    })

    const srcOntIds = activeItems.length > 0 ? activeItems.map((_, idx) => `ont_${idx}`) : ['ont_empty']
    const dstOpIds = changeOps.length > 0 ? changeOps.map((_, idx) => `cop_${idx}`) : ['cop_empty']
    srcOntIds.forEach((oid, idx) => {
      edges.push({ from: oid, to: dstOpIds[idx % dstOpIds.length], label: '映射', kind: 'flow' })
    })
    dstOpIds.forEach(cid => {
      edges.push({ from: cid, to: 'gate_val', label: '合并校验', kind: 'flow' })
      edges.push({ from: cid, to: 'gate_drift', label: '漂移检查', kind: hasBreaking ? 'breaking' : 'added' })
    })

    const outputs = proposal?.generatedOutputs ?? []
    if (outputs.length === 0) {
      nodes.push({
        id: 'out_pending',
        lane: 'outputs',
        title: '等待人工审批生成',
        subtitle: '批准后自动生成跨语言代码 + 架构图',
        badge: 'Approval Gate',
        status: 'modified',
        evidence: ['支持 TypeScript / Go / Java / Python 客户端与服务端骨架及契约测试'],
        matchKinds: ['approval', 'adaptation'],
      })
      edges.push({ from: 'gate_drift', to: 'out_pending', label: '人工审批', kind: hasBreaking ? 'breaking' : 'adapt' })
    } else {
      outputs.forEach((out, idx) => {
        const oid = `out_${idx}`
        nodes.push({
          id: oid,
          lane: 'outputs',
          title: out.target,
          subtitle: `已生成 ${out.files?.length ?? 0} 个文件`,
          badge: 'Generated',
          status: 'generated',
          evidence: [`输出目录：${out.outDir}`, ...(out.files ?? []).slice(0, 6).map(f => `文件：${f}`)],
          matchKinds: ['adaptation'],
          matchKeys: [out.target],
        })
        edges.push({ from: 'gate_drift', to: oid, label: '已批准生成', kind: 'adapt' })
      })
    }

    const linked = attachMeetingDiscussions(nodes, { messages, ontologyItems })
    return layoutGraph({
      view: 'evolution',
      title: `${session?.title || 'Koine-FDE'} · FDE 演进决策流`,
      subtitle: `本体 ${activeItems.length} 条 · ChangeOps ${changeOps.length} 项 · 产物 ${outputs.length} 个`,
      lanes,
      nodes: linked.nodes,
      edges,
      activeNodeIds: linked.activeNodeIds,
      unassignedMessages: linked.unassignedMessages,
    })
  }

  // 默认视角：architecture（系统架构流转图）
  const lanes = [
    { id: 'clients', title: '1. 客户端 / 集成方', accent: '#38bdf8' },
    { id: 'api', title: '2. 原系统 API 路由层', accent: '#a78bfa' },
    { id: 'domain', title: '3. 领域契约模型层', accent: '#f59e0b' },
    { id: 'codebase', title: '4. 源码模块 & 适配产物', accent: '#22c55e' },
  ]
  const nodes = []
  const edges = []

  const genOutputs = proposal?.generatedOutputs ?? []
  const clientTargets = genOutputs.filter(o => o.target.includes('client'))
  if (clientTargets.length > 0) {
    clientTargets.forEach((c, idx) => {
      nodes.push({
        id: `cli_${idx}`,
        lane: 'clients',
        title: c.target,
        subtitle: `Koine 生成 SDK (${c.files?.length ?? 0} 文件)`,
        badge: 'SDK',
        status: 'generated',
        evidence: [`目录：${c.outDir}`, ...(c.files ?? []).slice(0, 5)],
        matchKinds: ['adaptation'],
        matchKeys: [c.target],
      })
    })
  } else {
    nodes.push({
      id: 'cli_default',
      lane: 'clients',
      title: '外部调用方 / 业务终端',
      subtitle: 'HTTP + JSON 契约消费端',
      badge: 'Client',
      status: 'baseline',
      evidence: ['审批后可自动生成 TypeScript / Go / Java / Python 强类型客户端 SDK'],
      matchKeys: ['前端', '客户端', '调用方', '调度系统'],
    })
  }

  const ops = (proposed.operations ?? []).slice(0, 7)
  const clientIds = nodes.map(n => n.id)
  ops.forEach((op, idx) => {
    const key = `${op.method} ${op.path}`
    const st = opStatus.get(key) ?? 'baseline'
    const opId = `api_${idx}`
    nodes.push({
      id: opId,
      lane: 'api',
      title: clip(key, 30),
      subtitle: clip(op.summary || op.id || 'API 端点', 30),
      badge: op.method || 'API',
      status: st,
      evidence: [
        `操作 ID: ${op.id || '-'}`,
        `方法路径: ${key}`,
        `变更状态: ${st}`,
      ],
      matchKeys: [key, op.id, ...pathKeywords(op.path)],
    })
    edges.push({
      from: clientIds[idx % clientIds.length],
      to: opId,
      label: op.method || 'HTTP',
      kind: st === 'added' ? 'added' : 'flow',
    })
    const refs = extractReferencedModels(op, validModels)
    for (const modelName of refs) {
      edges.push({ from: opId, to: `dom_${modelName}`, label: '契约', kind: st === 'added' ? 'added' : 'data' })
    }
  })

  const models = (proposed.models ?? []).slice(0, 6)
  models.forEach(m => {
    const st = modelStatus.get(m.name) ?? 'baseline'
    const fields = (m.fields ?? []).map(f => `${f.name}: ${f.type?.name ?? f.type?.kind ?? 'any'}${f.required ? ' *' : ''}`)
    const fieldNames = (m.fields ?? []).map(f => f.name)
    nodes.push({
      id: `dom_${m.name}`,
      lane: 'domain',
      title: m.name,
      subtitle: `${fields.length} 字段 · ${clip(fields.slice(0, 2).join(', '), 24)}`,
      badge: st === 'breaking' ? 'Breaking!' : 'Schema',
      status: st,
      evidence: fields.length > 0 ? fields : ['无字段定义'],
      matchKeys: [m.name, ...fieldNames.map(fn => `${m.name}.${fn}`), ...fieldNames.filter(fn => fn.length >= 4)],
    })
  })

  const codeNodes = []
  if (evidence.isLocal && evidence.modules.length > 0) {
    evidence.modules.slice(0, 4).forEach((mod, idx) => {
      const cid = `src_${idx}`
      codeNodes.push(cid)
      nodes.push({
        id: cid,
        lane: 'codebase',
        title: clip(mod.name, 28),
        subtitle: `${mod.fileCount} 个源码文件 (${session?.framework || 'code'})`,
        badge: 'Source',
        status: 'baseline',
        evidence: mod.samples.map(s => `源码：${s}`),
        matchKeys: [mod.name, session?.framework].filter(Boolean),
      })
    })
  } else {
    codeNodes.push('src_remote')
    nodes.push({
      id: 'src_remote',
      lane: 'codebase',
      title: clip(session?.sourcePath || '原系统服务', 28),
      subtitle: `框架：${session?.framework || 'auto'}`,
      badge: 'Service',
      status: 'baseline',
      evidence: [`原系统源：${session?.sourcePath || '-'}`],
      matchKeys: [session?.framework].filter(Boolean),
    })
  }

  for (const out of genOutputs.filter(o => !o.target.includes('client')).slice(0, 3)) {
    const oid = `gen_${out.target}`
    codeNodes.push(oid)
    nodes.push({
      id: oid,
      lane: 'codebase',
      title: out.target,
      subtitle: `适配产物 (${out.files?.length ?? 0} 文件)`,
      badge: 'Adapted',
      status: 'generated',
      evidence: [`输出目录：${out.outDir}`, ...(out.files ?? []).slice(0, 5)],
      matchKinds: ['adaptation'],
      matchKeys: [out.target],
    })
  }

  models.forEach((m, idx) => {
    const targetCodeId = codeNodes[idx % codeNodes.length]
    if (targetCodeId) {
      edges.push({
        from: `dom_${m.name}`,
        to: targetCodeId,
        label: '实现映射',
        kind: targetCodeId.startsWith('gen_') ? 'adapt' : 'data',
      })
    }
  })

  const linked = attachMeetingDiscussions(nodes, { messages, ontologyItems })
  return layoutGraph({
    view: 'architecture',
    title: `${session?.title || 'Koine-FDE'} · 系统架构流转图`,
    subtitle: `${session?.framework || 'auto'} · ${ops.length} 路由 · ${models.length} 模型 · ${evidence.totalFiles} 源码证据`,
    lanes,
    nodes: linked.nodes,
    edges,
    activeNodeIds: linked.activeNodeIds,
    unassignedMessages: linked.unassignedMessages,
  })
}

/** 获取指定主题的调色板。 */
function themePalette(theme = 'dark') {
  if (theme === 'light') {
    return {
      bg: '#f8fafc',
      grid: '#e2e8f0',
      laneBg: '#ffffff',
      laneBorder: '#cbd5e1',
      laneHeader: '#f1f5f9',
      text: '#0f172a',
      muted: '#64748b',
      nodeBg: '#ffffff',
      edge: '#64748b',
      labelBg: '#ffffff',
      status: {
        baseline: { stroke: '#94a3b8', badgeBg: '#e2e8f0', badgeText: '#334155' },
        added: { stroke: '#16a34a', badgeBg: '#dcfce7', badgeText: '#166534' },
        modified: { stroke: '#d97706', badgeBg: '#fef3c7', badgeText: '#92400e' },
        breaking: { stroke: '#dc2626', badgeBg: '#fee2e2', badgeText: '#991b1b' },
        generated: { stroke: '#7c3aed', badgeBg: '#ede9fe', badgeText: '#5b21b6' },
      },
    }
  }
  return {
    bg: '#0b1120',
    grid: '#1e293b',
    laneBg: '#111a2e',
    laneBorder: '#24324d',
    laneHeader: '#16223b',
    text: '#e2e8f0',
    muted: '#94a3b8',
    nodeBg: '#17233b',
    edge: '#64748b',
    labelBg: '#0f172a',
    status: {
      baseline: { stroke: '#3b4e73', badgeBg: 'rgba(148,163,184,0.18)', badgeText: '#cbd5e1' },
      added: { stroke: '#22c55e', badgeBg: 'rgba(34,197,94,0.2)', badgeText: '#86efac' },
      modified: { stroke: '#f59e0b', badgeBg: 'rgba(245,158,11,0.2)', badgeText: '#fde68a' },
      breaking: { stroke: '#ef4444', badgeBg: 'rgba(239,68,68,0.24)', badgeText: '#fca5a5' },
      generated: { stroke: '#a78bfa', badgeBg: 'rgba(167,139,250,0.22)', badgeText: '#ddd6fe' },
    },
  }
}

/**
 * 将布局后的图模型渲染为 Archify 风格矢量 SVG（支持 Trace Motion 流动光点动画）。
 */
export function renderDiagramSvg(graph, { theme = 'dark', animate = true } = {}) {
  const pal = themePalette(theme)
  const edgeColors = {
    flow: '#38bdf8',
    data: pal.edge,
    added: '#22c55e',
    breaking: '#ef4444',
    adapt: '#a78bfa',
  }

  const defs = `
    <defs>
      <pattern id="archify-grid" width="24" height="24" patternUnits="userSpaceOnUse">
        <path d="M 24 0 L 0 0 0 24" fill="none" stroke="${pal.grid}" stroke-width="0.6" opacity="0.45"/>
      </pattern>
      ${Object.entries(edgeColors).map(([kind, color]) => `
        <marker id="arrow-${kind}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
          <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="${color}" />
        </marker>
      `).join('')}
    </defs>
  `

  const lanesSvg = graph.lanes.map(lane => `
    <g class="archify-lane" data-lane-id="${escXml(lane.id)}">
      <rect x="${lane.x}" y="${lane.y}" width="${lane.w}" height="${lane.h}" rx="12" fill="${pal.laneBg}" stroke="${pal.laneBorder}" stroke-width="1.2" />
      <path d="M ${lane.x + 12} ${lane.y} H ${lane.x + lane.w - 12} Q ${lane.x + lane.w} ${lane.y} ${lane.x + lane.w} ${lane.y + 12} V ${lane.y + 40} H ${lane.x} V ${lane.y + 12} Q ${lane.x} ${lane.y} ${lane.x + 12} ${lane.y} Z" fill="${pal.laneHeader}" />
      <circle cx="${lane.x + 18}" cy="${lane.y + 20}" r="4.5" fill="${lane.accent || '#38bdf8'}" />
      <text x="${lane.x + 30}" y="${lane.y + 24}" fill="${pal.text}" font-size="12.5" font-weight="700" font-family="system-ui, -apple-system, sans-serif">${escXml(lane.title)}</text>
    </g>
  `).join('')

  const edgesSvg = graph.edges.map((e, idx) => {
    const color = edgeColors[e.kind] ?? pal.edge
    const dash = e.kind === 'breaking' ? '6 4' : (e.kind === 'adapt' ? '5 3' : '')
    const motionDot = animate
      ? `<circle r="3.2" fill="${color}" class="trace-dot" opacity="0.9">
           <animateMotion dur="${(2.2 + (idx % 4) * 0.45).toFixed(2)}s" repeatCount="indefinite" path="${e.pathD}" />
         </circle>`
      : ''
    const labelSvg = e.label
      ? `<g class="edge-label">
           <rect x="${e.labelX - 24}" y="${e.labelY - 10}" width="48" height="16" rx="4" fill="${pal.labelBg}" stroke="${pal.laneBorder}" stroke-width="0.8" opacity="0.92"/>
           <text x="${e.labelX}" y="${e.labelY + 1}" text-anchor="middle" fill="${pal.muted}" font-size="9.5" font-family="system-ui, sans-serif">${escXml(clip(e.label, 8))}</text>
         </g>`
      : ''
    return `
      <g class="archify-edge" data-edge-id="${escXml(e.id)}" data-from="${escXml(e.from)}" data-to="${escXml(e.to)}">
        <path d="${e.pathD}" fill="none" stroke="${color}" stroke-width="1.8" ${dash ? `stroke-dasharray="${dash}"` : ''} marker-end="url(#arrow-${e.kind in edgeColors ? e.kind : 'flow'})" opacity="0.88" />
        ${motionDot}
        ${labelSvg}
      </g>
    `
  }).join('')

  const nodesSvg = graph.nodes.map(n => {
    const st = pal.status[n.status] ?? pal.status.baseline
    const badgeText = clip(n.badge || n.status, 12)
    const badgeW = Math.max(42, badgeText.length * 7 + 14)
    const discussCount = n.relatedMessages?.length ?? 0
    const discussBadge = discussCount > 0
      ? `<g class="discuss-pill">
           <rect x="${n.x + n.w - 46}" y="${n.y + 10}" width="36" height="17" rx="8.5" fill="rgba(56,189,248,0.22)" stroke="#38bdf8" stroke-width="0.9" />
           <text x="${n.x + n.w - 28}" y="${n.y + 22}" text-anchor="middle" fill="${theme === 'light' ? '#0369a1' : '#7dd3fc'}" font-size="9.5" font-weight="700" font-family="system-ui, sans-serif">💬${discussCount}</text>
         </g>`
      : ''
    const pulseCls = n.isLiveActive ? ' live-pulse' : ''
    const pulseRing = n.isLiveActive
      ? `<rect class="pulse-ring" x="${n.x - 3}" y="${n.y - 3}" width="${n.w + 6}" height="${n.h + 6}" rx="12" fill="none" stroke="#38bdf8" stroke-width="2" opacity="0.65" />`
      : ''
    return `
      <g class="archify-node${pulseCls}" data-node-id="${escXml(n.id)}" data-status="${escXml(n.status)}" style="cursor:pointer;">
        ${pulseRing}
        <rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="10" fill="${pal.nodeBg}" stroke="${st.stroke}" stroke-width="${n.status === 'baseline' ? '1.3' : '2'}" />
        <rect x="${n.x + 10}" y="${n.y + 10}" width="${badgeW}" height="17" rx="5" fill="${st.badgeBg}" />
        <text x="${n.x + 10 + badgeW / 2}" y="${n.y + 22}" text-anchor="middle" fill="${st.badgeText}" font-size="9.5" font-weight="700" font-family="system-ui, sans-serif">${escXml(badgeText)}</text>
        ${discussBadge}
        <text x="${n.x + 10}" y="${n.y + 44}" fill="${pal.text}" font-size="12" font-weight="700" font-family="system-ui, -apple-system, sans-serif">${escXml(clip(n.title, 26))}</text>
        <text x="${n.x + 10}" y="${n.y + 62}" fill="${pal.muted}" font-size="10.5" font-family="system-ui, sans-serif">${escXml(clip(n.subtitle, 30))}</text>
      </g>
    `
  }).join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" class="archify-svg" viewBox="0 0 ${graph.width} ${graph.height}" width="${graph.width}" height="${graph.height}" role="img" aria-label="${escXml(graph.title)}">
  ${defs}
  <rect width="100%" height="100%" fill="${pal.bg}" />
  <rect width="100%" height="100%" fill="url(#archify-grid)" />
  ${lanesSvg}
  ${edgesSvg}
  ${nodesSvg}
</svg>`
}

/**
 * 将图模型导出为标准 Mermaid `flowchart LR` 源码（便于贴入文档/PR/飞书）。
 */
export function renderDiagramMermaid(graph) {
  const safeId = id => String(id).replace(/[^a-zA-Z0-9_]/g, '_')
  const safeLabel = text => String(text ?? '').replace(/"/g, "'")
  const lines = ['flowchart LR']
  for (const lane of graph.lanes) {
    lines.push(`  subgraph ${safeId(lane.id)}["${safeLabel(lane.title)}"]`)
    for (const n of graph.nodes.filter(item => item.lane === lane.id)) {
      lines.push(`    ${safeId(n.id)}["${safeLabel(n.title)}\\n${safeLabel(n.subtitle)}"]`)
    }
    lines.push('  end')
  }
  for (const e of graph.edges) {
    const label = e.label ? `|${safeLabel(e.label)}|` : ''
    const arrow = e.kind === 'breaking' ? '-.->' : '-->'
    lines.push(`  ${safeId(e.from)} ${arrow}${label} ${safeId(e.to)}`)
  }
  return `${lines.join('\n')}\n`
}

/**
 * 生成完全自包含的 Archify 风格交互式单文件 HTML（离线双击浏览器即可打开）。
 * 内置：3 视角切换、搜索高亮、点击节点高亮上下游与证据抽屉、Trace Motion 动画开关、Dark/Light 主题、缩放与 SVG/Mermaid 导出。
 */
export function renderStandaloneArchifyHtml({ session, proposal, ontologyItems = [], messages = [] }, { defaultView = 'architecture', theme = 'dark' } = {}) {
  const bundle = {}
  for (const v of DIAGRAM_VIEWS) {
    const graph = buildProjectDiagramModel({ session, proposal, ontologyItems, messages, view: v.id })
    bundle[v.id] = {
      meta: v,
      graph,
      svgDark: renderDiagramSvg(graph, { theme: 'dark', animate: true }),
      svgLight: renderDiagramSvg(graph, { theme: 'light', animate: true }),
      mermaid: renderDiagramMermaid(graph),
    }
  }
  const safeBundleJson = JSON.stringify(bundle).replace(/</g, '\\u003c')
  const pageTitle = `${session?.title || 'Koine-FDE'} · 交互式架构与流程图`

  return `<!doctype html>
<html lang="zh-CN" data-theme="${theme === 'light' ? 'light' : 'dark'}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escXml(pageTitle)}</title>
  <style>
    :root { --bg:#0b1120; --panel:#111a2e; --border:#24324d; --text:#e2e8f0; --muted:#94a3b8; --accent:#38bdf8; }
    [data-theme="light"] { --bg:#f8fafc; --panel:#ffffff; --border:#cbd5e1; --text:#0f172a; --muted:#64748b; --accent:#0284c7; }
    * { box-sizing:border-box; }
    body { margin:0; font-family:system-ui,-apple-system,sans-serif; background:var(--bg); color:var(--text); height:100vh; display:flex; flex-direction:column; overflow:hidden; }
    header { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:10px 16px; background:var(--panel); border-bottom:1px solid var(--border); flex-wrap:wrap; }
    .title { font-weight:700; font-size:14px; }
    .sub { font-size:11px; color:var(--muted); margin-top:2px; }
    .controls { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
    .btn, .input { border-radius:7px; border:1px solid var(--border); background:var(--bg); color:var(--text); font-size:12px; padding:5px 10px; cursor:pointer; }
    .btn.active { background:var(--accent); border-color:var(--accent); color:#fff; }
    .input { cursor:text; width:150px; }
    .stage-wrap { flex:1; position:relative; overflow:hidden; cursor:grab; }
    .stage-wrap:active { cursor:grabbing; }
    #stage { transform-origin:0 0; display:inline-block; padding:16px; }
    .archify-node.dimmed, .archify-edge.dimmed { opacity:0.16; }
    .archify-node.selected rect:not(.pulse-ring):first-of-type { stroke:#38bdf8 !important; stroke-width:2.8 !important; }
    .live-pulse .pulse-ring { animation:archifyPulse 2s ease-in-out infinite; }
    @keyframes archifyPulse { 0%,100% { opacity:0.25; stroke-width:1.6; } 50% { opacity:0.9; stroke-width:3; } }
    .no-motion .trace-dot { display:none; }
    .drawer { position:absolute; right:14px; bottom:14px; width:min(360px, 90vw); max-height:46vh; overflow:auto; background:var(--panel); border:1px solid var(--border); border-radius:10px; padding:12px 14px; box-shadow:0 12px 30px rgba(0,0,0,0.35); }
    .drawer[hidden] { display:none; }
    .drawer h4 { margin:0 0 6px; font-size:13px; }
    .drawer ul { margin:6px 0 0; padding-left:16px; font-size:12px; color:var(--muted); line-height:1.55; }
  </style>
</head>
<body>
  <header>
    <div>
      <div class="title">${escXml(pageTitle)}</div>
      <div id="view-sub" class="sub"></div>
    </div>
    <div class="controls">
      ${DIAGRAM_VIEWS.map(v => `<button class="btn view-btn" data-view="${v.id}">${escXml(v.label)}</button>`).join('')}
      <input id="search" class="input" type="search" placeholder="搜索节点…" />
      <button id="btn-motion" class="btn active">✨ 流动动画</button>
      <button id="btn-theme" class="btn">🌓 主题</button>
      <button id="btn-reset" class="btn">重置缩放</button>
      <button id="btn-svg" class="btn">⬇ SVG</button>
      <button id="btn-mmd" class="btn">📋 Mermaid</button>
    </div>
  </header>
  <div id="wrap" class="stage-wrap">
    <div id="stage"></div>
    <aside id="drawer" class="drawer" hidden>
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <h4 id="d-title"></h4>
        <button id="d-close" class="btn" style="padding:2px 6px;">✕</button>
      </div>
      <div id="d-sub" class="sub"></div>
      <ul id="d-evidence"></ul>
    </aside>
  </div>
  <script>
    const BUNDLE = ${safeBundleJson};
    let currentView = ${JSON.stringify(defaultView)};
    let theme = document.documentElement.dataset.theme || 'dark';
    let animate = true;
    let scale = 1, tx = 0, ty = 0, dragging = false, sx = 0, sy = 0;

    const stage = document.getElementById('stage');
    const wrap = document.getElementById('wrap');
    const drawer = document.getElementById('drawer');
    const applyTransform = () => { stage.style.transform = \`translate(\${tx}px, \${ty}px) scale(\${scale})\`; };

    function render() {
      const item = BUNDLE[currentView] || BUNDLE.architecture;
      document.getElementById('view-sub').textContent = item.graph.subtitle;
      document.querySelectorAll('.view-btn').forEach(b => b.classList.toggle('active', b.dataset.view === currentView));
      stage.innerHTML = theme === 'light' ? item.svgLight : item.svgDark;
      stage.classList.toggle('no-motion', !animate);
      drawer.hidden = true;
      bindNodes(item.graph);
    }

    function bindNodes(graph) {
      const nodeMap = new Map(graph.nodes.map(n => [n.id, n]));
      stage.querySelectorAll('.archify-node').forEach(g => {
        g.addEventListener('click', evt => {
          evt.stopPropagation();
          const id = g.dataset.nodeId;
          const relNodes = new Set([id]);
          const relEdges = new Set();
          graph.edges.forEach(e => {
            if (e.from === id || e.to === id) { relNodes.add(e.from); relNodes.add(e.to); relEdges.add(e.id); }
          });
          stage.querySelectorAll('.archify-node').forEach(n => {
            n.classList.toggle('selected', n.dataset.nodeId === id);
            n.classList.toggle('dimmed', !relNodes.has(n.dataset.nodeId));
          });
          stage.querySelectorAll('.archify-edge').forEach(e => {
            e.classList.toggle('dimmed', !relEdges.has(e.dataset.edgeId));
          });
          const node = nodeMap.get(id);
          if (node) {
            document.getElementById('d-title').textContent = node.title;
            document.getElementById('d-sub').textContent = node.subtitle + ' · 状态: ' + node.status;
            const evHtml = (node.evidence || []).map(x => '<li>' + x.replace(/</g,'&lt;') + '</li>').join('');
            const rel = node.relatedMessages || [];
            const msgHtml = rel.length > 0
              ? '<li style="list-style:none;margin:8px 0 4px -16px;font-weight:700;color:var(--accent);">💬 关联会议内容 (' + rel.length + ')</li>' +
                rel.map(m => '<li><strong>' + String(m.speaker).replace(/</g,'&lt;') + '</strong> [' + String(m.matchReason || '').replace(/</g,'&lt;') + ']: ' + String(m.content).replace(/</g,'&lt;') + '</li>').join('')
              : '';
            document.getElementById('d-evidence').innerHTML = evHtml + msgHtml;
            drawer.hidden = false;
          }
        });
      });
    }

    wrap.addEventListener('click', () => {
      stage.querySelectorAll('.dimmed, .selected').forEach(el => el.classList.remove('dimmed', 'selected'));
      drawer.hidden = true;
    });
    wrap.addEventListener('wheel', evt => {
      evt.preventDefault();
      scale = Math.min(2.4, Math.max(0.45, scale * (evt.deltaY < 0 ? 1.1 : 0.9)));
      applyTransform();
    }, { passive: false });
    wrap.addEventListener('mousedown', evt => { if (evt.target.closest('.drawer')) return; dragging = true; sx = evt.clientX - tx; sy = evt.clientY - ty; });
    window.addEventListener('mousemove', evt => { if (!dragging) return; tx = evt.clientX - sx; ty = evt.clientY - sy; applyTransform(); });
    window.addEventListener('mouseup', () => { dragging = false; });

    document.querySelectorAll('.view-btn').forEach(b => b.addEventListener('click', () => { currentView = b.dataset.view; render(); }));
    document.getElementById('btn-motion').addEventListener('click', e => { animate = !animate; e.target.classList.toggle('active', animate); stage.classList.toggle('no-motion', !animate); });
    document.getElementById('btn-theme').addEventListener('click', () => { theme = theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = theme; render(); });
    document.getElementById('btn-reset').addEventListener('click', () => { scale = 1; tx = 0; ty = 0; applyTransform(); });
    document.getElementById('d-close').addEventListener('click', () => { drawer.hidden = true; });
    document.getElementById('search').addEventListener('input', evt => {
      const q = evt.target.value.trim().toLowerCase();
      const item = BUNDLE[currentView];
      if (!q) { stage.querySelectorAll('.dimmed').forEach(el => el.classList.remove('dimmed')); return; }
      const hit = new Set(item.graph.nodes.filter(n => (n.title + ' ' + n.subtitle + ' ' + (n.evidence || []).join(' ')).toLowerCase().includes(q)).map(n => n.id));
      stage.querySelectorAll('.archify-node').forEach(n => n.classList.toggle('dimmed', !hit.has(n.dataset.nodeId)));
    });
    document.getElementById('btn-svg').addEventListener('click', () => {
      const item = BUNDLE[currentView];
      const blob = new Blob([theme === 'light' ? item.svgLight : item.svgDark], { type: 'image/svg+xml' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = currentView + '.svg'; a.click();
    });
    document.getElementById('btn-mmd').addEventListener('click', async () => {
      await navigator.clipboard.writeText(BUNDLE[currentView].mermaid);
      alert('已复制 Mermaid 源码到剪贴板');
    });
    render();
  </script>
  <footer style="position:fixed;right:14px;bottom:10px;z-index:20;font-size:11px;color:var(--muted);background:var(--panel);border:1px solid var(--border);border-radius:999px;padding:3px 10px;opacity:.88;">
    Generated locally by <strong>Koine-FDE</strong>
  </footer>
</body>
</html>
`
}
