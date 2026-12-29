/**
 * 多平台会议接入桥（Meeting Bridge）：
 * 1. 全平台字幕 / 智能纪要解析器（Zoom/Teams `.vtt`、腾讯会议/飞书妙记/钉钉闪记 `.srt`/`.txt`/JSON）
 * 2. 6 平台企业 Webhook 回调归一化器（飞书 / 腾讯会议 / 钉钉 / Zoom / Teams / 通用 RTMS）
 * 3. 浏览器扩展 & 本机实时字幕事件标准化与增量去重器（防字幕 DOM 刷新产生重复消息）
 *
 * 零第三方依赖，统一输出标准 `MeetingUtterance` / `BridgeEvent` 供 `FdeOrchestrator` 消费。
 *
 * @module koine-fde/meeting-bridge
 */

import { createHash } from 'node:crypto'

/** 根据说话人姓名/备注自动推断会议角色（business / engineer / fde）。 */
export function inferSpeakerRole(speaker = '') {
  const s = String(speaker ?? '')
  if (/(?:架构|后端|研发|开发|测试|运维|前端|算法|cto|engineer|dev|tech|sre)/i.test(s)) return 'engineer'
  if (/(?:fde|实施|交付|部署|解决方案|售前|顾问)/i.test(s)) return 'fde'
  return 'business'
}

/** 将 `HH:MM:SS.mmm` / `MM:SS` / `HH:MM:SS,mmm` 解析为毫秒。 */
export function parseTimestampToMs(raw) {
  const s = String(raw ?? '').trim().replace(',', '.')
  if (!s) return undefined
  const parts = s.split(':').map(Number)
  if (parts.some(n => Number.isNaN(n))) return undefined
  if (parts.length === 3) {
    return Math.round(((parts[0] * 3600) + (parts[1] * 60) + parts[2]) * 1000)
  }
  if (parts.length === 2) {
    return Math.round(((parts[0] * 60) + parts[1]) * 1000)
  }
  return undefined
}

/** 清理说话人前缀与多余符号。 */
function cleanSpeaker(raw, fallback = '参会人') {
  const s = String(raw ?? '')
    .replace(/^[\s\-•·*]+|[\s:：]+$/g, '')
    .replace(/^<v\s+([^>]+)>$/i, '$1')
    .trim()
  return s || fallback
}

