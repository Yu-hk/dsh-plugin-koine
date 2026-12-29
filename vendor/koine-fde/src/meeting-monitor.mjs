/**
 * 本机活跃会议软件自动监听雷达（零第三方依赖）。
 *
 * 支持实时探测 Windows / macOS / Linux 本机正在运行的桌面会议软件与网页版会议窗口：
 * - 腾讯会议（wemeetapp / TencentMeeting）
 * - 飞书 / Lark 会议（Feishu / Lark 会议窗口）
 * - 钉钉会议（DingTalk 会议窗口）
 * - 企业微信会议（WXWork 会议窗口）
 * - Zoom（Zoom / CptHost）
 * - Microsoft Teams（ms-teams / Teams）
 * - Cisco WebEx（CiscoCollabHost / webex）
 * - 浏览器网页会议（Chrome / Edge / Firefox 中打开的 Google Meet / Zoom / Teams / 腾讯会议 / 飞书会议标签页）
 *
 * 用于在不依赖会议插件或 Bot 入会的前提下，实现：
 * 1) 检测到本机开会时提醒一键启动双轨无感收音（WASAPI Loopback + 麦克风）；
 * 2) 检测到会议窗口关闭时提醒结束听会并进入会后 FDE 签发台。
 *
 * @module koine-fde/meeting-monitor
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/**
 * 会议软件匹配规则表。
 * `alwaysMeeting: true` 表示只要该进程存在即视为活跃会议（如独立会议客户端）；
 * `alwaysMeeting: false` 表示 IM 综合客户端（如飞书/钉钉/企业微信/浏览器），需结合窗口标题特征确认正在开会，避免平时挂着聊天软件误报。
 */
export const MEETING_SIGNATURES = [
  {
    platform: 'tencent_meeting',
    label: '腾讯会议',
    processPattern: /^(?:wemeetapp|wemeet|tencentmeeting|meeting_app)$/i,
    titlePattern: /(?:腾讯会议|Tencent\s*Meeting|VooV\s*Meeting|会议中|正在共享|视频会议)/i,
    alwaysMeeting: true,
    priority: 100,
  },
  {
    platform: 'zoom',
    label: 'Zoom',
    processPattern: /^(?:zoom|cpthost|zoom\.us)$/i,
    titlePattern: /(?:Zoom\s*Meeting|Zoom\s*会议|Zoom\s*Workplace|正在参加会议)/i,
    alwaysMeeting: false,
    // CptHost 为 Zoom 会议核心子进程，只要存在即必在开会
    activeSubprocessPattern: /^cpthost$/i,
    priority: 95,
  },
  {
    platform: 'teams',
    label: 'Microsoft Teams',
    processPattern: /^(?:ms-teams|teams)$/i,
    titlePattern: /(?:Meeting\s*\||会议\s*\||Call\s*with|通话中|正在通话|Microsoft\s*Teams.*(?:Meeting|会议))/i,
    alwaysMeeting: false,
    priority: 90,
  },
  {
    platform: 'feishu',
    label: '飞书会议',
    processPattern: /^(?:feishu|lark)$/i,
    titlePattern: /(?:视频会议|飞书会议|Lark\s*Meeting|会议中|正在通话|屏幕共享|共享屏幕|妙记)/i,
    alwaysMeeting: false,
    priority: 88,
  },
  {
    platform: 'dingtalk',
    label: '钉钉会议',
    processPattern: /^(?:dingtalk|dingtalk_meeting)$/i,
    titlePattern: /(?:钉钉会议|视频会议|语音通话|屏幕共享|会议中|DingTalk\s*Meeting)/i,
    alwaysMeeting: false,
    priority: 86,
  },
  {
    platform: 'wecom',
    label: '企业微信会议',
    processPattern: /^(?:wxwork|wework)$/i,
    titlePattern: /(?:企业微信会议|视频会议|语音通话|屏幕共享|会议中)/i,
    alwaysMeeting: false,
    priority: 84,
  },
  {
    platform: 'webex',
    label: 'WebEx',
    processPattern: /^(?:ciscocollabhost|atmgr|webex)$/i,
    titlePattern: /(?:Webex|Cisco\s*Webex.*Meeting)/i,
    alwaysMeeting: false,
    activeSubprocessPattern: /^atmgr$/i,
    priority: 82,
  },
  {
    platform: 'browser_meeting',
    label: '网页版会议',
    processPattern: /^(?:msedge|chrome|chromium|brave|firefox|arc)$/i,
    titlePattern: /(?:Meet\s*[-–—]|Google\s*Meet|Zoom\s*Web|Microsoft\s*Teams|腾讯会议|飞书会议|钉钉会议|Lark\s*Meeting|Webex)/i,
    alwaysMeeting: false,
    priority: 75,
  },
]

