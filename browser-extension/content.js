/**
 * Koine-FDE 浏览器会议实时字幕采集脚本（Manifest V3）。
 *
 * 仅在用户主动在弹窗中启用同步后，读取当前会议网页自带的实时字幕 DOM（含精确说话人真名），
 * 经过 1.2 秒防抖合并后推送至本机 http://127.0.0.1:4173/api/sessions/:id/bridge/events。
 * 绝不上传任何数据到第三方公网服务器。
 */

(() => {
  const DEFAULT_BASE = 'http://127.0.0.1:4173'
  let cfg = { enabled: false, baseUrl: DEFAULT_BASE, sessionId: '' }
  let observer = null
  const pendingBySpeaker = new Map()
  const flushedHashes = new Set()

  function detectPlatform() {
    const h = location.hostname.toLowerCase()
    if (h.includes('meet.google.com')) return 'google_meet'
    if (h.includes('teams.')) return 'teams_web'
    if (h.includes('zoom.us')) return 'zoom_web'
    if (h.includes('tencent.com')) return 'tencent_meeting_web'
    if (h.includes('feishu.cn') || h.includes('larksuite.com')) return 'feishu_web'
    if (h.includes('dingtalk.com')) return 'dingtalk_web'
    return 'browser_meeting'
  }

  /** 按不同会议网页 DOM 特征提取“说话人 + 字幕内容”条目。 */
  function extractCaptions() {
    const platform = detectPlatform()
    const results = []

    if (platform === 'google_meet') {
      document.querySelectorAll('[jsname="dsyhDe"], .a4cQT .TBMuR, [data-message-text]').forEach(node => {
        const speaker = node.querySelector('.zs7s8d, .KcIKyf')?.textContent?.trim() || 'Meet 参会人'
        const text = node.querySelector('.iTTPOb, .ygicle, [jsname="tgaKEf"]')?.textContent?.trim() || node.textContent?.trim() || ''
        if (text.length >= 2) results.push({ speaker, text })
      })
    } else if (platform === 'teams_web') {
      document.querySelectorAll('[data-tid="closed-caption-renderer-wrapper"], [data-tid="closed-captions-renderer"]').forEach(node => {
        const speaker = node.querySelector('[data-tid="author"]')?.textContent?.trim() || 'Teams 参会人'
        const text = node.querySelector('[data-tid="closed-caption-text"]')?.textContent?.trim() || ''
        if (text.length >= 2) results.push({ speaker, text })
      })
    } else if (platform === 'zoom_web') {
      document.querySelectorAll('.live-transcription-subtitle__box, [class*="caption-message"]').forEach(node => {
        const speaker = node.querySelector('[class*="speaker"], [class*="name"]')?.textContent?.trim() || 'Zoom 参会人'
        const text = node.querySelector('[class*="content"], [class*="text"]')?.textContent?.trim() || node.textContent?.trim() || ''
        if (text.length >= 2) results.push({ speaker, text })
      })
    } else {
      // 腾讯会议 Web / 飞书会议 Web / 钉钉会议 Web 通用字幕节点兜底匹配
      document.querySelectorAll('[class*="subtitle-item"], [class*="caption-item"], [class*="transcript-item"], [data-testid*="caption"]').forEach(node => {
        const speaker = node.querySelector('[class*="name"], [class*="speaker"], [class*="user"]')?.textContent?.trim() || `${platform} 参会人`
        const text = node.querySelector('[class*="text"], [class*="content"], [class*="msg"]')?.textContent?.trim() || ''
        if (text.length >= 2) results.push({ speaker, text })
      })
    }

    return results
  }

  async function pushUtterance(speaker, text) {
    if (!cfg.enabled || !cfg.sessionId) return
    const key = `${speaker}|${text}`
    if (flushedHashes.has(key)) return
    flushedHashes.add(key)
    if (flushedHashes.size > 300) {
      const first = flushedHashes.values().next().value
      if (first) flushedHashes.delete(first)
    }

    const base = String(cfg.baseUrl || DEFAULT_BASE).replace(/\/+$/, '')
    try {
      await fetch(`${base}/api/sessions/${encodeURIComponent(cfg.sessionId)}/bridge/events`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-koine-bridge': 'chrome-ext' },
        body: JSON.stringify({
          type: 'utterance',
          platform: detectPlatform(),
          meetingTitle: document.title || '',
          speaker,
          text,
        }),
      })
    } catch {
      // 本地工作台未启动时静默跳过，避免打扰会议页面
    }
  }

  function scheduleFlush(speaker, text) {
    const prev = pendingBySpeaker.get(speaker)
    if (prev?.timer) clearTimeout(prev.timer)
    const timer = setTimeout(() => {
      pendingBySpeaker.delete(speaker)
      pushUtterance(speaker, text)
    }, 1200)
    pendingBySpeaker.set(speaker, { text, timer })
  }

  function scan() {
    if (!cfg.enabled || !cfg.sessionId) return
    const items = extractCaptions()
    for (const item of items) {
      const prev = pendingBySpeaker.get(item.speaker)
      if (!prev || prev.text !== item.text) {
        scheduleFlush(item.speaker, item.text)
      }
    }
  }

  function ensureObserver() {
    if (observer || !document.body) return
    observer = new MutationObserver(() => scan())
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
  }

  function applyConfig(next) {
    cfg = { ...cfg, ...(next || {}) }
    if (cfg.enabled && cfg.sessionId) {
      ensureObserver()
      scan()
    }
  }

  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    chrome.storage.local.get(['enabled', 'baseUrl', 'sessionId'], applyConfig)
    chrome.storage.onChanged.addListener(changes => {
      const patch = {}
      for (const [k, v] of Object.entries(changes)) patch[k] = v.newValue
      applyConfig(patch)
    })
  }
})()
