/**
 * Koine-FDE 前端交互逻辑（原生 ESM + SSE 实时流 + 实时会议语音识别）。
 */

const state = {
  status: null,
  telemetry: null,
  telemetryTimer: null,
  systemEventSource: null,
  lastOllamaOnline: null,
  activeWorkspace: 'dashboard',
  meetingFilter: 'all',
  chatFilter: 'all',
  demoBusy: false,
  creating: false,
  followMessages: true,
  sessions: [],
  activeSessionId: null,
  sessionLoad: 0,
  transcriptImports: new Set(),
  completedDemos: new Set(),
  snapshot: null,
  eventSource: null,
  activeTab: 'ontology',
  capture: null,
  get listening() { return this.capture !== null },
  nativeStopping: null,
  selectedRecordingId: null,
  loadedRecordingSrc: '',
  studioLoadedRecordingSrc: '',
  diagramView: 'architecture',
  diagramTheme: 'light',
  diagramAnimate: true,
  diagramAutoFollow: true,
  diagramSelectedNodeId: null,
  diagramShowingUnassigned: false,
  diagramHasCustomTransform: false,
  diagramScale: 0.85,
  diagramTx: 0,
  diagramTy: 0,
  diagramData: null,
  diagramCleanup: null,
  diagramLoad: 0,
}

const el = id => document.getElementById(id)

const icons = {
  home: 'M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z',
  network: 'M9 3h6v5H9zM3 16h6v5H3zm12 0h6v5h-6zM12 8v4m-6 4v-4h12v4',
  mic: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 11v1a7 7 0 0 0 14 0v-1M12 19v3',
  link: 'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 4a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
  settings: 'M3 6h6m4 0h8M3 12h12m4 0h2M3 18h3m4 0h11M9 4v4m6 2v4m-5 2v4',
  activity: 'M2 12h5l3-9 4 18 3-9h5',
  panel: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2Zm4 0v16',
  calendar: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM8 3v4m8-4v4M3 10h18',
  'chevron-right': 'm9 6 6 6-6 6', 'chevron-down': 'm6 9 6 6 6-6',
  'arrow-left': 'M20 12H4m6-6-6 6 6 6', 'arrow-right': 'M4 12h16m-6-6 6 6-6 6',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9.5 9a2.5 2.5 0 1 1 4.1 2c-1.1.8-1.6 1-1.6 2.5m0 3.2v.2',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v6m0-10v.3',
  plus: 'M4 12h16M12 4v16', minus: 'M4 12h16', close: 'M6 6l12 12M6 18 18 6',
  play: 'M7 4.7q0-1.7 1.6-.7l11 7q1.5 1 0 2l-11 7q-1.6 1-1.6-.7Z', stop: 'M6 6h12v12H6z',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zm-2 5 6 6',
  sort: 'M7 4v16m-4-4 4 4 4-4m2-11h8m-8 5h6m-6 5h4',
  filter: 'M3 5h18l-7 8v6l-4 2v-8Z',
  users: 'M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM3 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1m0-16a4 4 0 0 1 0 8m2 3q3 1 3 5',
  folder: 'M3 7q0-2 2-2h5l2 2h7q2 0 2 2v9q0 2-2 2H5q-2 0-2-2Z',
  file: 'M5 3h10l5 5v13H5ZM14 3v6h6M9 13h7m-7 4h4',
  download: 'M4 16v4h16v-4M12 3v12m-5-5 5 5 5-5', upload: 'M4 16v4h16v-4M12 15V3m-5 5 5-5 5 5',
  audio: 'M3 10v4m4-8v12m5-16v20m5-15v10m4-7v4',
  refresh:'M20 4v6h-6M4 20v-6h6M20 10a8.2 8.2 0 0 0-15-3m-1 7a8.2 8.2 0 0 0 15 3',
  message: 'M5 4h14q2 0 2 2v10q0 2-2 2H9l-6 4V6q0-2 2-2ZM8 9h8m-8 4h4',
  chart: 'M4 3v17h17M9 8v7m5-11v11m5-5v5', check: 'm5 12 5 5L20 7',
  list: 'M8 5h13M8 12h13M8 19h13M3 5h.5M3 12h.5M3 19h.5',
  expand: 'M4 10V4h6m4 0h6v6M4 14v6h6m4 0h6v-6',
  maximize: 'M4 10V4h6m4 0h6v6M4 14v6h6m4 0h6v-6', more: 'M5 12h.4M12 12h.4M19 12h.4',
  layers: 'm2 8 10-5 10 5-10 5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2',
  done: 'M21.5 10a9.5 9.5 0 1 1-6-7M8 11l4 4 9-10',
}
function icon(name, size = 18) {
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`
}

/** 通用 JSON API 请求封装。 */
async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'content-type': 'application/json', ...(options.headers ?? {}) },
    ...options,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`)
  return data
}

/** 转义 HTML 防止注入。 */
function esc(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 格式化时间 HH:MM:SS。 */
function shortTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('zh-CN', { hour12: false })
}

/** 格式化录音偏移毫秒为 MM:SS 或 HH:MM:SS。 */
function formatOffset(ms) {
  const totalSec = Math.max(0, Math.floor(Number(ms || 0) / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  const pad = n => String(n).padStart(2, '0')
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

/** 格式化文件体积。 */
function formatBytes(bytes) {
  const n = Number(bytes || 0)
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}

function playableRecordings() {
  return (state.snapshot?.recordings ?? []).filter(r => r.status === 'ready' && r.sizeBytes > 0)
}

/** 渲染完整会议录音复盘条，避免 SSE 刷新时打断当前播放进度。 */
function renderRecordingBar() {
  const bar = el('recording-bar')
  if (!bar) return
  const recordings = state.snapshot?.recordings ?? []
  if (recordings.length === 0) {
    bar.hidden = true
    state.selectedRecordingId = null
    clearReviewAudio()
    return
  }

  bar.hidden = false
  const sel = el('recording-select')
  const stillExists = recordings.some(r => r.id === state.selectedRecordingId)
  if (!stillExists) {
    state.selectedRecordingId = recordings[0].id
  }

  sel.innerHTML = recordings.map((r, idx) => {
    const status = r.status === 'recording' ? ' · 录制中' : r.status === 'failed' ? ' · 归档失败' : ''
    const label = `${r.filename} (${formatOffset(r.durationMs)} · ${formatBytes(r.sizeBytes)}${status})`
    return `<option value="${esc(r.id)}" ${r.id === state.selectedRecordingId ? 'selected' : ''}>#${recordings.length - idx} ${esc(label)}</option>`
  }).join('')

  const active = recordings.find(r => r.id === state.selectedRecordingId) ?? recordings[0]
  el('recording-meta').textContent = active.status === 'recording'
    ? '● 归档录制中…'
    : active.status === 'failed' ? '归档失败，录音可能不完整'
    : `${formatOffset(active.durationMs)} · ${formatBytes(active.sizeBytes)}`
  const dl = el('btn-rec-download')
  dl.hidden = !active.sizeBytes
  dl.href = active.downloadUrl
  dl.setAttribute('download', active.filename || 'meeting.webm')

  const audio = el('review-audio')
  el('btn-rec-delete').disabled = active.status === 'recording'
    && (active.id === state.capture?.archive?.id || active.id === state.capture?.nativeRecordingId)
  if (active.status === 'ready' && active.sizeBytes > 0) {
    const targetSrc = `${active.streamUrl}?v=${active.sizeBytes}`
    if (state.loadedRecordingSrc !== targetSrc) {
      state.loadedRecordingSrc = targetSrc
      audio.src = targetSrc
    }
  } else {
    clearReviewAudio()
  }
}

function clearReviewAudio() {
  const audio = el('review-audio')
  state.loadedRecordingSrc = ''
  if (audio?.hasAttribute('src')) {
    audio.removeAttribute('src')
    audio.load()
  }
}

/** 跳转完整录音播放器到指定录音的精确秒数并立即播放。 */
function jumpToRecording(recordingId, offsetMs) {
  const recordings = state.snapshot?.recordings ?? []
  const target = recordings.find(r => r.id === recordingId)
  if (!target) {
    alert('对应的会议录音文件已被删除或不存在。')
    return
  }
  showAnalysis(false)
  state.selectedRecordingId = target.id
  renderRecordingBar()

  const audio = el('review-audio')
  const seekSec = Math.max(0, Number(offsetMs || 0) / 1000)
  const expectedSrc = `${target.streamUrl}?v=${target.sizeBytes}`
  if (state.loadedRecordingSrc !== expectedSrc) {
    state.loadedRecordingSrc = expectedSrc
    audio.src = expectedSrc
  }

  const seekAndPlay = () => {
    if (state.loadedRecordingSrc !== expectedSrc) return
    try {
      audio.currentTime = seekSec
    } catch { /* ignore */ }
    audio.play().catch(() => { /* 忽略浏览器自动播放策略提示 */ })
  }

  if (audio.readyState >= 1) {
    seekAndPlay()
  } else {
    audio.addEventListener('loadedmetadata', seekAndPlay, { once: true })
    audio.load()
  }
}

/** 格式化 MB 显存/内存为可读 GB。 */
function formatGB(mb) {
  const n = Number(mb || 0)
  if (n < 1024) return `${Math.round(n)} MB`
  return `${(n / 1024).toFixed(1)} GB`
}

/** 切到首页或架构图仍然可以停止收音。音源和录音选项在开始时确定。 */
function syncListeningControls() {
  el('nav-warroom-badge').hidden = !state.listening
  el('stop-listening').hidden = !state.listening
  el('asr-source').disabled = state.listening
  el('chk-save-recording').disabled = state.listening
  updateMeetingPrompt()
  if (state.activeWorkspace === 'dashboard') renderDashboard()
}

function closeNavigation() {
  el('app-shell').classList.remove('nav-open')
  el('btn-navigation').setAttribute('aria-expanded', String(el('sidebar').offsetWidth > 100 && !window.matchMedia('(max-width: 760px)').matches))
}

/** 切换主工作区（dashboard / warroom / studio）。 */
function switchWorkspace(name) {
  const titles = {
    dashboard: '首页',
    warroom: '会议室',
    studio: '架构图',
  }
  if (!titles[name]) return
  state.activeWorkspace = name
  el('app-shell').dataset.view = name
  closeNavigation()
  document.querySelectorAll('.nav-item[data-workspace]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.workspace === name)
    if (btn.dataset.workspace === name) btn.setAttribute('aria-current', 'page')
    else btn.removeAttribute('aria-current')
  })
  document.querySelectorAll('.workspace-view').forEach(view => {
    view.classList.toggle('active', view.id === `ws-${name}`)
  })
  const titleEl = el('workspace-title')
  if (titleEl) titleEl.textContent = titles[name]

  if (name === 'dashboard') {
    renderDashboard()
    const load = state.sessionLoad
    api('/api/sessions').then(list => {
      if (state.activeWorkspace !== 'dashboard' || load !== state.sessionLoad) return
      state.sessions = list.sessions ?? []
      renderSessionSelect()
      renderDashboard()
    }).catch(() => renderDashboard())
  } else if (name === 'studio') {
    renderStudioWorkspace()
  }
}

/** 在右下角展示非侵入式状态跃迁提示条（如 Ollama 上线自动接管）。 */
function showToast(message, tone = 'info', durationMs = 4800) {
  let stack = document.getElementById('toast-stack')
  if (!stack) {
    stack = document.createElement('div')
    stack.id = 'toast-stack'
    stack.className = 'toast-stack'
    document.body.appendChild(stack)
  }
  const item = document.createElement('div')
  item.className = `toast-item ${tone === 'ok' ? 'toast-ok' : tone === 'warn' ? 'toast-warn' : ''}`
  item.textContent = message
  stack.appendChild(item)
  setTimeout(() => {
    item.style.opacity = '0'
    item.style.transition = 'opacity 0.25s ease'
    setTimeout(() => item.remove(), 260)
  }, durationMs)
}

function speechStatus(asr = {}, health) {
  if (asr.effectiveProvider === 'browser') return { label: '浏览器听写', tone: 'info' }
  if (asr.effectiveProvider !== 'openai-compatible') return { label: '已禁用', tone: 'warn' }
  if (asr.supportsSidecar === false) return { label: '已配置', tone: 'info' }
  if (!health) return { label: '检测中', tone: 'info' }
  if (health.starting) return { label: '启动中', tone: 'info', detail: health.reason }
  if (!health.ok) {
    const detail = health.reason && health.reason !== 'fetch failed'
      ? health.reason : '请检查语音服务是否已启动，以及设置中的服务地址是否正确。'
    return { label: health.engines?.asr === 'none' ? '模型未加载' : '未连接', tone: 'warn', detail, canStart: health.canStart }
  }
  const device = typeof health.device === 'string' ? health.device.toUpperCase() : ''
  return { label: '在线', tone: 'ok', detail: [health.engines?.asr, device].filter(Boolean).join(' · ') }
}

/** 根据当前服务配置和最近一次探测结果更新状态。 */
function renderStatus() {
  const s = state.status
  if (!s) return
  const tel = state.telemetry

  const mcpPill = el('mcp-pill')
  if (mcpPill) {
    if (s.mcp?.connected) {
      mcpPill.className = 'dot-pill dot-ok'
      mcpPill.textContent = '在线'
    } else {
      mcpPill.className = 'dot-pill dot-warn'
      mcpPill.textContent = '未连接'
    }
  }

  const llmRow = el('llm-pill')
  const llmDot = llmRow?.querySelector('.dot-pill')
  if (llmDot) {
    if (s.llm?.effectiveEngine === 'openai') {
      const ollama = tel?.ollama
      if (ollama && ollama.isLocal) {
        if (ollama.online) {
          llmDot.className = 'dot-pill dot-ok'
          llmDot.textContent = '在线'
          llmRow.title = `本地 Ollama 在线（${ollama.rootBase}），目标模型：${s.llm.model}`
        } else {
          llmDot.className = 'dot-pill dot-warn'
          llmDot.textContent = '未连接'
          llmRow.title = '本地 Ollama 尚未启动（工作台每 5 秒自动探测，启动后无需重启立即接管；期间自动兜底离线规则模式）'
        }
      } else {
        llmDot.className = 'dot-pill dot-ok'
        llmDot.textContent = '已配置'
      }
    } else {
      llmDot.className = 'dot-pill dot-info'
      llmDot.textContent = '离线规则'
    }
  }

  const asrDot = el('asr-pill')?.querySelector('.dot-pill')
  const asr = s.asr ?? {}
  const source = el('asr-source')
  const oldSource = source.value
  const dual = source.querySelector('option[value="native-dual"]')
  if (dual) dual.disabled = asr.supportsSidecar === false
  const tab = source.querySelector('option[value="system"]')
  if (tab) tab.disabled = asr.effectiveProvider === 'browser'
  if (!state.listening && source.selectedOptions[0]?.disabled) source.value = 'mic'
  if (!state.listening && (source.value !== oldSource || !state.activeSessionId)) showSourceHint()
  if (asrDot) {
    const speech = speechStatus(asr, tel?.asr)
    asrDot.className = 'dot-pill dot-' + speech.tone
    asrDot.textContent = speech.label
    if (el('asr-pill')) el('asr-pill').title = speech.detail || '语音与录音设置'
  }
  const healthDot = el('sidebar-health-dot')
  if (healthDot) {
    const engineLabel = s.llm?.effectiveEngine === 'openai'
      ? (tel?.ollama?.isLocal ? (tel.ollama.online ? '本地模型在线' : '本地模型待启') : '云端模型就绪')
      : '离线规则就绪'
    const tone = !s.mcp?.connected ? 'warn' : (tel?.ollama?.isLocal && !tel.ollama.online ? 'warn' : 'ok')
    healthDot.className = `dot-pill dot-${tone}`
    healthDot.textContent = !s.mcp?.connected ? '核心引擎未连' : engineLabel
  }
  updateAsrSummaryChip()
}

/** 更新会议室听会按钮旁的轻量音频摘要标签（真实控件统一收在设置中）。 */
function updateAsrSummaryChip() {
  const chip = el('btn-asr-summary')
  const src = el('asr-source')
  const save = el('chk-save-recording')
  if (!chip || !src) return
  const srcLabel = src.selectedOptions?.[0]?.textContent?.trim() || '麦克风'
  chip.textContent = `${srcLabel} · ${save?.checked !== false ? '自动录音' : '不保存录音'}`
}

/** 渲染顶部实时 GPU 显存监控条与一键卸载显存按钮。 */
function renderVramWidget() {
  const tel = state.telemetry
  const fill = el('vram-fill')
  const text = el('vram-text')
  const tag = el('vram-loaded-tag')
  const unloadBtn = el('btn-unload-vram')
  const widget = el('vram-widget')
  if (!fill || !text || !tel) return

  const gpu = tel.gpu ?? {}
  const mem = tel.memory ?? {}
  if (gpu.available && gpu.totalMB > 0) {
    const pct = Math.min(100, Math.max(0, Number(gpu.usagePct || 0)))
    fill.style.width = `${pct}%`
    fill.classList.toggle('high', pct >= 80)
    text.textContent = `${formatGB(gpu.usedMB)} / ${formatGB(gpu.totalMB)}`
    if (widget) widget.title = `${gpu.name} · 显存占用 ${pct}%（空闲 ${formatGB(gpu.freeMB)}）`
  } else {
    const pct = Math.min(100, Math.max(0, Number(mem.usagePct || 0)))
    fill.style.width = `${pct}%`
    fill.classList.toggle('high', pct >= 85)
    text.textContent = `${formatGB(mem.usedMB)} / ${formatGB(mem.totalMB)}`
    if (widget) widget.title = `未检测到 NVIDIA GPU，当前显示系统内存占用 ${pct}%`
  }

  el('vram-title').textContent = gpu.available && gpu.totalMB > 0 ? '显存使用' : '内存使用'
  const loaded = tel.ollama?.loadedModels ?? []
  if (loaded.length > 0) {
    const primary = loaded[0]
    if (tag) {
      tag.hidden = false
      tag.textContent = loaded.length > 1
        ? `${primary.name} +${loaded.length - 1}`
        : `${primary.name}${primary.vramMB > 0 ? ` · ${formatGB(primary.vramMB)}` : ''}`
      tag.title = loaded.map(m => `${m.name} (VRAM ${formatGB(m.vramMB)}, 总 ${formatGB(m.sizeMB)})`).join('\n')
    }
    if (unloadBtn) unloadBtn.hidden = false
  } else {
    if (tag) tag.hidden = true
    if (unloadBtn) unloadBtn.hidden = true
  }
}

/** 处理 Ollama 上线/离线状态跃迁，向用户给出清晰无打断提示。 */
function handleOllamaTransition(ollama) {
  if (!ollama || !ollama.isLocal) return
  const nowOnline = Boolean(ollama.online)
  const prev = state.lastOllamaOnline
  state.lastOllamaOnline = nowOnline
  if (prev === false && nowOnline === true) {
    const model = state.status?.llm?.model || '本地模型'
    showToast(`检测到本地 Ollama 已启动上线，工作台已自动接管 ${model} 推理，无需重启！`, 'ok', 5500)
  } else if (prev === true && nowOnline === false) {
    showToast('⚠️ 本地 Ollama 已断开，期间将自动兜底离线规则模式；重新启动 Ollama 后每 5 秒自动重连。', 'warn', 5500)
  }
}

/** 订阅后端全局系统 SSE（Ollama 5s Watchdog 状态跃迁实时推送）。 */
function connectSystemEvents() {
  if (state.systemEventSource) {
    try { state.systemEventSource.close() } catch { /* ignore */ }
  }
  const sse = new EventSource('/api/system/events')
  state.systemEventSource = sse
  sse.addEventListener('ollama_status', evt => {
    try {
      const data = JSON.parse(evt.data)
      if (!state.telemetry) state.telemetry = {}
      if (data.ollama) state.telemetry.ollama = data.ollama
      if (data.watchdog) state.telemetry.ollamaWatchdog = data.watchdog
      handleOllamaTransition(data.ollama)
      renderStatus()
      renderVramWidget()
      renderSystem()
      if (data.transition?.to === 'online') refreshTelemetry()
    } catch { /* ignore */ }
  })
}

/** 在工作台内一键拉起本地 Ollama 服务（无需切去命令行）。 */
async function startLocalOllama(triggerBtn) {
  const btn = triggerBtn
  const oldText = btn?.textContent
  try {
    if (btn) {
      btn.disabled = true
      btn.textContent = '启动中…'
    }
    const res = await api('/api/llm/start-ollama', { method: 'POST', body: '{}' })
    await refreshTelemetry()
    if (res.ok) {
      showToast(res.alreadyRunning
        ? '本地 Ollama 已在运行中，推理已就绪！'
        : '本地 Ollama 已启动并自动接入工作台！', 'ok')
    } else {
      showToast(res.message || '已触发 Ollama 启动，后台正在初始化，工作台每 5 秒自动探测上线。', 'info')
    }
  } catch (err) {
    alert(`启动本地 Ollama 失败：${err.message}`)
  } finally {
    if (btn) {
      btn.disabled = false
      if (oldText) btn.textContent = oldText
    }
  }
}

/** 拉取本机 GPU / RAM / Ollama / ASR / MCP 全本地遥测并刷新界面。 */
async function refreshTelemetry() {
  try {
    state.telemetry = await api('/api/system/telemetry')
    handleOllamaTransition(state.telemetry?.ollama)
    renderStatus()
    renderVramWidget()
    renderSystem()
  } catch {
    // 遥测瞬态异常不弹窗打断会议
  }
}

/** 一键卸载本地 Ollama 显存中驻留的模型，立即释放显卡显存。 */
async function unloadLocalModel(triggerBtn) {
  const btn = triggerBtn ?? el('btn-unload-vram')
  const oldText = btn?.textContent
  try {
    if (btn) {
      btn.disabled = true
      btn.textContent = '释放中…'
    }
    const res = await api('/api/llm/unload', { method: 'POST', body: JSON.stringify({}) })
    await refreshTelemetry()
    if ((res.unloaded ?? []).length === 0) {
      showToast('没有已加载的模型。')
    } else {
      showToast('已卸载 ' + res.unloaded.join(', '), 'ok')
    }
  } catch (err) {
    alert(`释放显存失败：${err.message}`)
  } finally {
    if (btn) {
      btn.disabled = false
      if (oldText) btn.textContent = oldText
    }
  }
}

/** 从系统状态面板切换本地 Ollama 模型（30B-A3B / 4B）。 */
async function quickSwitchLocalModel(modelName) {
  try {
    const updated = await api('/api/settings/llm', {
      method: 'POST',
      body: JSON.stringify({
        mode: 'openai',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: modelName,
        apiKey: 'ollama',
      }),
    })
    if (state.status) state.status.llm = updated
    renderStatus()
    await refreshTelemetry()
  } catch (err) {
    alert(`切换本地模型失败：${err.message}`)
  }
}

/** 只更新状态文字，轮询时保留用户的焦点和正在执行的按钮状态。 */
function renderSystem() {
  if (!el('modal-settings')?.open) return
  const { gpu, memory, asr, ollama, timestamp } = state.telemetry ?? {}
  const llm = state.status?.llm ?? {}
  if (el('dash-telemetry-time')) el('dash-telemetry-time').textContent = timestamp ? '更新于 ' + shortTime(timestamp) : '正在读取状态…'
  const engine = llm.effectiveEngine === 'openai' ? llm.model : '离线规则'
  const local = ollama?.isLocal ? (ollama.online ? ' · Ollama 在线' : ' · 本地 Ollama 未连接') : ''
  if (el('system-model')) el('system-model').textContent = engine + local
  if (el('start-ollama')) el('start-ollama').hidden = !ollama?.isLocal || ollama.online
  const speech = speechStatus(state.status?.asr, asr)
  const intentInfo = asr?.intent_router
  const intentLabel = intentInfo?.ready
    ? `意图路由 ${intentInfo.model} (CPU · 0 MB 显存${intentInfo.downloading ? ' · 下载模型中' : ''})`
    : ''
  if (el('system-speech')) el('system-speech').textContent = [speech.label, speech.detail, intentLabel].filter(Boolean).join(' · ')
  if (el('start-asr')) el('start-asr').hidden = !speech.canStart
  const mcp = state.status?.mcp
  if (el('system-resources')) {
    el('system-resources').innerHTML = [
      gpu?.available && esc(gpu.name),
      memory && `内存 ${formatGB(memory.usedMB)} / ${formatGB(memory.totalMB)}`,
      `契约服务 ${mcp?.connected ? '已连接' : '未连接'} · ${mcp?.tools?.length ?? 0} 个工具`,
    ].filter(Boolean).join('<br>')
  }
}

function meetingStage(session) {
  const status = session.proposalStatus
  if (status === 'applied') return 'delivered'
  if (status === 'needs_clarification' || session.breakingCount > 0) return 'clarify'
  if (status === 'pending_approval') return 'pending'
  return session.messageCount > 1 ? 'active' : 'ready'
}

const stages = { all: '全部会议', clarify: '待澄清', pending: '待签发', delivered: '已交付', active: '讨论中', ready: '未开始' }
const frameworkNames = { fastapi: 'FastAPI', flask: 'Flask', spring: 'Spring Boot', openapi: 'OpenAPI', postman: 'Postman' }
const demoProject = session => /(?:^|[\\/])demo-legacy-orders[\\/]?$/.test(session?.sourcePath ?? '')

function meetingTime(iso) {
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return '—'
  const date = d.toDateString() === new Date().toDateString() ? '今天'
    : d.toLocaleDateString('zh-CN', { month:'2-digit', day:'2-digit', ...(d.getFullYear() === new Date().getFullYear() ? {} : {year:'numeric'}) })
  return date + ' ' + shortTime(iso).slice(0,5)
}

function renderDashboard() {
  const sessions = state.sessions
  const selected = state.meetingFilter
  const cards = [['all','layers'],['clarify','message'],['pending','clock'],['delivered','done']]
  const kpis = el('dash-kpis')
  // 会议状态独立于硬件轮询，避免重新创建用户正在操作的控件。
  if (!kpis.childElementCount) {
    kpis.innerHTML = cards.map(([key, symbol]) => `
      <button class="kpi-card ${key}" data-filter="${key}" type="button">
        <span class="metric-symbol">${icon(symbol, 23)}</span>
        <span class="metric-content"><span>${stages[key]}</span><strong></strong></span>
      </button>`).join('')
  }
  kpis.querySelectorAll('button').forEach(btn => {
    const key = btn.dataset.filter
    btn.setAttribute('aria-pressed', String(key === selected))
    btn.querySelector('strong').textContent = key === 'all' ? sessions.length : sessions.filter(s => meetingStage(s) === key).length
  })
  const query = el('meeting-search').value.trim().toLowerCase()
  const sort = el('meeting-sort').value
  const matches = sessions.filter(s => (selected === 'all' || selected === meetingStage(s))
    && [s.title, s.framework, s.sourcePath].some(value => String(value ?? '').toLowerCase().includes(query)))
  matches.sort((a,b) => sort === 'name' ? a.title.localeCompare(b.title,'zh-CN')
    : (Date.parse(b.updatedAt) - Date.parse(a.updatedAt)) * (sort === 'oldest' ? -1 : 1))
  el('dash-session-count').textContent = matches.length
  const box = el('dash-sessions-grid')
  if (!matches.length) {
    box.innerHTML = sessions.length
      ? `<div class="empty-state">${icon('search',28)}<strong>没有找到匹配的会议</strong><button class="btn btn-secondary btn-small" id="clear-filters">清除筛选</button></div>`
      : `<div class="empty-state">${icon('folder',30)}<strong>暂无会议记录</strong><span>点击上方“新建会议”，或先体验示例。</span></div>`
    return
  }
  box.innerHTML = `<div class="meeting-row row-head" aria-hidden="true">
    <span>会议名称</span><span>状态</span><span>记录</span><span>录音</span><span>更新时间</span><span>操作</span>
  </div>` + matches.map(s => {
    const stage = meetingStage(s)
    const live = state.listening && s.id === state.activeSessionId
    const title = esc(s.title)
    const id = esc(s.id)
    const demo = demoProject(s)
    const status = live
      ? '听会中'
      : stage === 'clarify' && s.breakingCount
        ? '有风险'
        : (s.status === 'concluded' && stage !== 'delivered' ? '待 FDE 签发' : stages[stage])
    return `<article class="meeting-row">
      <button type="button" class="meeting-name" data-sid="${id}" title="${title}&#10;${esc(s.sourcePath)}">
        <span class="meeting-symbol">${icon(demo ? 'audio' : 'file',21)}</span>
        <span class="meeting-copy"><strong>${title}</strong><small>${esc(frameworkNames[s.framework] || s.framework)}${s.ontologyCount ? ' · ' + Number(s.ontologyCount) + ' 条需求记录' : ''}</small></span>
      </button>
      <span class="session-stage ${live ? 'live' : stage}">${status}</span>
      <span class="meeting-value" aria-label="${Number(s.messageCount)} 条记录">${Number(s.messageCount ?? 0)}</span>
      <span class="meeting-value" aria-label="${Number(s.recordingCount)} 份录音">${Number(s.recordingCount ?? 0)}</span>
      <time datetime="${esc(s.updatedAt)}">${meetingTime(s.updatedAt)}</time>
      <div class="row-actions">
        <button class="btn btn-ghost enter-btn" type="button" data-sid="${id}">进入会议${icon('arrow-right',16)}</button>
        <button class="icon-btn" type="button" data-sid="${id}" data-studio title="查看架构图" aria-label="查看${title}的架构图">${icon('network',17)}</button>
      </div>
    </article>`
  }).join('')
}

/** 刷新会话下拉框。 */
function renderSessionSelect() {
  const sel = el('session-select')
  sel.innerHTML = ''
  if (state.sessions.length === 0) {
    const opt = document.createElement('option')
    opt.value = ''
    opt.textContent = '暂无会议'
    sel.appendChild(opt)
    return
  }
  for (const s of state.sessions) {
    const opt = document.createElement('option')
    opt.value = s.id
    opt.textContent = s.title
    if (s.id === state.activeSessionId) opt.selected = true
    sel.appendChild(opt)
  }
}

/** 渲染左栏：原系统基线资产。 */
function renderBaseline() {
  const snap = state.snapshot
  if (!snap) return
  const { session } = snap
  const base = session.baselineContract ?? {}
  el('framework-badge').textContent = session.framework || 'unknown'
  el('baseline-meta').innerHTML = `
    <div><strong>${esc(session.title)}</strong></div>
    <div class="muted" style="margin-top:4px;word-break:break-all;">源路径：<code>${esc(session.sourcePath)}</code></div>
  `
  const ops = base.operations ?? []
  el('route-count').textContent = String(ops.length)
  el('baseline-routes').innerHTML = ops.length === 0
    ? '<p class="muted">暂无路由</p>'
    : ops.map(op => `
      <div class="route-item">
        <div class="route-line">
          <span class="method-tag m-${esc(op.method)}">${esc(op.method)}</span>
          <code>${esc(op.path)}</code>
        </div>
        <div class="muted" style="margin-top:4px;">${esc(op.id)} ${op.summary ? `· ${esc(op.summary)}` : ''}</div>
      </div>
    `).join('')

  const models = base.models ?? []
  el('model-count').textContent = String(models.length)
  el('baseline-models').innerHTML = models.length === 0
    ? '<p class="muted">暂无模型</p>'
    : models.map(m => `
      <div class="model-card">
        <strong>${esc(m.name)}</strong>
        <ul class="field-list">
          ${(m.fields ?? []).map(f => `
            <li>
              <span><code>${esc(f.name)}</code>${f.required ? ' *' : ''}</span>
              <span>${esc(f.type?.name ?? f.type?.kind ?? 'any')}${f.nullable ? ' | null' : ''}</span>
            </li>
          `).join('')}
        </ul>
      </div>
    `).join('')
}

/** 原地快速修正某位发言人的真实姓名，同步更新本地 CAM++ 声纹库并回溯修正本场历史发言。 */
async function renameSpeakerInline({ speakerKey, currentName, currentRole = 'business' }) {
  if (!state.activeSessionId) return
  const nextName = prompt(
    `修正发言人姓名（将自动锁定其声纹并同步修改本场历史发言）：\n当前槽位：${speakerKey || currentName}`,
    currentName || '',
  )
  if (nextName === null) return
  const trimmed = nextName.trim()
  if (!trimmed || trimmed === currentName) return

  const inferredRole = /(?:fde|前线)/i.test(trimmed)
    ? 'fde'
    : /(?:架构|后端|前端|研发|开发|服务端|测试|运维|工$)/i.test(trimmed)
      ? 'engineer'
      : currentRole || 'business'

  try {
    const res = await api(`/api/sessions/${state.activeSessionId}/speakers`, {
      method: 'POST',
      body: JSON.stringify({
        speakerKey: speakerKey || currentName,
        displayName: trimmed,
        previousDisplayName: currentName,
        role: inferredRole,
        retroactive: true,
      }),
    })
    if (res.snapshot) applySnapshot(res.snapshot)
    const count = Number(res.historyUpdated?.updatedMessages || 0)
    showToast(`已更新姓名：${currentName} → ${trimmed}${count > 0 ? `（已同步更新 ${count} 条发言）` : ''}`, 'ok')
  } catch (err) {
    alert(`更新发言人失败：${err.message}`)
  }
}

/** 会议室和架构图共用同一段发言展示，保留原话，折叠智能体的技术细节。 */
function messageBody(m, expanded = false) {
  const raw = esc(m.content)
  if (['business', 'engineer', 'fde'].includes(m.role)) return raw
  const content = raw
    .replace(/^(?:✅|🚨|💡|🚀|🪪|⚠️)\s*/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\x60([^\x60\n]+)\x60/g, '<code>$1</code>')
    .replace(/Koine 校验通过（breaking=0，additive=\d+），适配方案已准备就绪，请在右侧「人工审批门」确认生成目标后执行适配改造。/, '已通过检查，请在“审批”中选择生成内容。')
  const details = m.kind === 'alert' ? content.indexOf('Koine <code>bridge_check</code>')
    : m.kind === 'adaptation' ? content.indexOf('\n') : -1
  if (details <= 0) return content
  const action = m.kind === 'alert' ? '查看风险详情和建议' : '查看输出路径'
  const summary = content.slice(0, details).trim().replace('红牌预警（Koine 检测到 Breaking 破坏性漂移）', '存在兼容风险，旧版本可能无法使用')
  return `${summary}<details class="msg-description" ${expanded ? 'open' : ''}><summary>${action}</summary>${content.slice(details).trim()}</details>`
}

function updateMeetingPrompt() {
  const heading = el('meeting-prompt')
  if (!heading) return
  heading.textContent = state.listening ? '正在听会，开口说话就会实时出现在这里'
    : demoProject(state.snapshot?.session) ? '点上方「下一步」体验一场完整模拟会议' : '点上方「开始听会」，或在下方直接输入一句话试试'
}

function followLatest(enabled) {
  state.followMessages = enabled
  el('follow-latest').hidden = enabled
}

const INTENT_OPTIONS = [
  { id: 'CHITCHAT_ADMIN', label: '闲聊/排期' },
  { id: 'SPEAKER_INTRO', label: '自我介绍' },
  { id: 'BASELINE_QA', label: '查现有接口' },
  { id: 'VAGUE_REQ', label: '新需求想法' },
  { id: 'CONTRACT_MUTATION', label: '明确改动' },
  { id: 'DECISION_APPROVAL', label: '拍板确认' },
]

/** 关闭意图纠偏浮层。 */
function closeIntentPopover() {
  document.getElementById('intent-popover')?.remove()
}

/** 打开点击意图徽章后的 6 通道纠偏浮层（支持原地改标热同步与一键触发本地微调）。 */
function openIntentPopover(anchorBtn, { msgId, currentIntent }) {
  closeIntentPopover()
  if (!state.activeSessionId || !msgId) return

  const pop = document.createElement('div')
  pop.id = 'intent-popover'
  pop.className = 'intent-popover'
  pop.innerHTML = `
    <div class="intent-popover-head">
      <span>纠偏意图并沉淀微调样本</span>
      <button type="button" class="btn btn-xs btn-ghost pop-close">✕</button>
    </div>
    <div class="intent-popover-grid">
      ${INTENT_OPTIONS.map(o => `
        <button type="button" class="intent-opt-btn ${o.id === currentIntent ? 'current' : ''}" data-intent="${esc(o.id)}">${esc(o.label)}</button>
      `).join('')}
    </div>
    <div class="intent-popover-foot">
      <span id="intent-fb-count" class="muted">加载样本数…</span>
      <button type="button" id="btn-train-intent" class="btn btn-xs btn-primary">⚡ 微调分类头</button>
    </div>
  `
  document.body.appendChild(pop)

  const rect = anchorBtn.getBoundingClientRect()
  const top = Math.min(window.innerHeight - 200, rect.bottom + 6)
  const left = Math.min(window.innerWidth - 264, Math.max(12, rect.left))
  pop.style.top = `${Math.max(12, top)}px`
  pop.style.left = `${left}px`

  api('/api/intent/feedback?limit=1').then(d => {
    const cnt = el('intent-fb-count')
    if (cnt) cnt.textContent = `已攒 ${Number(d.stats?.total || 0)} 条纠偏`
  }).catch(() => {})

  pop.querySelector('.pop-close')?.addEventListener('click', closeIntentPopover)
  pop.querySelectorAll('.intent-opt-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const targetIntent = btn.dataset.intent
      closeIntentPopover()
      try {
        const res = await api(`/api/sessions/${state.activeSessionId}/messages/${msgId}/intent`, {
          method: 'POST',
          body: JSON.stringify({ intent: targetIntent, source: 'manual' }),
        })
        if (res.snapshot) applySnapshot(res.snapshot)
        const opt = INTENT_OPTIONS.find(o => o.id === targetIntent)
        const total = Number(res.stats?.total || 0)
        showToast(`🎯 已纠偏意图为「${opt?.label || targetIntent}」并热更新原型库（累计 ${total} 条微调样本）`, 'ok', 4200)
      } catch (err) {
        alert(`意图纠偏失败：${err.message}`)
      }
    })
  })

  pop.querySelector('#btn-train-intent')?.addEventListener('click', async evt => {
    const btn = evt.currentTarget
    btn.disabled = true
    btn.textContent = '训练中…'
    try {
      const res = await api('/api/intent/train', { method: 'POST', body: '{}' })
      const ev = res.report?.evaluation ?? {}
      const pct = Math.round(Number(ev.accuracy || 0) * 100)
      if (res.report?.deployed) {
        showToast(`✅ 本地意图分类头微调完成并已热上线！验证集准确率 ${pct}%，契约漏检 0 次`, 'ok', 5500)
      } else {
        showToast(`⚠️ 门禁未通过（准确率 ${pct}%，漏检 ${ev.contractFalseNegatives ?? '?'} 次），已保留原模型`, 'warn', 5500)
      }
      refreshTelemetry()
      closeIntentPopover()
    } catch (err) {
      alert(`本地微调失败：${err.message}`)
      btn.disabled = false
      btn.textContent = '⚡ 微调分类头'
    }
  })

  const onOutside = evt => {
    if (!pop.contains(evt.target) && evt.target !== anchorBtn) {
      closeIntentPopover()
      document.removeEventListener('mousedown', onOutside)
    }
  }
  setTimeout(() => document.addEventListener('mousedown', onOutside), 0)
}