/** 从窗口标题中提取适合作为会议名的干净标题。 */
function extractSuggestedTitle(platformLabel, rawTitle) {
  const title = String(rawTitle ?? '').trim()
  if (!title) return `${platformLabel} 实时讨论`
  const cleaned = title
    .replace(/\s*[-–—|]\s*(?:Google\s*Chrome|Microsoft\s*Edge|Firefox|Brave|Arc).*$/i, '')
    .replace(/^(?:Meet\s*[-–—]\s*)/i, '')
    .trim()
  if (!cleaned || cleaned.length < 2) return `${platformLabel} 实时讨论`
  return cleaned.slice(0, 80)
}

/** 识别浏览器标签页里具体是哪款网页会议软件。 */
function refineBrowserLabel(title) {
  const s = String(title ?? '')
  if (/Google\s*Meet|^Meet\s*[-–—]/i.test(s)) return { platform: 'google_meet', label: 'Google Meet（网页版）' }
  if (/腾讯会议|VooV/i.test(s)) return { platform: 'tencent_meeting_web', label: '腾讯会议（网页版）' }
  if (/飞书|Lark/i.test(s)) return { platform: 'feishu_web', label: '飞书会议（网页版）' }
  if (/钉钉|DingTalk/i.test(s)) return { platform: 'dingtalk_web', label: '钉钉会议（网页版）' }
  if (/Teams/i.test(s)) return { platform: 'teams_web', label: 'Microsoft Teams（网页版）' }
  if (/Zoom/i.test(s)) return { platform: 'zoom_web', label: 'Zoom（网页版）' }
  return { platform: 'browser_meeting', label: '网页版会议' }
}

/**
 * 纯函数：根据进程快照列表（`{ pid, processName, windowTitle }`）匹配活跃会议列表。
 * 便于单元测试与多平台探针复用。
 *
 * @param {Array<{ pid?: number, processName: string, windowTitle?: string }>} processes
 */
export function matchActiveMeetings(processes = []) {
  const detected = []
  const seenKeys = new Set()

  for (const proc of processes) {
    const processName = String(proc?.processName ?? '').replace(/\.exe$/i, '').trim()
    const windowTitle = String(proc?.windowTitle ?? '').trim()
    if (!processName) continue

    for (const sig of MEETING_SIGNATURES) {
      if (!sig.processPattern.test(processName)) continue

      const subHit = Boolean(sig.activeSubprocessPattern?.test(processName))
      const titleHit = windowTitle.length > 0 && sig.titlePattern.test(windowTitle)
      const matched = subHit || titleHit || (sig.alwaysMeeting && (windowTitle.length > 0 || processName.length > 0))
      if (!matched) continue

      let platform = sig.platform
      let label = sig.label
      if (platform === 'browser_meeting') {
        const refined = refineBrowserLabel(windowTitle)
        platform = refined.platform
        label = refined.label
      }

      const key = `${platform}:${windowTitle || processName.toLowerCase()}`
      if (seenKeys.has(key)) continue
      seenKeys.add(key)

      const confidence = titleHit ? 'high' : (subHit ? 'high' : 'medium')
      detected.push({
        id: `${platform}-${proc.pid ?? detected.length + 1}`,
        platform,
        label,
        processName,
        pid: Number(proc.pid) || 0,
        windowTitle,
        suggestedTitle: extractSuggestedTitle(label, windowTitle),
        confidence,
        priority: sig.priority + (titleHit ? 5 : 0),
        captureMode: platform.endsWith('_web') || platform === 'google_meet' || platform === 'browser_meeting'
          ? 'browser_or_system'
          : 'system_loopback',
      })
      break
    }
  }

  // 同一平台如果既有带标题主窗又有无标题子进程，优先保留带标题的高置信条目
  const byPlatform = new Map()
  for (const item of detected) {
    const prev = byPlatform.get(item.platform)
    if (!prev || (item.windowTitle && !prev.windowTitle) || item.priority > prev.priority) {
      byPlatform.set(item.platform, item)
    }
  }

  return [...byPlatform.values()].sort((a, b) => b.priority - a.priority)
}