/** 从一段字幕文本中分离 `<v Speaker>内容` 或 `说话人：内容`。 */
function splitInlineSpeaker(rawText, defaultSpeaker = '参会人') {
  const text = String(rawText ?? '').trim()
  if (!text) return { speaker: defaultSpeaker, text: '' }

  // Zoom / Teams WebVTT 规范：<v 张总>VIP 急单优先级要加上</v>
  const vTag = /^<v\s+([^>]+)>([\s\S]*?)(?:<\/v>)?$/i.exec(text)
  if (vTag) {
    return {
      speaker: cleanSpeaker(vTag[1], defaultSpeaker),
      text: vTag[2].replace(/<\/?[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
    }
  }

  // 常规前缀：王总（业务）：xxx / Speaker 1: xxx
  const colon = /^([^\n:：]{1,32})[:：]\s*([\s\S]+)$/.exec(text)
  if (colon && !/^https?$/i.test(colon[1].trim()) && !/^\d{1,2}$/.test(colon[1].trim())) {
    return {
      speaker: cleanSpeaker(colon[1], defaultSpeaker),
      text: colon[2].replace(/\s+/g, ' ').trim(),
    }
  }

  return {
    speaker: defaultSpeaker,
    text: text.replace(/<\/?[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
  }
}

/** 合并相邻同说话人的碎片字幕，避免一句拆成 5 条刷屏。 */
function mergeAdjacentItems(items, maxGapMs = 4000) {
  const merged = []
  for (const item of items) {
    const text = String(item?.text ?? '').trim()
    if (!text) continue
    const speaker = cleanSpeaker(item.speaker, '参会人')
    const prev = merged[merged.length - 1]
    const gapOk = prev
      && prev.speaker === speaker
      && (prev.endMs === undefined || item.startMs === undefined || (item.startMs - prev.endMs) <= maxGapMs)
      && (prev.text.length + text.length) <= 280
    if (gapOk) {
      prev.text = `${prev.text}${/[。！？.!?]$/.test(prev.text) ? ' ' : ' '}${text}`.trim()
      if (typeof item.endMs === 'number') prev.endMs = item.endMs
    } else {
      merged.push({
        speaker,
        role: item.role || inferSpeakerRole(speaker),
        text,
        ...(typeof item.startMs === 'number' ? { startMs: item.startMs } : {}),
        ...(typeof item.endMs === 'number' ? { endMs: item.endMs } : {}),
      })
    }
  }
  return merged
}

/** 解析 WebVTT (`.vtt`，Zoom / Microsoft Teams / Google Meet 导出标准)。 */
function parseVtt(rawText) {
  const blocks = String(rawText ?? '').replace(/\r\n/g, '\n').split(/\n{2,}/)
  const items = []
  for (const block of blocks) {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean)
    if (lines.length === 0) continue
    if (/^WEBVTT/i.test(lines[0]) || /^NOTE\b/i.test(lines[0])) continue

    const tsIdx = lines.findIndex(l => l.includes('-->'))
    if (tsIdx === -1) continue
    const tsMatch = /(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)/.exec(lines[tsIdx])
    const startMs = tsMatch ? parseTimestampToMs(tsMatch[1]) : undefined
    const endMs = tsMatch ? parseTimestampToMs(tsMatch[2]) : undefined
    const body = lines.slice(tsIdx + 1).join(' ').trim()
    if (!body) continue

    const { speaker, text } = splitInlineSpeaker(body)
    if (text) items.push({ speaker, text, startMs, endMs })
  }
  return mergeAdjacentItems(items)
}

/** 解析 SRT (`.srt`，腾讯会议 / 飞书妙记 / 通用字幕导出)。 */
function parseSrt(rawText) {
  return parseVtt(rawText)
}

/**
 * 解析飞书妙记 / 腾讯会议智能纪要 / 钉钉闪记纯文本导出。
 * 支持常见格式：
 * - `王总 00:01:23\nVIP 急单要排最前面`（飞书妙记 / 腾讯会议双行块）
 * - `00:01:23 王总\nVIP 急单要排最前面`（钉钉闪记双行块）
 * - `[00:01:23] 王总：VIP 急单要排最前面`（单行带时间）
 * - `王总（业务）：VIP 急单要排最前面`（纯文本对话）
 */
function parsePlainTranscript(rawText) {
  const lines = String(rawText ?? '').replace(/\r\n/g, '\n').split('\n')
  const items = []
  let activeSpeaker = '参会人'
  let activeStartMs

  const headerNameTs = /^([^\n:：]{1,30}?)\s+(\d{1,2}:\d{2}(?::\d{2})?)\s*$/
  const headerTsName = /^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s+([^\n:：]{1,30}?)\s*$/
  const inlineBracketTs = /^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s+([^\n:：]{1,30})[:：]\s*(.+)$/

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue
    // 跳过常见导出元信息头行
    if (/^(?:会议主题|会议时间|日期|关键词|智能总结|全文转写|文字记录)[:：]/i.test(line)) continue

    const mInline = inlineBracketTs.exec(line)
    if (mInline) {
      const startMs = parseTimestampToMs(mInline[1])
      const speaker = cleanSpeaker(mInline[2])
      items.push({ speaker, text: mInline[3].trim(), startMs })
      activeSpeaker = speaker
      activeStartMs = startMs
      continue
    }

    const mHeader1 = headerNameTs.exec(line)
    if (mHeader1) {
      activeSpeaker = cleanSpeaker(mHeader1[1])
      activeStartMs = parseTimestampToMs(mHeader1[2])
      continue
    }

    const mHeader2 = headerTsName.exec(line)
    if (mHeader2) {
      activeStartMs = parseTimestampToMs(mHeader2[1])
      activeSpeaker = cleanSpeaker(mHeader2[2])
      continue
    }

    const { speaker, text } = splitInlineSpeaker(line, activeSpeaker)
    if (text) {
      items.push({ speaker, text, ...(activeStartMs !== undefined ? { startMs: activeStartMs } : {}) })
      activeSpeaker = speaker
    }
  }

  return mergeAdjacentItems(items)
}

/** 自动识别并解析多平台会议字幕/智能纪要。 */
export function parseMeetingTranscript(rawText, { format = 'auto', filename = '', platformHint = '' } = {}) {
  const text = String(rawText ?? '').replace(/^\uFEFF/, '').trim()
  if (!text) {
    return { format: 'empty', platform: platformHint || 'generic', utterances: [], speakers: [] }
  }

  const lowerName = String(filename ?? '').toLowerCase()
  let detectedFormat = format
  if (!detectedFormat || detectedFormat === 'auto') {
    if (lowerName.endsWith('.json') || (text.startsWith('{') || text.startsWith('['))) {
      detectedFormat = 'json'
    } else if (lowerName.endsWith('.vtt') || /^WEBVTT\b/i.test(text)) {
      detectedFormat = 'vtt'
    } else if (lowerName.endsWith('.srt') || /^\d+\s*\r?\n\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}\s*-->/m.test(text)) {
      detectedFormat = 'srt'
    } else {
      detectedFormat = 'text'
    }
  }

  let utterances = []
  if (detectedFormat === 'json') {
    try {
      const parsed = JSON.parse(text)
      const list = Array.isArray(parsed)
        ? parsed
        : (parsed.utterances || parsed.segments || parsed.messages || parsed.transcript || [])
      utterances = mergeAdjacentItems(list.map(row => ({
        speaker: cleanSpeaker(row.speaker ?? row.speakerName ?? row.user_name ?? row.author ?? '参会人'),
        role: row.role,
        text: String(row.text ?? row.content ?? row.sentence ?? '').trim(),
        startMs: typeof row.startMs === 'number'
          ? row.startMs
          : (typeof row.start === 'number' ? Math.round(row.start * 1000) : parseTimestampToMs(row.timestamp)),
        endMs: typeof row.endMs === 'number'
          ? row.endMs
          : (typeof row.end === 'number' ? Math.round(row.end * 1000) : undefined),
      })))
    } catch {
      detectedFormat = 'text'
      utterances = parsePlainTranscript(text)
    }
  } else if (detectedFormat === 'vtt') {
    utterances = parseVtt(text)
  } else if (detectedFormat === 'srt') {
    utterances = parseSrt(text)
  } else {
    utterances = parsePlainTranscript(text)
  }

  let inferredPlatform = platformHint || ''
  if (!inferredPlatform) {
    if (detectedFormat === 'vtt' && /<v\s+/i.test(text)) inferredPlatform = 'zoom_or_teams'
    else if (/飞书|妙记/i.test(filename) || /飞书妙记/i.test(text.slice(0, 200))) inferredPlatform = 'feishu'
    else if (/腾讯会议|wemeet/i.test(filename) || /腾讯会议/i.test(text.slice(0, 200))) inferredPlatform = 'tencent_meeting'
    else if (/钉钉|闪记/i.test(filename) || /钉钉/i.test(text.slice(0, 200))) inferredPlatform = 'dingtalk'
    else inferredPlatform = 'generic'
  }

  const speakerMap = new Map()
  for (const u of utterances) {
    if (!speakerMap.has(u.speaker)) {
      speakerMap.set(u.speaker, { displayName: u.speaker, role: u.role, count: 0 })
    }
    speakerMap.get(u.speaker).count += 1
  }

  return {
    format: detectedFormat,
    platform: inferredPlatform,
    utterances,
    speakers: [...speakerMap.values()],
  }
}

/**
 * 标准化实时会议桥接事件（来自 Chrome/Edge 扩展、本地音频桥或外部脚本）。
 *
 * @param {object} payload
 */
export function normalizeBridgeEvent(payload = {}) {
  const type = String(payload.type || 'utterance').toLowerCase()
  const platform = String(payload.platform || 'browser_meeting').trim()
  const speaker = cleanSpeaker(payload.speaker ?? payload.speakerName ?? payload.author ?? '参会人')
  const role = ['business', 'engineer', 'fde'].includes(payload.role) ? payload.role : inferSpeakerRole(speaker)
  const text = String(payload.text ?? payload.content ?? '').replace(/\s+/g, ' ').trim()
  const meetingTitle = String(payload.meetingTitle ?? '').trim()
  const timestamp = payload.timestamp || new Date().toISOString()

  const dedupeSeed = payload.dedupeKey
    || `${type}|${platform}|${speaker}|${text.toLowerCase()}`
  const dedupeKey = createHash('sha1').update(dedupeSeed).digest('hex').slice(0, 16)

  return {
    type,
    platform,
    speaker,
    role,
    text,
    meetingTitle,
    timestamp,
    dedupeKey,
    slideNumber: payload.slideNumber ? Number(payload.slideNumber) : undefined,
    imageBase64: typeof payload.imageBase64 === 'string' ? payload.imageBase64 : undefined,
    audioOffsetMs: typeof payload.audioOffsetMs === 'number' ? payload.audioOffsetMs : undefined,
  }
}

/**
 * 滑动窗口去重器：避免浏览器扩展监听实时字幕 DOM 增量更新时重复推同一句话。
 */
export class BridgeDedupeCache {
  constructor({ ttlMs = 20_000, maxSize = 500 } = {}) {
    this.ttlMs = ttlMs
    this.maxSize = maxSize
    this.seen = new Map()
  }

  isDuplicate(sessionId, dedupeKey) {
    const now = Date.now()
    const key = `${sessionId}:${dedupeKey}`
    const prev = this.seen.get(key)
    if (prev !== undefined && (now - prev) < this.ttlMs) {
      return true
    }
    this.seen.set(key, now)
    if (this.seen.size > this.maxSize) {
      for (const [k, ts] of this.seen) {
        if ((now - ts) >= this.ttlMs) this.seen.delete(k)
      }
      while (this.seen.size > this.maxSize) {
        const firstKey = this.seen.keys().next().value
        if (firstKey === undefined) break
        this.seen.delete(firstKey)
      }
    }
    return false
  }
}

/**
 * 6 平台企业会议 Webhook 载荷归一化器（飞书 / 腾讯会议 / 钉钉 / Zoom / Teams / 通用 RTMS）。
 * 返回 `{ challenge?, sessionId?, meetingTitle?, events: Array<NormalizedBridgeEvent>, action? }`。
 */
export function normalizePlatformWebhook(provider, payload = {}) {
  const p = String(provider || 'generic').toLowerCase()

  // 1. 飞书开放平台事件订阅（URL 验签 challenge + 会议转写/结束事件）
  if (p === 'feishu' || p === 'lark') {
    if (payload.type === 'url_verification' && payload.challenge) {
      return { provider: 'feishu', challengeResponse: { challenge: payload.challenge }, events: [] }
    }
    const ev = payload.event ?? payload
    const eventType = payload.header?.event_type || ev.event_type || ''
    const meetingTitle = ev.meeting?.topic || ev.topic || ''
    const sessionId = payload.sessionId || ev.sessionId || ''
    const events = []
    if (typeof ev.transcript === 'string' && ev.transcript.trim()) {
      const parsed = parseMeetingTranscript(ev.transcript, { platformHint: 'feishu' })
      for (const u of parsed.utterances) {
        events.push(normalizeBridgeEvent({ type: 'utterance', platform: 'feishu', speaker: u.speaker, role: u.role, text: u.text, meetingTitle }))
      }
    } else if (ev.text || ev.content) {
      events.push(normalizeBridgeEvent({
        type: 'utterance',
        platform: 'feishu',
        speaker: ev.speaker || ev.user_name || ev.operator?.name || '飞书参会人',
        text: ev.text || ev.content,
        meetingTitle,
      }))
    }
    const action = /ended|leave|recording_ready/i.test(eventType) ? 'meeting_ended' : undefined
    return { provider: 'feishu', sessionId, meetingTitle, eventType, action, events }
  }

  // 2. 腾讯会议企业版 Webhook
  if (p === 'tencent' || p === 'tencent_meeting' || p === 'wemeet') {
    const items = Array.isArray(payload.payload) ? payload.payload : [payload]
    const events = []
    let meetingTitle = ''
    let action
    for (const item of items) {
      const info = item.meeting_info ?? item
      if (!meetingTitle && info.subject) meetingTitle = info.subject
      const txt = item.transcript || item.text || item.content || info.transcript || ''
      if (txt) {
        const parsed = parseMeetingTranscript(txt, { platformHint: 'tencent_meeting' })
        for (const u of parsed.utterances) {
          events.push(normalizeBridgeEvent({
            type: 'utterance',
            platform: 'tencent_meeting',
            speaker: u.speaker || item.operator?.user_name || '腾讯会议参会人',
            role: u.role,
            text: u.text,
            meetingTitle,
          }))
        }
      }
      if (/meeting\.end|recording\.completed/i.test(String(payload.event || item.event || ''))) {
        action = 'meeting_ended'
      }
    }
    return { provider: 'tencent_meeting', sessionId: payload.sessionId || '', meetingTitle, action, events }
  }

  // 3. 钉钉会议 / 闪记 Webhook
  if (p === 'dingtalk') {
    const ev = payload.data ?? payload
    const meetingTitle = ev.title || ev.meetingTitle || ''
    const events = []
    if (ev.transcript) {
      const parsed = parseMeetingTranscript(ev.transcript, { platformHint: 'dingtalk' })
      for (const u of parsed.utterances) {
        events.push(normalizeBridgeEvent({ type: 'utterance', platform: 'dingtalk', speaker: u.speaker, role: u.role, text: u.text, meetingTitle }))
      }
    } else if (ev.text || ev.content) {
      events.push(normalizeBridgeEvent({
        type: 'utterance',
        platform: 'dingtalk',
        speaker: ev.speaker || ev.nick || '钉钉参会人',
        text: ev.text || ev.content,
        meetingTitle,
      }))
    }
    const action = /end|finish/i.test(String(payload.EventType || payload.event || '')) ? 'meeting_ended' : undefined
    return { provider: 'dingtalk', sessionId: payload.sessionId || '', meetingTitle, action, events }
  }

  // 4. Zoom Webhook / RTMS
  if (p === 'zoom') {
    if (payload.event === 'endpoint.url_validation' && payload.payload?.plainToken) {
      return {
        provider: 'zoom',
        challengeResponse: { plainToken: payload.payload.plainToken },
        events: [],
      }
    }
    const obj = payload.payload?.object ?? payload
    const meetingTitle = obj.topic || ''
    const events = []
    if (obj.vtt || obj.transcript) {
      const parsed = parseMeetingTranscript(obj.vtt || obj.transcript, { format: obj.vtt ? 'vtt' : 'auto', platformHint: 'zoom' })
      for (const u of parsed.utterances) {
        events.push(normalizeBridgeEvent({ type: 'utterance', platform: 'zoom', speaker: u.speaker, role: u.role, text: u.text, meetingTitle }))
      }
    } else if (obj.text || obj.content) {
      events.push(normalizeBridgeEvent({
        type: 'utterance',
        platform: 'zoom',
        speaker: obj.user_name || obj.speaker || 'Zoom 参会人',
        text: obj.text || obj.content,
        meetingTitle,
      }))
    }
    const action = /meeting\.ended|recording\.transcript_completed/i.test(String(payload.event || '')) ? 'meeting_ended' : undefined
    return { provider: 'zoom', sessionId: payload.sessionId || '', meetingTitle, action, events }
  }

  // 5. Microsoft Teams Webhook
  if (p === 'teams') {
    if (payload.validationToken) {
      return { provider: 'teams', challengeResponse: { validationToken: payload.validationToken }, events: [] }
    }
    const events = []
    const meetingTitle = payload.subject || payload.meetingTitle || ''
    if (payload.vtt || payload.transcript) {
      const parsed = parseMeetingTranscript(payload.vtt || payload.transcript, { format: payload.vtt ? 'vtt' : 'auto', platformHint: 'teams' })
      for (const u of parsed.utterances) {
        events.push(normalizeBridgeEvent({ type: 'utterance', platform: 'teams', speaker: u.speaker, role: u.role, text: u.text, meetingTitle }))
      }
    } else if (payload.text || payload.content) {
      events.push(normalizeBridgeEvent({
        type: 'utterance',
        platform: 'teams',
        speaker: payload.speaker || payload.from?.user?.displayName || 'Teams 参会人',
        text: payload.text || payload.content,
        meetingTitle,
      }))
    }
    return { provider: 'teams', sessionId: payload.sessionId || '', meetingTitle, events }
  }

  // 6. 通用 RTMS / Recall.ai / 自定义桥接器
  const events = []
  const rawList = Array.isArray(payload.events) ? payload.events : (Array.isArray(payload.utterances) ? payload.utterances : [payload])
  for (const item of rawList) {
    if (item?.transcript && !item.text) {
      const parsed = parseMeetingTranscript(item.transcript, { platformHint: p })
      for (const u of parsed.utterances) {
        events.push(normalizeBridgeEvent({ type: 'utterance', platform: p, speaker: u.speaker, role: u.role, text: u.text }))
      }
    } else if (item?.text || item?.content || item?.type === 'meeting_ended' || item?.type === 'slide_snapshot') {
      events.push(normalizeBridgeEvent({ ...item, platform: item.platform || p }))
    }
  }
  return {
    provider: p,
    sessionId: payload.sessionId || '',
    meetingTitle: payload.meetingTitle || '',
    action: payload.type === 'meeting_ended' ? 'meeting_ended' : undefined,
    events,
  }
}