/** 渲染会议记录，支持点击改名、点击意图徽章纠偏和跳转录音。 */
function renderMessages() {
  const snap = state.snapshot
  const feed = el('chat-feed')
  if (!snap) return
  const allMsgs = snap.messages ?? []
  const filterBar = el('chat-filter-bar')
  const pinnedTotal = allMsgs.filter(m => m.meta?.pinned).length
  const humanTotal = allMsgs.filter(m => ['business', 'engineer', 'fde'].includes(m.role)).length
  if (filterBar) {
    filterBar.hidden = humanTotal === 0
    const pinTag = el('pinned-count-tag')
    if (pinTag) {
      pinTag.textContent = String(pinnedTotal)
      pinTag.hidden = pinnedTotal === 0
    }
    filterBar.querySelectorAll('.filter-pill').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.filter === state.chatFilter)
    })
  }
  const msgs = state.chatFilter === 'pinned'
    ? allMsgs.filter(m => m.meta?.pinned)
    : state.chatFilter === 'important'
      ? allMsgs.filter(m =>
          m.meta?.pinned
          || ['alert', 'question', 'adaptation', 'approval_hint'].includes(m.kind)
          || ['CONTRACT_MUTATION', 'DECISION_APPROVAL'].includes(m.meta?.intent?.intent))
      : allMsgs
  if (allMsgs.length === 0) {
    followLatest(true)
    feed.innerHTML = '<div class="empty-state"><h3 id="meeting-prompt"></h3></div>'
    updateMeetingPrompt()
    return
  }
  if (msgs.length === 0) {
    feed.innerHTML = `<div class="empty-state"><p>${state.chatFilter === 'pinned' ? '还没有标星重点，点击任意发言右上角的「☆ 重点」即可收藏关键拍板。' : '当前筛选条件下暂无发言，点「全部」查看完整记录。'}</p></div>`
    return
  }
  const recordingIds = new Set(playableRecordings().map(r => r.id))
  const speakerByName = new Map((snap.speakers ?? []).map(sp => [sp.displayName, sp]))
  const previousScroll = feed.scrollTop
  const sameSession = feed.dataset.session === snap.session.id
  if (!sameSession) followLatest(true)
  const expanded = new Set([...feed.querySelectorAll('.msg-description[open]')].map(d => d.closest('.msg').dataset.msgId))
  feed.dataset.session = snap.session.id
  feed.innerHTML = msgs.map((m,index) => {
    if (index === 0 && m.role === 'system' && m.content?.startsWith('已连接原系统')) {
      const base = snap.session.baselineContract
      const summary = `已关联 ${esc(frameworkNames[snap.session.framework] || snap.session.framework)} 项目 · ${base?.operations?.length ?? 0} 个接口 · ${base?.models?.length ?? 0} 个数据模型`
      if (msgs.length === 1) return `<div class="empty-state">${icon('audio',28)}<h3 id="meeting-prompt"></h3><p>${summary}</p></div>`
      return `<p class="meeting-start muted">${summary}</p>`
    }
    if (m.kind === 'intro_enrolled' && m.meta?.displayName) {
      const method = m.meta.method === 'nomination' ? '主持人点名' : '自我介绍'
      const updated = Number(m.meta.retroactiveMessages) || 0
      return `<div class="msg msg-intro muted" data-msg-id="${esc(m.id)}">
        ${method} · 已识别 ${esc(m.meta.displayName)}${updated ? ` · 已更新此前 ${updated} 条发言` : ''}
      </div>`
    }
    const extraCls = m.kind === 'alert' ? 'msg-alert'
      : m.kind === 'question' ? 'msg-question'
        : m.kind === 'adaptation' ? 'msg-adaptation'
          : m.kind === 'qa' ? 'msg-qa'
            : m.kind === 'approval_hint' ? 'msg-approval-hint'
              : m.kind === 'annotation' ? 'msg-annotation' : ''
    const kindLabel = {
      transcript: '转写',
      intro_enrolled: '已识别',
      alert: '风险提示',
      question: '待确认',
      adaptation: '已交付',
      qa: '基线快答',
      approval_hint: '拍板待批',
      annotation: '演示标注',
    }[m.kind]
    const recId = m.meta?.recordingId
    const hasJump = Boolean(recId && recordingIds.has(recId) && m.meta?.audioOffsetMs !== undefined)
    const jumpBtn = hasJump
      ? `<button type="button" class="btn-jump-audio" data-rec-id="${esc(recId)}" data-offset-ms="${Number(m.meta.audioOffsetMs)}" title="跳转完整会议录音回听原声">▶ ${formatOffset(m.meta.audioOffsetMs)}</button>`
      : ''
    const intentObj = m.meta?.intent && typeof m.meta.intent === 'object' ? m.meta.intent : null
    const intentChip = intentObj && intentObj.intent
      ? `<button type="button" class="intent-chip intent-chip-btn intent-${esc(intentObj.intent)}" data-msg-id="${esc(m.id)}" data-intent="${esc(intentObj.intent)}" title="点击可修改这条发言的分类（让 AI 越用越准） · 置信度 ${Math.round(Number(intentObj.confidence || 0) * 100)}%${intentObj.domainGuarded ? ' · 术语保护' : ''}${intentObj.corrected ? ' · 已修正' : ''}">${esc(INTENT_OPTIONS.find(o => o.id === intentObj.intent)?.label || intentObj.label || intentObj.intent)}${intentObj.shouldSkipLlm ? ' · 已略过' : ''}${intentObj.corrected ? ' ✓' : ''}</button>`
      : ''
    const glossaryCorr = Array.isArray(m.meta?.glossaryCorrections) ? m.meta.glossaryCorrections : []
    const glossaryChip = glossaryCorr.length > 0
      ? `<span class="glossary-chip" title="原听写：${esc(m.meta.originalContent || '')}">自动纠偏 ${esc(glossaryCorr.slice(0, 2).map(c => `${c.from}→${c.to}`).join('、'))}${glossaryCorr.length > 2 ? ` 等${glossaryCorr.length}处` : ''}</span>`
      : ''
    const approvalShortcut = m.kind === 'approval_hint'
      ? '<div style="margin-top:6px;"><button type="button" class="btn btn-xs btn-primary btn-go-approval">前往「签发」查看草案与复核 →</button></div>'
      : ''
    const sugg = m.role === 'agent' && m.meta?.suggestedProposal && !m.meta.suggestedProposal.dismissed
      ? m.meta.suggestedProposal
      : null
    const suggestionCard = sugg
      ? `
        <div class="sugg-card ${sugg.adopted ? 'sugg-adopted' : ''}" data-sugg-msg-id="${esc(m.id)}">
          <div class="sugg-head">
            <strong>💡 ${esc(sugg.title || 'FDE 建议兼容方案')}${sugg.referenceSlide ? `<span class="sugg-ref-slide">📎 ${esc(sugg.referenceSlide)}</span>` : ''}</strong>
            <span class="sugg-status ${sugg.adopted ? 'ok' : ''}">${sugg.adopted ? `✅ 已采纳 ${sugg.adoptedCount ?? (sugg.proposedOps?.length || 0)} 项进草案` : '未写入草案 · 零破坏预览'}</span>
          </div>
          ${sugg.compatibilityNote ? `<p class="sugg-note">${esc(sugg.compatibilityNote)}</p>` : ''}
          <div class="sugg-ops">
            ${(sugg.proposedOps ?? []).map((op, idx) => `
              <label class="sugg-op-item">
                <input type="checkbox" class="sugg-op-chk" data-idx="${idx}" checked ${sugg.adopted ? 'disabled' : ''} />
                <span>${esc(op.description || op.op)}</span>
              </label>
            `).join('')}
          </div>
          ${(sugg.businessQuestions?.length ?? 0) > 0 ? `
            <div class="sugg-qs">
              <div class="sugg-qs-title">💬 建议顺手向业务方确认（照着念即可）：</div>
              <ul>${sugg.businessQuestions.map(q => `<li>${esc(q)}</li>`).join('')}</ul>
            </div>
          ` : ''}
          ${sugg.adopted ? '' : `
            <div class="sugg-actions">
              <button type="button" class="btn btn-xs btn-primary btn-adopt-sugg" data-msg-id="${esc(m.id)}">✅ 采纳所选方案进草案</button>
              <button type="button" class="btn btn-xs btn-ghost btn-dismiss-sugg" data-msg-id="${esc(m.id)}">忽略</button>
            </div>
          `}
        </div>
      `
      : ''
    const isHuman = ['business', 'engineer', 'fde'].includes(m.role)
    const isPinned = Boolean(m.meta?.pinned)
    const spKey = m.meta?.speakerKey || speakerByName.get(m.speaker)?.speakerKey || m.speaker
    const speakerHtml = isHuman
      ? `<button type="button" class="msg-speaker-btn" data-speaker-key="${esc(spKey)}" data-speaker-name="${esc(m.speaker)}" data-speaker-role="${esc(m.role)}" title="修改发言人姓名">${esc(m.speaker)}</button>${intentChip}${glossaryChip}`
      : `<span class="msg-speaker">${esc(m.speaker)}</span>`
    const inlineTools = isHuman
      ? `<button type="button" class="msg-inline-act btn-pin-msg ${isPinned ? 'pinned' : ''}" data-msg-id="${esc(m.id)}" title="${isPinned ? '取消重点标星' : '标为会议重点，自动沉淀到右侧需求与复盘'}">${isPinned ? '⭐ 重点' : '☆ 重点'}</button><button type="button" class="msg-inline-act btn-quickfix-msg" data-msg-id="${esc(m.id)}" title="有听错的专业词？点这里 2 秒纠词并修正本场记录">✎ 纠词</button>`
      : ''
    const annImgHtml = m.meta?.imageUrl
      ? `<a class="ann-thumb-link" href="${esc(m.meta.imageUrl)}" target="_blank" rel="noopener" title="点击新窗口查看高清演示标注截图"><img class="ann-thumb" src="${esc(m.meta.imageUrl)}" alt="演示标注截图" /></a>`
      : ''
    return `
      <div class="msg msg-${esc(m.role)} ${extraCls} ${isPinned ? 'msg-pinned' : ''}" data-msg-id="${esc(m.id)}">
        <div class="msg-head">
          <span>${speakerHtml}</span>
          <span>${inlineTools}${kindLabel ? ' · ' + esc(kindLabel) + ' · ' : ' '}${shortTime(m.createdAt)}${jumpBtn}</span>
        </div>
        <div class="msg-body">${messageBody(m, expanded.has(m.id))}${annImgHtml}</div>
        ${suggestionCard}
        ${approvalShortcut}
      </div>
    `
  }).join('')
  updateMeetingPrompt()
  feed.querySelectorAll('.btn-go-approval').forEach(btn => {
    btn.addEventListener('click', () => switchTab('approval'))
  })
  feed.querySelectorAll('.btn-adopt-sugg').forEach(btn => {
    btn.addEventListener('click', async () => {
      const sid = state.activeSessionId
      const msgId = btn.dataset.msgId
      const card = btn.closest('.sugg-card')
      if (!sid || !msgId || !card) return
      const selectedIndices = [...card.querySelectorAll('.sugg-op-chk:checked')].map(c => Number(c.dataset.idx))
      if (selectedIndices.length === 0) return alert('请至少勾选一条建议改动后再采纳。')
      btn.disabled = true
      btn.textContent = '采纳校验中…'
      try {
        const res = await api(`/api/sessions/${sid}/messages/${encodeURIComponent(msgId)}/adopt-suggestion`, {
          method: 'POST',
          body: JSON.stringify({ selectedIndices }),
        })
        if (res.snapshot) applySnapshot(res.snapshot)
        showToast(`✅ 已采纳 ${res.adoptedCount} 项建议改动并完成 Koine 兼容校验！`, 'ok', 4200)
      } catch (err) {
        alert(`采纳建议方案失败：${err.message}`)
        btn.disabled = false
        btn.textContent = '✅ 采纳所选方案进草案'
      }
    })
  })
  feed.querySelectorAll('.btn-dismiss-sugg').forEach(btn => {
    btn.addEventListener('click', async () => {
      const sid = state.activeSessionId
      const msgId = btn.dataset.msgId
      if (!sid || !msgId) return
      try {
        const res = await api(`/api/sessions/${sid}/messages/${encodeURIComponent(msgId)}/adopt-suggestion`, {
          method: 'POST',
          body: JSON.stringify({ dismiss: true }),
        })
        if (res.snapshot) applySnapshot(res.snapshot)
      } catch (err) {
        alert(`忽略建议失败：${err.message}`)
      }
    })
  })
  feed.querySelectorAll('.intent-chip-btn').forEach(btn => {
    btn.addEventListener('click', evt => {
      evt.stopPropagation()
      openIntentPopover(btn, { msgId: btn.dataset.msgId, currentIntent: btn.dataset.intent })
    })
  })
  feed.querySelectorAll('.msg-speaker-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      renameSpeakerInline({
        speakerKey: btn.dataset.speakerKey,
        currentName: btn.dataset.speakerName,
        currentRole: btn.dataset.speakerRole,
      })
    })
  })
  feed.querySelectorAll('.btn-jump-audio').forEach(btn => {
    btn.addEventListener('click', () => {
      jumpToRecording(btn.dataset.recId, Number(btn.dataset.offsetMs || 0))
    })
  })
  feed.querySelectorAll('.btn-pin-msg').forEach(btn => {
    btn.addEventListener('click', async evt => {
      evt.stopPropagation()
      const sid = state.activeSessionId
      const msgId = btn.dataset.msgId
      if (!sid || !msgId) return
      try {
        const res = await api(`/api/sessions/${sid}/messages/${encodeURIComponent(msgId)}/pin`, {
          method: 'POST',
          body: '{}',
        })
        if (res.snapshot) applySnapshot(res.snapshot)
        showToast(res.pinned ? '⭐ 已标为会议重点，并同步记入右侧「需求」与会后复盘' : '已取消重点标星', 'ok', 3000)
      } catch (err) {
        alert(`标星操作失败：${err.message}`)
      }
    })
  })
  feed.querySelectorAll('.btn-quickfix-msg').forEach(btn => {
    btn.addEventListener('click', evt => {
      evt.stopPropagation()
      const msg = (state.snapshot?.messages ?? []).find(x => x.id === btn.dataset.msgId)
      openQuickFixModal(msg)
    })
  })
  feed.scrollTop = state.followMessages ? feed.scrollHeight : previousScroll
}

