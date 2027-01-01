/**
 * `dsh-plugin-koine` v0.3.0 高频工程实用辅助模块：
 * 1. 只读 Git 基线快照导出（零 worktree 残留、零外部 tar 依赖，绝不修改用户工作区）
 * 2. 轻量本地契约门禁审阅历史账本（JSON 持久化，默认保留最近 100 条）
 * 3. 标准 GitHub / GitLab PR Review Markdown 门禁报告渲染器
 * 4. 内置微型真实 FastAPI 老项目 + PPTX 沙盒生成器（用于 10 秒零门槛一键体验）
 *
 * @module dsh-plugin-koine/gate-tools
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { deflateRawSync } from 'node:zlib'

/** 抽取老系统契约时关注的源码与接口文档后缀白名单（避免导出海量二进制/图片拖慢速度）。 */
const CONTRACT_FILE_EXTS = new Set([
  '.py', '.java', '.kt', '.go', '.ts', '.tsx', '.js', '.mjs', '.cjs',
  '.json', '.yaml', '.yml', '.toml', '.xml', '.gradle', '.properties',
])

const IGNORED_PATH_SEGMENTS = new Set([
  'node_modules', '.git', 'dist', 'build', 'target', '__pycache__', '.venv', 'venv', '.idea', '.vscode',
])

const MAX_SNAPSHOT_FILES = 400
const MAX_SINGLE_FILE_BYTES = 2 * 1024 * 1024
const MAX_HISTORY_ENTRIES = 100

/**
 * 解析审阅历史账本路径（优先使用插件配置的 dataDir，否则落在 ~/.koine-fde/dsh-gate-history.json）。
 *
 * @param {string} [dataDir]
 * @returns {string}
 */
export function resolveHistoryFile(dataDir = '') {
  const baseDir = dataDir ? resolve(String(dataDir)) : join(homedir(), '.koine-fde')
  return join(baseDir, 'dsh-gate-history.json')
}

/** 读取本地审阅历史账本（损坏或不存在时安全返回空数组）。 */
export function readGateHistory(historyFile) {
  try {
    if (!existsSync(historyFile)) return []
    const parsed = JSON.parse(readFileSync(historyFile, 'utf8'))
    return Array.isArray(parsed?.entries) ? parsed.entries : []
  } catch {
    return []
  }
}