/** 探测 Windows 本机进程及主窗口标题（单次轻量化 PowerShell 查询，超时 3.5 秒）。 */
async function probeWindowsProcesses() {
  const script = [
    '$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    '$list = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -ne "" -or $_.ProcessName -match "^(wemeetapp|wemeet|tencentmeeting|CptHost|atmgr|DingTalk_Meeting)$" } | Select-Object Id, ProcessName, MainWindowTitle',
    'if ($null -eq $list) { "[]" } else { $list | ConvertTo-Json -Compress }',
  ].join('; ')
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, timeout: 4000, maxBuffer: 2 * 1024 * 1024 },
  )
  const raw = String(stdout ?? '').trim()
  if (!raw) return []
  const parsed = JSON.parse(raw)
  const arr = Array.isArray(parsed) ? parsed : [parsed]
  return arr.map(item => ({
    pid: Number(item?.Id) || 0,
    processName: String(item?.ProcessName ?? ''),
    windowTitle: String(item?.MainWindowTitle ?? ''),
  }))
}

/** 探测 macOS / Linux 进程列表（轻量 `ps`）。 */
async function probePosixProcesses() {
  const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,comm='], { timeout: 3000 })
  return String(stdout ?? '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const m = /^(\d+)\s+(.+)$/.exec(line)
      if (!m) return null
      const base = m[2].split('/').pop() || m[2]
      return { pid: Number(m[1]), processName: base, windowTitle: '' }
    })
    .filter(Boolean)
}

/**
 * 创建带缓存与状态变迁检测的本机会议监听雷达。
 *
 * @param {{
 *   platform?: string,
 *   cacheTtlMs?: number,
 *   probeProcesses?: () => Promise<Array<{ pid?: number, processName: string, windowTitle?: string }>>,
 * }} [options]
 */
export function createLocalMeetingMonitor(options = {}) {
  const platform = options.platform ?? process.platform
  const cacheTtlMs = Math.max(500, Number(options.cacheTtlMs ?? 3000))
  const probeFn = options.probeProcesses ?? (platform === 'win32' ? probeWindowsProcesses : probePosixProcesses)

  let lastCheckedAt = 0
  let lastSnapshot = null
  let lastActivePlatforms = new Set()

  async function detect({ force = false } = {}) {
    const now = Date.now()
    if (!force && lastSnapshot && now - lastCheckedAt < cacheTtlMs) {
      return lastSnapshot
    }

    let processes = []
    let probeError = ''
    try {
      processes = await probeFn()
    } catch (err) {
      probeError = err?.message || String(err)
    }

    const activeMeetings = matchActiveMeetings(processes)
    const currentPlatforms = new Set(activeMeetings.map(m => m.platform))

    const startedPlatforms = [...currentPlatforms].filter(p => !lastActivePlatforms.has(p))
    const endedPlatforms = [...lastActivePlatforms].filter(p => !currentPlatforms.has(p))
    lastActivePlatforms = currentPlatforms

    const primary = activeMeetings[0] ?? null
    const snapshot = {
      ok: probeError.length === 0,
      platform,
      checkedAt: new Date(now).toISOString(),
      hasActiveMeeting: activeMeetings.length > 0,
      primaryMeeting: primary,
      activeMeetings,
      transitions: {
        started: startedPlatforms,
        ended: endedPlatforms,
      },
      ...(probeError ? { warning: probeError } : {}),
      supportedApps: [
        '腾讯会议', '飞书会议', '钉钉会议', '企业微信会议',
        'Zoom', 'Microsoft Teams', 'Google Meet', 'WebEx',
      ],
    }

    lastCheckedAt = now
    lastSnapshot = snapshot
    return snapshot
  }

  function reset() {
    lastCheckedAt = 0
    lastSnapshot = null
    lastActivePlatforms = new Set()
  }

  return { detect, reset }
}
