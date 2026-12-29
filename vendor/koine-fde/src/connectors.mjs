/**
 * Koine-FDE 生态连接器模块（阶段 3：上游日程/参会人接入 + 下游 IM Webhook 推送 + Git PR 交付文档）。
 *
 * 保持零外部依赖，所有配置持久化在 `data/connectors.json`。
 *
 * @module koine-fde/connectors
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** 根据姓名/头衔关键词推断参会角色。 */
function inferRole(name) {
  const s = String(name ?? '')
  if (/(?:架构|后端|研发|开发|测试|运维|前端|engineer|dev|cto)/i.test(s)) return 'engineer'
  if (/(?:fde|实施|交付|部署|解决方案)/i.test(s)) return 'fde'
  return 'business'
}

/**
 * 解析标准 `.ics` 日历邀请或飞书/腾讯会议参会人名单文本。
 *
 * @param {string} rawText `.ics` 文件内容或按行/逗号分隔的参会人名单
 * @returns {{ meetingTitle: string, attendees: Array<{ displayName: string, role: string, email?: string }> }}
 */
export function parseCalendarOrRoster(rawText) {
  const text = String(rawText ?? '').trim()
  if (!text) return { meetingTitle: '', attendees: [] }

  // 1. 标准 iCalendar (.ics) 解析（处理折行 RFC 5545）
  if (text.includes('BEGIN:VCALENDAR') || text.includes('BEGIN:VEVENT')) {
    const unfolded = text.replace(/\r?\n[ \t]/g, '')
    const lines = unfolded.split(/\r?\n/)
    let meetingTitle = ''
    const seen = new Set()
    const attendees = []

    for (const line of lines) {
      if (line.startsWith('SUMMARY')) {
        const idx = line.indexOf(':')
        if (idx !== -1 && !meetingTitle) meetingTitle = line.slice(idx + 1).trim()
      } else if (line.startsWith('ATTENDEE') || line.startsWith('ORGANIZER')) {
        const cnMatch = /CN=([^;:]+)/i.exec(line)
        const mailMatch = /mailto:([^\s;]+)/i.exec(line)
        const email = mailMatch ? mailMatch[1].trim() : ''
        let displayName = cnMatch ? cnMatch[1].replace(/^"|"$/g, '').trim() : ''
        if (!displayName && email) displayName = email.split('@')[0]
        if (displayName && !seen.has(displayName)) {
          seen.add(displayName)
          attendees.push({ displayName, role: inferRole(displayName), ...(email ? { email } : {}) })
        }
      }
    }
    return { meetingTitle, attendees }
  }

  // 2. 纯文本名单解析（支持换行、中文顿号、逗号、分号，自动忽略多余序号）
  const tokens = text
    .split(/[\r\n,，、;；]+/)
    .map(s => s.replace(/^\d+[.)、\s]+/, '').trim())
    .filter(s => s.length >= 1 && s.length <= 40)

  const seen = new Set()
  const attendees = []
  for (const name of tokens) {
    if (seen.has(name)) continue
    seen.add(name)
    attendees.push({ displayName: name, role: inferRole(name) })
  }
  return { meetingTitle: '', attendees }
}

/** 读取已持久化的生态连接器配置。 */
export function loadConnectorsConfig(dataDir) {
  const file = join(dataDir, 'connectors.json')
  const defaults = {
    webhook: {
      enabled: false,
      type: 'feishu', // feishu | wecom | dingtalk | generic
      url: '',
      autoNotifyOnApproval: true,
      autoNotifyOnBreaking: false,
    },
  }
  if (!existsSync(file)) return defaults
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    return {
      webhook: { ...defaults.webhook, ...(saved.webhook ?? {}) },
    }
  } catch {
    return defaults
  }
}

/** 保存生态连接器配置并返回脱敏视图。 */
export function saveConnectorsConfig(dataDir, patch = {}) {
  const current = loadConnectorsConfig(dataDir)
  const next = {
    webhook: {
      enabled: patch.webhook?.enabled !== undefined ? Boolean(patch.webhook.enabled) : current.webhook.enabled,
      type: ['feishu', 'wecom', 'dingtalk', 'generic'].includes(patch.webhook?.type)
        ? patch.webhook.type
        : current.webhook.type,
      url: typeof patch.webhook?.url === 'string' && patch.webhook.url.trim().length > 0
        ? patch.webhook.url.trim()
        : (patch.webhook?.clearUrl ? '' : current.webhook.url),
      autoNotifyOnApproval: patch.webhook?.autoNotifyOnApproval !== undefined
        ? Boolean(patch.webhook.autoNotifyOnApproval)
        : current.webhook.autoNotifyOnApproval,
      autoNotifyOnBreaking: patch.webhook?.autoNotifyOnBreaking !== undefined
        ? Boolean(patch.webhook.autoNotifyOnBreaking)
        : current.webhook.autoNotifyOnBreaking,
    },
  }
  mkdirSync(dataDir, { recursive: true })
  writeFileSync(join(dataDir, 'connectors.json'), `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  return publicConnectorsView(next)
}

/** 脱敏展示连接器配置，避免前端直接泄漏完整 Webhook Token。 */
export function publicConnectorsView(cfg) {
  const url = cfg?.webhook?.url ?? ''
  const maskedUrl = url.length > 24 ? `${url.slice(0, 18)}…${url.slice(-6)}` : url
  return {
    webhook: {
      enabled: Boolean(cfg?.webhook?.enabled),
      type: cfg?.webhook?.type ?? 'feishu',
      hasUrl: url.length > 0,
      maskedUrl,
      autoNotifyOnApproval: Boolean(cfg?.webhook?.autoNotifyOnApproval),
      autoNotifyOnBreaking: Boolean(cfg?.webhook?.autoNotifyOnBreaking),
    },
  }
}

/**
 * 构造不同 IM 平台（飞书 / 企业微信 / 钉钉 / 通用）的 Webhook 推送载荷并发送。
 */
export async function sendWebhookNotification({ webhookConfig, title, markdownBody, sessionId, event = 'summary', extra = {} }) {
  const url = String(webhookConfig?.url ?? '').trim()
  if (!url) throw new Error('尚未配置 IM Webhook 地址')
  const type = webhookConfig?.type ?? 'generic'

  let payload
  if (type === 'feishu') {
    payload = {
      msg_type: 'interactive',
      card: {
        header: {
          title: { tag: 'plain_text', content: title },
          template: event === 'breaking' ? 'red' : 'blue',
        },
        elements: [
          { tag: 'markdown', content: markdownBody },
        ],
      },
    }
  } else if (type === 'wecom') {
    payload = {
      msgtype: 'markdown',
      markdown: { content: `### ${title}\n${markdownBody}` },
    }
  } else if (type === 'dingtalk') {
    payload = {
      msgtype: 'markdown',
      markdown: { title, text: `### ${title}\n${markdownBody}` },
    }
  } else {
    payload = {
      service: 'koine-fde',
      event,
      sessionId,
      title,
      markdown: markdownBody,
      timestamp: new Date().toISOString(),
      ...extra,
    }
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const respText = await res.text().catch(() => '')
  if (!res.ok) {
    throw new Error(`Webhook 推送失败 (HTTP ${res.status}): ${respText.slice(0, 200)}`)
  }
  return { ok: true, status: res.status, type, responsePreview: respText.slice(0, 120) }
}