/** 打开会中 2 秒快捷纠词弹窗，并展示当前发言上下文便于选取听错词。 */
function openQuickFixModal(msg) {
  const dlg = el('modal-quick-fix')
  if (!dlg) return
  const ctx = el('quick-fix-context')
  if (ctx) {
    ctx.textContent = msg ? `参考原话（${msg.speaker}）：${msg.content}` : ''
    ctx.hidden = !msg
  }
  const sel = window.getSelection?.()?.toString().trim() || ''
  el('quick-fix-wrong').value = sel.length >= 2 && sel.length <= 20 ? sel : ''
  el('quick-fix-std').value = ''
  el('quick-fix-def').value = ''
  el('quick-fix-retro').checked = true
  dlg.showModal()
  setTimeout(() => (el('quick-fix-wrong').value ? el('quick-fix-std') : el('quick-fix-wrong')).focus(), 40)
}

/** 执行会前起飞巡检：更新巡检灯并在需要时打开「设置 → 系统与巡检」Tab。 */
async function runPreflightCheck({ openModal = false } = {}) {
  const sid = state.activeSessionId || ''
  const dot = el('preflight-dot')
  const dlg = el('modal-settings')
  if (openModal && dlg) {
    switchSettingsTab('system')
    if (el('preflight-summary')) el('preflight-summary').textContent = '正在检查本机模型、内存水位、语音设备与术语准备情况…'
    if (el('preflight-list')) el('preflight-list').innerHTML = ''
    if (!dlg.open) dlg.showModal()
    renderSystem()
  }
  try {
    const query = sid ? `?sessionId=${encodeURIComponent(sid)}` : ''
    const data = await api(`/api/preflight${query}`)
    if (dot) {
      dot.className = `preflight-dot ${data.overall === 'ready' ? 'ok' : (data.overall === 'blocked' ? 'blocked' : 'warn')}`
    }
    if (!el('preflight-list')) return data
    if (el('preflight-summary')) el('preflight-summary').textContent = data.summary || '巡检完成'
    const list = el('preflight-list')
    list.innerHTML = (data.checks ?? []).map(c => `
      <div class="pf-row pf-${esc(c.status)}">
        <div class="pf-main">
          <span class="pf-lamp"></span>
          <div>
            <strong>${esc(c.title)}</strong>
            <p>${esc(c.detail)}</p>
          </div>
        </div>
        ${c.action ? `<button type="button" class="btn btn-xs btn-secondary pf-action" data-action="${esc(c.action.id)}">${esc(c.action.label)}</button>` : '<span class="muted" style="font-size:12px;">已就绪</span>'}
      </div>
    `).join('')
    list.querySelectorAll('.pf-action').forEach(btn => {
      btn.addEventListener('click', async () => {
        const act = btn.dataset.action
        btn.disabled = true
        try {
          if (act === 'start_ollama') {
            btn.textContent = '启动中…'
            await api('/api/llm/start-ollama', { method: 'POST', body: '{}' })
            showToast('✅ 已发送 Ollama 启动指令', 'ok', 3000)
            await runPreflightCheck({ openModal: true })
          } else if (act === 'switch_4b') {
            btn.textContent = '切换中…'
            await api('/api/settings/llm', {
              method: 'POST',
              body: JSON.stringify({ mode: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3-4b-local', apiKey: 'ollama' }),
            })
            showToast('✅ 已切换为本机 4B 快速版', 'ok', 3000)
            refreshTelemetry()
            await runPreflightCheck({ openModal: true })
          } else if (act === 'start_asr') {
            btn.textContent = '启动中…'
            await api('/api/asr/start-local', { method: 'POST', body: '{}' })
            await runPreflightCheck({ openModal: true })
          } else if (act === 'open_glossary') {
            dlg?.close()
            renderGlossaryList()
            el('modal-glossary')?.showModal()
          } else if (act === 'import_pack') {
            dlg?.close()
            el('pack-upload')?.click()
          } else if (act === 'open_settings') {
            openSettingsModal('model')
          }
        } catch (err) {
          alert(`快捷处理失败：${err.message}`)
          btn.disabled = false
        }
      })
    })
    return data
  } catch (err) {
    if (openModal && el('preflight-summary')) {
      el('preflight-summary').textContent = `巡检失败：${err.message}`
    }
    return null
  }
}

/** 将中栏讨论流平滑滚动定位到指定消息并高亮提示（如当前处于筛选态找不到则自动切回全部）。 */
function focusChatMessage(msgId) {
  if (!msgId) return
  showAnalysis(false)
  let target = el('chat-feed')?.querySelector(`[data-msg-id="${CSS.escape(msgId)}"]`)
  if (!target && state.chatFilter !== 'all') {
    state.chatFilter = 'all'
    el('chat-filter-bar')?.querySelectorAll('.filter-pill').forEach(p => {
      p.classList.toggle('active', p.dataset.filter === 'all')
    })
    renderMessages()
    target = el('chat-feed')?.querySelector(`[data-msg-id="${CSS.escape(msgId)}"]`)
  }
  if (!target) return
  target.scrollIntoView({ behavior: 'smooth', block: 'center' })
  target.classList.remove('msg-highlight')
  void target.offsetWidth
  target.classList.add('msg-highlight')
  setTimeout(() => target.classList.remove('msg-highlight'), 2400)
}

/** 渲染右栏 Tab 1：业务本体与决策溯源（支持点击原声时间轴回听）。 */
function renderOntologyTab() {
  const items = [...(state.snapshot?.ontologyItems ?? [])].reverse()
  const current = items.filter(i => i.status !== 'superseded' && i.status !== 'resolved')
  const history = items.filter(i => i.status === 'superseded' || i.status === 'resolved')
  const questions = current.filter(i => i.category === 'question')
  const requests = current.filter(i => i.category !== 'question')
  const messages = new Map((state.snapshot?.messages ?? []).map(m => [m.id, m]))
  const recordings = new Set(playableRecordings().map(r => r.id))
  const labels = { entity: '数据', operation: '接口', rule: '规则', question: '待确认' }
  const renderItem = item => {
    const meta = messages.get(item.provenanceMessageId)?.meta
    const canPlay = recordings.has(meta?.recordingId) && Number.isFinite(meta?.audioOffsetMs)
    const title = item.category === 'question' ? item.title.replace(/^待澄清[：:]\s*/, '') : item.title
    return `<article class="review-item">
      <div class="review-line"><span class="review-tag ${item.category === 'question' ? 'pending' : ''}">${esc(labels[item.category] || '需求')}</span>
        <strong>${esc(title)}</strong></div>
      ${item.detail && item.detail !== title ? `<p>${esc(item.detail)}</p>` : ''}
      ${item.provenanceQuote ? `<details data-review-key="quote-${esc(item.id)}" class="review-source">
        <summary>${esc(item.provenanceSpeaker || '参会人')}的原话</summary>
        <blockquote>${esc(item.provenanceQuote)}</blockquote>
      </details>` : ''}
      ${canPlay ? `<button type="button" class="btn-jump-audio" data-rec-id="${esc(meta.recordingId)}" data-offset-ms="${meta.audioOffsetMs}">回听 ${formatOffset(meta.audioOffsetMs)}</button>` : ''}
    </article>`
  }

  const changes = state.snapshot?.activeProposal?.changeOps?.length
  let intro
  if (questions.length) intro = reviewIntro(`还有 ${questions.length} 项待确认`, '请在会议中口头确认以下问题。')
  else if (requests.length) intro = reviewIntro(`已整理 ${requests.length} 项需求`, '', 'drift')
  else if (changes) intro = reviewIntro(`已提出 ${changes} 项改动`, '', 'drift')
  else intro = reviewIntro('等待识别需求', '识别到需求后，这里会列出要点和发言原文。')
  const container = el('tab-ontology')
  renderReview(container, `${intro}${questions.map(renderItem).join('')}${requests.map(renderItem).join('')}
    ${history.length ? `<details class="review-more" data-review-key="history">
      <summary>历史记录 · ${history.length}</summary>${history.map(renderItem).join('')}
    </details>` : ''}`)
  container.querySelectorAll('.btn-jump-audio').forEach(btn => {
    btn.addEventListener('click', () => jumpToRecording(btn.dataset.recId, Number(btn.dataset.offsetMs)))
  })
}

function reviewIntro(title, note = '', next = '', tone = '') {
  const actions = { ontology: '查看需求', drift: '查看风险', approval: '去签发台', plan: '查看交付', review: '查看复盘' }
  return `<div class="review-intro ${tone}">
    <div class="review-line"><h3>${esc(title)}</h3>
      ${next ? `<button type="button" class="btn btn-secondary btn-small" data-review-next="${next}">${actions[next]}</button>` : ''}</div>
    ${note ? `<p>${esc(note)}</p>` : ''}
  </div>`
}

function bindReviewNext(container) {
  const button = container.querySelector?.('[data-review-next]')
  button?.addEventListener('click', () => switchTab(button.dataset.reviewNext))
}

// 新发言到来时，保留同一场会议中已展开的原话和技术细节。
function renderReview(container, html) {
  const opened = container.dataset.meeting === state.activeSessionId
    ? new Set([...container.querySelectorAll('details[open]')].map(d => d.dataset.reviewKey))
    : new Set()
  container.dataset.meeting = state.activeSessionId
  container.innerHTML = `<div class="review">${html}</div>`
  if (opened.size) {
    for (const section of container.querySelectorAll('details')) {
      if (opened.has(section.dataset.reviewKey)) section.open = true
    }
  }
  bindReviewNext(container)
}

function reviewRisk(prop) {
  const { counts, removed, tripped } = prop?.drift ?? {}
  const total = (counts?.breaking ?? 0) + (removed?.routes ?? 0) + (removed?.models ?? 0)
  return { counts, total, breaking: tripped === true || total > 0 }
}

/** 风险先展示对旧版本的影响，保留原始检查结果用于核对。 */
function renderDriftTab() {
  const prop = state.snapshot?.activeProposal
  const container = el('tab-drift')
  const ops = prop?.changeOps ?? []
  const { counts, total, breaking } = reviewRisk(prop)
  const validation = prop?.validation ?? {}
  const details = prop?.drift?.details ?? []
  const applied = prop?.status === 'applied'
  let intro
  if (validation.ok === false) {
    intro = reviewIntro('检查未通过', '请在会议中确认下列问题的修改方案。', 'ontology', 'risk')
  } else if (breaking) {
    intro = reviewIntro(total ? `有 ${total} 处兼容风险` : '存在兼容风险',
      applied ? '已批准生成。上线前请验证旧版本能否继续使用。' : '旧版本可能无法正常使用。请在会议中确认兼容方案。',
      applied ? 'plan' : 'ontology', 'risk')
  } else if (validation.hasOpenQuestions || prop?.status === 'needs_clarification') {
    intro = reviewIntro('还有需求待确认', '补充需求后再检查兼容性。', 'ontology')
  } else if (!ops.length) {
    intro = reviewIntro('还没有改动', '识别到具体改动后，会自动检查对旧版本的影响。')
  } else if (validation.ok === true && counts) {
    intro = reviewIntro('未发现兼容风险', '结构检查通过。', applied ? 'plan' : 'approval', 'ok')
  } else {
    intro = reviewIntro('等待检查结果', '检查通过后即可审批。')
  }
  const operation = op => {
    switch (op.op) {
      case 'add_field': return `新增字段 ${op.model}.${op.field?.name}`
      case 'modify_field': return `修改字段 ${op.model}.${op.fieldName}`
      case 'remove_field': return `删除字段 ${op.model}.${op.fieldName}`
      case 'add_model': return `新增模型 ${op.name}`
      case 'add_operation': return `新增接口 ${op.method} ${op.path}`
      case 'add_param': return `为${op.operationId === '*' ? '所有接口' : ' ' + (op.operationId || op.path)} 添加参数 ${op.param?.name}`
      case 'set_security': return `调整身份验证 ${op.scheme?.name || ''}`
      default: return op.op || '其他改动'
    }
  }
  renderReview(container, `${intro}
    ${validation.errors?.length ? `<ul class="review-errors">${validation.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
    ${counts && ops.length ? `<dl class="review-metrics">
      <div><dt>兼容风险</dt><dd class="${breaking ? 'risk' : ''}">${total || (breaking ? '有' : 0)}</dd></div>
      <div><dt>兼容新增</dt><dd>${counts.additive ?? 0}</dd></div>
      <div><dt>文档调整</dt><dd>${counts.cosmetic ?? 0}</dd></div>
    </dl>` : ''}
    ${ops.length ? `<h4>改动清单</h4>
      <ul class="review-changes">${ops.map(op => `<li>${esc(operation(op))}</li>`).join('')}</ul>` : ''}
    ${details.length ? `<details class="review-more" data-review-key="diff">
      <summary>检查明细</summary><pre>${esc(details.join('\n'))}</pre></details>` : ''}
    ${ops.length ? `<details class="review-more" data-review-key="ops">
      <summary>原始变更指令</summary><pre>${esc(JSON.stringify(ops, null, 2))}</pre></details>` : ''}`)
}

function reviewTargetName(target) {
  return target.label?.replace(/\s*[（(].+[）)]$/, '') || target.id
}

/** 结束当前会议并自动跑完复盘遗漏审计，解锁 FDE 会后签发台。 */
async function concludeActiveMeeting({ switchToSignoff = true, triggerBtn = null } = {}) {
  const sid = state.activeSessionId
  if (!sid) return
  if (state.listening) {
    try { stopListening() } catch { /* ignore */ }
  }
  const btn = triggerBtn || el('btn-conclude-meeting')
  const oldText = btn?.textContent
  if (btn) {
    btn.disabled = true
    btn.textContent = '整理复盘与遗漏审计中…'
  }
  try {
    const res = await api(`/api/sessions/${sid}/conclude`, {
      method: 'POST',
      body: JSON.stringify({ autoReview: true, autoUnloadVram: false }),
    })
    if (res.snapshot) applySnapshot(res.snapshot)
    if (switchToSignoff) switchTab('approval', true)
    const missed = res.review?.missedRequirements?.length ?? 0
    showToast(
      missed > 0
        ? `🏁 会议已结束！遗漏审计发现 ${missed} 条口头约束，请在右侧「签发」台核对后再拍板生成代码。`
        : '🏁 会议已结束并完成复盘审计！请在右侧「签发」台由 FDE 确认后再拍板生成代码。',
      'ok',
      5000,
    )
  } catch (err) {
    alert(`结束会议失败：${err.message}`)
  } finally {
    if (btn) {
      btn.disabled = false
      if (oldText) btn.textContent = oldText
    }
  }
}

/** 从签发台切换回「会议进行中」，继续听会或补充草案。 */
async function reopenActiveMeeting(triggerBtn = null) {
  const sid = state.activeSessionId
  if (!sid) return
  const btn = triggerBtn || el('btn-reopen-meeting')
  if (btn) btn.disabled = true
  try {
    const res = await api(`/api/sessions/${sid}/reopen`, { method: 'POST', body: '{}' })
    if (res.snapshot) applySnapshot(res.snapshot)
    showToast('↩ 已切回会中模式，可继续听会或补充讨论草案。', 'info', 3200)
  } catch (err) {
    alert(`切回会中失败：${err.message}`)
  } finally {
    if (btn) btn.disabled = false
  }
}

/** 将 Koine 字段类型（字符串或 AST 对象）格式化为简洁可读文本。 */
function formatFieldTypeLabel(type) {
  if (!type) return 'string'
  if (typeof type === 'string') return type
  if (typeof type === 'object') {
    if (type.kind === 'primitive' && type.name) return type.name
    if (type.kind === 'array') return `array<${formatFieldTypeLabel(type.item || type.items)}>`
    if (type.kind === 'ref' && (type.target || type.name)) return type.target || type.name
    if (type.name) return String(type.name)
    if (type.type) return formatFieldTypeLabel(type.type)
  }
  return 'string'
}

/** 格式化单条契约改动为人类可读中文说明（供 FDE 会后签发台核对）。 */
function describeOpForSignoff(op) {
  switch (op.op) {
    case 'add_field':
      return `新增字段 ${op.model}.${op.field?.name} (${formatFieldTypeLabel(op.field?.type)}${op.field?.required ? '，必填' : '，可选'})`
    case 'modify_field':
      return `修改字段 ${op.model}.${op.fieldName}`
    case 'remove_field':
      return `删除字段 ${op.model}.${op.fieldName}`
    case 'add_model':
      return `新增模型 ${op.name}`
    case 'add_operation':
      return `新增接口 ${String(op.method || 'POST').toUpperCase()} ${op.path}`
    case 'add_param':
      return `为 ${op.operationId === '*' ? '全部接口' : (op.operationId || op.path)} 新增参数 ${op.param?.name}`
    case 'set_security':
      return `调整鉴权方案 ${op.scheme?.name || ''}`
    default:
      return op.op || '其他改动'
  }
}

/**
 * 渲染右侧「签发」Tab（两段式交付核心）：
 * - 会中阶段（session.status !== 'concluded'）：默认锁定代码生成防误触，引导会中只锁草案与兼容绿灯，散会后进入签发台；同时折叠保留沙箱/售前演示开关。
 * - 会后签发台（session.status === 'concluded'）：一屏汇集本次待落盘改动、⭐ 会中标星重点与 🔍 复盘遗漏审计，由 FDE 确认核对后再统一拍板生成代码。
 */
function renderApprovalTab() {
  const prop = state.snapshot?.activeProposal
  const session = state.snapshot?.session
  const container = el('tab-approval')
  const sessionId = state.activeSessionId
  const phase = session?.status === 'concluded' ? 'concluded' : 'active'
  const rev = state.snapshot?.latestReview
  const pinnedMsgs = (state.snapshot?.messages ?? []).filter(m => m.meta?.pinned)
  const missedReqs = rev?.missedRequirements ?? []
  const deckAudit = state.snapshot?.deckAudit
  const approvalEvidence = state.snapshot?.approvalEvidence ?? []
  const playableRecSet = new Set(playableRecordings().map(r => r.id))
  const sandboxUnlocked = Boolean(state.sandboxUnlockBySession?.[sessionId])
  const scope = `${sessionId}/${prop?.id ?? ''}/${phase}/${sandboxUnlocked ? 'sb' : 'std'}`
  const version = `${scope}/${prop?.updatedAt}/${prop?.status}/${rev?.id ?? ''}/${pinnedMsgs.length}/${missedReqs.length}/${deckAudit?.annotationsCount ?? 0}/${deckAudit?.unaddressedSlides?.length ?? 0}/${approvalEvidence.length}`
  if (container.dataset.version === version) return
  container.dataset.version = version

  if (!prop) {
    container.dataset.scope = ''
    renderReview(container, reviewIntro('暂无待签发草案', '会中采纳或识别到的兼容改动通过检查后，会在散会后进入这里由 FDE 复核签发。', 'ontology'))
    return
  }

  const { breaking } = reviewRisk(prop)
  const closed = prop.status === 'applied' || prop.status === 'rejected'
  const hasChanges = prop.changeOps?.length > 0
  const nonBlockingQuestionsOnly = prop.validation?.hasOpenQuestions === true && hasChanges && prop.validation?.ok === true && !breaking
  const needsClarification = !nonBlockingQuestionsOnly && (prop.validation?.hasOpenQuestions || (prop.status !== 'pending_approval' && !breaking))
  const canReview = !closed && (hasChanges || prop.status === 'needs_clarification')
  const technicallyReady = canReview && hasChanges && prop.validation?.ok === true && !needsClarification
  const isPostMeeting = phase === 'concluded'
  const canGenerateNow = technicallyReady && (isPostMeeting || sandboxUnlocked)

  const targets = state.status?.targets ?? []
  const defaults = new Set(['typescript-client', 'go-client', 'python-server', 'python-contract-tests'])
  const primary = targets.filter(t => defaults.has(t.id))
  const extra = targets.filter(t => !defaults.has(t.id))
  const choice = t => `<label class="review-choice" title="${esc(t.label)}">
    <input type="checkbox" name="gen-target" value="${esc(t.id)}" ${defaults.has(t.id) ? 'checked' : ''}>
    <span>${esc(reviewTargetName(t))}</span></label>`

  let intro
  if (prop.status === 'applied') intro = reviewIntro('已完成签发并生成代码', prop.approvedBy ? `签发人 · ${prop.approvedBy}` : '', 'plan', 'ok')
  else if (prop.status === 'rejected') intro = reviewIntro('已驳回草案', '请在会议中讨论新的兼容方案。', 'ontology')
  else if (!canReview) intro = reviewIntro('暂无待签发草案', '会中确认的改动通过兼容检查后，会在散会后进入这里等待 FDE 签发。', 'ontology')
  else if (prop.validation?.ok !== true) intro = reviewIntro('契约检查尚未通过', '请先处理检查报错后再进入签发。', 'drift', 'risk')
  else if (needsClarification) intro = reviewIntro('还有需求待确认',
    breaking ? '当前草案存在兼容风险，请先在会中确认兼容方案。' : '请在会议中补齐待确认的业务口径。',
    'ontology', breaking ? 'risk' : '')
  else if (breaking) intro = reviewIntro('旧版本可能无法使用', '建议先收敛为零破坏方案。仅确认可承担风险时才可强制放行。', 'drift', 'risk')
  else if (isPostMeeting) intro = reviewIntro(`FDE 会后签发台 · ${prop.changeOps.length} 项改动待拍板`, '会议已结束，请安静核对下方改动、标星原话与遗漏审计，确认无误后再拍板生成代码。', 'drift', 'ok')
  else intro = reviewIntro(`草案已就绪 · ${prop.changeOps.length} 项兼容改动`, '当前仍在会议中，只锁契约草案不动真实代码；散会后由 FDE 复核再拍板出代码。', 'drift')

  // 1) 会中防误触护栏卡片
  const inMeetingGuardHtml = !closed && !isPostMeeting
    ? `
      <div class="signoff-guard">
        <div class="signoff-guard-head">
          <strong>🔒 会议进行中 · 暂不改代码</strong>
          <span class="signoff-phase-pill">会中仅锁草案</span>
        </div>
        <p>真实生产项目中，会中需求随时可能被后半程推翻。请先在会中专注追问边界、标星重点 ⭐、采纳兼容草案并确认红绿灯；散会后再由 FDE 统一核对拍板出代码。</p>
        <div class="signoff-guard-actions">
          <button type="button" id="btn-guard-conclude" class="btn btn-small btn-primary">🏁 结束会议，进入 FDE 签发台</button>
        </div>
        ${technicallyReady ? `
          <details class="review-extra sandbox-override-box" ${sandboxUnlocked ? 'open' : ''}>
            <summary>售前 / 沙箱演示：允许会中直接生成</summary>
            <label class="sandbox-override-label">
              <input id="chk-sandbox-allow" type="checkbox" ${sandboxUnlocked ? 'checked' : ''} />
              <span>我确认当前仅为沙箱/原型演示，不涉及客户真实生产代码，临时允许会中直接生成。</span>
            </label>
          </details>
        ` : ''}
      </div>
    `
    : ''

  // 2) 会后 FDE 签发台同屏复核清单（每条改动深度关联会议原话/原声/PPT页 + 标星原话 + 遗漏审计 + 演示范围核对）
  const renderOpEvidenceCard = (op, idx) => {
    const ev = approvalEvidence[idx] || {
      opLabel: describeOpForSignoff(op),
      relatedMessages: [],
      relatedSlides: [],
      relatedAnnotations: [],
    }
    const msgs = ev.relatedMessages ?? []
    const slides = ev.relatedSlides ?? []
    const anns = ev.relatedAnnotations ?? []
    const primaryPreview = ev.primaryQuote
      ? `${ev.primarySpeaker || '参会人'}：“${ev.primaryQuote.length > 56 ? `${ev.primaryQuote.slice(0, 56)}…` : ev.primaryQuote}”`
      : ''
    const hasDetails = msgs.length > 0 || slides.length > 0 || anns.length > 0
    return `
      <div class="signoff-op-card">
        <div class="signoff-op-top">
          <strong class="signoff-op-title">${esc(ev.opLabel || describeOpForSignoff(op))}</strong>
          <div class="signoff-op-badges">
            ${ev.hasPinned ? '<span class="ev-pill ev-pin" title="关联了会中 ⭐ 标星重点">⭐</span>' : ''}
            ${slides.map(s => `<span class="ev-pill ev-slide" title="${esc(s.title)}">📎 P${s.number}</span>`).join('')}
            ${msgs.length > 0 ? `<span class="ev-pill">💬 ${msgs.length}</span>` : ''}
            ${ev.primaryMessageId ? `<button type="button" class="btn-jump-audio btn-ev-focus" data-msg-id="${esc(ev.primaryMessageId)}" title="滚动定位并高亮对应的会议发言">定位原话</button>` : ''}
          </div>
        </div>
        ${primaryPreview ? `<div class="signoff-op-quote">${esc(primaryPreview)}</div>` : ''}
        ${hasDetails ? `
          <details class="signoff-op-evidence" data-review-key="ev-${idx}">
            <summary>展开关联会议内容（${msgs.length} 条发言${slides.length ? ` · ${slides.length} 页演示` : ''}${anns.length ? ` · ${anns.length} 条标注` : ''}）</summary>
            <div class="signoff-ev-body">
              ${msgs.map(m => {
                const canAudio = Boolean(m.recordingId && playableRecSet.has(m.recordingId) && Number.isFinite(Number(m.audioOffsetMs)))
                return `
                  <div class="signoff-ev-msg ${m.pinned ? 'pinned' : ''}">
                    <div class="signoff-ev-msg-head">
                      <span><strong>${esc(m.speaker)}</strong> <span class="ev-reason">${esc(m.matchReason || '相关讨论')}</span></span>
                      <span class="signoff-ev-msg-acts">
                        <span class="muted">${shortTime(m.createdAt)}</span>
                        <button type="button" class="btn-jump-audio btn-ev-focus" data-msg-id="${esc(m.messageId)}">定位</button>
                        ${canAudio ? `<button type="button" class="btn-jump-audio btn-ev-audio" data-rec-id="${esc(m.recordingId)}" data-offset-ms="${Number(m.audioOffsetMs)}">▶ ${formatOffset(m.audioOffsetMs)}</button>` : ''}
                      </span>
                    </div>
                    <div class="signoff-ev-msg-text">${esc(m.content)}</div>
                  </div>
                `
              }).join('')}
              ${slides.map(s => `
                <div class="signoff-ev-slide">
                  <strong>📎 PPT 第 ${s.number} 页 · ${esc(s.title)}</strong>
                  ${s.notes ? `<div class="muted">备注：${esc(s.notes)}</div>` : ''}
                  ${s.systems?.length ? `<div style="margin-top:3px;">${s.systems.map(sys => `<span class="deck-sys-pill">${esc(sys)}</span>`).join(' ')}</div>` : ''}
                </div>
              `).join('')}
              ${anns.map(a => `
                <div class="signoff-ev-ann">
                  <div><strong>现场标注（P${a.slideNumber}）</strong>：${esc(a.note || a.aiSummary || a.tag)}</div>
                  ${a.imageUrl ? `<a class="ann-thumb-link" href="${esc(a.imageUrl)}" target="_blank" rel="noopener"><img class="ann-thumb" src="${esc(a.imageUrl)}" alt="关联现场标注截图" /></a>` : ''}
                </div>
              `).join('')}
            </div>
          </details>
        ` : ''}
      </div>
    `
  }

  const postMeetingChecklistHtml = !closed && isPostMeeting && hasChanges
    ? `
      <div class="signoff-summary-box">
        <div class="signoff-summary-head">
          <span>📝 待落盘契约改动与会议依据（${prop.changeOps.length} 项）</span>
          <div style="display:flex;align-items:center;gap:6px;">
            <button type="button" id="btn-toggle-all-evidence" class="btn btn-xs btn-ghost">展开全部依据</button>
            <span class="signoff-phase-pill concluded">已散会 · 复核中</span>
          </div>
        </div>
        <div class="signoff-op-list">
          ${prop.changeOps.map((op, idx) => renderOpEvidenceCard(op, idx)).join('')}
        </div>
      </div>
      ${pinnedMsgs.length > 0 ? `
        <div class="signoff-summary-box">
          <div class="signoff-summary-head"><span>⭐ 会中标星重点口径（${pinnedMsgs.length} 条）</span></div>
          <ul class="signoff-mini-list">
            ${pinnedMsgs.slice(-5).map(m => {
              const canAudio = Boolean(m.meta?.recordingId && playableRecSet.has(m.meta.recordingId) && Number.isFinite(Number(m.meta.audioOffsetMs)))
              return `<li class="signoff-pin-li">
                <span><strong>${esc(m.speaker)}</strong>：${esc(m.content)}</span>
                <span class="signoff-pin-acts">
                  <button type="button" class="btn-jump-audio btn-ev-focus" data-msg-id="${esc(m.id)}">定位</button>
                  ${canAudio ? `<button type="button" class="btn-jump-audio btn-ev-audio" data-rec-id="${esc(m.meta.recordingId)}" data-offset-ms="${Number(m.meta.audioOffsetMs)}">▶ ${formatOffset(m.meta.audioOffsetMs)}</button>` : ''}
                </span>
              </li>`
            }).join('')}
          </ul>
        </div>
      ` : ''}
      <div class="signoff-summary-box ${missedReqs.length > 0 ? 'warn' : 'ok'}">
        <div class="signoff-summary-head">
          <span>${missedReqs.length > 0 ? `🔍 复盘遗漏审计提醒（${missedReqs.length} 条）` : '✅ 复盘遗漏审计已通过'}</span>
          <button type="button" class="btn btn-xs btn-ghost" data-review-next="review">查看完整复盘</button>
        </div>
        ${missedReqs.length === 0
          ? '<p style="margin:0;font-size:12px;color:#166534;">未发现漏记的口头约束（超时、脱敏、兼容或对账规则均已覆盖）。</p>'
          : missedReqs.slice(0, 4).map(mr => `
              <div class="signoff-missed-item">
                <div>
                  <strong>${esc(mr.title || '潜在口头约束')}</strong>
                  <div class="muted">${esc(mr.speaker || '')}：${esc(mr.quote || '')}</div>
                </div>
                <button type="button" class="btn btn-xs btn-secondary btn-signoff-backfill" data-title="${esc(mr.title || '')}" data-quote="${esc(mr.quote || '')}">补录进草案</button>
              </div>
            `).join('')}
      </div>
      ${(deckAudit?.hasDeck || (deckAudit?.externalSystems?.length ?? 0) > 0) ? `
        <div class="signoff-summary-box ${deckAudit.unaddressedSlides?.length ? 'warn' : ''}">
          <div class="signoff-summary-head">
            <span>📎 演示范围与上下游联动核对</span>
            <span class="muted" style="font-size:11px;">已覆盖 ${deckAudit.coveredSlides?.length ?? 0} · 划掉 ${deckAudit.excludedSlides?.length ?? 0} · 待确认 ${deckAudit.unaddressedSlides?.length ?? 0}</span>
          </div>
          ${(deckAudit.externalSystems?.length ?? 0) > 0
            ? `<div style="margin-bottom:6px;font-size:12px;">🔗 <strong>建议通知/联调外部系统</strong>：${deckAudit.externalSystems.map(s => `<span class="deck-sys-pill">${esc(s)}</span>`).join(' ')}</div>`
            : ''}
          ${(deckAudit.excludedSlides?.length ?? 0) > 0
            ? `<div style="font-size:12px;color:#64748b;margin-bottom:4px;">❌ 一期已划掉：${deckAudit.excludedSlides.map(s => `P${s.number} ${esc(s.title)}`).join('、')}</div>`
            : ''}
          ${(deckAudit.unaddressedSlides?.length ?? 0) > 0
            ? `<ul class="signoff-mini-list">${deckAudit.unaddressedSlides.map(s => `<li>⚠️ <strong>P${s.number}「${esc(s.title)}」</strong>：PPT 已演示但会上未形成结论，请确认是否留待二期</li>`).join('')}</ul>`
            : '<div style="font-size:12px;color:#166534;">✅ 演示文稿全部有效页面均已对齐或明确划掉范围。</div>'}
        </div>
      ` : ''}
    `
    : ''

  const approveText = breaking
    ? '强制放行并生成'
    : (isPostMeeting ? '🚀 FDE 拍板并生成代码' : '沙箱模式直接生成')

  const actions = `
    ${breaking && canGenerateNow ? `
      <label class="review-force"><input id="approve-force" type="checkbox">
        <span>我已了解本版改动的兼容风险，同意强制放行</span></label>` : ''}
    ${isPostMeeting && canGenerateNow ? `
      <label class="signoff-confirm-box">
        <input id="signoff-confirmed" type="checkbox">
        <span>我已完成会后核对（已确认改动范围、老版本兼容与遗漏审计），同意拍板生成适配代码。</span>
      </label>` : ''}
    <div class="review-actions" ${canReview ? '' : 'hidden'}>
      ${canGenerateNow ? `<button id="btn-approve" type="button" class="btn ${breaking ? 'btn-danger' : 'btn-primary'}" disabled>${approveText}</button>` : ''}
      <button id="btn-reject" type="button" class="btn btn-secondary" ${canReview ? '' : 'disabled'}>驳回草案</button>
      ${isPostMeeting ? '<button id="btn-signoff-reopen" type="button" class="btn btn-ghost">↩ 回到会中</button>' : ''}
    </div>`

  container.dataset.scope = scope
  container.innerHTML = `<div class="review">
    <div id="review-status">${intro}</div>
    ${inMeetingGuardHtml}
    ${postMeetingChecklistHtml}
    <fieldset class="review-form" ${canGenerateNow ? '' : 'hidden'}>
      <details class="review-extra" id="approver-options">
        <summary>签发人 · <span id="approver-label">FDE 架构负责人</span></summary>
        <label class="review-input">修改签发人
          <input id="approve-by" class="text-input" type="text" value="FDE 架构负责人">
        </label>
        <label class="review-input">签发备注（可选）
          <input id="approve-note" class="text-input" type="text" placeholder="例如：已核对老库索引与灰度回滚方案">
        </label>
      </details>
      <div class="review-line"><h4>生成内容</h4><span class="muted" id="review-count"></span></div>
      ${primary.map(choice).join('')}
      ${extra.length ? `<details class="review-extra"><summary>更多选项 · ${extra.length}</summary>
        ${extra.map(choice).join('')}</details>` : ''}
      <details class="review-extra"><summary>自定义输出目录</summary>
        <label class="review-input">输出目录
          <input id="approve-outdir" class="text-input" type="text" placeholder="留空使用本次会议的默认目录">
        </label>
      </details>
    </fieldset>
    <div id="review-decisions">${actions}</div>
  </div>`

  const count = () => {
    const n = container.querySelectorAll('input[name="gen-target"]:checked').length
    if (el('review-count')) el('review-count').textContent = `已选 ${n} 项`
  }
  container.querySelector?.('.review-form')?.addEventListener('change', count)
  el('approve-by')?.addEventListener('input', evt => {
    if (el('approver-label')) el('approver-label').textContent = evt.target.value.trim() || '待填写'
  })
  count()
  bindReviewNext(container)

  el('btn-guard-conclude')?.addEventListener('click', evt => {
    concludeActiveMeeting({ switchToSignoff: true, triggerBtn: evt.currentTarget })
  })
  el('btn-signoff-reopen')?.addEventListener('click', evt => {
    reopenActiveMeeting(evt.currentTarget)
  })
  el('btn-toggle-all-evidence')?.addEventListener('click', evt => {
    const details = [...container.querySelectorAll('.signoff-op-evidence')]
    const anyClosed = details.some(d => !d.open)
    for (const d of details) d.open = anyClosed
    evt.currentTarget.textContent = anyClosed ? '收起全部依据' : '展开全部依据'
  })
  container.querySelectorAll('.btn-ev-focus').forEach(btn => {
    btn.addEventListener('click', evt => {
      evt.stopPropagation()
      focusChatMessage(btn.dataset.msgId)
    })
  })
  container.querySelectorAll('.btn-ev-audio').forEach(btn => {
    btn.addEventListener('click', evt => {
      evt.stopPropagation()
      jumpToRecording(btn.dataset.recId, Number(btn.dataset.offsetMs || 0))
    })
  })
  el('chk-sandbox-allow')?.addEventListener('change', evt => {
    state.sandboxUnlockBySession = state.sandboxUnlockBySession || {}
    state.sandboxUnlockBySession[sessionId] = Boolean(evt.target.checked)
    delete container.dataset.version
    renderApprovalTab()
  })
  container.querySelectorAll('.btn-signoff-backfill').forEach(btn => {
    btn.addEventListener('click', async () => {
      btn.disabled = true
      btn.textContent = '补录中…'
      try {
        const res = await api(`/api/sessions/${sessionId}/review/backfill`, {
          method: 'POST',
          body: JSON.stringify({ title: btn.dataset.title, quote: btn.dataset.quote }),
        })
        if (res.snapshot) applySnapshot(res.snapshot)
        showToast('✅ 已将遗漏口头约束补录进草案分析流！', 'ok', 3500)
      } catch (err) {
        alert(`补录失败：${err.message}`)
        btn.disabled = false
        btn.textContent = '补录进草案'
      }
    })
  })

  const approve = el('btn-approve')
  const reject = el('btn-reject')
  const forceInput = breaking && canGenerateNow ? el('approve-force') : null
  const confirmInput = isPostMeeting && canGenerateNow ? el('signoff-confirmed') : null
  const refresh = () => {
    const busy = container.dataset.submitting === scope
    if (approve) {
      approve.disabled = busy
        || !canGenerateNow
        || (breaking && !forceInput?.checked)
        || (isPostMeeting && !confirmInput?.checked)
    }
    if (reject) reject.disabled = busy || !canReview
  }
  forceInput?.addEventListener('change', refresh)
  confirmInput?.addEventListener('change', refresh)
  refresh()

  async function submitDecision(action, payload) {
    if (container.dataset.submitting === scope || container.dataset.version !== version) return
    container.dataset.submitting = scope
    refresh()
    if (action === 'approve' && approve) approve.textContent = '生成中…'
    try {
      const snap = await api(`/api/sessions/${sessionId}/proposals/${prop.id}/${action}`, {
        method: 'POST',
        body: JSON.stringify({ ...payload, expectedUpdatedAt: prop.updatedAt }),
      })
      if (sessionId !== state.activeSessionId) return
      applySnapshot(snap)
      if (action === 'approve') switchTab('plan')
    } catch (err) {
      alert(`${action === 'approve' ? '生成' : '驳回'}失败：${err.message}`)
    } finally {
      if (container.dataset.submitting === scope) delete container.dataset.submitting
      if (container.dataset.version === version) {
        if (approve) approve.textContent = approveText
        refresh()
      } else if (container.dataset.scope === scope) {
        delete container.dataset.version
        renderApprovalTab()
      }
    }
  }

  approve?.addEventListener('click', async () => {
    if (!canGenerateNow) return
    const selected = [...container.querySelectorAll('input[name="gen-target"]:checked')].map(i => i.value)
    if (!selected.length) return alert('请至少选择一个生成目标。')
    const approvedBy = el('approve-by').value.trim()
    if (!approvedBy) {
      el('approver-options').open = true
      el('approve-by').focus()
      return alert('请填写签发人。')
    }
    const signoffNote = el('approve-note')?.value.trim() || ''
    const outDir = el('approve-outdir')?.value.trim() || undefined
    const force = Boolean(forceInput?.checked)
    if (breaking && !force) return alert('请先修改方案，或确认风险后强制放行。')
    if (isPostMeeting && !confirmInput?.checked) return alert('请先勾选「我已完成会后核对」确认框。')
    await submitDecision('approve', {
      approvedBy,
      targets: selected,
      outDir,
      force,
      enforcePostMeeting: true,
      allowInMeeting: !isPostMeeting && sandboxUnlocked,
      signoffNote,
    })
  })

  reject?.addEventListener('click', async () => {
    if (!canReview) return
    const reason = prompt('驳回后，当前草案会重置。请填写原因。', '请调整为兼容方案后再提交')
    if (reason === null) return
    await submitDecision('reject', { reason })
  })
}

/** 交付文件按生成目标展开，改造方案在审批前也可以预览。 */
function renderPlanTab() {
  const prop = state.snapshot?.activeProposal
  const outputs = prop?.generatedOutputs ?? []
  const labels = new Map((state.status?.targets ?? []).map(t => [t.id, reviewTargetName(t)]))
  let intro
  if (outputs.length) intro = reviewIntro(`已生成 ${outputs.length} 组文件`, '展开查看保存位置。接入原系统后请先运行测试。', '', 'ok')
  else if (prop?.validation?.hasOpenQuestions) intro = reviewIntro('还有需求待确认', '确认需求后再审批生成。', 'ontology')
  else if (prop?.changeOps?.length) intro = reviewIntro('尚未生成文件', '审批通过后，文件会保存到本地。', 'approval')
  else intro = reviewIntro('还没有交付文件', '批准方案并生成文件后，可以在这里查看。', 'approval')

  renderReview(el('tab-plan'), `${intro}
    ${outputs.map(o => `<details class="review-more" data-review-key="files-${esc(o.target)}">
      <summary>${esc(labels.get(o.target) || o.target)} <span class="muted">· ${o.files?.length ?? 0} 个文件</span></summary>
      <code class="review-path">${esc(o.outDir)}</code>
      <ul class="review-files">${(o.files ?? []).map(f => `<li>${esc(f)}</li>`).join('')}</ul>
      ${o.manifestPath ? `<p class="muted">校验清单</p><code class="review-path">${esc(o.manifestPath)}</code>` : ''}
    </details>`).join('')}
    ${prop?.adaptationPlanMd ? `<details class="review-more" data-review-key="plan">
      <summary>${outputs.length ? '查看改造方案' : '预览改造方案'}</summary>
      <pre>${esc(prop.adaptationPlanMd)}</pre></details>` : ''}`)
}

/** 渲染自动认人花名册（突出开场自我介绍自动锁定与原地一键改名，不再要求会前手动录声纹）。 */
function renderSpeakersList() {
  const list = state.snapshot?.speakers ?? []
  const box = el('speakers-list')
  if (!box) return
  if (list.length === 0) {
    box.innerHTML = '<p class="muted">暂无参会人。可在下方添加，或开始听会后请大家自我介绍。</p>'
    return
  }
  box.innerHTML = list.map(sp => {
    const isAnon = /^(?:Speaker\s+|参会人\s+)/i.test(sp.displayName)
    return `
      <div class="speaker-row">
        <code>${esc(sp.speakerKey)}</code>
        <div>
          <strong>${esc(sp.displayName)}</strong>
          <div class="${isAnon ? 'vp-none' : 'vp-ok'}">
            ${isAnon ? '待确认姓名' : (sp.hasVoiceprint ? '已保存声纹' : '已关联姓名')}
          </div>
        </div>
        <span class="badge">${esc(sp.role)}</span>
        <button type="button" class="btn btn-small btn-primary btn-rename-sp" data-key="${esc(sp.speakerKey)}" data-name="${esc(sp.displayName)}" data-role="${esc(sp.role)}">
          改名
        </button>
        <label class="btn btn-small btn-secondary upload-label" title="可选：仅特殊场景手动补传参考音频">
          补充样本
          <input type="file" class="vp-file-input" accept="audio/*,.webm,.wav,.mp3,.m4a" hidden data-key="${esc(sp.speakerKey)}" data-name="${esc(sp.displayName)}" data-role="${esc(sp.role)}" />
        </label>
      </div>
    `
  }).join('')

  box.querySelectorAll('.btn-rename-sp').forEach(btn => {
    btn.addEventListener('click', () => {
      renameSpeakerInline({
        speakerKey: btn.dataset.key,
        currentName: btn.dataset.name,
        currentRole: btn.dataset.role,
      })
    })
  })

  box.querySelectorAll('.vp-file-input').forEach(inp => {
    inp.addEventListener('change', async evt => {
      const file = evt.target.files?.[0]
      evt.target.value = ''
      const sessionId = state.activeSessionId
      if (!file || !sessionId) return
      const voiceprintBase64 = await blobToBase64(file)
      const res = await api(`/api/sessions/${sessionId}/speakers`, {
        method: 'POST',
        body: JSON.stringify({
          speakerKey: inp.dataset.key,
          displayName: inp.dataset.name,
          role: inp.dataset.role,
          voiceprintBase64,
          voiceprintMime: file.type || 'audio/wav',
        }),
      })
      if (res.snapshot) applySnapshot(res.snapshot)
    })
  })
}

/** 将快照的实时统计同步回会话列表，确保总览驾驶舱卡片墙数据始终最新。 */
function syncSessionSummaryFromSnapshot(snap) {
  if (!snap?.session?.id) return
  const idx = state.sessions.findIndex(s => s.id === snap.session.id)
  if (idx < 0) return
  const prop = snap.activeProposal
  const counts = prop?.drift?.counts ?? {}
  const removed = prop?.drift?.removed ?? {}
  state.sessions[idx] = {
    ...state.sessions[idx],
    status: snap.session.status || state.sessions[idx].status,
    updatedAt: snap.session.updatedAt || new Date().toISOString(),
    messageCount: (snap.messages ?? []).length,
    recordingCount: (snap.recordings ?? []).length,
    ontologyCount: (snap.ontologyItems ?? []).length,
    proposalStatus: prop?.status ?? null,
    breakingCount: Number(counts.breaking || 0) + Number(removed.routes || 0) + Number(removed.models || 0),
    additiveCount: Number(counts.additive || 0),
  }
}

/** 应用完整会话快照并同步刷新全界面。 */
function applySnapshot(snap) {
  if (!snap?.session?.id || snap.session.id !== state.activeSessionId) return
  // 发言只追加。较早的 HTTP 响应可能晚于新一轮 SSE 快照到达。
  if (state.snapshot?.session.id === snap.session.id && snap.messages?.length < state.snapshot.messages?.length) return
  state.snapshot = snap
  syncImportStatus()
  el('room-empty').hidden = true
  el('room-jumps').hidden = false
  if (el('room-stepper')) el('room-stepper').hidden = false
  el('warroom-grid').hidden = false
  const risk = reviewRisk(snap.activeProposal)
  el('risk-count').hidden = !risk.breaking
  el('jump-analysis').classList.toggle('has-risk', risk.breaking)
  el('risk-count').textContent = risk.total || '!'
  renderDemoGuide()
  el('btn-listen').disabled = false
  el('btn-speakers').disabled = false
  if (el('btn-deck')) el('btn-deck').disabled = false
  if (el('btn-glossary')) el('btn-glossary').disabled = false
  if (el('btn-open-studio')) el('btn-open-studio').disabled = false
  el('audio-upload').disabled = false
  el('lbl-upload').classList.remove('disabled')

  const deckBadge = el('badge-deck-slide')
  if (deckBadge) {
    const dk = snap.deck
    deckBadge.textContent = dk?.slides?.length ? `P${dk.activeSlide}/${dk.slides.length}` : ''
    deckBadge.hidden = !dk?.slides?.length
  }

  const spBadge = el('badge-speakers-count')
  if (spBadge) {
    const n = (snap.speakers ?? []).length
    spBadge.textContent = String(n)
    spBadge.hidden = n === 0
  }
  const glBadge = el('badge-glossary-count')
  if (glBadge) {
    const n = (snap.glossary ?? []).length
    glBadge.textContent = String(n)
    glBadge.hidden = n === 0
  }
  const tryRow = el('quick-try-row')
  if (tryRow) {
    const humanCount = (snap.messages ?? []).filter(m => ['business', 'engineer', 'fde'].includes(m.role)).length
    tryRow.hidden = humanCount >= 3 || demoProject(snap.session)
  }

  syncSessionSummaryFromSnapshot(snap)
  renderRoomStepper(snap)
  renderDeckStrip()
  renderDeckModal()
  renderBaseline()
  renderRecordingBar()
  renderMessages()
  renderOntologyTab()
  if (state.activeWorkspace === 'studio') renderStudioWorkspace()
  if (state.activeWorkspace === 'dashboard') renderDashboard()
  renderDriftTab()
  renderApprovalTab()
  renderPlanTab()
  renderReviewTab()
  renderSpeakersList()
  renderGlossaryList()
  if (snap.session.id !== state._preflightedSessionId) {
    state._preflightedSessionId = snap.session.id
    state.chatFilter = 'all'
    runPreflightCheck({ openModal: false }).catch(() => {})
  }
}

/** 更新会议室顶部 4 步进度引导条与会中/会后签发阶段按钮。 */
function renderRoomStepper(snap) {
  const bar = el('room-stepper')
  if (!bar || !snap) return
  const prop = snap.activeProposal
  const isConcluded = snap.session?.status === 'concluded'
  const humanCount = (snap.messages ?? []).filter(m => ['business', 'engineer', 'fde'].includes(m.role)).length
  const risk = reviewRisk(prop)
  const hasChanges = (prop?.changeOps?.length ?? 0) > 0
  const applied = prop?.status === 'applied' || (prop?.generatedOutputs?.length ?? 0) > 0
  const reviewed = Boolean(snap.latestReview)

  const btnConclude = el('btn-conclude-meeting')
  const btnReopen = el('btn-reopen-meeting')
  if (btnConclude) btnConclude.hidden = isConcluded
  if (btnReopen) btnReopen.hidden = !isConcluded

  let activeStep = 'listen'
  let hint = '会中请专注听会、标星重点与锁兼容草案（暂不改真实代码）'
  if (applied) {
    activeStep = 'retro'
    hint = reviewed ? 'FDE 已签发生成代码并完成复盘归档' : '代码已签发生成，可在「复盘」导出纪要并释放显存'
  } else if (isConcluded) {
    activeStep = 'generate'
    hint = hasChanges
      ? `已散会 · 复盘审计已就绪，请在「签发」台核对 ${prop.changeOps.length} 项改动后拍板出代码`
      : '已散会 · 可对照复盘补录遗漏需求后再签发'
  } else if (hasChanges && !risk.breaking && prop?.validation?.ok) {
    activeStep = 'review'
    hint = `已锁定 ${prop.changeOps.length} 项兼容草案 · 散会后点「结束会议 · 进入签发」再出代码`
  } else if (humanCount > 0) {
    activeStep = 'review'
    hint = risk.breaking
      ? '检测到兼容风险，请在会议中协商零破坏方案或查看「兼容」页'
      : '正在实时梳理需求与建议方案，暂不改动真实代码'
  }

  const order = ['listen', 'review', 'generate', 'retro']
  const activeIdx = order.indexOf(activeStep)
  bar.querySelectorAll('.step-pill').forEach(btn => {
    const idx = order.indexOf(btn.dataset.step)
    btn.classList.toggle('active', idx === activeIdx)
    btn.classList.toggle('done', idx < activeIdx || (applied && idx === activeIdx))
  })
  const hintEl = el('room-step-hint')
  if (hintEl) hintEl.textContent = hint
}

/** 渲染会议室顶部的轻量「演示资料跟页与现场标注条」。 */
function renderDeckStrip() {
  const strip = el('deck-strip')
  if (!strip) return
  const deck = state.snapshot?.deck
  if (!deck || !Array.isArray(deck.slides) || deck.slides.length === 0) {
    strip.hidden = true
    return
  }
  strip.hidden = false
  const total = deck.slides.length
  const cur = Math.max(1, Math.min(Number(deck.activeSlide) || 1, total))
  const slide = deck.slides.find(s => s.number === cur) ?? deck.slides[0]
  el('deck-slide-label').textContent = `P${cur} / ${total}`
  el('deck-slide-title').textContent = `${slide.title}${deck.sourcePath ? ' · 热监听中' : ''}`
  el('btn-deck-prev').disabled = cur <= 1
  el('btn-deck-next').disabled = cur >= total

  const metaEl = el('deck-slide-meta')
  const sysHtml = (slide.systems ?? []).slice(0, 6).map(s => `<span class="deck-sys-pill">${esc(s)}</span>`).join('')
  const hintText = slide.notes || slide.bullets?.[0] || ''
  metaEl.innerHTML = `${sysHtml}${hintText ? `<span>${esc(hintText.slice(0, 90))}${hintText.length > 90 ? '…' : ''}</span>` : ''}`
}

/** 渲染「演示资料与现场标注」弹窗内的全页目录和最近标注清单。 */
function renderDeckModal() {
  const box = el('deck-modal-overview')
  if (!box) return
  const deck = state.snapshot?.deck
  const anns = state.snapshot?.annotations ?? []
  if (!deck || !deck.slides?.length) {
    box.innerHTML = '<div class="muted" style="font-size:12.5px;">尚未载入演示文稿。你也可以在会议室直接按 <code>Ctrl+V</code> 粘贴屏幕截图并写一句现场标注。</div>'
    return
  }
  const tagMap = { focus: '🔴 重点', out_of_scope: '❌ 划掉', downstream: '🔗 联动', note: '📝 批注' }
  box.innerHTML = `
    <div style="font-size:12.5px;margin-bottom:4px;">
      <strong>《${esc(deck.title)}》</strong>（共 ${deck.slides.length} 页${deck.sourcePath ? ' · 已开启本机 Ctrl+S 热监听' : ''}）
      ${(deck.systems?.length ?? 0) > 0 ? `<div style="margin-top:4px;">识别外部系统：${deck.systems.map(s => `<span class="deck-sys-pill">${esc(s)}</span>`).join(' ')}</div>` : ''}
    </div>
    ${deck.slides.map(s => {
      const sAnns = anns.filter(a => Number(a.slideNumber) === s.number)
      return `
        <div class="deck-slide-row ${s.number === deck.activeSlide ? 'active' : ''}" data-slide-num="${s.number}">
          <div style="flex:1;min-width:0;">
            <div><strong>P${s.number} · ${esc(s.title)}</strong> ${sAnns.map(a => `<span class="glossary-tag">${esc(tagMap[a.tag] || a.tag)}</span>`).join(' ')}</div>
            ${s.bullets?.length ? `<div class="muted" style="margin-top:2px;">${esc(s.bullets.slice(0, 3).join(' · '))}</div>` : ''}
            ${s.notes ? `<div class="muted" style="margin-top:2px;">备注：${esc(s.notes)}</div>` : ''}
          </div>
          <span class="muted" style="font-size:11px;flex:none;">${s.number === deck.activeSlide ? '当前页' : '切换'}</span>
        </div>
      `
    }).join('')}
  `
  box.querySelectorAll('.deck-slide-row').forEach(row => {
    row.addEventListener('click', async () => {
      const sid = state.activeSessionId
      if (!sid) return
      const res = await api(`/api/sessions/${sid}/deck/active-slide`, {
        method: 'POST',
        body: JSON.stringify({ slideNumber: Number(row.dataset.slideNum) }),
      })
      if (res.snapshot) applySnapshot(res.snapshot)
    })
  })
}

/** 渲染专业术语库弹窗内容。 */
function renderGlossaryList() {
  const list = el('glossary-list')
  const countEl = el('glossary-count')
  if (!list || !countEl) return
  const terms = state.snapshot?.glossary ?? []
  countEl.textContent = String(terms.length)
  if (terms.length === 0) {
    list.innerHTML = '<div class="muted">当前会话暂无术语条目，可点击上方按钮一键载入行业预设或批量粘贴。</div>'
    return
  }
  const srcLabel = { auto_baseline: '基线自动', preset: '行业预设', manual: '手动维护' }
  list.innerHTML = terms.map(t => `
    <div class="glossary-row">
      <div class="glossary-row-main">
        <div class="glossary-row-head">
          <strong>${esc(t.term)}</strong>
          <span class="glossary-tag">${esc(srcLabel[t.source] || t.source)}</span>
        </div>
        ${(t.aliases?.length ?? 0) > 0 ? `<div class="glossary-aliases">谐音/别名：${esc(t.aliases.join('、'))}</div>` : ''}
        ${t.definition ? `<div class="muted">${esc(t.definition)}</div>` : ''}
      </div>
      <button type="button" class="btn btn-xs btn-ghost btn-del-glossary" data-term-id="${esc(t.id)}" title="删除术语">删除</button>
    </div>
  `).join('')
  list.querySelectorAll('.btn-del-glossary').forEach(btn => {
    btn.addEventListener('click', async () => {
      const sid = state.activeSessionId
      if (!sid) return
      try {
        const res = await api(`/api/sessions/${sid}/glossary/${encodeURIComponent(btn.dataset.termId)}`, { method: 'DELETE' })
        if (res.snapshot) applySnapshot(res.snapshot)
      } catch (err) {
        alert(`删除术语失败：${err.message}`)
      }
    })
  })
}

/** 渲染「复盘」Tab：会后决策待办、遗漏需求二次审计、30B 意图教师蒸馏与收口导出。 */
function renderReviewTab() {
  const container = el('tab-review')
  if (!container) return
  const snap = state.snapshot
  const sid = state.activeSessionId
  if (!snap || !sid) {
    container.innerHTML = '<div class="empty-state"><p>打开一场会议后即可生成会后复盘报告。</p></div>'
    return
  }

  const rev = snap.latestReview
  const recordingIds = new Set(playableRecordings().map(r => r.id))
  const labelOf = id => INTENT_OPTIONS.find(o => o.id === id)?.label || id || '未知'
  const jumpControls = item => {
    const parts = []
    if (item.messageId) {
      parts.push(`<button type="button" class="btn-jump-audio retro-focus-msg" data-msg-id="${esc(item.messageId)}">定位</button>`)
    }
    if (item.recordingId && recordingIds.has(item.recordingId) && item.audioOffsetMs !== null && item.audioOffsetMs !== undefined) {
      parts.push(`<button type="button" class="btn-jump-audio retro-jump-audio" data-rec-id="${esc(item.recordingId)}" data-offset-ms="${Number(item.audioOffsetMs)}">▶ ${formatOffset(item.audioOffsetMs)}</button>`)
    }
    return parts.join('')
  }

  const barHtml = `
    <div class="retro-bar">
      <button type="button" id="btn-gen-review" class="btn btn-small btn-primary">${rev ? '重新生成复盘' : '生成会后复盘'}</button>
      ${rev ? `<a class="btn btn-small btn-secondary" href="/api/sessions/${esc(sid)}/review?format=md&download=1" download="MEETING-REVIEW.md">⬇ 导出 MD</a>` : ''}
      <label class="retro-opt" title="复盘完成后向本地 Ollama 发送卸载指令，立刻释放显存降温">
        <input id="chk-review-unload" type="checkbox" checked />
        <span>复盘后释放显存</span>
      </label>
      <label class="retro-opt" title="同步将复盘摘要推送到已配置的飞书/企微/钉钉 Webhook">
        <input id="chk-review-webhook" type="checkbox" />
        <span>推送群通知</span>
      </label>
    </div>
  `

  if (!rev) {
    container.innerHTML = `
      ${barHtml}
      <div class="retro-card">
        <h4>散会一键复盘</h4>
        <p class="muted" style="line-height:1.65;">
          点上方「生成会后复盘」，自动帮你把整场会议整理成三份清单：
          <br>1. <strong>最终拍板结论 &amp; 待办任务</strong>（附原声跳转，不怕扯皮）
          <br>2. <strong>遗漏提醒</strong>（把大家口头提过的超时、脱敏、对账等要求捞出来，一键补录）
          <br>3. 复盘完<strong>自动释放显存</strong>，不占电脑资源。
        </p>
      </div>
    `
  } else {
    const decisions = rev.decisions ?? []
    const actions = rev.actionItems ?? []
    const missed = rev.missedRequirements ?? []
    const distill = rev.intentDistillation ?? []
    container.innerHTML = `
      ${barHtml}
      <div class="retro-card">
        <h4>
          <span>会议总结</span>
          <span class="muted" style="font-size:11px;font-weight:500;">${shortTime(rev.createdAt)}</span>
        </h4>
        <div style="font-size:13px;line-height:1.65;">${esc(rev.summary)}</div>
      </div>

      <div class="retro-card">
        <h4><span>已定结论（${decisions.length}）</span></h4>
        ${decisions.length === 0
          ? '<p class="muted">本场暂无已定案的改动结论。</p>'
          : decisions.map(d => `
            <div class="retro-item">
              <div class="retro-item-head">
                <strong>${d.status === 'superseded' ? '↩ ' : '✅ '}${esc(d.title)}</strong>
                <span><span class="muted">${esc(d.owner || '')}</span>${jumpControls(d)}</span>
              </div>
              <div class="muted">${esc(d.detail)}</div>
            </div>
          `).join('')}
      </div>

      <div class="retro-card">
        <h4><span>会后待办（${actions.length}）</span></h4>
        ${actions.length === 0
          ? '<p class="muted">本场会议需求已全部闭环，暂无待跟进项。</p>'
          : actions.map(a => `
            <div class="retro-item">
              <div class="retro-item-head">
                <strong>${a.priority === 'high' ? '🔴 ' : '🟡 '}${esc(a.owner || '待指派')}</strong>
                <span>${jumpControls(a)}</span>
              </div>
              <div>${esc(a.task)}</div>
            </div>
          `).join('')}
      </div>

      <div class="retro-card">
        <h4><span>可能遗漏的要求（${missed.length}）</span></h4>
        ${missed.length === 0
          ? '<p class="muted">没有发现漏记的重要要求，非常完整。</p>'
          : missed.map((m, idx) => `
            <div class="retro-item retro-warn">
              <div class="retro-item-head">
                <strong>⚠️ ${esc(m.title)}</strong>
                <span>
                  <span class="muted">${esc(m.speaker || '')}</span>${jumpControls(m)}
                  <button type="button" class="btn btn-xs btn-primary retro-backfill" data-idx="${idx}">+ 补录</button>
                </span>
              </div>
              <div class="muted">${esc(m.reason)}</div>
              <div style="margin-top:4px;">“${esc(m.quote)}”</div>
            </div>
          `).join('')}
      </div>

      <details class="retro-card retro-advanced">
        <summary style="cursor:pointer;font-weight:600;font-size:13px;">
          进阶：帮 AI 越用越准（${distill.length} 条分类建议）
        </summary>
        <div style="margin-top:10px;">
          ${distill.length > 0 ? '<div style="margin-bottom:8px;"><button type="button" id="btn-apply-distill" class="btn btn-xs btn-primary">⚡ 一键学习并优化识别</button></div>' : ''}
          ${distill.length === 0
            ? '<p class="muted">本场识别非常准确，暂无需要优化的样本。</p>'
            : distill.map((d, idx) => `
              <label class="retro-item retro-distill" style="display:block;cursor:pointer;">
                <div class="retro-item-head">
                  <span>
                    <input type="checkbox" class="distill-chk" data-idx="${idx}" checked />
                    <strong>${esc(labelOf(d.predictedIntent))} → ${esc(labelOf(d.suggestedIntent))}</strong>
                  </span>
                  <span class="muted">${esc(d.speaker || '')}</span>
                </div>
                <div class="muted">${esc(d.reason)}</div>
                <div style="margin-top:3px;">「${esc(d.text)}」</div>
              </label>
            `).join('')}
        </div>
      </details>
    `
  }

  el('btn-gen-review')?.addEventListener('click', async evt => {
    const btn = evt.currentTarget
    const oldText = btn.textContent
    btn.disabled = true
    btn.textContent = '复盘生成中…'
    try {
      const res = await api(`/api/sessions/${sid}/review`, {
        method: 'POST',
        body: JSON.stringify({
          autoUnloadVram: Boolean(el('chk-review-unload')?.checked),
          pushWebhook: Boolean(el('chk-review-webhook')?.checked),
        }),
      })
      if (res.snapshot) applySnapshot(res.snapshot)
      const unloadNote = (res.unloadedModels?.length ?? 0) > 0 ? `，已释放显存 (${res.unloadedModels.join(', ')})` : ''
      showToast(`✅ 会后复盘报告已生成并落盘 MEETING-REVIEW.md${unloadNote}`, 'ok', 5000)
      refreshTelemetry()
    } catch (err) {
      alert(`生成会后复盘失败：${err.message}`)
    } finally {
      btn.disabled = false
      btn.textContent = oldText
    }
  })

  container.querySelectorAll('.retro-focus-msg').forEach(btn => {
    btn.addEventListener('click', () => focusChatMessage(btn.dataset.msgId))
  })
  container.querySelectorAll('.retro-jump-audio').forEach(btn => {
    btn.addEventListener('click', () => jumpToRecording(btn.dataset.recId, Number(btn.dataset.offsetMs || 0)))
  })
  container.querySelectorAll('.retro-backfill').forEach(btn => {
    btn.addEventListener('click', async () => {
      const item = (rev?.missedRequirements ?? [])[Number(btn.dataset.idx)]
      if (!item) return
      btn.disabled = true
      btn.textContent = '补录中…'
      try {
        const res = await api(`/api/sessions/${sid}/review/backfill`, {
          method: 'POST',
          body: JSON.stringify({ speaker: item.speaker, title: item.title, quote: item.quote }),
        })
        if (res.snapshot) applySnapshot(res.snapshot)
        showToast(`✅ 已将「${item.title}」补录进当前契约分析流`, 'ok')
      } catch (err) {
        alert(`补录失败：${err.message}`)
        btn.disabled = false
        btn.textContent = '+ 补录进草案'
      }
    })
  })
  el('btn-apply-distill')?.addEventListener('click', async evt => {
    const btn = evt.currentTarget
    const checked = [...container.querySelectorAll('.distill-chk:checked')]
      .map(c => (rev?.intentDistillation ?? [])[Number(c.dataset.idx)])
      .filter(Boolean)
      .map(d => ({ messageId: d.messageId, intent: d.suggestedIntent }))
    if (!checked.length) return alert('请至少勾选一条蒸馏样本。')
    btn.disabled = true
    btn.textContent = '蒸馏微调中…'
    try {
      const res = await api(`/api/sessions/${sid}/review/distill`, {
        method: 'POST',
        body: JSON.stringify({ items: checked, autoTrain: true }),
      })
      if (res.snapshot) applySnapshot(res.snapshot)
      const ev = res.trainResult?.report?.evaluation
      const accText = ev ? `，微调后验证集准确率 ${Math.round(Number(ev.accuracy || 0) * 100)}%（漏检 ${ev.contractFalseNegatives ?? 0}）` : ''
      showToast(`🎯 已采纳 ${res.appliedCount} 条教师蒸馏样本${accText}`, 'ok', 5500)
      refreshTelemetry()
    } catch (err) {
      alert(`蒸馏采纳失败：${err.message}`)
      btn.disabled = false
      btn.textContent = '⚡ 采纳并微调分类头'
    }
  })
}

/** 在全屏架构图谱右侧抽屉内原地秒跳播放会议录音（无需切回作战室）。 */
function jumpToStudioAudio(recordingId, offsetMs) {
  const audio = el('studio-audio')
  const recordings = state.snapshot?.recordings ?? []
  const target = recordings.find(r => r.id === recordingId)
  if (!target) {
    alert('对应的会议录音文件已被删除或不存在。')
    return
  }
  if (!audio) {
    switchWorkspace('warroom')
    jumpToRecording(recordingId, offsetMs)
    return
  }
  const seekSec = Math.max(0, Number(offsetMs || 0) / 1000)
  const expectedSrc = `${target.streamUrl}?v=${target.sizeBytes}`
  const label = el('studio-audio-label')
  if (label) label.textContent = `${target.filename} · ${formatOffset(offsetMs)}`
  if (state.studioLoadedRecordingSrc !== expectedSrc) {
    state.studioLoadedRecordingSrc = expectedSrc
    audio.src = expectedSrc
  }
  const seekAndPlay = () => {
    try { audio.currentTime = seekSec } catch { /* ignore */ }
    audio.play().catch(() => { /* ignore */ })
  }
  if (audio.readyState >= 1) {
    seekAndPlay()
  } else {
    audio.addEventListener('loadedmetadata', seekAndPlay, { once: true })
    audio.load()
  }
}

/** 架构图。会议更新时只替换图和节点详情，保留搜索、视角与录音播放进度。 */
async function renderStudioWorkspace() {
  const load = ++state.diagramLoad
  const container = el('studio-root')
  if (!container) return

  const showEmpty = (title, hint, action, onClick) => {
    state.diagramCleanup?.()
    state.diagramCleanup = null
    container.innerHTML = `
      <div class="studio-empty empty-state">
        <span class="studio-empty-icon">${icon('network', 32)}</span>
        <h3>${esc(title)}</h3><p>${esc(hint)}</p>
        <button type="button" class="btn btn-primary">${esc(action)} ${icon('arrow-right', 16)}</button>
      </div>`
    container.querySelector('button').addEventListener('click', onClick)
  }
  const sessionId = state.activeSessionId
  if (!sessionId) {
    showEmpty('选择会议后查看架构图', '从接口或模型找到对应的源码和会议发言。', '去首页选择会议', () => switchWorkspace('dashboard'))
    return
  }

  const view = state.diagramView
  const theme = state.diagramTheme
  const firstLoad = !el('diag-wrap')
  if (firstLoad) container.innerHTML = '<div class="studio-empty muted" role="status">正在加载架构图…</div>'
  let data
  try {
    // Keep the motion paths available when the user switches animations back on.
    const q = new URLSearchParams({ view, theme, animate: '1' })
    data = await api(`/api/sessions/${sessionId}/diagram?${q}`)
    if (load !== state.diagramLoad) return
  } catch (err) {
    if (load !== state.diagramLoad) return
    showEmpty('暂时无法加载架构图', err.message, '重新加载', renderStudioWorkspace)
    return
  }
  state.diagramCleanup?.()
  state.diagramData = data
  const graph = data.graph
  const nodeMap = new Map(graph.nodes.map(n => [n.id, n]))
  const unassigned = graph.unassignedMessages ?? []
  const exportBase = `/api/sessions/${sessionId}/diagram/export?view=${encodeURIComponent(view)}&theme=${encodeURIComponent(theme)}`
  const viewNames = { architecture: '系统架构', workflow: '业务流程', evolution: '需求变更' }
  if (firstLoad) {
    container.innerHTML = `
      <div class="studio-toolbar">
        <div class="diag-views" role="group" aria-label="架构图视角">
          ${data.views.map(v => `<button type="button" class="diag-view-btn" data-view="${esc(v.id)}" title="${esc(v.desc)}">${esc(viewNames[v.id] ?? v.label)}</button>`).join('')}
        </div>
        <div class="studio-actions">
          <label class="diag-searchbox">
            ${icon('search', 16)}
            <input id="diag-search" type="search" placeholder="搜索接口或模型" aria-label="搜索节点，按回车依次定位" />
            <small id="diag-match" aria-live="polite"></small>
          </label>
          <details id="diag-export" class="diag-export">
            <summary class="btn btn-small btn-secondary">${icon('download', 16)} 导出 ${icon('chevron-down', 14)}</summary>
            <div class="diag-export-list">
              <a id="diag-open-html" target="_blank" rel="noopener">${icon('expand', 16)} 新窗口查看</a>
              <a id="diag-save-html">${icon('file', 16)} 下载 HTML</a>
              <button type="button" id="diag-export-png">${icon('download', 16)} 下载 PNG</button>
              <button type="button" id="diag-copy-mmd">${icon('list', 16)} 复制 Mermaid</button>
            </div>
          </details>
          <button type="button" class="btn btn-small btn-ghost" id="studio-back-warroom">${icon('arrow-left', 15)} 会议室</button>
        </div>
      </div>
      <div class="studio-body">
        <div class="studio-board">
          <div id="diag-wrap" class="diagram-canvas-wrap" aria-label="架构图画布，拖动平移，滚轮缩放">
            <div id="diag-stage" class="diagram-stage"></div>
          </div>
          <div class="studio-tools">
            <div role="group" aria-label="画布缩放">
              <button type="button" id="diag-zoom-out" title="缩小" aria-label="缩小">${icon('minus', 16)}</button>
              <button type="button" id="diag-fit" title="适应画布" aria-label="适应画布">${icon('maximize', 15)}<span></span></button>
              <button type="button" id="diag-zoom-in" title="放大" aria-label="放大">${icon('plus', 16)}</button>
            </div>
            <div role="group" aria-label="显示设置">
              <button type="button" id="diag-motion" title="显示流向动画">${icon('play', 14)} 动画</button>
              <button type="button" id="diag-theme" title="切换画布明暗">深色画布</button>
              <button type="button" id="diag-drawer-toggle" aria-controls="diag-drawer" aria-expanded="true" title="展开或收起详情" aria-label="切换详情栏">${icon('panel', 16)}</button>
            </div>
          </div>
        </div>
        <aside id="diag-drawer" class="studio-drawer" aria-label="节点与讨论">
          <div class="diag-drawer-tools">
            <button type="button" class="btn btn-small btn-ghost" id="diag-autofollow"></button>
            <button type="button" class="btn btn-small btn-ghost" id="diag-unassigned" title="查看未关联到节点的发言"></button>
          </div>
          <div id="diag-inspector"></div>
          <div class="studio-audio-dock" hidden>
            <div id="studio-audio-label" class="muted"></div>
            <audio id="studio-audio" controls preload="metadata" aria-label="会议录音"></audio>
          </div>
        </aside>
      </div>`
  }

  const wrap = el('diag-wrap')
  const stage = el('diag-stage')
  const inspector = el('diag-inspector')
  const drawer = el('diag-drawer')
  const search = el('diag-search')
  const menu = el('diag-export')
  const follow = el('diag-autofollow')
  const pending = el('diag-unassigned')
  const audio = el('studio-audio')
  const recordings = playableRecordings()
  const recordingSrc = rec => `${rec.streamUrl}?v=${rec.sizeBytes}`
  const rec = recordings.find(r => recordingSrc(r) === state.studioLoadedRecordingSrc)
    ?? recordings.find(r => r.id === state.selectedRecordingId) ?? recordings[0]
  audio.parentElement.hidden = !rec
  if (!rec) {
    state.studioLoadedRecordingSrc = ''
    if (audio.hasAttribute('src')) {
      audio.removeAttribute('src')
      audio.load()
    }
  } else if (audio.getAttribute('src') !== recordingSrc(rec)) {
    state.studioLoadedRecordingSrc = recordingSrc(rec)
    audio.src = state.studioLoadedRecordingSrc
    el('studio-audio-label').textContent = rec.filename
  }

  const events = new AbortController()
  const on = (target, name, fn, options = {}) => target.addEventListener(name, fn, { ...options, signal: events.signal })
  el('diag-open-html').href = exportBase + '&format=html'
  el('diag-save-html').href = exportBase + '&format=html&download=1'
  wrap.classList.toggle('dark', theme === 'dark')
  el('diag-theme').setAttribute('aria-pressed', String(theme === 'dark'))
  el('diag-motion').setAttribute('aria-pressed', String(state.diagramAnimate))
  pending.textContent = `未关联 ${unassigned.length}`
  stage.innerHTML = data.svg
  stage.classList.toggle('no-motion', !state.diagramAnimate)
  stage.querySelectorAll('.discuss-pill text').forEach(label => {
    label.textContent = label.textContent.replace(/^\D+/, '') + ' 条'
  })

  const applyTransform = () => {
    stage.style.transform = `translate(${state.diagramTx}px, ${state.diagramTy}px) scale(${state.diagramScale})`
    el('diag-fit').querySelector('span').textContent = Math.round(state.diagramScale * 100) + '%'
  }
  const fitCanvas = () => {
    if (!wrap.clientWidth || !wrap.clientHeight) return
    state.diagramScale = Math.min(1.15, wrap.clientWidth / graph.width, wrap.clientHeight / graph.height)
    state.diagramTx = (wrap.clientWidth - graph.width * state.diagramScale) / 2
    state.diagramTy = (wrap.clientHeight - graph.height * state.diagramScale) / 2
    state.diagramHasCustomTransform = false
    applyTransform()
  }
  const zoomAt = (factor, x = wrap.clientWidth / 2, y = wrap.clientHeight / 2) => {
    const scale = Math.max(Math.min(0.1, state.diagramScale), Math.min(2.4, state.diagramScale * factor))
    const ratio = scale / state.diagramScale
    state.diagramTx = x - (x - state.diagramTx) * ratio
    state.diagramTy = y - (y - state.diagramTy) * ratio
    state.diagramScale = scale
    state.diagramHasCustomTransform = true
    applyTransform()
  }
  const observer = new ResizeObserver(() => {
    if (!state.diagramHasCustomTransform) fitCanvas()
  })
  observer.observe(wrap)
  state.diagramCleanup = () => {
    observer.disconnect()
    events.abort()
  }
  if (state.diagramHasCustomTransform) applyTransform()
  else fitCanvas()

  const renderRelatedMessages = list => {
    if (!list.length) return '<p class="muted">暂无相关发言。</p>'
    const recordingIds = new Set(recordings.map(r => r.id))
    return list.map(m => `
      <article class="diag-meeting-item">
        <div><strong>${esc(m.speaker)}</strong><time>${shortTime(m.createdAt)}</time></div>
        <div class="msg-body">${messageBody(m)}</div>
        <div>
          <small>${esc(m.matchReason)}</small>
          <button type="button" class="btn-jump-audio diag-focus-msg" data-msg-id="${esc(m.id)}">定位发言</button>
          ${recordingIds.has(m.recordingId) && m.audioOffsetMs != null ? `
            <button type="button" class="btn-jump-audio diag-jump-audio" data-rec-id="${esc(m.recordingId)}" data-offset-ms="${Number(m.audioOffsetMs)}" title="回听录音">${icon('play', 12)} ${formatOffset(m.audioOffsetMs)}</button>` : ''}
        </div>
      </article>`).join('')
  }

  let matches = []
  const nodes = stage.querySelectorAll('.archify-node')
  const edges = stage.querySelectorAll('.archify-edge')
  const renderSelection = () => {
    const locked = nodeMap.get(state.diagramSelectedNodeId)
    const following = !locked && !state.diagramShowingUnassigned && state.diagramAutoFollow
    const node = locked ?? (following ? nodeMap.get(graph.activeNodeIds?.[0]) : null)
    const key = state.diagramShowingUnassigned ? 'pending' : (node?.id ?? 'overview')
    const scroll = inspector.dataset.key === key ? inspector.scrollTop : 0
    inspector.dataset.key = key
    follow.setAttribute('aria-pressed', String(following))
    follow.textContent = locked || state.diagramShowingUnassigned ? '恢复跟随' : '跟随讨论'
    follow.title = following ? '暂停跟随最新讨论' : '定位到最近讨论的节点'
    pending.setAttribute('aria-pressed', String(state.diagramShowingUnassigned))
    if (state.diagramShowingUnassigned) {
      inspector.innerHTML = `
        <h3>未关联的发言</h3>
        <p class="muted">这些发言暂时没有对应的接口或模型。</p>
        ${renderRelatedMessages(unassigned)}`
    } else if (node) {
      const related = node.relatedMessages ?? []
      inspector.innerHTML = `
        <div class="diag-node-meta">
          <span class="badge">${node.status === 'breaking' ? '兼容风险' : esc(node.badge || node.status)}</span>
          <span class="muted">${locked ? '已选中' : '最近讨论'}</span>
          ${locked ? `<button type="button" class="diag-clear" aria-label="取消选择" title="取消选择">${icon('close', 16)}</button>` : ''}
        </div>
        <h3>${esc(node.title)}</h3>
        <p class="muted">${esc(node.subtitle)}</p>
        ${node.evidence?.length ? `<h4>节点信息</h4><ul>${node.evidence.map(item => `<li>${esc(item)}</li>`).join('')}</ul>` : ''}
        <h4>关联发言 <span class="muted">${related.length}</span></h4>
        ${renderRelatedMessages(related)}`
    } else {
      inspector.innerHTML = `
        <h3>${esc(graph.title)}</h3><p class="muted">${esc(graph.subtitle)}</p>
        <h4>节点 <span class="muted">${graph.nodes.length}</span></h4>
        <p class="muted">选择节点查看源码、契约信息和关联发言。</p>
        ${graph.nodes.map(n => `<button type="button" class="diag-node-link" data-node-id="${esc(n.id)}">${esc(n.title)} ${icon('chevron-right', 14)}</button>`).join('')}`
    }
    inspector.scrollTop = scroll
    const linked = new Set([node?.id])
    edges.forEach(edge => {
      const { from, to } = edge.dataset
      const active = node && (node.id === from || node.id === to)
      if (active) { linked.add(from); linked.add(to) }
      edge.classList.toggle('dimmed', Boolean(locked && !active))
    })
    nodes.forEach(g => {
      const id = g.dataset.nodeId
      g.classList.toggle('selected', id === node?.id)
      g.setAttribute('aria-pressed', String(id === node?.id))
      g.classList.toggle('dimmed', Boolean(locked && !linked.has(id)))
    })
  }
  const applySearch = () => {
    const q = search.value.trim().toLowerCase()
    matches = q ? graph.nodes.filter(n =>
      `${n.title} ${n.subtitle} ${(n.evidence ?? []).join(' ')}`.toLowerCase().includes(q)) : []
    const hits = new Set(matches.map(node => node.id))
    nodes.forEach(g => g.classList.toggle('search-muted', Boolean(q && !hits.has(g.dataset.nodeId))))
    stage.classList.toggle('searching', Boolean(q))
    el('diag-match').textContent = q ? `${hits.size} 项` : ''
  }
  const setDrawer = open => {
    drawer.hidden = !open
    drawer.parentElement.classList.toggle('drawer-closed', !open)
    el('diag-drawer-toggle').setAttribute('aria-expanded', String(open))
  }
  const select = (id, center = false) => {
    state.diagramSelectedNodeId = id
    state.diagramShowingUnassigned = false
    if (id && drawer.hidden) setDrawer(true)
    if (center && nodeMap.has(id)) {
      const node = nodeMap.get(id)
      state.diagramScale = Math.max(state.diagramScale, 1)
      state.diagramTx = wrap.clientWidth / 2 - (node.x + node.w / 2) * state.diagramScale
      state.diagramTy = wrap.clientHeight / 2 - (node.y + node.h / 2) * state.diagramScale
      state.diagramHasCustomTransform = true
      applyTransform()
    }
    renderSelection()
  }
  if (!nodeMap.has(state.diagramSelectedNodeId)) state.diagramSelectedNodeId = null
  renderSelection()
  applySearch()
  on(search, 'input', applySearch)
  on(search, 'keydown', evt => {
    if (evt.key !== 'Enter' || !matches.length || evt.isComposing) return
    const index = matches.findIndex(n => n.id === state.diagramSelectedNodeId)
    select(matches[(index + 1) % matches.length].id, true)
  })
  on(inspector, 'click', evt => {
    const btn = evt.target.closest('button')
    if (!btn) return
    const { msgId, recId, offsetMs, nodeId } = btn.dataset
    if (msgId) {
      switchWorkspace('warroom')
      requestAnimationFrame(() => focusChatMessage(msgId))
    } else if (recId) jumpToStudioAudio(recId, Number(offsetMs || 0))
    else if (nodeId) select(nodeId, true)
    else if (btn.matches('.diag-clear')) select(null)
  })
  on(el('diag-drawer-toggle'), 'click', () => setDrawer(drawer.hidden))
  on(follow, 'click', () => {
    state.diagramAutoFollow = Boolean(state.diagramSelectedNodeId || state.diagramShowingUnassigned || !state.diagramAutoFollow)
    select(null)
  })
  on(pending, 'click', () => {
    state.diagramShowingUnassigned = !state.diagramShowingUnassigned
    state.diagramSelectedNodeId = null
    renderSelection()
  })

  let drag
  on(wrap, 'pointerdown', evt => {
    if (evt.button !== 0 || !evt.isPrimary || evt.target.closest('.archify-node')) return
    wrap.setPointerCapture(evt.pointerId)
    drag = { x: evt.clientX, y: evt.clientY, tx: state.diagramTx, ty: state.diagramTy, moved: false }
  })
  on(wrap, 'pointermove', evt => {
    if (!drag || !evt.isPrimary) return
    const dx = evt.clientX - drag.x
    const dy = evt.clientY - drag.y
    if (!drag.moved && Math.hypot(dx, dy) < 3) return
    drag.moved = true
    state.diagramTx = drag.tx + dx
    state.diagramTy = drag.ty + dy
    state.diagramHasCustomTransform = true
    applyTransform()
  })
  on(wrap, 'pointerup', evt => {
    if (!evt.isPrimary) return
    if (drag && !drag.moved) select(null)
    drag = null
  })
  on(wrap, 'lostpointercapture', () => { drag = null })
  on(wrap, 'wheel', evt => {
    evt.preventDefault()
    const rect = wrap.getBoundingClientRect()
    zoomAt(evt.deltaY < 0 ? 1.1 : 1 / 1.1, evt.clientX - rect.left, evt.clientY - rect.top)
  }, { passive: false })
  nodes.forEach(g => {
    const id = g.dataset.nodeId
    g.setAttribute('role', 'button')
    g.setAttribute('tabindex', '0')
    g.setAttribute('aria-label', nodeMap.get(id)?.title ?? id)
    on(g, 'click', () => select(id))
    on(g, 'keydown', evt => {
      if (evt.key === 'Enter' || evt.key === ' ') {
        evt.preventDefault()
        select(id)
      }
    })
  })

  on(el('studio-back-warroom'), 'click', () => switchWorkspace('warroom'))
  container.querySelectorAll('.diag-view-btn').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.view === view))
    on(btn, 'click', () => {
      if (state.diagramView === btn.dataset.view) return
      state.diagramView = btn.dataset.view
      state.diagramSelectedNodeId = null
      state.diagramHasCustomTransform = false
      search.value = ''
      renderStudioWorkspace()
    })
  })
  on(el('diag-motion'), 'click', evt => {
    state.diagramAnimate = !state.diagramAnimate
    stage.classList.toggle('no-motion', !state.diagramAnimate)
    evt.currentTarget.setAttribute('aria-pressed', String(state.diagramAnimate))
  })
  on(el('diag-theme'), 'click', () => {
    state.diagramTheme = state.diagramTheme === 'dark' ? 'light' : 'dark'
    renderStudioWorkspace()
  })
  on(el('diag-zoom-in'), 'click', () => zoomAt(1.2))
  on(el('diag-zoom-out'), 'click', () => zoomAt(1 / 1.2))
  on(el('diag-fit'), 'click', fitCanvas)
  on(document, 'pointerdown', evt => {
    if (!menu.contains(evt.target)) menu.open = false
  })
  on(menu, 'keydown', evt => {
    if (evt.key === 'Escape') {
      menu.open = false
      menu.querySelector('summary').focus()
    }
  })
  on(menu, 'click', evt => {
    if (evt.target.closest('a, button')) menu.open = false
  })
  on(el('diag-copy-mmd'), 'click', async () => {
    try {
      await navigator.clipboard.writeText(data.mermaid ?? '')
      showToast('已复制 Mermaid 源码', 'ok')
    } catch {
      showToast('无法写入剪贴板，请检查权限或下载 HTML。', 'warn')
    }
  })
  on(el('diag-export-png'), 'click', () => {
    const svgUrl = URL.createObjectURL(new Blob([data.svg], { type: 'image/svg+xml;charset=utf-8' }))
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(svgUrl)
      const canvas = document.createElement('canvas')
      canvas.width = graph.width * 2
      canvas.height = graph.height * 2
      const ctx = canvas.getContext('2d')
      ctx.scale(2, 2)
      ctx.drawImage(img, 0, 0)
      const a = document.createElement('a')
      a.href = canvas.toDataURL('image/png')
      a.download = `${view}-flow.png`
      a.click()
    }
    img.onerror = () => {
      URL.revokeObjectURL(svgUrl)
      showToast('图片生成失败，请重试或下载 HTML。', 'warn')
    }
    img.src = svgUrl
  })
}

// 桌面窗口关闭前还会收到录音器的 stop 事件和听写末句，不能只等待当前的 HTTP 请求。
const desktopWrites = new Set()
let desktopClose = null

function trackDesktopWrite(task) {
  if (!window.chrome?.webview) return task
  desktopWrites.add(task)
  const done = result => {
    desktopWrites.delete(task)
    if (desktopClose && result === false) desktopClose.failed = true
  }
  task.then(done, () => done(false))
  return task
}

async function prepareDesktopClose() {
  if (desktopClose) return
  desktopClose = { failed: false }
  try {
    stopListening()
  } catch {
    desktopClose.failed = true
  }
  while (desktopWrites.size) await Promise.allSettled([...desktopWrites])
  const message = desktopClose.failed ? 'koine-close-failed' : 'koine-close-ready'
  desktopClose = null
  window.chrome.webview.postMessage(message)
}

/** 每次听会独占录音器、时钟和上传队列，避免上一场的末片落入下一场。 */
async function startArchiveRecording(capture) {
  if (el('chk-save-recording')?.checked === false) return
  const opts = { audioBitsPerSecond: 48000 }
  if (MediaRecorder.isTypeSupported?.('audio/webm;codecs=opus')) opts.mimeType = 'audio/webm;codecs=opus'
  const recorder = new MediaRecorder(capture.stream, opts)
  const base = `/api/sessions/${capture.sessionId}/recordings`
  const started = await api(`${base}/start`, {
    method: 'POST',
    body: JSON.stringify({ mimeType: recorder.mimeType || 'audio/webm' }),
  })
  const id = started.recording?.id
  if (!id) throw new Error('未获得录音编号')
  const url = `${base}/${id}`
  if (capture !== state.capture) {
    // 启动请求返回前用户已停止，尚未录入任何音频。
    await api(url, { method: 'DELETE' })
    return
  }

  // 设备断开时录音器可能先自行变为 inactive，仍须等 stop 事件之前的最后一片。
  const stopped = new Promise(resolve => recorder.addEventListener('stop', resolve, { once: true }))
  const archive = { id, url, recorder, stopped, startedAt: Date.now(), uploads: Promise.resolve() }
  recorder.onerror = evt => { archive.error = evt.error || new Error('录音器发生错误') }
  recorder.ondataavailable = evt => {
    if (!evt.data?.size) return
    const elapsedMs = Math.max(0, (archive.stoppedAt ?? Date.now()) - archive.startedAt)
    archive.uploads = archive.uploads.then(() => api(`${url}/chunk`, {
      method: 'POST',
      headers: {
        'content-type': evt.data.type || 'audio/webm',
        'x-duration-ms': String(elapsedMs),
      },
      body: evt.data,
    })).catch(err => { archive.error = err })
  }
  try {
    recorder.start(10000)
  } catch (err) {
    await api(url, { method: 'DELETE' })
    throw err
  }
  capture.archive = archive
  if (started.snapshot) applySnapshot(started.snapshot)
}

/** 等最后一次 dataavailable 及其上传完成后再结束归档，时长不含上传等待。 */
async function stopArchiveRecording(archive) {
  archive.stoppedAt = Date.now()
  const { recorder, startedAt, stoppedAt, url } = archive
  if (recorder.state !== 'inactive') recorder.stop()
  await archive.stopped
  await archive.uploads
  const finished = await api(`${url}/finish`, {
    method: 'POST',
    body: JSON.stringify({ durationMs: Math.max(0, stoppedAt - startedAt), failed: Boolean(archive.error) }),
  })
  if (finished.snapshot) applySnapshot(finished.snapshot)
  if (archive.error) throw archive.error
}

/** 明确每种收音方式能听到哪些声音。 */
function showSourceHint() {
  if (state.listening) return
  const hints = {
    'native-dual': '同时采集会议软件的声音和本机麦克风。',
    system: '开始后选择会议标签页，并勾选“共享标签页音频”。',
    mic: '仅采集麦克风，不直接录制会议软件的声音。',
  }
  setLiveCaption(state.status?.asr?.effectiveProvider === 'disabled'
    ? '请先在“模型与语音”中启用语音识别。'
    : hints[el('asr-source').value] || '请选择会议音频来源。', false)
}

/** 更新实时字幕条。 */
function setLiveCaption(text, recording = state.listening) {
  el('live-text').textContent = text
  el('live-dot').classList.toggle('recording', recording)
}

/** 系统收音是独立进程。关闭页面时立即发出停止请求，不能依赖页面退出后执行回调。 */
async function stopNativeCapture(capture, leaving) {
  const current = () => !state.listening && capture.sessionId === state.activeSessionId
  if (!leaving) {
    try {
      await capture.nativeStart
    } catch {
      if (current()) setLiveCaption('系统收音未启动。')
      return false
    }
  }
  try {
    const res = await api(`/api/sessions/${capture.sessionId}/capture/stop`, { method: 'POST', keepalive: true })
    if (res.snapshot) applySnapshot(res.snapshot)
    const message = res.capture?.last_error ? `系统收音结束时出现异常：${res.capture.last_error}` : '已停止系统收音。'
    if (current()) setLiveCaption(message)
    if (res.capture?.last_error) showToast(message, 'warn')
    return !res.capture?.last_error
  } catch (err) {
    if (current()) setLiveCaption('停止系统收音失败，请检查语音服务。')
    showToast(`未能确认系统收音已停止，请检查语音服务：${err.message}`, 'warn')
    return false
  }
}

/** 停止实时会议听会。先解除当前采集，再异步等待该场归档，避免网络阻塞占用麦克风。 */
function stopListening({ leaving = false } = {}) {
  const capture = state.capture
  if (!capture) return
  state.capture = null
  syncListeningControls()
  clearInterval(capture.nativeTimer)
  clearInterval(capture.vadTimer)
  if (capture.nativeStart) {
    // 系统收音是单例。启动迟到也要停止，下一次启动必须等本次停止请求完成。
    state.nativeStopping = trackDesktopWrite(stopNativeCapture(capture, leaving))
  }
  if (capture.mediaRecorder?.state === 'recording') {
    try { capture.mediaRecorder.stop() } catch {
      // 停止调用失败时可能收不到 stop 事件，通知宿主并继续清理其它录音任务。
      if (desktopClose) desktopClose.failed = true
      capture.mediaRecorder.onstop?.()
    }
  }
  if (capture.audioCtx) capture.audioCtx.close().catch(() => {})
  if (capture.speechRec) {
    // Web Speech 的 stop() 仍可能返回最后一句，录音偏移不能超过停止时间。
    capture.stoppedAt = Date.now()
    const ended = new Promise(resolve => { capture.speechRec.onend = resolve })
    try {
      capture.speechRec.stop()
      trackDesktopWrite(ended)
    } catch {
      if (desktopClose) desktopClose.failed = true
    }
  }
  if (capture.archive) {
    trackDesktopWrite(stopArchiveRecording(capture.archive)).catch(err => {
      showToast(`录音可能不完整：${err.message}`, 'warn')
    })
  }
  capture.stream?.getTracks().forEach(track => track.stop())

  const vu = el('vu-bar')
  if (vu) vu.style.width = '0%'
  const btn = el('btn-listen')
  btn.innerHTML = icon('mic') + '开始听会'
  btn.classList.remove('btn-recording')
  btn.classList.add('btn-primary')
  setLiveCaption(capture.nativeStart ? '正在停止系统收音…' : '已停止实时听会。', false)
}

/** Blob 转 Base64。 */
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? '').split(',').pop())
    reader.onerror = () => reject(new Error('读取音频失败'))
    reader.readAsDataURL(blob)
  })
}

/** 向后端上传音频切片或整段录音进行 ASR + 说话人分离（支持关联完整录音时间轴）。 */
async function uploadAudioForAsr(blob, filename, { capture, recordingId, recordingOffsetMs = 0, saveRecording = false } = {}) {
  const sessionId = capture?.sessionId ?? state.activeSessionId
  if (!sessionId || !blob || blob.size < 400) return
  const speakerHint = capture?.speakerHint ?? '未知参会人'
  const sequence = capture && ++capture.sliceSequence
  const current = () => sessionId === state.activeSessionId
    && (!capture || (capture === state.capture && sequence === capture.sliceSequence))
  // 依次读取切片，避免较小的下一片抢先提交。最多同时等待 3 个 HTTP 响应，
  // 为实时事件、录音归档及交互请求留出浏览器连接。
  const read = async () => {
    if (capture?.uploads.size >= 3) await Promise.race(capture.uploads)
    return blobToBase64(blob)
  }
  const data = capture ? capture.reading.then(read) : read()
  if (capture) capture.reading = data.then(() => {}, () => {})
  const audioBase64 = await data
  if (current() && !capture) setLiveCaption(`正在通过 ${state.status?.asr?.model ?? 'ASR'} 识别并分离说话人…`)
  const pending = api(`/api/sessions/${sessionId}/audio`, {
    method: 'POST',
    body: JSON.stringify({
      audioBase64,
      filename,
      mimeType: blob.type || 'audio/webm',
      speakerHint,
      ...(recordingId ? { recordingId, recordingOffsetMs } : {}),
      ...(saveRecording ? { saveRecording: true } : {}),
    }),
  })
  if (capture) {
    const remove = () => capture.uploads.delete(settled)
    const settled = pending.then(remove, remove)
    capture.uploads.add(settled)
  }
  const res = await pending
  // 实时字幕和快照先于推理结束抵达。迟到的 HTTP 响应仅用于 SSE 掉线时兜底。
  if (!current() || (capture && state.eventSource?.readyState === 1)) return
  if (res.snapshot) applySnapshot(res.snapshot)
  const count = res.utterances?.length ?? 0
  if (count > 0) {
    const last = res.utterances[count - 1]
    setLiveCaption(`最新识别 [${last.speaker}]：${last.text}`, state.listening)
  } else {
    setLiveCaption('本段音频未检测到有效人声。')
  }
}

/** 开启实时会议听会（优先后端声纹分离 ASR，未配 Key 时自动走浏览器实时听写）。 */
async function startListening() {
  if (!state.activeSessionId || state.listening || desktopClose) return
  const asr = state.status?.asr ?? {}
  if (asr.effectiveProvider === 'disabled') {
    alert('ASR 语音识别当前已禁用，请在“模型与语音”中启用。')
    return
  }

  const sourceMode = el('asr-source').value
  if (sourceMode === 'system' && asr.effectiveProvider === 'browser') {
    alert('浏览器内置听写仅支持麦克风。如需共享标签页音频，请先配置语音识别服务。')
    return
  }
  const capture = {
    sessionId: state.activeSessionId,
    speakerHint: sourceMode === 'mic' ? '本地参会人' : '未知参会人',
    sliceSequence: 0,
    reading: Promise.resolve(),
    uploads: new Set(),
  }
  state.capture = capture
  syncListeningControls()
  const btn = el('btn-listen')
  btn.innerHTML = icon('stop') + '停止听会'
  btn.classList.remove('btn-primary')
  btn.classList.add('btn-recording')
  setLiveCaption('正在启动实时听会…', false)
  try {
    await beginCapture(capture, sourceMode, asr)
  } catch (err) {
    if (capture !== state.capture) return
    stopListening()
    throw err
  }
}

async function beginCapture(capture, sourceMode, asr) {
  const { sessionId } = capture
  // 阶段 2：Windows WASAPI 系统级无感双轨收音（远端扬声器环回 + 本机麦克风物理分轨）
  if (sourceMode === 'native-dual') {
    if (state.nativeStopping) await state.nativeStopping
    if (capture !== state.capture) return
    const dev = await api('/api/capture/devices')
    if (capture !== state.capture) return
    if (!dev.available) {
      throw new Error(dev.reason || '请先启动本地语音服务，或从“导入”中选择会议录音或转写稿。')
    }
    capture.nativeStart = api(`/api/sessions/${sessionId}/capture/start`, {
      method: 'POST',
      body: JSON.stringify({
        captureSystem: true,
        captureMic: true,
        saveRecording: el('chk-save-recording')?.checked !== false,
      }),
    })
    const res = await capture.nativeStart
    if (capture !== state.capture) return
    capture.nativeRecordingId = res.recordingId
    if (res.snapshot) applySnapshot(res.snapshot)
    setLiveCaption(`正在收听系统声音和麦克风…`, true)

    capture.nativeTimer = setInterval(async () => {
      if (capture !== state.capture) return
      try {
        const st = await api('/api/capture/status')
        if (capture !== state.capture) return
        const peak = Math.max(Number(st.remote_rms || 0), Number(st.local_rms || 0))
        const vu = el('vu-bar')
        if (vu) vu.style.width = `${Math.min(100, Math.round(peak * 420))}%`
        if (st.last_error) setLiveCaption(`无感收音提示：${st.last_error}`, true)
      } catch { /* ignore */ }
    }, 800)
    return
  }

  if (asr.effectiveProvider === 'browser') {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SpeechRec) {
      throw new Error('当前浏览器不支持 Web Speech API，请在“模型与语音”中配置 OpenAI Whisper 或本地 FunASR 网关，或直接使用“导入”中的“上传录音”。')
    }
    const rec = new SpeechRec()
    rec.lang = asr.language === 'en' ? 'en-US' : 'zh-CN'
    rec.continuous = true
    rec.interimResults = true

    if (el('chk-save-recording')?.checked !== false && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        if (capture !== state.capture) return stream.getTracks().forEach(t => t.stop())
        capture.stream = stream
        await trackDesktopWrite(startArchiveRecording(capture))
      } catch (err) {
        capture.stream?.getTracks().forEach(t => t.stop())
        if (capture === state.capture) showToast(`无法保存完整录音，仅启用浏览器听写：${err.message}`, 'warn')
      }
    }
    if (capture !== state.capture) return

    rec.onresult = async evt => {
      let interim = ''
      for (let i = evt.resultIndex; i < evt.results.length; i++) {
        const res = evt.results[i]
        const text = res[0]?.transcript?.trim() ?? ''
        if (res.isFinal && text.length >= 2) {
          if (capture === state.capture) setLiveCaption(`已识别：${text}`, true)
          try {
            const offsetMs = capture.archive
              ? Math.max(0, (capture.stoppedAt ?? Date.now()) - capture.archive.startedAt)
              : undefined
            const res = await trackDesktopWrite(api(`/api/sessions/${sessionId}/capture/utterance`, {
              method: 'POST',
              body: JSON.stringify({
                source: 'local', text,
                ...(capture.archive ? { recordingId: capture.archive.id, audioOffsetMs: offsetMs } : {}),
              }),
            }))
            if (res.snapshot) applySnapshot(res.snapshot)
          } catch (err) {
            if (capture === state.capture) setLiveCaption(`入库失败：${err.message}`, true)
          }
        } else {
          interim += text
        }
      }
      if (interim && capture === state.capture) setLiveCaption(`正在听写：${interim}`, true)
    }
    rec.onerror = evt => {
      if (capture !== state.capture) return
      if (evt.error !== 'no-speech') stopListening()
      setLiveCaption(`语音听写异常：${evt.error}`, false)
    }
    rec.onend = () => {
      if (capture === state.capture) {
        try { rec.start() } catch {
          capture.speechRec = null
          stopListening()
        }
      }
    }
    rec.start()
    capture.speechRec = rec
    setLiveCaption('正在听写麦克风声音…', true)
    return
  }

  // OpenAI 兼容 / 本地 Whisper / FunASR 声纹 Sidecar 模式：基于能量 VAD 自然句尾切句并提交声纹识别
  let stream
  if (sourceMode === 'system') {
    const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
    const audioTracks = displayStream.getAudioTracks()
    if (audioTracks.length === 0) {
      displayStream.getTracks().forEach(t => t.stop())
      throw new Error('共享时未勾选“共享音频”，请重新选择标签页/屏幕并勾选音频')
    }
    displayStream.getVideoTracks().forEach(t => t.stop())
    stream = new MediaStream(audioTracks)
  } else {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  }

  if (capture !== state.capture) return stream.getTracks().forEach(t => t.stop())
  capture.stream = stream
  stream.getAudioTracks().forEach(track => track.addEventListener('ended', () => {
    if (capture === state.capture) stopListening()
  }, { once: true }))

  // 并行启动完整会议录音归档轨（与实时 VAD 切片共用同一路音频流，互不干扰）
  await trackDesktopWrite(startArchiveRecording(capture))
  if (capture !== state.capture) return

  const audioCtx = new (window.AudioContext || window.webkitAudioContext)()
  capture.audioCtx = audioCtx
  const analyser = audioCtx.createAnalyser()
  analyser.fftSize = 1024
  audioCtx.createMediaStreamSource(stream).connect(analyser)
  const pcmBuf = new Float32Array(analyser.fftSize)

  const maxChunkMs = Math.max(4000, Number(asr.chunkSeconds ?? 8) * 1000)
  const silenceGapMs = 950
  const rmsThreshold = 0.015

  let segmentStartedAt = Date.now()
  let lastSpeechAt = 0
  let hasSpeech = false
  let closingSlice = false

  const startSliceRecorder = () => {
    if (capture !== state.capture) return
    const recorder = new MediaRecorder(stream)
    const parts = []
    segmentStartedAt = Date.now()
    const sliceOffsetMs = capture.archive
      ? Math.max(0, segmentStartedAt - capture.archive.startedAt)
      : 0
    const sliceRecId = capture.archive?.id
    lastSpeechAt = 0
    hasSpeech = false
    closingSlice = false

    recorder.ondataavailable = evt => { if (evt.data.size > 0) parts.push(evt.data) }
    const stopped = new Promise(resolve => { recorder.onstop = resolve })
    capture.mediaRecorder = recorder
    recorder.start()
    trackDesktopWrite(stopped.then(async () => {
      const spoke = hasSpeech
      if (capture === state.capture) startSliceRecorder()
      if (!spoke || parts.length === 0) return
      const blob = new Blob(parts, { type: recorder.mimeType || 'audio/webm' })
      await uploadAudioForAsr(blob, `live-${Date.now()}.webm`, {
        capture,
        recordingId: sliceRecId,
        recordingOffsetMs: sliceOffsetMs,
      })
    })).catch(err => {
      if (capture === state.capture) setLiveCaption(`ASR 识别出错：${err.message}`)
    })
  }

  setLiveCaption(`听会中，停顿时自动转写。`, true)
  startSliceRecorder()

  capture.vadTimer = setInterval(() => {
    if (capture !== state.capture) return
    analyser.getFloatTimeDomainData(pcmBuf)
    let sum = 0
    for (let i = 0; i < pcmBuf.length; i++) sum += pcmBuf[i] * pcmBuf[i]
    const rms = Math.sqrt(sum / pcmBuf.length)
    const vu = el('vu-bar')
    if (vu) vu.style.width = `${Math.min(100, Math.round(rms * 420))}%`

    const now = Date.now()
    if (rms >= rmsThreshold) {
      hasSpeech = true
      lastSpeechAt = now
    }

    const elapsed = now - segmentStartedAt
    const silentFor = lastSpeechAt > 0 ? now - lastSpeechAt : elapsed
    const shouldCut = (hasSpeech && silentFor >= silenceGapMs && elapsed >= 1500) || elapsed >= maxChunkMs

    if (shouldCut && !closingSlice && capture.mediaRecorder.state === 'recording') {
      closingSlice = true
      capture.mediaRecorder.stop()
    }
  }, 120)
}

/** 连接到指定会话并建立 SSE 实时订阅。 */
async function openSession(sessionId) {
  if (!sessionId) return false
  const load = ++state.sessionLoad
  const switching = sessionId !== state.activeSessionId
  const lock = value => {
    for (const id of ['ws-warroom', 'ws-studio', 'btn-demo-step']) {
      if (el(id)) el(id).inert = value
    }
  }
  lock(switching)
  if (!switching) {
    renderSessionSelect()
    return true
  }
  stopListening()
  let snap
  try {
    snap = await api(`/api/sessions/${sessionId}`)
    if (load !== state.sessionLoad) return false
    if (snap.session?.id !== sessionId) throw new Error('会话数据与所选会话不一致')
  } catch (err) {
    if (load === state.sessionLoad) {
      renderSessionSelect()
      alert(`打开会话失败：${err.message}`)
    }
    return false
  } finally {
    if (load === state.sessionLoad) lock(false)
  }

  // 请求成功后一次性切换数据和订阅，失败则保留原会话及其连接。
  state.eventSource?.close()
  el('sse-pill').classList.remove('live')
  if (state.activeSessionId) {
    clearReviewAudio()
    state.diagramLoad++
    state.diagramCleanup?.()
    state.diagramCleanup = null
    state.diagramData = null
    state.diagramSelectedNodeId = null
    state.diagramShowingUnassigned = false
    state.diagramHasCustomTransform = false
    el('studio-audio')?.pause()
    el('studio-root').innerHTML = ''
  }
  showSourceHint()
  state.activeSessionId = sessionId
  const stage = meetingStage({ proposalStatus: snap.activeProposal?.status })
  switchTab(stage === 'delivered' ? 'plan' : stage === 'pending' ? 'approval' : reviewRisk(snap.activeProposal).breaking ? 'drift' : 'ontology', false)
  el('meeting-import').open = false
  applySnapshot(snap)
  renderSessionSelect()

  const sse = new EventSource(`/api/sessions/${sessionId}/events`)
  state.eventSource = sse
  let captionId = 0
  sse.onopen = () => {
    captionId = 0
    if (sse === state.eventSource) el('sse-pill').classList.add('live')
  }
  sse.onerror = () => { if (sse === state.eventSource) el('sse-pill').classList.remove('live') }
  sse.addEventListener('transcript_preview', evt => {
    if (sse !== state.eventSource) return
    const u = JSON.parse(evt.data)
    captionId = u.captionId
    setLiveCaption(`正在分析：${u.text}`, state.listening)
  })
  sse.addEventListener('transcript_live', evt => {
    if (sse !== state.eventSource) return
    const u = JSON.parse(evt.data)
    if (!u.captionId || u.captionId >= captionId) {
      captionId = u.captionId ?? captionId
      setLiveCaption(`[${u.speaker}] ${u.text}`, state.listening)
    }
  })
  sse.addEventListener('snapshot', evt => {
    if (sse === state.eventSource) applySnapshot(JSON.parse(evt.data))
  })
  sse.addEventListener('meeting_bridge_ended', evt => {
    if (sse !== state.eventSource) return
    const info = JSON.parse(evt.data)
    showMeetingEndedRadar(info)
  })
  return true
}

function showAnalysis(visible) {
  el('warroom-grid').classList.toggle('show-review', visible)
  el('jump-discussion').ariaPressed = String(!visible)
  el('jump-analysis').ariaPressed = String(visible)
}

/** 切换右栏 Tab，窄窗口中只显示当前需要的面板。 */
function switchTab(name, reveal = true) {
  showAnalysis(reveal)
  state.activeTab = name
  document.querySelectorAll('.tab').forEach(t => {
    t.classList.toggle('active', t.dataset.tab === name)
    t.ariaPressed = String(t.dataset.tab === name)
  })
  document.querySelectorAll('.tab-body').forEach(b => b.classList.toggle('active', b.id === `tab-${name}`))
}

/** 切换统一设置中心的当前 Tab（model / speech / integrations / system）。 */
function switchSettingsTab(tab = 'model') {
  const valid = ['model', 'speech', 'integrations', 'system'].includes(tab) ? tab : 'model'
  document.querySelectorAll('.settings-tab').forEach(btn => {
    const active = btn.dataset.settingsTab === valid
    btn.classList.toggle('active', active)
    btn.setAttribute('aria-selected', String(active))
  })
  document.querySelectorAll('.settings-pane').forEach(pane => {
    pane.classList.toggle('active', pane.dataset.settingsPane === valid)
  })
  if (valid === 'system') {
    renderSystem()
    refreshTelemetry()
    runPreflightCheck({ openModal: false }).catch(() => {})
  }
}

/** 打开统一「设置」中心（支持直达模型/语音/集成通知/系统巡检任意 Tab）。 */
async function openSettingsModal(initialTab = 'model') {
  const tab = typeof initialTab === 'string' ? initialTab : 'model'
  try {
    const [llm, asr, cfg] = await Promise.all([
      api('/api/settings/llm'),
      api('/api/settings/asr'),
      api('/api/settings/connectors').catch(() => null),
    ])
    const form = el('form-settings')
    form.llmMode.value = llm.mode
    form.llmBaseUrl.value = llm.baseUrl
    form.llmModel.value = llm.model
    form.llmApiKey.value = ''
    form.llmApiKey.placeholder = llm.hasApiKey ? '已配置，留空保留同一服务的密钥' : '未配置'

    form.asrEnabled.checked = asr.enabled !== false
    form.asrProvider.value = asr.provider
    form.asrBaseUrl.value = asr.baseUrl
    form.asrModel.value = asr.model
    form.asrLanguage.value = asr.language
    form.asrChunkSeconds.value = String(asr.chunkSeconds ?? 6)
    form.asrDiarize.checked = asr.diarize !== false
    form.asrApiKey.value = ''
    form.asrApiKey.placeholder = asr.hasApiKey ? '已配置，留空保留同一服务的密钥' : '本地可留空'

    const whForm = el('form-webhook')
    if (whForm && cfg) {
      whForm.webhookEnabled.checked = Boolean(cfg.webhook?.enabled)
      whForm.webhookType.value = cfg.webhook?.type || 'feishu'
      whForm.webhookUrl.value = ''
      whForm.webhookUrl.placeholder = cfg.webhook?.hasUrl
        ? `已配置 (${cfg.webhook.maskedUrl})，留空保持不变`
        : 'https://open.feishu.cn/open-apis/bot/v2/hook/...'
      whForm.autoNotifyOnApproval.checked = cfg.webhook?.autoNotifyOnApproval !== false
    }
    if (el('roster-import-result')) el('roster-import-result').textContent = ''
    if (el('webhook-result')) el('webhook-result').textContent = ''
    switchSettingsTab(tab)
    if (!el('modal-settings').open) el('modal-settings').showModal()
    if (tab === 'system') renderSystem()
  } catch (err) {
    alert(`加载设置失败：${err.message}`)
  }
}

function renderDemoGuide() {
  const guide = el('demo-guide')
  const prop = state.snapshot?.activeProposal
  guide.hidden = !demoProject(state.snapshot?.session) || prop?.status === 'applied'
  if (guide.hidden) return
  const btn = el('btn-demo-step')
  const done = state.completedDemos.has(state.activeSessionId)
  btn.disabled = state.demoBusy
  btn.textContent = state.demoBusy ? '分析中…' : done ? '查看审批' : '下一步'
  el('demo-tip').textContent = done ? '演示结束，可核对变更并选择生成目标。'
    : '每次点击“下一步”模拟一轮发言，无需开启麦克风。'
}

async function createMeeting(form) {
  if (state.creating) return
  const btn = form ? form.querySelector('[type="submit"]') : el('btn-demo')
  const original = btn.innerHTML
  state.creating = true
  btn.disabled = true
  btn.textContent = '创建中…'
  try {
    const options = form ? { title: form.elements.title.value.trim(), sourcePath: form.sourcePath.value.trim(),
      framework: form.framework.value } : { title: '订单中心二期改造（示例）', useDemo: true }
    const snap = await api('/api/sessions', { method: 'POST', body: JSON.stringify(options) })
    if (form) {
      el('modal-session').close()
      form.reset()
    }
    state.sessions.unshift(snap.session)
    if (await openSession(snap.session.id)) switchWorkspace('warroom')
  } catch (err) {
    alert(`创建会议失败：${err.message}`)
  } finally {
    state.creating = false
    btn.disabled = false
    btn.innerHTML = original
  }
}

function syncImportStatus() {
  const busy = state.transcriptImports.has(state.activeSessionId)
  el('btn-transcript').disabled = busy
  el('import-label').textContent = busy ? '导入中…' : '导入'
}

/** 读取多平台会议字幕 / 智能纪要（Zoom/Teams .vtt、腾讯会议/飞书妙记/钉钉闪记 .srt/.txt/.json）。 */
async function importTranscript(evt) {
  const sessionId = state.activeSessionId
  const file = evt.target.files?.[0]
  evt.target.value = ''
  if (!file || !sessionId || state.transcriptImports.has(sessionId)) return
  state.transcriptImports.add(sessionId)
  syncImportStatus()
  try {
    if (!/\.(?:vtt|srt|txt|json)$/i.test(file.name)) {
      throw new Error('请选择 .vtt / .srt / .txt / .json 格式的会议字幕或纪要文件。')
    }
    const limit = 2 * 1024 * 1024
    if (file.size > limit) throw new Error('字幕/纪要超过 2 MB，请分段导入。')
    const rawText = (await file.text()).trim()
    if (!rawText) throw new Error('文件内容为空。')
    if (/[\u0000\ufffd]/.test(rawText)) throw new Error('请将文件保存为 UTF-8 文本编码。')
    const res = await api(`/api/sessions/${sessionId}/bridge/import-transcript`, {
      method: 'POST',
      body: JSON.stringify({ rawText, filename: file.name, format: 'auto', analyze: true }),
    })
    if (res.snapshot) applySnapshot(res.snapshot)
    showToast(`已导入 ${file.name}（${res.importedCount} 条发言 · ${res.speakers?.length ?? 0} 位参会人）`, 'ok')
  } catch (err) {
    alert(`字幕/纪要导入失败：${err.message}`)
  } finally {
    state.transcriptImports.delete(sessionId)
    syncImportStatus()
  }
}

let radarDismissedKey = ''
let radarEndedNotice = null

function updateBridgeSettingsInfo(localSnap = null) {
  const origin = window.location.origin
  const sid = state.activeSessionId || '<sessionId>'
  const evEl = el('bridge-events-url')
  const whEl = el('bridge-webhook-url')
  if (evEl) evEl.textContent = `${origin}/api/sessions/${sid}/bridge/events`
  if (whEl) whEl.textContent = `${origin}/api/meetings/webhook/feishu`
  const sumEl = el('bridge-radar-summary')
  if (sumEl && localSnap) {
    if (localSnap.hasActiveMeeting && localSnap.primaryMeeting) {
      const names = (localSnap.activeMeetings || []).map(m => `${m.label}${m.windowTitle ? `（${m.windowTitle}）` : ''}`).join('、')
      const modeTip = localSnap.capture?.nativeAvailable
        ? '本机 WASAPI 双轨无感收音已就绪'
        : '可用系统共享音频或 Chrome/Edge 字幕扩展实时同步'
      sumEl.textContent = `当前检测到运行中会议：${names} · ${modeTip}`
    } else {
      const modeTip = localSnap.capture?.nativeAvailable
        ? '本机 WASAPI 双轨无感收音已就绪'
        : '未检测到本地语音服务，可使用浏览器系统音或字幕扩展'
      sumEl.textContent = `当前未检测到活跃会议窗口 · ${modeTip}（支持腾讯会议、飞书、钉钉、企业微信、Zoom、Teams、Google Meet）`
    }
  }
}

function showMeetingEndedRadar(info = {}) {
  radarEndedNotice = info
  const bar = el('local-meeting-radar')
  if (!bar) return
  bar.classList.add('radar-ended')
  el('radar-title').textContent = '检测到本机会议已结束'
  el('radar-desc').textContent = `${info.meetingTitle || info.platform || '外部会议'}已退出，建议停止听会并进入会后 FDE 签发台核对改动。`
  const btn = el('btn-radar-listen')
  if (btn) btn.textContent = '进入会后签发台'
  bar.hidden = false
}

function renderLocalMeetingRadar(snap) {
  updateBridgeSettingsInfo(snap)
  const bar = el('local-meeting-radar')
  if (!bar) return
  if (radarEndedNotice) return

  // 正在听会且雷达检测到先前运行的会议进程已关闭 -> 温和提示进入会后签发台
  if (state.listening && Array.isArray(snap?.transitions?.ended) && snap.transitions.ended.length > 0 && !snap.hasActiveMeeting) {
    showMeetingEndedRadar({ platform: snap.transitions.ended[0] })
    return
  }

  const primary = snap?.primaryMeeting
  if (!snap?.hasActiveMeeting || !primary) {
    bar.hidden = true
    return
  }
  const key = `${primary.platform}:${primary.windowTitle || primary.processName}`
  if (key === radarDismissedKey || state.listening) {
    bar.hidden = true
    return
  }
  bar.classList.remove('radar-ended')
  el('radar-title').textContent = `检测到本机正在进行：${primary.label}`
  const modeText = snap.capture?.nativeAvailable ? '支持 Windows 双轨无感收音' : '将通过系统共享音频监听'
  el('radar-desc').textContent = `${primary.suggestedTitle || ''} · ${modeText}`
  const btn = el('btn-radar-listen')
  if (btn) btn.textContent = '一键监听本机会议'
  bar.hidden = false
  bar.dataset.radarKey = key
  bar.dataset.nativeAvailable = snap.capture?.nativeAvailable ? '1' : '0'
}

async function refreshLocalMeetingRadar({ force = false } = {}) {
  try {
    const snap = await api(`/api/meetings/local${force ? '?force=1' : ''}`)
    state.localMeetingRadar = snap
    renderLocalMeetingRadar(snap)
  } catch {
    // 静默忽略本机雷达探测偶发超时
  }
}

/** 绑定事件与初始化加载。 */
async function boot() {
  document.querySelectorAll('[data-icon]').forEach(node => { node.innerHTML = icon(node.dataset.icon) })
  el('today').innerHTML = icon('calendar',16) + new Date().toLocaleDateString('zh-CN', {
    month:'long', day:'numeric', weekday:'long', year:'numeric',
  })
  window.addEventListener('pagehide', () => stopListening({ leaving: true }))
  if (window.chrome?.webview) window.koineDesktopPrepareClose = prepareDesktopClose
  const feed = el('chat-feed')
  feed.addEventListener('scroll', () => {
    if (feed.clientHeight) followLatest(feed.scrollHeight - feed.scrollTop - feed.clientHeight < 45)
  })
  el('follow-latest').addEventListener('click', () => {
    followLatest(true)
    feed.scrollTop = feed.scrollHeight
    feed.focus({ preventScroll: true })
  })
  if (window.ResizeObserver) new ResizeObserver(() => {
    if (!feed.clientHeight) return
    if (state.followMessages) feed.scrollTop = feed.scrollHeight
    else if (feed.scrollHeight <= feed.clientHeight) followLatest(true)
  }).observe(feed)
  el('jump-discussion').addEventListener('click', () => showAnalysis(false))
  el('jump-analysis').addEventListener('click', () => showAnalysis(true))
  el('stop-listening').addEventListener('click', () => stopListening())
  document.querySelectorAll('.nav-item[data-workspace]').forEach(btn => {
    btn.addEventListener('click', () => switchWorkspace(btn.dataset.workspace))
  })
  document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab))
  })
  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => btn.closest('dialog').close())
  })

  el('btn-navigation').addEventListener('click', () => {
    const mobile = window.matchMedia('(max-width: 760px)').matches
    const toggled = el('app-shell').classList.toggle(mobile ? 'nav-open' : 'nav-compact')
    el('btn-navigation').setAttribute('aria-expanded', String(mobile ? toggled : !toggled))
  })
  el('nav-mask').addEventListener('click', closeNavigation)
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      el('meeting-import').open = false
      closeNavigation()
    }
  })
  window.addEventListener('click', e => {
    if (!e.target.closest('#meeting-import summary') && el('meeting-import')) el('meeting-import').open = false
    if (!e.target.closest('#room-tools-menu summary') && el('room-tools-menu')) el('room-tools-menu').open = false
    if (e.target.closest('#sidebar button')) closeNavigation()
  })
  el('btn-help').addEventListener('click', () => el('modal-help').showModal())
  el('btn-system')?.addEventListener('click', () => openSettingsModal('system'))
  el('btn-room-settings')?.addEventListener('click', () => openSettingsModal('speech'))
  el('btn-asr-summary')?.addEventListener('click', () => openSettingsModal('speech'))
  el('asr-source')?.addEventListener('change', updateAsrSummaryChip)
  el('chk-save-recording')?.addEventListener('change', updateAsrSummaryChip)
  document.querySelectorAll('.settings-tab').forEach(btn => {
    btn.addEventListener('click', () => switchSettingsTab(btn.dataset.settingsTab))
  })
  el('start-ollama')?.addEventListener('click', evt => startLocalOllama(evt.currentTarget))
  el('start-asr')?.addEventListener('click', async evt => {
    const btn = evt.currentTarget
    btn.disabled = true
    try {
      const asr = await api('/api/asr/start-local', { method: 'POST', body: '{}' })
      state.telemetry = { ...state.telemetry, asr }
      renderStatus()
      renderSystem()
    } catch (err) {
      if (el('system-speech')) el('system-speech').textContent = `启动失败，${err.message}`
    } finally {
      btn.disabled = false
    }
  })
  el('dash-telemetry-grid')?.querySelectorAll('[data-model]').forEach(btn => {
    btn.addEventListener('click', () => quickSwitchLocalModel(btn.dataset.model))
  })
  el('btn-expand-baseline')?.addEventListener('click', () => el('left-baseline-panel').showModal())
  el('btn-open-studio')?.addEventListener('click', () => switchWorkspace('studio'))
  el('btn-refresh-telemetry')?.addEventListener('click', refreshTelemetry)
  el('btn-unload-vram')?.addEventListener('click', evt => unloadLocalModel(evt.currentTarget))

  el('room-new').addEventListener('click', () => el('btn-new-session').click())
  el('empty-new').addEventListener('click', () => el('btn-new-session').click())
  el('empty-demo').addEventListener('click', () => el('btn-demo').click())
  el('lbl-upload').addEventListener('click', () => el('audio-upload').click())
  el('meeting-search').addEventListener('input', renderDashboard)
  el('meeting-sort').addEventListener('change', renderDashboard)
  el('dash-kpis').addEventListener('click', evt => {
    const key = evt.target.closest('[data-filter]')?.dataset.filter
    if (!key) return
    state.meetingFilter = key === state.meetingFilter ? 'all' : key
    renderDashboard()
  })
  el('dash-sessions-grid').addEventListener('click', async evt => {
    if (evt.target.closest('#clear-filters')) {
      el('meeting-search').value = ''
      state.meetingFilter = 'all'
      renderDashboard()
      el('meeting-search').focus()
      return
    }
    const btn = evt.target.closest('button[data-sid]')
    if (btn && await openSession(btn.dataset.sid)) switchWorkspace(btn.hasAttribute('data-studio') ? 'studio' : 'warroom')
  })

  el('asr-source').addEventListener('change', showSourceHint)

  el('session-select').addEventListener('change', evt => {
    if (evt.target.value) openSession(evt.target.value)
  })

  el('btn-new-session').addEventListener('click', () => el('modal-session').showModal())
  el('btn-transcript').addEventListener('click', () => el('transcript-upload').click())
  el('transcript-upload').addEventListener('change', importTranscript)
  el('btn-speakers').addEventListener('click', () => {
    renderSpeakersList()
    el('modal-speakers').showModal()
  })
  el('room-stepper')?.querySelectorAll('.step-pill[data-jump-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.dataset.jumpTab) switchTab(btn.dataset.jumpTab)
    })
  })
  async function sendQuickUtterance(rawText) {
    const sid = state.activeSessionId
    const content = String(rawText ?? '').trim()
    if (!sid || !content) return
    const input = el('quick-msg-input')
    const btn = el('btn-quick-send')
    if (btn) {
      btn.disabled = true
      btn.textContent = '分析中…'
    }
    try {
      const rolePair = String(el('quick-msg-role')?.value || 'fde|我（现场）').split('|')
      const role = rolePair[0] || 'fde'
      const speaker = rolePair[1] || '我（现场）'
      const snap = await api(`/api/sessions/${sid}/messages`, {
        method: 'POST',
        body: JSON.stringify({ speaker, role, content }),
      })
      if (input) input.value = ''
      applySnapshot(snap)
    } catch (err) {
      alert(`发送失败：${err.message}`)
    } finally {
      if (btn) {
        btn.disabled = false
        btn.textContent = '发送'
      }
    }
  }
  el('form-quick-msg')?.addEventListener('submit', async evt => {
    evt.preventDefault()
    const input = el('quick-msg-input')
    if (!input || !input.value.trim()) return
    await sendQuickUtterance(input.value)
  })
  document.querySelectorAll('.quick-try-chip').forEach(btn => {
    btn.addEventListener('click', () => sendQuickUtterance(btn.dataset.text))
  })
  el('btn-preflight')?.addEventListener('click', () => runPreflightCheck({ openModal: true }))
  el('btn-preflight-recheck')?.addEventListener('click', () => runPreflightCheck({ openModal: true }))
  el('chat-filter-bar')?.querySelectorAll('.filter-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      state.chatFilter = btn.dataset.filter || 'all'
      renderMessages()
    })
  })
  el('form-quick-fix')?.addEventListener('submit', async evt => {
    evt.preventDefault()
    const sid = state.activeSessionId
    if (!sid) return
    const wrongText = el('quick-fix-wrong')?.value.trim()
    const standardTerm = el('quick-fix-std')?.value.trim()
    const definition = el('quick-fix-def')?.value.trim() || ''
    const retroactive = Boolean(el('quick-fix-retro')?.checked)
    if (!wrongText || !standardTerm) return
    try {
      const res = await api(`/api/sessions/${sid}/glossary/quick-fix`, {
        method: 'POST',
        body: JSON.stringify({ wrongText, standardTerm, definition, retroactive }),
      })
      el('modal-quick-fix')?.close()
      if (res.snapshot) applySnapshot(res.snapshot)
      showToast(`✅ 已添加「${wrongText} → ${standardTerm}」${res.updatedMessages ? `，并同步修复了 ${res.updatedMessages} 条历史记录` : ''}`, 'ok', 4200)
    } catch (err) {
      alert(`快捷纠词失败：${err.message}`)
    }
  })
  el('btn-pack-export')?.addEventListener('click', () => {
    const sid = state.activeSessionId
    if (!sid) return
    if (el('meeting-import')) el('meeting-import').open = false
    const a = document.createElement('a')
    a.href = `/api/sessions/${encodeURIComponent(sid)}/pack/export?download=1`
    a.download = 'customer-pack.koine-pack.json'
    document.body.appendChild(a)
    a.click()
    a.remove()
    showToast('📦 客户资产包已导出（含术语库、参会人与纠偏样本）', 'ok', 3500)
  })
  el('btn-pack-import')?.addEventListener('click', () => {
    if (el('meeting-import')) el('meeting-import').open = false
    el('pack-upload')?.click()
  })
  el('pack-upload')?.addEventListener('change', async evt => {
    const file = evt.target.files?.[0]
    evt.target.value = ''
    const sid = state.activeSessionId
    if (!file || !sid) return
    try {
      const rawJson = await file.text()
      const res = await api(`/api/sessions/${sid}/pack/import`, {
        method: 'POST',
        body: JSON.stringify({ rawJson }),
      })
      if (res.snapshot) applySnapshot(res.snapshot)
      showToast(`✅ 已导入客户包：术语 ${res.importedGlossary} 条、参会人 ${res.importedSpeakers} 位、意图样本 ${res.importedFeedback} 条`, 'ok', 4800)
      runPreflightCheck({ openModal: false }).catch(() => {})
    } catch (err) {
      alert(`导入客户资产包失败：${err.message}`)
    }
  })
  el('btn-glossary')?.addEventListener('click', () => {
    renderGlossaryList()
    if (el('glossary-test-result')) el('glossary-test-result').textContent = ''
    el('modal-glossary')?.showModal()
  })
  document.querySelectorAll('.btn-glossary-preset').forEach(btn => {
    btn.addEventListener('click', async () => {
      const sid = state.activeSessionId
      if (!sid) return
      try {
        const res = await api(`/api/sessions/${sid}/glossary`, {
          method: 'POST',
          body: JSON.stringify({ presetId: btn.dataset.preset }),
        })
        if (res.snapshot) applySnapshot(res.snapshot)
        showToast(`✅ 已载入行业术语预设（${res.savedCount} 条）`, 'ok', 3500)
      } catch (err) {
        alert(`载入术语预设失败：${err.message}`)
      }
    })
  })
  el('btn-glossary-import')?.addEventListener('click', async () => {
    const sid = state.activeSessionId
    const box = el('glossary-batch-input')
    if (!sid || !box || !box.value.trim()) return
    try {
      const res = await api(`/api/sessions/${sid}/glossary`, {
        method: 'POST',
        body: JSON.stringify({ text: box.value }),
      })
      box.value = ''
      if (res.snapshot) applySnapshot(res.snapshot)
      showToast(`✅ 已添加 ${res.savedCount} 条专业术语，立即生效`, 'ok', 3500)
    } catch (err) {
      alert(`添加术语失败：${err.message}`)
    }
  })
  el('btn-glossary-test')?.addEventListener('click', async () => {
    const sid = state.activeSessionId
    const input = el('glossary-test-input')
    const out = el('glossary-test-result')
    if (!sid || !input || !out) return
    if (!input.value.trim()) {
      out.textContent = '请先输入一段包含专业术语或谐音错字的句子。'
      return
    }
    try {
      const res = await api(`/api/sessions/${sid}/glossary/test`, {
        method: 'POST',
        body: JSON.stringify({ text: input.value }),
      })
      const corr = (res.corrections ?? []).map(c => `${c.from}→${c.to}`).join('、')
      const hits = (res.matchedTerms ?? []).map(t => t.term).join('、')
      out.textContent = `纠偏结果：${res.text}${corr ? ` ｜ 已纠偏：${corr}` : ' ｜ 无替换'}${hits ? ` ｜ 命中术语护栏：${hits}` : ''}`
    } catch (err) {
      out.textContent = `测试失败：${err.message}`
    }
  })
  el('btn-settings')?.addEventListener('click', () => openSettingsModal('model'))

  el('btn-use-deepseek')?.addEventListener('click', () => {
    const form = el('form-settings')
    form.llmMode.value = 'openai'
    form.llmBaseUrl.value = 'https://api.deepseek.com/v1'
    form.llmModel.value = 'deepseek-chat'
    el('llm-probe-result').textContent = '已填入 DeepSeek (deepseek-chat)，展开高级参数粘贴 API Key 后点击“保存全部配置”'
    form.querySelector('details.modal-extra')?.setAttribute('open', '')
  })

  el('btn-use-siliconflow')?.addEventListener('click', () => {
    const form = el('form-settings')
    form.llmMode.value = 'openai'
    form.llmBaseUrl.value = 'https://api.siliconflow.cn/v1'
    form.llmModel.value = 'Qwen/Qwen2.5-32B-Instruct'
    el('llm-probe-result').textContent = '已填入硅基流动 (Qwen2.5-32B)，展开高级参数粘贴 API Key 后点击“保存全部配置”'
    form.querySelector('details.modal-extra')?.setAttribute('open', '')
  })

  el('btn-use-heuristic')?.addEventListener('click', () => {
    const form = el('form-settings')
    form.llmMode.value = 'heuristic'
    el('llm-probe-result').textContent = '已切换为纯离线规则模式（零显存、零 API Key），点击“保存全部配置”生效'
  })

  el('btn-open-onboarding')?.addEventListener('click', () => {
    el('modal-onboarding')?.showModal()
  })

  async function applyOnboardingChoice(payload, { launchDemo = false } = {}) {
    try {
      const res = await api('/api/onboarding', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
      if (state.status) {
        state.status.onboarding = res.onboarding
        state.status.llm = res.llm
        state.status.asr = res.asr
      }
      renderStatus()
      showSourceHint()
      refreshTelemetry()
      el('modal-onboarding')?.close()
      if (launchDemo) {
        el('btn-demo')?.click()
      } else {
        const label = payload.profile === 'cloud' ? '云端极速版' : (payload.profile === 'local' ? '本机全离线版' : '零配置试玩模式')
        showToast(`✅ 已启用「${label}」`, 'ok', 3800)
      }
    } catch (err) {
      alert(`切换模式失败：${err.message}`)
    }
  }

  el('btn-ob-cloud')?.addEventListener('click', () => {
    const providerId = el('ob-cloud-provider')?.value || 'deepseek'
    const apiKey = el('ob-cloud-key')?.value.trim() || ''
    applyOnboardingChoice({ profile: 'cloud', providerId, apiKey })
  })

  el('btn-ob-local')?.addEventListener('click', () => {
    const model = el('ob-local-model')?.value || 'qwen3-4b-local'
    applyOnboardingChoice({ profile: 'local', model })
  })

  el('btn-ob-demo')?.addEventListener('click', () => {
    applyOnboardingChoice({ profile: 'demo' }, { launchDemo: true })
  })

  el('btn-use-ollama-30b')?.addEventListener('click', () => {
    const form = el('form-settings')
    form.llmMode.value = 'openai'
    form.llmBaseUrl.value = 'http://127.0.0.1:11434/v1'
    form.llmModel.value = 'qwen3-30b-a3b-local'
    form.llmApiKey.value = 'ollama'
    el('llm-probe-result').textContent = '已填入本地 Qwen3-30B-A3B (Ollama :11434)，点击“保存全部配置”生效'
  })

  el('btn-use-ollama-4b')?.addEventListener('click', () => {
    const form = el('form-settings')
    form.llmMode.value = 'openai'
    form.llmBaseUrl.value = 'http://127.0.0.1:11434/v1'
    form.llmModel.value = 'qwen3-4b-local'
    form.llmApiKey.value = 'ollama'
    el('llm-probe-result').textContent = '已填入本地 Qwen3-4B (Ollama :11434)，点击“保存全部配置”生效'
  })

  el('btn-probe-llm')?.addEventListener('click', async () => {
    const box = el('llm-probe-result')
    box.textContent = '探测中…'
    const res = await api('/api/llm/health')
    if (res.ok) {
      const names = (res.models ?? []).map(m => m.name).slice(0, 4).join(', ')
      box.textContent = `在线 (${res.backend}${names ? `: ${names}` : ''})`
    } else {
      box.textContent = `未连通：${res.reason ?? `HTTP ${res.status ?? 'error'}`}`
    }
  })

  el('btn-use-local-sidecar')?.addEventListener('click', () => {
    const form = el('form-settings')
    form.asrProvider.value = 'openai-compatible'
    form.asrEnabled.checked = true
    form.asrApiKey.value = ''
    form.asrBaseUrl.value = 'http://127.0.0.1:8001/v1'
    form.asrModel.value = 'funasr-campplus-mossformer2'
    form.asrDiarize.checked = true
    el('asr-probe-result').textContent = '已填入本地声纹分离 Sidecar 地址，点击“保存全部配置”生效'
  })

  el('btn-probe-asr')?.addEventListener('click', async () => {
    const box = el('asr-probe-result')
    box.textContent = '探测中…'
    const res = await api('/api/asr/health')
    box.textContent = res.ok
      ? `在线 (${res.mode ?? 'ready'}, device=${res.device ?? 'unknown'})`
      : `未连通：${res.reason ?? `HTTP ${res.status ?? 'error'}`}`
  })

  el('btn-conclude-meeting')?.addEventListener('click', evt => {
    concludeActiveMeeting({ switchToSignoff: true, triggerBtn: evt.currentTarget })
  })
  el('btn-reopen-meeting')?.addEventListener('click', evt => {
    reopenActiveMeeting(evt.currentTarget)
  })

  // 演示资料（PPTX/MD）与现场实时标注（含 Ctrl+V 屏幕截图粘贴）
  const openDeckModal = () => {
    renderDeckModal()
    el('modal-deck')?.showModal()
  }
  el('btn-deck')?.addEventListener('click', openDeckModal)
  el('btn-deck-manage')?.addEventListener('click', openDeckModal)

  const stepDeckSlide = async delta => {
    const sid = state.activeSessionId
    const deck = state.snapshot?.deck
    if (!sid || !deck?.slides?.length) return
    const next = Math.max(1, Math.min((Number(deck.activeSlide) || 1) + delta, deck.slides.length))
    const res = await api(`/api/sessions/${sid}/deck/active-slide`, {
      method: 'POST',
      body: JSON.stringify({ slideNumber: next }),
    })
    if (res.snapshot) applySnapshot(res.snapshot)
  }
  el('btn-deck-prev')?.addEventListener('click', () => stepDeckSlide(-1))
  el('btn-deck-next')?.addEventListener('click', () => stepDeckSlide(1))

  document.querySelectorAll('.btn-deck-quick-ann').forEach(btn => {
    btn.addEventListener('click', async () => {
      const sid = state.activeSessionId
      const deck = state.snapshot?.deck
      if (!sid || !deck) return
      const tag = btn.dataset.tag || 'note'
      const cur = Number(deck.activeSlide) || 1
      const slide = deck.slides.find(s => s.number === cur)
      const prompts = {
        focus: `标记第 ${cur} 页「${slide?.title || ''}」为本期重点，可补充一句说明（留空则直接标记）：`,
        out_of_scope: `将第 ${cur} 页「${slide?.title || ''}」标为一期划掉（签发台将自动豁免），可填写原因：`,
        downstream: `标记第 ${cur} 页涉及外部系统联动，可填写需通知的团队/系统（如 WMS、财务清分）：`,
      }
      const note = prompt(prompts[tag] || '填写本页标注说明：', '')
      if (note === null) return
      try {
        const res = await api(`/api/sessions/${sid}/annotations`, {
          method: 'POST',
          body: JSON.stringify({ slideNumber: cur, tag, note: note.trim() || `${slide?.title || `第 ${cur} 页`} 已现场标记`, source: 'slide_bar' }),
        })
        if (res.snapshot) applySnapshot(res.snapshot)
        showToast('✅ 已将演示页标注实时同步进会议流与签发台！', 'ok', 3200)
      } catch (err) {
        alert(`标注失败：${err.message}`)
      }
    })
  })

  el('deck-file-upload')?.addEventListener('change', async evt => {
    const file = evt.target.files?.[0]
    evt.target.value = ''
    const sid = state.activeSessionId
    if (!file || !sid) return
    try {
      const contentBase64 = await blobToBase64(file)
      const res = await api(`/api/sessions/${sid}/deck`, {
        method: 'POST',
        body: JSON.stringify({ filename: file.name, contentBase64 }),
      })
      if (res.snapshot) applySnapshot(res.snapshot)
      showToast(`📎 已载入《${res.deck.title}》（${res.deck.slides.length} 页，已同步 ${res.addedGlossaryCount} 个系统词入术语库）`, 'ok', 4200)
    } catch (err) {
      alert(`导入演示资料失败：${err.message}`)
    }
  })

  el('form-deck-watch')?.addEventListener('submit', async evt => {
    evt.preventDefault()
    const sid = state.activeSessionId
    const localFilePath = el('deck-local-path')?.value.trim()
    if (!sid || !localFilePath) return
    try {
      const res = await api(`/api/sessions/${sid}/deck`, {
        method: 'POST',
        body: JSON.stringify({ localFilePath }),
      })
      if (res.snapshot) applySnapshot(res.snapshot)
      showToast(`📎 已绑定并开启 Ctrl+S 实时热监听：《${res.deck.title}》（${res.deck.slides.length} 页）`, 'ok', 4200)
    } catch (err) {
      alert(`绑定本机演示文件失败：${err.message}`)
    }
  })

  // 全局 Ctrl+V 粘贴屏幕截图直接作为现场带标注画面入流
  let pendingPasteImage = null
  const clearPastePreview = () => {
    pendingPasteImage = null
    if (el('paste-ann-preview')) el('paste-ann-preview').hidden = true
    if (el('paste-ann-note')) el('paste-ann-note').value = ''
  }
  document.addEventListener('paste', evt => {
    if (state.activeWorkspace !== 'warroom' || !state.activeSessionId) return
    const items = evt.clipboardData?.items ?? []
    const imgItem = [...items].find(it => it.type && it.type.startsWith('image/'))
    if (!imgItem) return
    const file = imgItem.getAsFile()
    if (!file) return
    evt.preventDefault()
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = String(reader.result || '')
      pendingPasteImage = { dataUrl, mime: file.type || 'image/png' }
      if (el('paste-ann-img')) el('paste-ann-img').src = dataUrl
      const dk = state.snapshot?.deck
      if (el('paste-ann-slide-hint')) {
        el('paste-ann-slide-hint').textContent = dk
          ? `将关联到《${dk.title}》第 ${dk.activeSlide} 页`
          : '将作为本场演示截图标注入流'
      }
      if (el('paste-ann-preview')) el('paste-ann-preview').hidden = false
      el('paste-ann-note')?.focus()
    }
    reader.readAsDataURL(file)
  })
  el('btn-paste-ann-cancel')?.addEventListener('click', clearPastePreview)
  el('btn-paste-ann-send')?.addEventListener('click', async () => {
    const sid = state.activeSessionId
    if (!sid || !pendingPasteImage) return
    const btn = el('btn-paste-ann-send')
    btn.disabled = true
    btn.textContent = '同步中…'
    try {
      const res = await api(`/api/sessions/${sid}/annotations`, {
        method: 'POST',
        body: JSON.stringify({
          slideNumber: state.snapshot?.deck?.activeSlide || 1,
          tag: el('paste-ann-tag')?.value || 'focus',
          note: el('paste-ann-note')?.value.trim() || '',
          imageBase64: pendingPasteImage.dataUrl,
          imageMime: pendingPasteImage.mime,
          source: 'screenshot_paste',
        }),
      })
      clearPastePreview()
      if (res.snapshot) applySnapshot(res.snapshot)
      showToast('📸 屏幕截图标注已实时入流并同步至签发台！', 'ok', 3400)
    } catch (err) {
      alert(`发送截图标注失败：${err.message}`)
    } finally {
      btn.disabled = false
      btn.textContent = '📸 发送截图标注'
    }
  })

  el('btn-listen').addEventListener('click', async () => {
    if (state.listening) {
      stopListening()
      return
    }
    if (state.telemetry?.asr?.starting && state.status?.asr?.effectiveProvider === 'openai-compatible') {
      showToast('语音模型正在加载，状态变为“在线”后即可开始听会。')
      return
    }
    try {
      await startListening()
    } catch (err) {
      alert(`无法开启实时听会：${err.message}`)
    }
  })

  el('audio-upload').addEventListener('change', async evt => {
    const sessionId = state.activeSessionId
    const file = evt.target.files?.[0]
    evt.target.value = ''
    if (!file) return
    try {
      const saveRecording = el('chk-save-recording')?.checked !== false
      await uploadAudioForAsr(file, file.name, { saveRecording })
    } catch (err) {
      alert(`音频识别失败：${err.message}\n提示：若使用 Whisper / FunASR 识别录音文件，请在“模型与语音”中配置 ASR 服务地址或 Key。`)
      if (sessionId === state.activeSessionId) setLiveCaption(`音频识别失败：${err.message}`)
    }
  })

  el('recording-select')?.addEventListener('change', evt => {
    state.selectedRecordingId = evt.target.value || null
    renderRecordingBar()
  })

  el('btn-rec-delete')?.addEventListener('click', async () => {
    if (!state.activeSessionId || !state.selectedRecordingId) return
    if (!confirm('确认彻底删除当前选中的完整会议录音文件吗？（讨论文字与契约记录将保留）')) return
    try {
      const res = await api(`/api/sessions/${state.activeSessionId}/recordings/${state.selectedRecordingId}`, {
        method: 'DELETE',
      })
      if (res.snapshot) applySnapshot(res.snapshot)
    } catch (err) {
      alert(`删除录音失败：${err.message}`)
    }
  })

  el('form-speakers').addEventListener('submit', async evt => {
    evt.preventDefault()
    if (!state.activeSessionId) return
    const form = evt.target
    const res = await api(`/api/sessions/${state.activeSessionId}/speakers`, {
      method: 'POST',
      body: JSON.stringify({
        speakerKey: form.speakerKey.value,
        displayName: form.displayName.value,
        role: form.role.value,
      }),
    })
    form.reset()
    if (res.snapshot) applySnapshot(res.snapshot)
  })

  el('form-session').addEventListener('submit', evt => {
    evt.preventDefault()
    createMeeting(evt.target)
  })
  el('btn-demo').addEventListener('click', () => createMeeting())
  el('btn-demo-step').addEventListener('click', async () => {
    const sessionId = state.activeSessionId
    if (!sessionId || state.demoBusy) return
    if (state.completedDemos.has(sessionId)) return switchTab('approval')
    state.demoBusy = true
    renderDemoGuide()
    try {
      const res = await api(`/api/sessions/${sessionId}/demo-step`, { method: 'POST' })
      if (res.done) state.completedDemos.add(sessionId)
      if (sessionId !== state.activeSessionId) return
      if (res.snapshot) applySnapshot(res.snapshot)
      const tab = reviewRisk(res.snapshot?.activeProposal).breaking ? 'drift' : res.done ? 'approval' : 'ontology'
      switchTab(tab, res.done)
    } catch (err) {
      showToast(`示例未完成：${err.message}`, 'warn')
    } finally {
      state.demoBusy = false
      renderDemoGuide()
    }
  })

  el('form-roster-import')?.addEventListener('submit', async evt => {
    evt.preventDefault()
    if (!state.activeSessionId) {
      alert('请先新建或选择会议，再导入参会人。')
      return
    }
    const form = evt.target
    const box = el('roster-import-result')
    try {
      const res = await api(`/api/sessions/${state.activeSessionId}/connectors/roster`, {
        method: 'POST',
        body: JSON.stringify({ rawText: form.rawText.value }),
      })
      if (res.snapshot) applySnapshot(res.snapshot)
      box.textContent = `已导入 ${res.importedCount} 位参会人${res.meetingTitle ? `（会议：${res.meetingTitle}）` : ''}`
      form.reset()
    } catch (err) {
      box.textContent = `❌ ${err.message}`
    }
  })

  el('form-webhook')?.addEventListener('submit', async evt => {
    evt.preventDefault()
    const form = evt.target
    const box = el('webhook-result')
    try {
      await api('/api/settings/connectors', {
        method: 'POST',
        body: JSON.stringify({
          webhook: {
            enabled: form.webhookEnabled.checked,
            type: form.webhookType.value,
            ...(form.webhookUrl.value.trim() ? { url: form.webhookUrl.value.trim() } : {}),
            autoNotifyOnApproval: form.autoNotifyOnApproval.checked,
          },
        }),
      })
      form.webhookUrl.value = ''
      box.textContent = '连接器配置已保存'
    } catch (err) {
      box.textContent = `❌ ${err.message}`
    }
  })

  el('btn-webhook-send-now')?.addEventListener('click', async () => {
    if (!state.activeSessionId) {
      alert('请先打开一个会话再推送摘要。')
      return
    }
    const box = el('webhook-result')
    box.textContent = '推送中…'
    try {
      const res = await api(`/api/sessions/${state.activeSessionId}/connectors/notify`, {
        method: 'POST',
        body: JSON.stringify({ event: 'summary' }),
      })
      box.textContent = `推送成功 (${res.type}, HTTP ${res.status})`
    } catch (err) {
      box.textContent = `❌ ${err.message}`
    }
  })

  el('form-settings').addEventListener('submit', async evt => {
    evt.preventDefault()
    const form = evt.target
    for (const field of [form.llmBaseUrl, form.asrBaseUrl]) {
      const endpoint = URL.parse(field.value.trim())
      if (!endpoint || !['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
        field.focus()
        return alert('请填写有效的 HTTP 或 HTTPS 服务地址，地址中不能包含用户名和密码。')
      }
    }
    const [llm, asr] = await Promise.allSettled([
      api('/api/settings/llm', {
        method: 'POST',
        body: JSON.stringify({
          mode: form.llmMode.value,
          baseUrl: form.llmBaseUrl.value,
          model: form.llmModel.value,
          ...(form.llmApiKey.value ? { apiKey: form.llmApiKey.value } : {}),
        }),
      }),
      api('/api/settings/asr', {
        method: 'POST',
        body: JSON.stringify({
          enabled: form.asrEnabled.checked,
          provider: form.asrProvider.value,
          baseUrl: form.asrBaseUrl.value,
          model: form.asrModel.value,
          language: form.asrLanguage.value,
          chunkSeconds: Number(form.asrChunkSeconds.value || 6),
          diarize: form.asrDiarize.checked,
          ...(form.asrApiKey.value ? { apiKey: form.asrApiKey.value } : {}),
        }),
      }),
    ])
    if (llm.status === 'fulfilled') state.status.llm = llm.value
    if (asr.status === 'fulfilled') state.status.asr = asr.value
    renderStatus()
    if (asr.status === 'fulfilled') showSourceHint()
    refreshTelemetry()
    const errors = [llm, asr].filter(r => r.status === 'rejected')
    if (errors.length) return alert(`配置未全部保存：${errors.map(r => r.reason.message).join('；')}`)
    form.llmApiKey.value = ''
    form.asrApiKey.value = ''
    el('modal-settings').close()
  })

  state.status = await api('/api/status')
  renderStatus()
  const list = await api('/api/sessions')
  state.sessions = list.sessions
  renderSessionSelect()
  renderDashboard()
  if (state.sessions.length > 0) {
    await openSession(state.sessions[0].id)
  } else if (state.status?.onboarding && state.status.onboarding.completed === false) {
    // 首次开箱且尚无历史会议时，弹出 30 秒模式选择向导（云端极速 vs 本机全离线 vs 直接试玩）
    el('modal-onboarding')?.showModal()
  }
  connectSystemEvents()
  el('btn-bridge-rescan')?.addEventListener('click', () => refreshLocalMeetingRadar({ force: true }))
  el('btn-radar-dismiss')?.addEventListener('click', () => {
    const bar = el('local-meeting-radar')
    if (bar?.dataset.radarKey) radarDismissedKey = bar.dataset.radarKey
    radarEndedNotice = null
    if (bar) bar.hidden = true
  })
  el('btn-radar-listen')?.addEventListener('click', async () => {
    const bar = el('local-meeting-radar')
    if (radarEndedNotice) {
      radarEndedNotice = null
      if (bar) bar.hidden = true
      if (state.listening) stopListening()
      if (state.activeSessionId) {
        switchWorkspace('warroom')
        await concludeActiveMeeting({ switchToSignoff: true })
      }
      return
    }
    // 优先复用当前会话，若无会话则直接打开新建会议弹窗并预填检测到的会议标题
    const primary = state.localMeetingRadar?.primaryMeeting
    if (!state.activeSessionId && state.sessions.length > 0) {
      await openSession(state.sessions[0].id)
    }
    if (!state.activeSessionId) {
      const form = el('form-session')
      if (form?.title && primary?.suggestedTitle) form.title.value = primary.suggestedTitle
      el('modal-session')?.showModal()
      return
    }
    switchWorkspace('warroom')
    const srcSel = el('asr-source')
    if (srcSel) {
      srcSel.value = bar?.dataset.nativeAvailable === '1' ? 'native-dual' : 'display-audio'
      showSourceHint()
    }
    if (bar) bar.hidden = true
    if (!state.listening) el('btn-listen')?.click()
  })
  await refreshTelemetry()
  refreshLocalMeetingRadar().catch(() => {})
  state.telemetryTimer = setInterval(() => {
    if (document.visibilityState === 'visible') {
      refreshTelemetry()
      refreshLocalMeetingRadar().catch(() => {})
    }
  }, 5000)
}

boot().catch(err => {
  console.error(err)
  alert(`初始化失败：${err.message}`)
})