/** 追加一条契约门禁审阅记录到本地账本（不抛出异常影响主工具流程）。 */
export function appendGateHistory(historyFile, entry) {
  try {
    const entries = readGateHistory(historyFile)
    const record = {
      id: `gate-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      at: new Date().toISOString(),
      ...entry,
    }
    entries.unshift(record)
    if (entries.length > MAX_HISTORY_ENTRIES) entries.length = MAX_HISTORY_ENTRIES
    mkdirSync(dirname(historyFile), { recursive: true })
    writeFileSync(historyFile, `${JSON.stringify({ version: 1, updatedAt: record.at, entries }, null, 2)}\n`, 'utf8')
    return record
  } catch {
    return null
  }
}

/** 清空本地审阅历史账本。 */
export function clearGateHistory(historyFile) {
  try {
    mkdirSync(dirname(historyFile), { recursive: true })
    writeFileSync(historyFile, `${JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), entries: [] }, null, 2)}\n`, 'utf8')
    return true
  } catch {
    return false
  }
}

/** 汇总审阅历史统计指标。 */
export function summarizeGateHistory(entries) {
  let blockedCount = 0
  let passedCount = 0
  let totalBreaking = 0
  let totalAdditive = 0
  for (const item of entries) {
    if (item.gatePassed === false || item.tripped === true) blockedCount++
    else if (item.gatePassed === true) passedCount++
    totalBreaking += Number(item.counts?.breaking ?? 0)
    totalAdditive += Number(item.counts?.additive ?? 0)
  }
  return {
    totalChecks: entries.length,
    blockedCount,
    passedCount,
    totalBreaking,
    totalAdditive,
    lastCheckAt: entries[0]?.at ?? null,
  }
}

/** 执行只读 git 命令。 */
function runGit(repoDir, args, encoding = 'utf8') {
  return execFileSync('git', args, {
    cwd: repoDir,
    encoding,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  })
}

/**
 * 校验并标准化 Git 引用名，防止命令行参数注入。
 *
 * @param {string} ref
 * @returns {string}
 */
export function sanitizeGitRef(ref = 'HEAD') {
  const clean = String(ref || 'HEAD').trim()
  if (!clean || clean.startsWith('-') || !/^[A-Za-z0-9._/@~^-]+$/.test(clean)) {
    throw new Error(`非法的 Git 引用名: ${clean}`)
  }
  return clean
}

/**
 * 从 Git 仓库的指定基线（如 HEAD / main）只读导出契约相关文件至临时目录。
 * 全程不改动用户工作区、不建 worktree、不依赖外部 tar 工具。
 *
 * @param {{ repoDir: string, baseRef?: string, subPath?: string, destDir: string }} options
 */
export function exportGitBaselineSnapshot({ repoDir, baseRef = 'HEAD', subPath = '', destDir }) {
  const absRepo = resolve(String(repoDir || '').trim())
  if (!existsSync(absRepo)) {
    throw new Error(`仓库目录不存在：${absRepo}`)
  }
  const safeRef = sanitizeGitRef(baseRef)
  let topLevel = ''
  try {
    topLevel = String(runGit(absRepo, ['rev-parse', '--show-toplevel'])).trim()
  } catch {
    throw new Error(`目录不是有效的 Git 仓库：${absRepo}`)
  }

  let commitSha = ''
  try {
    commitSha = String(runGit(topLevel, ['rev-parse', '--short', safeRef])).trim()
  } catch {
    throw new Error(`无法解析 Git 基线引用 "${safeRef}"，请确认仓库已有至少一次提交或引用名正确`)
  }

  const normalizedSub = String(subPath || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const lsArgs = ['ls-tree', '-r', '--name-only', safeRef]
  if (normalizedSub) lsArgs.push('--', normalizedSub)
  const rawList = String(runGit(topLevel, lsArgs)).split(/\r?\n/).filter(Boolean)

  const eligible = []
  for (const relPath of rawList) {
    const segments = relPath.split('/')
    if (segments.some(seg => IGNORED_PATH_SEGMENTS.has(seg))) continue
    const ext = extname(relPath).toLowerCase()
    if (!CONTRACT_FILE_EXTS.has(ext)) continue
    eligible.push(relPath)
    if (eligible.length >= MAX_SNAPSHOT_FILES) break
  }

  if (eligible.length === 0) {
    throw new Error(`基线 ${safeRef}${normalizedSub ? ` (${normalizedSub})` : ''} 中未找到可抽取的后端代码或 OpenAPI 文件`)
  }

  let exportedCount = 0
  for (const relPath of eligible) {
    const relOut = normalizedSub && relPath.startsWith(`${normalizedSub}/`)
      ? relPath.slice(normalizedSub.length + 1)
      : relPath
    const targetFile = join(destDir, ...relOut.split('/'))
    mkdirSync(dirname(targetFile), { recursive: true })
    const content = runGit(topLevel, ['show', `${safeRef}:${relPath}`], 'buffer')
    if (content.length > MAX_SINGLE_FILE_BYTES) continue
    writeFileSync(targetFile, content)
    exportedCount++
  }

  // 收集当前工作区变更文件列表供报告展示
  const statusArgs = ['status', '--porcelain']
  if (normalizedSub) statusArgs.push('--', normalizedSub)
  const changedFiles = String(runGit(topLevel, statusArgs))
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => ({
      status: line.slice(0, 2).trim() || 'M',
      path: line.slice(3).trim(),
    }))

  return {
    topLevel,
    baseRef: safeRef,
    commitSha,
    subPath: normalizedSub,
    exportedCount,
    changedFiles,
    workingTargetDir: normalizedSub ? join(topLevel, ...normalizedSub.split('/')) : topLevel,
  }
}

/**
 * 渲染标准 GitHub / GitLab PR Review 契约门禁 Markdown 报告。
 *
 * @param {object} report
 * @returns {string}
 */
export function renderPrReviewMarkdown(report) {
  const passed = report.gatePassed === true && report.tripped !== true
  const statusBadge = passed ? '✅ GREEN GATE · 向后兼容放行' : '🚨 RED GATE · 破坏性变更阻断'
  const counts = report.counts ?? { breaking: 0, additive: 0, cosmetic: 0 }
  const removed = report.removed ?? { routes: 0, models: 0 }
  const lines = [
    `## 🛡️ Koine Contract Gate 契约门禁报告`,
    '',
    `- **门禁结果**：${statusBadge}`,
    `- **检查来源**：\`${report.sourceLabel || report.sourcePath || 'working-tree'}\`${report.baseRef ? `（对比基线 \`${report.baseRef}\`${report.commitSha ? ` @ \`${report.commitSha}\`` : ''}）` : ''}`,
    `- **识别框架**：\`${report.framework || 'auto'}\``,
    `- **变更统计**：\`breaking=${counts.breaking ?? 0}\` · \`additive=${counts.additive ?? 0}\` · \`cosmetic=${counts.cosmetic ?? 0}\` · \`removedRoutes=${removed.routes ?? 0}\` · \`removedModels=${removed.models ?? 0}\``,
  ]
  if (Array.isArray(report.changedFiles) && report.changedFiles.length > 0) {
    lines.push(`- **涉及工作区文件（${report.changedFiles.length}）**：${report.changedFiles.slice(0, 8).map(f => `\`${f.status} ${f.path}\``).join('、')}`)
  }
  if (Array.isArray(report.details) && report.details.length > 0) {
    lines.push('', '### 契约漂移明细', ...report.details.slice(0, 15).map(d => `- ${d}`))
  }
  if (Array.isArray(report.errors) && report.errors.length > 0) {
    lines.push('', '### 契约校验错误', ...report.errors.slice(0, 10).map(e => `- ${e}`))
  }
  lines.push(
    '',
    passed
      ? '> 本次变更未触发破坏性接口漂移（`breaking = 0`），老版本客户端可安全兼容。'
      : '> ⚠️ 检测到会破坏老版本客户端的接口改动，建议改为新增可选字段或双轨兼容路径后再合并。',
    '',
    '_Generated by `dsh-plugin-koine` (Koine Contract Gate for DeepSeek Harness)_',
  )
  return lines.join('\n')
}

/** 构造最小合法 ZIP/PPTX 缓冲（零依赖）。 */
function buildMinimalZip(entries) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8')
    const rawBuf = Buffer.from(String(content), 'utf8')
    const compBuf = deflateRawSync(rawBuf)
    const local = Buffer.alloc(30 + nameBuf.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(compBuf.length, 18)
    local.writeUInt32LE(rawBuf.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    nameBuf.copy(local, 30)
    locals.push(local, compBuf)

    const cd = Buffer.alloc(46 + nameBuf.length)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(8, 10)
    cd.writeUInt32LE(compBuf.length, 20)
    cd.writeUInt32LE(rawBuf.length, 24)
    cd.writeUInt16LE(nameBuf.length, 28)
    cd.writeUInt32LE(offset, 42)
    nameBuf.copy(cd, 46)
    centrals.push(cd)
    offset += local.length + compBuf.length
  }
  const cdBuf = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(Object.keys(entries).length, 8)
  eocd.writeUInt16LE(Object.keys(entries).length, 10)
  eocd.writeUInt32LE(cdBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cdBuf, eocd])
}

/**
 * 在指定临时目录下写入内置的微型真实 FastAPI 老项目 + PPTX 架构图，用于 10 秒零门槛沙盒演示。
 *
 * @param {string} sandboxDir
 */
export function materializeSandboxFixture(sandboxDir) {
  const projectDir = join(sandboxDir, 'legacy-orders-fastapi')
  mkdirSync(projectDir, { recursive: true })
  const pyApp = [
    'from fastapi import FastAPI',
    'from pydantic import BaseModel',
    '',
    'app = FastAPI(title="legacy-orders-service")',
    '',
    'class Order(BaseModel):',
    '    id: str',
    '    customer_id: str',
    '    status: str',
    '    amount: float',
    '',
    '@app.get("/orders/{order_id}", response_model=Order)',
    'def get_order(order_id: str):',
    '    return Order(id=order_id, customer_id="c-001", status="paid", amount=199.0)',
    '',
    '@app.post("/orders/{order_id}/cancel", response_model=Order)',
    'def cancel_order(order_id: str):',
    '    return Order(id=order_id, customer_id="c-001", status="cancelled", amount=199.0)',
  ].join('\n')
  writeFileSync(join(projectDir, 'app.py'), `${pyApp}\n`, 'utf8')

  const pptxPath = join(sandboxDir, 'orders-v2-architecture.pptx')
  writeFileSync(pptxPath, buildMinimalZip({
    'ppt/slides/slide1.xml': '<p:sld xmlns:p="x" xmlns:a="y"><a:p><a:t>老订单系统二期改造架构</a:t></a:p><a:p><a:t>上游：老版本手机App；下游：WMS仓库系统、海兴财务对账中心</a:t></a:p></p:sld>',
    'ppt/slides/slide2.xml': '<p:sld xmlns:p="x" xmlns:a="y"><a:p><a:t>VIP 急单优先与客服取消追溯</a:t></a:p><a:p><a:t>确保老 App 零升级兼容，导出手机号需脱敏</a:t></a:p></p:sld>',
  }))

  return {
    projectDir,
    pptxPath,
    sampleDemand: 'VIP 大客户的急单老被普通单压着，客服还要查是谁取消的，老 App 千万别搞崩，导出报表客户手机号必须脱敏。',
  }
}