/**
 * 生成可直接粘贴至 GitHub / GitLab Pull Request 描述的 `PR-DESCRIPTION.md`。
 */
export function buildPrDescriptionMd({ session, proposal, ontologyItems = [], mermaid = '', deckAudit = null, annotations = [], approvalEvidence = [] }) {
  const counts = proposal?.drift?.counts ?? { breaking: 0, additive: 0, cosmetic: 0 }
  const outputs = proposal?.generatedOutputs ?? []
  const activeOnt = ontologyItems.filter(i => i.status !== 'superseded')
  const extSystems = deckAudit?.externalSystems ?? []
  const excludedSlides = deckAudit?.excludedSlides ?? []

  return [
    `## 🚀 [Koine-FDE] ${session?.title || '原系统适配改造'}`,
    '',
    `> 由 **Koine-FDE** 结合实时会议业务讨论与 Koine 确定性契约门禁自动生成（审批人：${proposal?.approvedBy || 'FDE 负责人'}）`,
    '',
    '### 1. 契约门禁摘要（Koine Check）',
    `- 原系统基线：\`${session?.sourcePath || '-'}\`（框架：\`${session?.framework || 'auto'}\`）`,
    `- 破坏性变更（Breaking）：**${counts.breaking ?? 0}**`,
    `- 向后兼容新增（Additive）：**${counts.additive ?? 0}**`,
    `- 变更指令数（ChangeOps）：**${proposal?.changeOps?.length ?? 0}**`,
    '',
    ...(approvalEvidence.length > 0
      ? [
          '### 1.2 逐项变更与会议证据链',
          ...approvalEvidence.map(ev => {
            const slidePart = ev.relatedSlides?.length ? ` · 参考 PPT ${ev.relatedSlides.map(s => `P${s.number}`).join('/')}` : ''
            const quotePart = ev.primaryQuote ? ` — 依据（${ev.primarySpeaker || '会议记录'}）：“${ev.primaryQuote.slice(0, 80)}${ev.primaryQuote.length > 80 ? '…' : ''}”` : ''
            return `- **${ev.opLabel}**${slidePart}${quotePart}`
          }),
          '',
        ]
      : []),
    ...(extSystems.length > 0 || excludedSlides.length > 0 || annotations.length > 0
      ? [
          '### 1.5 演示架构上下游联动与范围边界',
          ...(extSystems.length > 0 ? [`- **需同步通知/确认联调的外部系统**：${extSystems.join('、')}`] : []),
          ...(excludedSlides.length > 0
            ? [`- **会中已划掉（本期不做）**：${excludedSlides.map(s => `PPT 第 ${s.number} 页「${s.title}」（${s.reason}）`).join('；')}`]
            : []),
          ...(annotations.length > 0
            ? annotations.slice(-6).map(a => `- **[标注 · P${a.slideNumber}]** ${a.note || a.aiSummary || a.tag}${a.relatedSystems?.length ? `（关联：${a.relatedSystems.join('、')}）` : ''}`)
            : []),
          '',
        ]
      : []),
    '### 2. 会议业务原话溯源',
    ...(activeOnt.length > 0
      ? activeOnt.map(i => `- **[${i.category}] ${i.title}**：${i.detail}${i.provenanceQuote ? `（原话 · ${i.provenanceSpeaker}：“${i.provenanceQuote}”）` : ''}`)
      : ['- 暂无记录']),
    '',
    '### 3. 生成的跨语言适配产物',
    ...(outputs.length > 0
      ? outputs.map(o => `- \`${o.target}\`（${o.files?.length ?? 0} 个文件）：\`${o.outDir}\``)
      : ['- 尚未生成']),
    '- 交互式架构流程图：`ARCHITECTURE-FLOW.html`（双击浏览器离线可交互）',
    '',
    ...(mermaid
      ? ['### 4. 系统架构流转图（Mermaid）', '', '```mermaid', mermaid.trim(), '```', '']
      : []),
    '---',
    '*Generated locally by **Koine-FDE** — Contract-gated meeting-to-code workbench for legacy systems.*',
  ].join('\n')
}
