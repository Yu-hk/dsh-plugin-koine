/**
 * Koine-FDE HTTP REST API + SSE 实时流 + 静态作战台服务。
 *
 * 导出 `createApp(options)` 以便在端到端测试中以随机端口启动并优雅销毁，
 * 直接运行 `node src/server.mjs` 时按配置端口启动并打印访问地址。
 *
 * @module koine-fde/server
 */

import { execFile, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { freemem, totalmem } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import {
  CLOUD_LLM_PRESETS,
  createConfig,
  isLoopback,
  loadOnboardingState,
  publicAsrView,
  publicLlmView,
  saveOnboardingState,
  updateAsrConfig,
  updateLlmConfig,
} from './config.mjs'
import { probeAsrHealth, stripAudioDataUrl } from './asr-engine.mjs'
import { reloadIntentRouterRemote } from './intent-client.mjs'
import { localAsr } from './local-asr.mjs'
import { loadConnectorsConfig, publicConnectorsView, saveConnectorsConfig } from './connectors.mjs'
import { createLocalMeetingMonitor } from './meeting-monitor.mjs'
import { BridgeDedupeCache, normalizePlatformWebhook } from './meeting-bridge.mjs'
import { FdeOrchestrator, AVAILABLE_TARGETS } from './fde-orchestrator.mjs'
import { resetLlmCircuitBreaker } from './llm-engine.mjs'
import { KoineMcpClient } from './koine-mcp-client.mjs'
import { FdeStore, defaultDbPath } from './store.mjs'

const execFileAsync = promisify(execFile)
const PUBLIC_DIR = resolve(fileURLToPath(new URL('../public', import.meta.url)))

let cachedGpuSnap = { ts: 0, value: null }

/** 读取本机 NVIDIA GPU 实时显存占用（带 2.5s 轻缓存，避免高频轮询触发过多子进程）。 */
async function probeGpuMemory() {
  const now = Date.now()
  if (now - cachedGpuSnap.ts < 2500 && cachedGpuSnap.value) return cachedGpuSnap.value
  try {
    const { stdout } = await execFileAsync(
      'nvidia-smi',
      ['--query-gpu=name,memory.used,memory.free,memory.total', '--format=csv,noheader,nounits'],
      { timeout: 2000, windowsHide: true },
    )
    const line = String(stdout ?? '').trim().split(/\r?\n/)[0] ?? ''
    const parts = line.split(',').map(s => s.trim())
    if (parts.length >= 4) {
      const usedMB = Number(parts[1]) || 0
      const freeMB = Number(parts[2]) || 0
      const totalMB = Number(parts[3]) || 0
      const value = {
        available: true,
        name: parts[0],
        usedMB,
        freeMB,
        totalMB,
        usagePct: totalMB > 0 ? Math.round((usedMB / totalMB) * 100) : 0,
      }
      cachedGpuSnap = { ts: now, value }
      return value
    }
  } catch {
    // 无 NVIDIA GPU 或未安装 nvidia-smi 时优雅回退
  }
  const fallback = { available: false, name: '', usedMB: 0, freeMB: 0, totalMB: 0, usagePct: 0 }
  cachedGpuSnap = { ts: now, value: fallback }
  return fallback
}

/** 定位本机已安装的 Ollama 可执行文件路径（兼容 Windows / macOS / Linux）。 */
function findLocalOllamaBinary() {
  const candidates = process.platform === 'win32'
    ? [
        process.env.OLLAMA_EXE,
        'D:\\workspace\\ollama\\ollama.exe',
        process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe') : '',
      ]
    : process.platform === 'darwin'
      ? [
          process.env.OLLAMA_EXE,
          '/opt/homebrew/bin/ollama',
          '/usr/local/bin/ollama',
          '/Applications/Ollama.app/Contents/Resources/ollama',
        ]
      : [
          process.env.OLLAMA_EXE,
          '/usr/local/bin/ollama',
          '/usr/bin/ollama',
        ]
  for (const p of candidates.filter(Boolean)) {
    if (existsSync(p)) return p
  }
  return 'ollama'
}

/** 采集本地 Ollama 驻留模型（/api/ps）与已装模型清单（/api/tags）。 */
async function probeOllamaTelemetry(llmConfig) {
  const rawBase = String(llmConfig?.baseUrl ?? 'http://127.0.0.1:11434/v1').replace(/\/+$/, '')
  const rootBase = rawBase.endsWith('/v1') ? rawBase.slice(0, -3) : rawBase
  const isLocal = isLoopback(rootBase)
  const checkedAt = new Date().toISOString()
  if (!isLocal) {
    return { online: false, isLocal: false, rootBase, loadedModels: [], installedModels: [], modelReady: false, checkedAt }
  }
  try {
    const [psRes, tagsRes] = await Promise.all([
      fetch(`${rootBase}/api/ps`, { signal: AbortSignal.timeout(5000) }),
      fetch(`${rootBase}/api/tags`, { signal: AbortSignal.timeout(5000) }),
    ])
    if (!psRes.ok && !tagsRes.ok) {
      return { online: false, isLocal: true, rootBase, loadedModels: [], installedModels: [], modelReady: false, checkedAt }
    }
    const psData = psRes.ok ? await psRes.json().catch(() => ({})) : {}
    const tagsData = tagsRes.ok ? await tagsRes.json().catch(() => ({})) : {}
    const loadedModels = (psData.models ?? []).map(m => ({
      name: m.name,
      sizeMB: Math.round((m.size ?? 0) / 1024 / 1024),
      vramMB: Math.round((m.size_vram ?? 0) / 1024 / 1024),
    }))
    const installedModels = (tagsData.models ?? []).map(m => ({
      name: m.name,
      sizeMB: Math.round((m.size ?? 0) / 1024 / 1024),
    }))
    const targetModel = String(llmConfig?.model ?? '').trim().toLowerCase()
    const modelReady = targetModel.length > 0 && installedModels.some(m => {
      const n = String(m.name ?? '').toLowerCase()
      return n === targetModel || n === `${targetModel}:latest`
    })
    return { online: true, isLocal: true, rootBase, loadedModels, installedModels, modelReady, checkedAt }
  } catch {
    return { online: false, isLocal: true, rootBase, loadedModels: [], installedModels: [], modelReady: false, checkedAt }
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
}

/** 读取原始请求体 Buffer，支持指定字节上限。 */
async function readRawBody(req, maxBytes = 2 * 1024 * 1024) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > maxBytes) throw new Error('request body too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/** 读取 JSON 请求体。 */
async function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  const buf = await readRawBody(req, maxBytes)
  const raw = buf.toString('utf8').trim()
  if (raw.length === 0) return {}
  return JSON.parse(raw)
}

/** 输出 JSON 响应。 */
function json(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(`${JSON.stringify(data)}\n`)
}

/** 流式输出会议录音文件，支持 HTTP Range (206 Partial Content) 拖动回放与附件下载。 */
function serveRecordingStream(req, res, rec, { download = false } = {}) {
  if (!rec || !rec.filePath || !existsSync(rec.filePath)) {
    return json(res, 404, { error: '录音文件不存在或已被清理' })
  }
  const total = statSync(rec.filePath).size
  const contentType = /^audio\/[\w.+-]+$/i.test(rec.mimeType) ? rec.mimeType : 'application/octet-stream'
  const baseHeaders = {
    'content-type': contentType,
    'x-content-type-options': 'nosniff',
    'accept-ranges': 'bytes',
    'cache-control': 'no-cache',
  }
  if (download) {
    const encoded = encodeURIComponent(rec.filename || `meeting-${rec.id}.webm`)
    baseHeaders['content-disposition'] = `attachment; filename="meeting.webm"; filename*=UTF-8''${encoded}`
  }

  const rangeHeader = req.headers.range
  let start = 0
  let end = total - 1
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(String(rangeHeader).trim())
    if (match?.[1]) {
      start = Number(match[1])
      if (match[2]) end = Math.min(end, Number(match[2]))
    } else {
      // bytes=-N 表示最后 N 字节。空区间和 -0 均不可满足。
      start = Math.max(0, total - Number(match?.[2] || 0))
    }
    if (start > end || start >= total) {
      res.writeHead(416, { 'content-range': `bytes */${total}` })
      res.end()
      return
    }
    baseHeaders['content-range'] = `bytes ${start}-${end}/${total}`
  }

  res.writeHead(rangeHeader ? 206 : 200, {
    ...baseHeaders,
    'content-length': String(end - start + 1),
  })
  if (total === 0) {
    res.end()
    return
  }
  const stream = createReadStream(rec.filePath, { start, end })
  stream.on('error', err => res.destroy(err))
  res.on('close', () => stream.destroy())
  stream.pipe(res)
}

/** 托管 public/ 静态资源。 */
function serveStatic(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
  const target = resolve(join(PUBLIC_DIR, rel))
  if (target !== PUBLIC_DIR && !target.startsWith(PUBLIC_DIR + sep)) {
    res.writeHead(403)
    res.end('Forbidden')
    return
  }
  if (!existsSync(target) || !statSync(target).isFile()) {
    res.writeHead(404)
    res.end('Not Found')
    return
  }
  const ext = extname(target)
  res.writeHead(200, { 'content-type': MIME[ext] ?? 'application/octet-stream' })
  res.end(readFileSync(target))
}

/**
 * 创建并初始化 Koine-FDE 应用实例。
 */
export async function createApp(overrides = {}) {
  const config = createConfig(overrides)
  const speech = overrides.manageLocalAsr ? localAsr(config) : null
  const speechHealth = () => speech ? speech.health() : probeAsrHealth(config.asr)
  const store = new FdeStore(defaultDbPath(config.dataDir))
  const mcp = new KoineMcpClient({ koineRoot: config.koineRoot })
  const orchestrator = new FdeOrchestrator({ config, store, mcp })
  const meetingMonitor = createLocalMeetingMonitor(overrides.meetingMonitorOptions)
  const bridgeDedupe = new BridgeDedupeCache()
  try {
    await orchestrator.init()
  } catch (error) {
    mcp.close()
    store.close()
    throw error
  }

  // 后台定时检测本地 Ollama 启动与在线状态，实现“先开工作台、后开 Ollama”无感热恢复
  const systemClients = new Set()
  const ollamaWatchdog = {
    enabled: overrides.enableOllamaWatchdog !== false,
    intervalMs: Math.max(500, Number(overrides.ollamaWatchdogMs ?? 5000)),
    lastState: null,
    lastCheckedAt: null,
    lastOnlineAt: null,
    lastTransition: null,
    latest: null,
    consecutiveOfflineCount: 0,
  }

  /** 向所有已连接的全局系统 SSE 客户端广播事件。 */
  const broadcastSystemEvent = (eventName, payload) => {
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`
    for (const client of systemClients) {
      try {
        client.write(frame)
      } catch {
        systemClients.delete(client)
      }
    }
  }

  /** 执行一次 Ollama 探测并维护在线/离线状态跃迁与实时推送（连续 2 次失败才判离线，防止大模型冷加载高 IO 抖动刷屏）。 */
  const refreshOllamaWatchdog = async ({ silent = false } = {}) => {
    const snap = await probeOllamaTelemetry(config.llm)
    const rawState = snap.isLocal ? (snap.online ? 'online' : 'offline') : 'remote'
    const prevState = ollamaWatchdog.lastState
    ollamaWatchdog.lastCheckedAt = snap.checkedAt

    let nextState = rawState
    if (rawState === 'offline') {
      ollamaWatchdog.consecutiveOfflineCount += 1
      // 从在线掉线时做 2 次防抖，避免 30B 载入磁盘 IO 阻塞探测造成误报
      if (prevState === 'online' && ollamaWatchdog.consecutiveOfflineCount < 2) {
        return ollamaWatchdog.latest ?? snap
      }
    } else {
      ollamaWatchdog.consecutiveOfflineCount = 0
    }

    ollamaWatchdog.latest = snap
    if (snap.online) ollamaWatchdog.lastOnlineAt = snap.checkedAt
    ollamaWatchdog.lastState = nextState

    if (prevState !== null && prevState !== nextState) {
      const transition = { from: prevState, to: nextState, at: snap.checkedAt }
      ollamaWatchdog.lastTransition = transition
      if (nextState === 'online') {
        resetLlmCircuitBreaker(config.llm)
      }
      if (!silent) {
        if (nextState === 'online') {
          console.log(`[koine-fde] 检测到本地 Ollama 已启动上线 (${snap.rootBase})，已自动接管本地推理！`)
        } else if (nextState === 'offline') {
          console.log(`[koine-fde] 检测到本地 Ollama 已断开 (${snap.rootBase})，将继续每 ${Math.round(ollamaWatchdog.intervalMs / 1000)}s 自动检测重连。`)
        }
      }
      broadcastSystemEvent('ollama_status', {
        ollama: snap,
        transition,
        watchdog: {
          intervalMs: ollamaWatchdog.intervalMs,
          lastCheckedAt: ollamaWatchdog.lastCheckedAt,
          lastOnlineAt: ollamaWatchdog.lastOnlineAt,
          lastTransition: ollamaWatchdog.lastTransition,
        },
      })
    }
    return snap
  }

  let watchdogTimer = null
  if (ollamaWatchdog.enabled) {
    refreshOllamaWatchdog({ silent: true }).catch(() => {})
    watchdogTimer = setInterval(() => {
      refreshOllamaWatchdog().catch(() => {})
    }, ollamaWatchdog.intervalMs)
    watchdogTimer.unref?.()
  }

  const server = createServer(async (req, res) => {
    try {
      // 允许本机回环页面与浏览器会议字幕扩展（chrome-extension:// / moz-extension://）安全访问本地 API
      const origin = String(req.headers.origin ?? '')
      if (origin && /^(?:chrome-extension:\/\/|moz-extension:\/\/|https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$)/i.test(origin)) {
        res.setHeader('access-control-allow-origin', origin)
        res.setHeader('vary', 'Origin')
        res.setHeader('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
        res.setHeader('access-control-allow-headers', 'content-type, authorization, x-koine-bridge')
      }
      if ((req.method ?? 'GET').toUpperCase() === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const path = url.pathname
      const method = (req.method ?? 'GET').toUpperCase()
      if (method === 'GET' && path === '/api/status') {
        return json(res, 200, {
          ok: true,
          service: 'koine-fde',
          platform: process.platform,
          bundledKoine: Boolean(config.bundledKoine),
          mcp: mcp.status(),
          llm: publicLlmView(config.llm),
          asr: publicAsrView(config.asr),
          onboarding: loadOnboardingState(config),
          cloudPresets: CLOUD_LLM_PRESETS,
          targets: AVAILABLE_TARGETS,
        })
      }

      if (method === 'GET' && path === '/api/onboarding') {
        return json(res, 200, {
          ok: true,
          platform: process.platform,
          bundledKoine: Boolean(config.bundledKoine),
          onboarding: loadOnboardingState(config),
          cloudPresets: CLOUD_LLM_PRESETS,
          llm: publicLlmView(config.llm),
          asr: publicAsrView(config.asr),
        })
      }

      if (method === 'POST' && path === '/api/onboarding') {
        const body = await readJsonBody(req)
        const profile = String(body.profile ?? 'demo').trim()
        let llmView = publicLlmView(config.llm)
        let asrView = publicAsrView(config.asr)

        if (profile === 'cloud') {
          const preset = CLOUD_LLM_PRESETS.find(p => p.id === body.providerId)
          const baseUrl = String(body.baseUrl || preset?.baseUrl || 'https://api.deepseek.com/v1').trim()
          const model = String(body.model || preset?.model || 'deepseek-chat').trim()
          const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : ''
          llmView = updateLlmConfig(config, {
            mode: apiKey ? 'openai' : 'auto',
            baseUrl,
            model,
            ...(apiKey ? { apiKey } : {}),
          })
          // 云端极速版默认开启浏览器零门槛听写（若选 OpenAI 且填了 Key 则自动开启 OpenAI 兼容语音）
          if (preset?.id === 'openai' && apiKey) {
            asrView = updateAsrConfig(config, {
              enabled: true,
              provider: 'openai-compatible',
              baseUrl: 'https://api.openai.com/v1',
              model: 'gpt-4o-transcribe-diarize',
              apiKey,
            })
          } else {
            asrView = updateAsrConfig(config, {
              enabled: true,
              provider: 'browser',
            })
          }
          resetLlmCircuitBreaker()
        } else if (profile === 'local') {
          const localModel = String(body.model || 'qwen3-4b-local').trim()
          llmView = updateLlmConfig(config, {
            mode: 'openai',
            baseUrl: 'http://127.0.0.1:11434/v1',
            model: localModel,
            apiKey: 'ollama',
          })
          asrView = updateAsrConfig(config, {
            enabled: true,
            provider: 'openai-compatible',
            baseUrl: 'http://127.0.0.1:8001/v1',
            model: 'funasr-campplus-mossformer2',
          })
          resetLlmCircuitBreaker()
        } else {
          // demo / zero-config 离线体验模式：零显存、零密钥立即可玩
          llmView = updateLlmConfig(config, { mode: 'heuristic' })
          asrView = updateAsrConfig(config, { enabled: true, provider: 'browser' })
          resetLlmCircuitBreaker()
        }

        const onboarding = saveOnboardingState(config, {
          completed: true,
          profile,
          providerId: String(body.providerId ?? ''),
        })
        return json(res, 200, { ok: true, onboarding, llm: llmView, asr: asrView })
      }

      if (method === 'GET' && path === '/api/settings/llm') {
        return json(res, 200, publicLlmView(config.llm))
      }

      if (method === 'POST' && path === '/api/settings/llm') {
        const body = await readJsonBody(req)
        const updated = updateLlmConfig(config, body)
        resetLlmCircuitBreaker()
        return json(res, 200, updated)
      }

      if (method === 'GET' && path === '/api/llm/health') {
        const rawBase = String(config.llm?.baseUrl ?? 'http://127.0.0.1:11434/v1').replace(/\/+$/, '')
        const rootBase = rawBase.endsWith('/v1') ? rawBase.slice(0, -3) : rawBase
        try {
          // 优先探测 Ollama /api/tags（列出已安装本地模型），否则回退标准 OpenAI /models
          const tagsRes = await fetch(`${rootBase}/api/tags`, { signal: AbortSignal.timeout(3000) })
          if (tagsRes.ok) {
            const d = await tagsRes.json()
            return json(res, 200, {
              ok: true,
              backend: 'ollama',
              baseUrl: rawBase,
              activeModel: config.llm?.model ?? '',
              models: (d.models ?? []).map(m => ({ name: m.name, sizeMB: Math.round((m.size ?? 0) / 1024 / 1024) })),
            })
          }
          const modRes = await fetch(`${rawBase}/models`, {
            headers: config.llm?.apiKey ? { authorization: `Bearer ${config.llm.apiKey}` } : {},
            signal: AbortSignal.timeout(3000),
          })
          if (modRes.ok) {
            const d = await modRes.json()
            return json(res, 200, {
              ok: true,
              backend: 'openai-compatible',
              baseUrl: rawBase,
              activeModel: config.llm?.model ?? '',
              models: (d.data ?? []).map(m => ({ name: m.id })),
            })
          }
          return json(res, 200, { ok: false, status: modRes.status, baseUrl: rawBase })
        } catch (err) {
          return json(res, 200, { ok: false, reason: err.message, baseUrl: rawBase })
        }
      }

      if (method === 'GET' && path === '/api/settings/asr') {
        return json(res, 200, publicAsrView(config.asr))
      }

      if (method === 'POST' && path === '/api/settings/asr') {
        const body = await readJsonBody(req)
        const view = updateAsrConfig(config, body)
        await speech?.ensure()
        return json(res, 200, view)
      }

      if (method === 'GET' && path === '/api/asr/health') {
        return json(res, 200, await speechHealth())
      }

      if (method === 'POST' && path === '/api/asr/start-local') {
        const result = await speech?.ensure()
        if (!result) return json(res, 400, { error: '当前配置未启用内置语音服务。' })
        return json(res, 200, result)
      }

      if (method === 'GET' && path === '/api/system/events') {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        })
        res.write(': connected\n\n')
        if (ollamaWatchdog.latest) {
          res.write(`event: ollama_status\ndata: ${JSON.stringify({
            ollama: ollamaWatchdog.latest,
            transition: null,
            watchdog: {
              intervalMs: ollamaWatchdog.intervalMs,
              lastCheckedAt: ollamaWatchdog.lastCheckedAt,
              lastOnlineAt: ollamaWatchdog.lastOnlineAt,
              lastTransition: ollamaWatchdog.lastTransition,
            },
          })}\n\n`)
        }
        systemClients.add(res)
        res.on('close', () => systemClients.delete(res))
        return
      }

      if (method === 'GET' && path === '/api/system/telemetry') {
        const [gpu, ollama, asrHealth] = await Promise.all([
          probeGpuMemory(),
          refreshOllamaWatchdog({ silent: true }),
          speechHealth(),
        ])
        const totalRamMB = Math.round(totalmem() / 1024 / 1024)
        const freeRamMB = Math.round(freemem() / 1024 / 1024)
        return json(res, 200, {
          ok: true,
          timestamp: new Date().toISOString(),
          gpu,
          memory: {
            totalMB: totalRamMB,
            freeMB: freeRamMB,
            usedMB: Math.max(0, totalRamMB - freeRamMB),
            usagePct: totalRamMB > 0 ? Math.round(((totalRamMB - freeRamMB) / totalRamMB) * 100) : 0,
          },
          ollama,
          ollamaWatchdog: {
            enabled: ollamaWatchdog.enabled,
            intervalMs: ollamaWatchdog.intervalMs,
            lastCheckedAt: ollamaWatchdog.lastCheckedAt,
            lastOnlineAt: ollamaWatchdog.lastOnlineAt,
            lastTransition: ollamaWatchdog.lastTransition,
          },
          asr: asrHealth,
          mcp: mcp.status(),
          llm: publicLlmView(config.llm),
        })
      }

      if (method === 'GET' && path === '/api/preflight') {
        const sessionId = url.searchParams.get('sessionId') || ''
        const [gpu, ollama, asrHealth, captureDevices] = await Promise.all([
          probeGpuMemory(),
          refreshOllamaWatchdog({ silent: true }),
          speechHealth(),
          orchestrator.probeCaptureDevices().catch(() => ({ available: false, reason: '未连接本地语音服务' })),
        ])
        const totalRamGiB = Number((totalmem() / (1024 ** 3)).toFixed(1))
        const freeRamGiB = Number((freemem() / (1024 ** 3)).toFixed(1))
        const mcpStat = mcp.status()
        const checks = []

        // 1. 核心契约引擎
        checks.push({
          id: 'mcp',
          title: '核心契约引擎 (Koine MCP)',
          status: mcpStat.connected ? 'ok' : 'error',
          detail: mcpStat.connected
            ? `已连接，${mcpStat.tools?.length ?? 0} 个校验与生成工具就绪`
            : '未连接到 Koine MCP，请检查 KOINE_ROOT 配置',
          action: null,
        })

        // 2. 智能分析模型 + 宿主机可用内存安全水位
        const llmModel = String(config.llm?.model ?? '')
        const is30b = /30b/i.test(llmModel)
        if (config.llm?.mode === 'heuristic') {
          checks.push({
            id: 'llm',
            title: '智能分析引擎',
            status: 'ok',
            detail: '当前使用离线零显存规则模式（秒响应、不占显存）',
            action: null,
          })
        } else if (ollama.isLocal && !ollama.online) {
          checks.push({
            id: 'llm',
            title: '智能分析模型 (Ollama)',
            status: 'warn',
            detail: '本机 Ollama 未启动（开会时将自动回退离线规则，建议先一键启动）',
            action: { id: 'start_ollama', label: '一键启动 Ollama' },
          })
        } else if (ollama.isLocal && ollama.online && !ollama.modelReady) {
          checks.push({
            id: 'llm',
            title: '智能分析模型 (Ollama)',
            status: 'warn',
            detail: `Ollama 在线，但未找到已选模型 ${llmModel || '(空)'}，建议切换到已安装的 4B 快速版`,
            action: { id: 'switch_4b', label: '切换 4B 快速版' },
          })
        } else if (ollama.isLocal && is30b && freeRamGiB < 12.5) {
          checks.push({
            id: 'llm',
            title: '智能分析模型与内存水位',
            status: 'warn',
            detail: `当前选中 30B 模型，但空闲内存仅 ${freeRamGiB}/${totalRamGiB} GiB（建议 ≥ 12.5 GiB），易触发冷加载超时`,
            action: { id: 'switch_4b', label: '一键切 4B 快速版' },
          })
        } else {
          checks.push({
            id: 'llm',
            title: '智能分析模型',
            status: 'ok',
            detail: `${llmModel || '在线服务'} 已就绪 · 空闲内存 ${freeRamGiB}/${totalRamGiB} GiB${gpu.available ? ` · GPU 剩余 ${Math.round(gpu.freeMB / 1024 * 10) / 10} GB` : ''}`,
            action: null,
          })
        }

        // 3. 实时听写、CPU 意图引擎与系统收音设备
        const asrOk = Boolean(asrHealth?.ok)
        const hasAudioDev = Boolean(captureDevices?.available)
        if (!asrOk) {
          checks.push({
            id: 'speech',
            title: '实时听写与意图引擎',
            status: 'warn',
            detail: '本机语音 Sidecar 未启动（可用打字快捷输入，开麦听会建议先启动语音服务）',
            action: speech ? { id: 'start_asr', label: '一键启动语音服务' } : { id: 'open_settings', label: '检查语音设置' },
          })
        } else {
          const ir = asrHealth.intentRouter || asrHealth.raw?.intent_router
          const intentNote = ir?.ready ? `CPU 意图路由就绪 (0 显存)` : '规则意图兜底'
          checks.push({
            id: 'speech',
            title: '实时听写与双轨收音',
            status: hasAudioDev ? 'ok' : 'warn',
            detail: hasAudioDev
              ? `语音 Sidecar 在线 · ${intentNote} · 系统环回/麦克风设备就绪`
              : `语音 Sidecar 在线 · ${intentNote}（系统收音设备未就绪，可使用浏览器麦克风或上传录音）`,
            action: hasAudioDev ? null : { id: 'open_settings', label: '查看语音设置' },
          })
        }

        // 4 & 5. 当前会议上下文准备度（术语库 + 参会人）
        if (sessionId) {
          const snap = store.getSessionSnapshot(sessionId)
          if (snap) {
            const terms = snap.glossary ?? []
            const customCount = terms.filter(t => t.source !== 'auto_baseline').length
            checks.push({
              id: 'glossary',
              title: '专业术语库与谐音纠偏',
              status: customCount > 0 ? 'ok' : 'warn',
              detail: customCount > 0
                ? `已生效 ${terms.length} 条术语（含 ${customCount} 条行业/自定义术语）`
                : `已自动提取 ${terms.length} 条原系统字段术语；若会议涉及行业黑话，建议载入行业预设或客户包`,
              action: { id: 'open_glossary', label: customCount > 0 ? '管理术语库' : '载入行业术语' },
            })
            const namedCount = (snap.speakers ?? []).filter(s => !/^(?:Speaker|参会人)\s*/i.test(s.displayName)).length
            checks.push({
              id: 'speakers',
              title: '参会人识别准备',
              status: 'ok',
              detail: namedCount > 0
                ? `已预设/识别 ${namedCount} 位参会人；新成员开场自我介绍即可自动锁定声纹`
                : '开场时请大家依次做一句自我介绍，系统将自动认人并锁定声纹（也可直接导入客户包）',
              action: { id: 'import_pack', label: '导入客户包' },
            })
          }
        }

        const hasError = checks.some(c => c.status === 'error')
        const warnCount = checks.filter(c => c.status === 'warn').length
        const overall = hasError ? 'blocked' : (warnCount > 0 ? 'warn' : 'ready')
        const summary = hasError
          ? '核心引擎存在异常，请先处理红色阻断项再开会。'
          : (warnCount > 0
            ? `有 ${warnCount} 项建议会前顺手处理，点击右侧按钮可一键搞定。`
            : '全部绿灯就绪，可以安心开麦上会！')

        return json(res, 200, {
          ok: !hasError,
          overall,
          summary,
          checkedAt: new Date().toISOString(),
          memory: { totalGiB: totalRamGiB, freeGiB: freeRamGiB },
          gpu,
          checks,
        })
      }

      if (method === 'POST' && path === '/api/llm/start-ollama') {
        const before = await refreshOllamaWatchdog({ silent: true })
        if (!before.isLocal) {
          return json(res, 400, { error: '当前推理地址不是本地 Ollama，无需本机拉起' })
        }
        if (before.online) {
          return json(res, 200, { ok: true, alreadyRunning: true, ollama: before })
        }
        const binary = findLocalOllamaBinary()
        const env = { ...process.env, OLLAMA_NOPRUNE: '1' }
        if (!env.OLLAMA_MODELS && existsSync('D:\\workspace\\ollama-models')) {
          env.OLLAMA_MODELS = 'D:\\workspace\\ollama-models'
        }
        try {
          const child = spawn(binary, ['serve'], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
            env,
          })
          await once(child, 'spawn')
          child.unref()
        } catch (err) {
          return json(res, 500, { error: `无法拉起本地 Ollama (${binary})：${err.message}` })
        }
        // 等待本地 Ollama 端口就绪（最长约 8 秒）
        let latest = before
        for (let i = 0; i < 16; i++) {
          await new Promise(r => setTimeout(r, 500))
          latest = await refreshOllamaWatchdog({ silent: true })
          if (latest.online) break
        }
        if (latest.online) resetLlmCircuitBreaker()
        return json(res, 200, {
          ok: latest.online,
          started: true,
          binary,
          ollama: latest,
          ...(latest.online ? {} : { message: '已发送启动指令，Ollama 正在后台初始化，工作台将自动检测上线。' }),
        })
      }

      if (method === 'POST' && path === '/api/llm/unload') {
        const body = await readJsonBody(req)
        const rawBase = String(config.llm?.baseUrl ?? 'http://127.0.0.1:11434/v1').replace(/\/+$/, '')
        const rootBase = rawBase.endsWith('/v1') ? rawBase.slice(0, -3) : rawBase
        const targetModels = []
        if (typeof body.model === 'string' && body.model.trim()) {
          targetModels.push(body.model.trim())
        } else {
          const tel = await probeOllamaTelemetry(config.llm)
          for (const m of tel.loadedModels) targetModels.push(m.name)
        }
        const unloaded = []
        for (const name of targetModels) {
          try {
            const r = await fetch(`${rootBase}/api/generate`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ model: name, keep_alive: 0 }),
              signal: AbortSignal.timeout(5000),
            })
            if (r.ok) unloaded.push(name)
          } catch {
            // 忽略单个模型卸载异常
          }
        }
        cachedGpuSnap.ts = 0
        return json(res, 200, { ok: true, unloaded, gpu: await probeGpuMemory() })
      }

      if (method === 'GET' && path === '/api/capture/devices') {
        return json(res, 200, await orchestrator.probeCaptureDevices())
      }

      if (method === 'GET' && path === '/api/capture/status') {
        return json(res, 200, await orchestrator.getCaptureStatus())
      }

      // 本机活跃会议软件雷达（实时检测腾讯会议 / 飞书 / 钉钉 / 企业微信 / Zoom / Teams / 网页会议）
      if (method === 'GET' && path === '/api/meetings/local') {
        const force = url.searchParams.get('force') === '1'
        const [monitorSnap, captureDevices, captureStatus] = await Promise.all([
          meetingMonitor.detect({ force }),
          orchestrator.probeCaptureDevices().catch(() => ({ available: false, loopback_supported: false })),
          orchestrator.getCaptureStatus().catch(() => ({ running: false })),
        ])
        return json(res, 200, {
          ...monitorSnap,
          capture: {
            nativeAvailable: Boolean(captureDevices?.available && captureDevices?.loopback_supported),
            running: Boolean(captureStatus?.running),
            sessionId: captureStatus?.session_id || '',
            devices: captureDevices,
          },
        })
      }

      // 统一 6 平台企业会议 Webhook 接入点（飞书 / 腾讯会议 / 钉钉 / Zoom / Teams / 通用 RTMS）
      const meetingWebhookMatch = /^\/api\/meetings\/webhook\/([^/]+)$/.exec(path)
      if (method === 'POST' && meetingWebhookMatch) {
        const provider = decodeURIComponent(meetingWebhookMatch[1])
        const body = await readJsonBody(req)
        const normalized = normalizePlatformWebhook(provider, body)
        if (normalized.challengeResponse) {
          return json(res, 200, normalized.challengeResponse)
        }
        let targetSessionId = url.searchParams.get('sessionId') || normalized.sessionId || ''
        if (!targetSessionId) {
          const all = store.listSessions()
          const active = all.find(s => (s.meetingStage || 'in_meeting') === 'in_meeting') ?? all[0]
          targetSessionId = active?.id || ''
        }
        if (!targetSessionId || !store.getSession(targetSessionId)) {
          return json(res, 404, { error: '未找到可接收该会议 Webhook 的会话，请先在工作台创建会议或通过 ?sessionId=... 指定' })
        }
        const events = [...normalized.events]
        if (normalized.action === 'meeting_ended') {
          events.push({ type: 'meeting_ended', platform: normalized.provider, meetingTitle: normalized.meetingTitle })
        }
        const result = await orchestrator.ingestBridgeEvents(targetSessionId, events, { dedupeCache: bridgeDedupe })
        return json(res, 200, {
          ok: true,
          provider: normalized.provider,
          sessionId: targetSessionId,
          accepted: result.accepted,
          deduplicated: result.deduplicated,
          meetingEndedNotified: result.meetingEndedNotified,
        })
      }

      if (method === 'GET' && path === '/api/settings/connectors') {
        return json(res, 200, publicConnectorsView(loadConnectorsConfig(config.dataDir)))
      }

      if (method === 'POST' && path === '/api/settings/connectors') {
        const body = await readJsonBody(req)
        return json(res, 200, saveConnectorsConfig(config.dataDir, body))
      }

      if (method === 'GET' && path === '/api/sessions') {
        return json(res, 200, { sessions: store.listSessions() })
      }

      if (method === 'POST' && path === '/api/sessions') {
        const body = await readJsonBody(req)
        const snapshot = await orchestrator.createSession(body)
        return json(res, 201, snapshot)
      }

      const sessionMatch = /^\/api\/sessions\/([^/]+)$/.exec(path)
      if (method === 'GET' && sessionMatch) {
        const snapshot = store.getSessionSnapshot(sessionMatch[1])
        if (!snapshot) return json(res, 404, { error: '会话不存在' })
        return json(res, 200, snapshot)
      }

      const eventsMatch = /^\/api\/sessions\/([^/]+)\/events$/.exec(path)
      if (method === 'GET' && eventsMatch) {
        const sid = eventsMatch[1]
        if (!store.getSession(sid)) return json(res, 404, { error: '会话不存在' })
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        })
        orchestrator.subscribe(sid, res)
        return
      }

      const msgMatch = /^\/api\/sessions\/([^/]+)\/messages$/.exec(path)
      if (method === 'POST' && msgMatch) {
        const body = await readJsonBody(req)
        const snapshot = await orchestrator.postMessage(msgMatch[1], body)
        return json(res, 200, snapshot)
      }

      const transMatch = /^\/api\/sessions\/([^/]+)\/transcript$/.exec(path)
      if (method === 'POST' && transMatch) {
        const body = await readJsonBody(req)
        const snapshot = await orchestrator.ingestTranscript(transMatch[1], body)
        return json(res, 200, snapshot)
      }

      const audioMatch = /^\/api\/sessions\/([^/]+)\/audio$/.exec(path)
      if (method === 'POST' && audioMatch) {
        const contentType = String(req.headers['content-type'] ?? '')
        let audioBuffer
        let filename = String(req.headers['x-filename'] ?? 'meeting-chunk.webm')
        let mimeType = contentType.split(';')[0] || 'audio/webm'
        let speakerHint = req.headers['x-speaker-hint'] ? String(req.headers['x-speaker-hint']) : undefined
        let recordingId = req.headers['x-recording-id'] ? String(req.headers['x-recording-id']) : undefined
        let recordingOffsetMs = req.headers['x-recording-offset-ms'] ? Number(req.headers['x-recording-offset-ms']) : 0
        let saveRecording = req.headers['x-save-recording'] === '1'

        if (contentType.includes('application/json')) {
          const body = await readJsonBody(req, 25 * 1024 * 1024)
          if (typeof body.audioBase64 !== 'string' || body.audioBase64.length === 0) {
            throw new Error('audioBase64 不能为空')
          }
          const rawB64 = stripAudioDataUrl(body.audioBase64)
          audioBuffer = Buffer.from(rawB64, 'base64')
          if (body.filename) filename = String(body.filename)
          if (body.mimeType) mimeType = String(body.mimeType)
          if (body.speakerHint) speakerHint = String(body.speakerHint)
          if (body.recordingId) recordingId = String(body.recordingId)
          if (body.recordingOffsetMs !== undefined) recordingOffsetMs = Number(body.recordingOffsetMs)
          if (body.saveRecording !== undefined) saveRecording = Boolean(body.saveRecording)
        } else {
          audioBuffer = await readRawBody(req, 25 * 1024 * 1024)
        }

        const result = await orchestrator.ingestAudio(audioMatch[1], {
          audioBuffer,
          filename,
          mimeType,
          speakerHint,
          recordingId,
          recordingOffsetMs,
          saveRecording,
        })
        return json(res, 200, result)
      }

      if (method === 'GET' && path === '/api/intent/feedback') {
        const limit = Number(url.searchParams.get('limit') || 200)
        return json(res, 200, {
          ok: true,
          stats: store.getIntentFeedbackStats(),
          items: store.listIntentFeedback({ limit }),
        })
      }

      if (method === 'POST' && path === '/api/intent/train') {
        const body = await readJsonBody(req)
        const sidecarDir = resolve(fileURLToPath(new URL('../asr-sidecar', import.meta.url)))
        const pythonExe = join(sidecarDir, '.venv', 'Scripts', 'python.exe')
        const trainScript = join(sidecarDir, 'train_intent.py')
        if (!existsSync(pythonExe) || !existsSync(trainScript)) {
          return json(res, 400, { error: '未找到本地意图微调环境 (asr-sidecar/.venv 或 train_intent.py)' })
        }
        const args = [
          trainScript,
          '--db', defaultDbPath(config.dataDir),
          '--out-dir', join(sidecarDir, 'data'),
          '--json',
        ]
        if (body?.finetuneBackbone) args.push('--finetune-backbone')
        try {
          const { stdout } = await execFileAsync(pythonExe, args, {
            cwd: sidecarDir,
            timeout: body?.finetuneBackbone ? 300_000 : 90_000,
          })
          const lines = String(stdout ?? '').trim().split(/\r?\n/).filter(Boolean)
          const report = JSON.parse(lines[lines.length - 1] || '{}')
          const reload = report.deployed
            ? await reloadIntentRouterRemote({ asrConfig: config.asr })
            : { reloaded: false }
          return json(res, 200, { ok: true, report, reload })
        } catch (err) {
          return json(res, 500, {
            error: `意图微调执行失败：${err.stderr || err.message}`,
          })
        }
      }

      const msgIntentMatch = /^\/api\/sessions\/([^/]+)\/messages\/([^/]+)\/intent$/.exec(path)
      if (method === 'POST' && msgIntentMatch) {
        const body = await readJsonBody(req)
        const result = await orchestrator.correctMessageIntent(msgIntentMatch[1], msgIntentMatch[2], body)
        return json(res, 200, result)
      }

      const reviewMatch = /^\/api\/sessions\/([^/]+)\/review$/.exec(path)
      if (reviewMatch) {
        const sid = reviewMatch[1]
        if (!store.getSession(sid)) return json(res, 404, { error: '会话不存在' })
        if (method === 'GET') {
          const latest = store.getLatestReview(sid)
          if (url.searchParams.get('format') === 'md') {
            if (!latest) return json(res, 404, { error: '尚未生成会后复盘报告' })
            const headers = { 'content-type': 'text/markdown; charset=utf-8' }
            if (url.searchParams.get('download') === '1') {
              headers['content-disposition'] = 'attachment; filename="MEETING-REVIEW.md"'
            }
            res.writeHead(200, headers)
            res.end(latest.markdown || '')
            return
          }
          return json(res, 200, { ok: true, review: latest })
        }
        if (method === 'POST') {
          const body = await readJsonBody(req)
          const hostHeader = req.headers.host ?? `${config.host}:${config.port}`
          const result = await orchestrator.generateReview(sid, {
            pushWebhook: Boolean(body?.pushWebhook),
            baseUrl: `http://${hostHeader}`,
          })
          let unloadedModels = []
          if (body?.autoUnloadVram) {
            const rawBase = String(config.llm?.baseUrl ?? 'http://127.0.0.1:11434/v1').replace(/\/+$/, '')
            const rootBase = rawBase.endsWith('/v1') ? rawBase.slice(0, -3) : rawBase
            const tel = await probeOllamaTelemetry(config.llm)
            for (const m of tel.loadedModels) {
              try {
                const r = await fetch(`${rootBase}/api/generate`, {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ model: m.name, keep_alive: 0 }),
                  signal: AbortSignal.timeout(5000),
                })
                if (r.ok) unloadedModels.push(m.name)
              } catch { /* ignore */ }
            }
            cachedGpuSnap.ts = 0
          }
          return json(res, 200, { ...result, unloadedModels })
        }
      }

      const reviewDistillMatch = /^\/api\/sessions\/([^/]+)\/review\/distill$/.exec(path)
      if (method === 'POST' && reviewDistillMatch) {
        const body = await readJsonBody(req)
        const applied = await orchestrator.applyReviewDistillation(reviewDistillMatch[1], body)
        let trainResult = null
        if (body?.autoTrain) {
          const sidecarDir = resolve(fileURLToPath(new URL('../asr-sidecar', import.meta.url)))
          const pythonExe = join(sidecarDir, '.venv', 'Scripts', 'python.exe')
          const trainScript = join(sidecarDir, 'train_intent.py')
          if (existsSync(pythonExe) && existsSync(trainScript)) {
            try {
              const { stdout } = await execFileAsync(
                pythonExe,
                [trainScript, '--db', defaultDbPath(config.dataDir), '--out-dir', join(sidecarDir, 'data'), '--json'],
                { cwd: sidecarDir, timeout: 90_000 },
              )
              const lines = String(stdout ?? '').trim().split(/\r?\n/).filter(Boolean)
              const report = JSON.parse(lines[lines.length - 1] || '{}')
              const reload = report.deployed
                ? await reloadIntentRouterRemote({ asrConfig: config.asr })
                : { reloaded: false }
              trainResult = { ok: true, report, reload }
            } catch (err) {
              trainResult = { ok: false, error: err.stderr || err.message }
            }
          }
        }
        return json(res, 200, { ...applied, trainResult })
      }

      const reviewBackfillMatch = /^\/api\/sessions\/([^/]+)\/review\/backfill$/.exec(path)
      if (method === 'POST' && reviewBackfillMatch) {
        const body = await readJsonBody(req)
        const snapshot = await orchestrator.backfillMissedRequirement(reviewBackfillMatch[1], body)
        return json(res, 200, { ok: true, snapshot })
      }

      const recListMatch = /^\/api\/sessions\/([^/]+)\/recordings$/.exec(path)
      if (method === 'GET' && recListMatch) {
        if (!store.getSession(recListMatch[1])) return json(res, 404, { error: '会话不存在' })
        return json(res, 200, { recordings: store.listRecordings(recListMatch[1]) })
      }

      const recStartMatch = /^\/api\/sessions\/([^/]+)\/recordings\/start$/.exec(path)
      if (method === 'POST' && recStartMatch) {
        const body = await readJsonBody(req)
        return json(res, 201, orchestrator.startRecording(recStartMatch[1], body))
      }

      const recChunkMatch = /^\/api\/sessions\/([^/]+)\/recordings\/([^/]+)\/chunk$/.exec(path)
      if (method === 'POST' && recChunkMatch) {
        const contentType = String(req.headers['content-type'] ?? '')
        let chunkBuffer
        let durationMs = req.headers['x-duration-ms'] ? Number(req.headers['x-duration-ms']) : undefined
        if (contentType.includes('application/json')) {
          const body = await readJsonBody(req, 25 * 1024 * 1024)
          const rawB64 = stripAudioDataUrl(body.audioBase64)
          chunkBuffer = Buffer.from(rawB64, 'base64')
          if (body.durationMs !== undefined) durationMs = Number(body.durationMs)
        } else {
          chunkBuffer = await readRawBody(req, 25 * 1024 * 1024)
        }
        return json(res, 200, orchestrator.appendRecordingChunk(recChunkMatch[1], recChunkMatch[2], chunkBuffer, { durationMs }))
      }

      const recFinishMatch = /^\/api\/sessions\/([^/]+)\/recordings\/([^/]+)\/finish$/.exec(path)
      if (method === 'POST' && recFinishMatch) {
        const body = await readJsonBody(req)
        return json(res, 200, orchestrator.finishRecording(recFinishMatch[1], recFinishMatch[2], body))
      }

      const recStreamMatch = /^\/api\/sessions\/([^/]+)\/recordings\/([^/]+)\/stream$/.exec(path)
      if (method === 'GET' && recStreamMatch) {
        const rec = store.getRecording(recStreamMatch[2])
        if (!rec || rec.sessionId !== recStreamMatch[1]) {
          return json(res, 404, { error: '录音记录不存在' })
        }
        const download = url.searchParams.get('download') === '1'
        return serveRecordingStream(req, res, rec, { download })
      }

      const recDeleteMatch = /^\/api\/sessions\/([^/]+)\/recordings\/([^/]+)$/.exec(path)
      if (method === 'DELETE' && recDeleteMatch) {
        return json(res, 200, orchestrator.deleteRecording(recDeleteMatch[1], recDeleteMatch[2]))
      }

      const speakersMatch = /^\/api\/sessions\/([^/]+)\/speakers$/.exec(path)
      if (method === 'GET' && speakersMatch) {
        if (!store.getSession(speakersMatch[1])) return json(res, 404, { error: '会话不存在' })
        return json(res, 200, { speakers: store.listSpeakers(speakersMatch[1]) })
      }
      if (method === 'POST' && speakersMatch) {
        const body = await readJsonBody(req, 10 * 1024 * 1024)
        return json(res, 200, await orchestrator.upsertSpeaker(speakersMatch[1], body))
      }

      const demoMatch = /^\/api\/sessions\/([^/]+)\/demo-step$/.exec(path)
      if (method === 'POST' && demoMatch) {
        const result = await orchestrator.runNextDemoStep(demoMatch[1])
        return json(res, 200, result)
      }

      const concludeMatch = /^\/api\/sessions\/([^/]+)\/conclude$/.exec(path)
      if (method === 'POST' && concludeMatch) {
        const sid = concludeMatch[1]
        if (!store.getSession(sid)) return json(res, 404, { error: '会话不存在' })
        const body = await readJsonBody(req)
        const hostHeader = req.headers.host ?? `${config.host}:${config.port}`
        const result = await orchestrator.concludeMeeting(sid, {
          autoReview: body?.autoReview !== false,
          pushWebhook: Boolean(body?.pushWebhook),
          baseUrl: `http://${hostHeader}`,
        })
        let unloadedModels = []
        if (body?.autoUnloadVram) {
          const rawBase = String(config.llm?.baseUrl ?? 'http://127.0.0.1:11434/v1').replace(/\/+$/, '')
          const rootBase = rawBase.endsWith('/v1') ? rawBase.slice(0, -3) : rawBase
          const tel = await probeOllamaTelemetry(config.llm)
          for (const m of tel.loadedModels) {
            try {
              const r = await fetch(`${rootBase}/api/generate`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ model: m.name, keep_alive: 0 }),
                signal: AbortSignal.timeout(5000),
              })
              if (r.ok) unloadedModels.push(m.name)
            } catch { /* ignore */ }
          }
          cachedGpuSnap.ts = 0
        }
        return json(res, 200, { ...result, unloadedModels })
      }

      const reopenMatch = /^\/api\/sessions\/([^/]+)\/reopen$/.exec(path)
      if (method === 'POST' && reopenMatch) {
        const sid = reopenMatch[1]
        if (!store.getSession(sid)) return json(res, 404, { error: '会话不存在' })
        return json(res, 200, await orchestrator.reopenMeeting(sid))
      }

      const approveMatch = /^\/api\/sessions\/([^/]+)\/proposals\/([^/]+)\/approve$/.exec(path)
      if (method === 'POST' && approveMatch) {
        const body = await readJsonBody(req)
        const snapshot = await orchestrator.approveAndAdapt(approveMatch[1], approveMatch[2], body)
        return json(res, 200, snapshot)
      }

      const rejectMatch = /^\/api\/sessions\/([^/]+)\/proposals\/([^/]+)\/reject$/.exec(path)
      if (method === 'POST' && rejectMatch) {
        const body = await readJsonBody(req)
        const snapshot = await orchestrator.rejectProposal(rejectMatch[1], rejectMatch[2], body)
        return json(res, 200, snapshot)
      }

      const diagramMatch = /^\/api\/sessions\/([^/]+)\/diagram$/.exec(path)
      if (method === 'GET' && diagramMatch) {
        const view = url.searchParams.get('view') ?? 'architecture'
        const theme = url.searchParams.get('theme') ?? 'dark'
        const animate = url.searchParams.get('animate') !== '0'
        return json(res, 200, orchestrator.getDiagram(diagramMatch[1], { view, theme, animate }))
      }

      const diagramExportMatch = /^\/api\/sessions\/([^/]+)\/diagram\/export$/.exec(path)
      if (method === 'GET' && diagramExportMatch) {
        const format = url.searchParams.get('format') ?? 'html'
        const view = url.searchParams.get('view') ?? 'architecture'
        const theme = url.searchParams.get('theme') ?? 'dark'
        const download = url.searchParams.get('download') === '1'
        const exported = orchestrator.exportDiagram(diagramExportMatch[1], { format, view, theme })
        const headers = { 'content-type': exported.contentType, 'cache-control': 'no-cache' }
        if (download) {
          headers['content-disposition'] = `attachment; filename="${exported.filename}"`
        }
        res.writeHead(200, headers)
        res.end(exported.content)
        return
      }

      const captureStartMatch = /^\/api\/sessions\/([^/]+)\/capture\/start$/.exec(path)
      if (method === 'POST' && captureStartMatch) {
        const body = await readJsonBody(req)
        return json(res, 200, await orchestrator.startSystemCapture(captureStartMatch[1], { ...body, baseUrl }))
      }

      const captureStopMatch = /^\/api\/sessions\/([^/]+)\/capture\/stop$/.exec(path)
      if (method === 'POST' && captureStopMatch) {
        return json(res, 200, await orchestrator.stopSystemCapture(captureStopMatch[1]))
      }

      const captureUttMatch = /^\/api\/sessions\/([^/]+)\/capture\/utterance$/.exec(path)
      if (method === 'POST' && captureUttMatch) {
        const body = await readJsonBody(req)
        return json(res, 200, await orchestrator.ingestCaptureUtterance(captureUttMatch[1], body))
      }

      // 实时会议桥接事件入口（Chrome/Edge 会议字幕扩展 & 本机第三方桥接脚本直推）
      const bridgeEventsMatch = /^\/api\/sessions\/([^/]+)\/bridge\/events$/.exec(path)
      if (method === 'POST' && bridgeEventsMatch) {
        const body = await readJsonBody(req)
        const events = Array.isArray(body?.events) ? body.events : [body]
        return json(res, 200, await orchestrator.ingestBridgeEvents(bridgeEventsMatch[1], events, { dedupeCache: bridgeDedupe }))
      }

      // 多平台会议字幕 / 智能纪要一键导入（Zoom/Teams .vtt、腾讯/飞书妙记/钉钉闪记 .srt/.txt/.json）
      const bridgeImportMatch = /^\/api\/sessions\/([^/]+)\/bridge\/import-transcript$/.exec(path)
      if (method === 'POST' && bridgeImportMatch) {
        const body = await readJsonBody(req)
        return json(res, 200, await orchestrator.importMeetingTranscript(bridgeImportMatch[1], body))
      }

      const rosterMatch = /^\/api\/sessions\/([^/]+)\/connectors\/roster$/.exec(path)
      if (method === 'POST' && rosterMatch) {
        const body = await readJsonBody(req)
        return json(res, 200, orchestrator.importRoster(rosterMatch[1], body))
      }

      const notifyMatch = /^\/api\/sessions\/([^/]+)\/connectors\/notify$/.exec(path)
      if (method === 'POST' && notifyMatch) {
        const body = await readJsonBody(req)
        const selfBase = `http://${req.headers.host ?? `${config.host}:${config.port}`}`
        return json(res, 200, await orchestrator.notifyWebhook(notifyMatch[1], { ...body, baseUrl: selfBase }))
      }

      const glossaryQuickFixMatch = /^\/api\/sessions\/([^/]+)\/glossary\/quick-fix$/.exec(path)
      if (method === 'POST' && glossaryQuickFixMatch) {
        const body = await readJsonBody(req)
        return json(res, 200, orchestrator.quickFixTerm(glossaryQuickFixMatch[1], body))
      }

      const glossaryTestMatch = /^\/api\/sessions\/([^/]+)\/glossary\/test$/.exec(path)
      if (method === 'POST' && glossaryTestMatch) {
        const body = await readJsonBody(req)
        return json(res, 200, orchestrator.testGlossaryNormalization(glossaryTestMatch[1], body))
      }

      const glossaryItemMatch = /^\/api\/sessions\/([^/]+)\/glossary\/([^/]+)$/.exec(path)
      if (method === 'DELETE' && glossaryItemMatch) {
        return json(res, 200, orchestrator.deleteGlossaryTerm(glossaryItemMatch[1], decodeURIComponent(glossaryItemMatch[2])))
      }

      const glossaryMatch = /^\/api\/sessions\/([^/]+)\/glossary$/.exec(path)
      if (method === 'GET' && glossaryMatch) {
        return json(res, 200, orchestrator.getGlossary(glossaryMatch[1]))
      }
      if (method === 'POST' && glossaryMatch) {
        const body = await readJsonBody(req)
        return json(res, 200, orchestrator.upsertGlossary(glossaryMatch[1], body))
      }

      const adoptSuggMatch = /^\/api\/sessions\/([^/]+)\/messages\/([^/]+)\/adopt-suggestion$/.exec(path)
      if (method === 'POST' && adoptSuggMatch) {
        const body = await readJsonBody(req)
        return json(res, 200, await orchestrator.adoptSuggestion(adoptSuggMatch[1], decodeURIComponent(adoptSuggMatch[2]), body))
      }

      const pinMsgMatch = /^\/api\/sessions\/([^/]+)\/messages\/([^/]+)\/pin$/.exec(path)
      if (method === 'POST' && pinMsgMatch) {
        const body = await readJsonBody(req)
        return json(res, 200, orchestrator.toggleMessagePin(pinMsgMatch[1], decodeURIComponent(pinMsgMatch[2]), body))
      }

      const packExportMatch = /^\/api\/sessions\/([^/]+)\/pack\/export$/.exec(path)
      if (method === 'GET' && packExportMatch) {
        const exported = orchestrator.exportCustomerPack(packExportMatch[1])
        const headers = { 'content-type': 'application/json; charset=utf-8' }
        if (url.searchParams.get('download') === '1') {
          headers['content-disposition'] = `attachment; filename="customer-pack.koine-pack.json"; filename*=UTF-8''${encodeURIComponent(exported.filename)}`
        }
        res.writeHead(200, headers)
        res.end(`${JSON.stringify(exported.pack, null, 2)}\n`)
        return
      }

      const packImportMatch = /^\/api\/sessions\/([^/]+)\/pack\/import$/.exec(path)
      if (method === 'POST' && packImportMatch) {
        const body = await readJsonBody(req, 5 * 1024 * 1024)
        return json(res, 200, await orchestrator.importCustomerPack(packImportMatch[1], body))
      }

      const deckMatch = /^\/api\/sessions\/([^/]+)\/deck$/.exec(path)
      if (deckMatch) {
        const sid = deckMatch[1]
        if (!store.getSession(sid)) return json(res, 404, { error: '会话不存在' })
        if (method === 'GET') {
          return json(res, 200, { ok: true, deck: store.getDeck(sid), annotations: store.listAnnotations(sid) })
        }
        if (method === 'POST') {
          const body = await readJsonBody(req, 25 * 1024 * 1024)
          return json(res, 200, orchestrator.uploadDeck(sid, body))
        }
      }

      const deckSlideMatch = /^\/api\/sessions\/([^/]+)\/deck\/active-slide$/.exec(path)
      if (method === 'POST' && deckSlideMatch) {
        const body = await readJsonBody(req)
        return json(res, 200, orchestrator.setActiveSlide(deckSlideMatch[1], body))
      }

      const annListMatch = /^\/api\/sessions\/([^/]+)\/annotations$/.exec(path)
      if (annListMatch) {
        const sid = annListMatch[1]
        if (!store.getSession(sid)) return json(res, 404, { error: '会话不存在' })
        if (method === 'GET') {
          return json(res, 200, { ok: true, annotations: store.listAnnotations(sid) })
        }
        if (method === 'POST') {
          const body = await readJsonBody(req, 15 * 1024 * 1024)
          return json(res, 200, await orchestrator.addAnnotation(sid, body))
        }
      }

      const annImageMatch = /^\/api\/sessions\/([^/]+)\/annotations\/([^/]+)\/image$/.exec(path)
      if (method === 'GET' && annImageMatch) {
        const ann = store.getAnnotation(annImageMatch[1], decodeURIComponent(annImageMatch[2]))
        if (!ann?.imagePath || !existsSync(ann.imagePath)) {
          return json(res, 404, { error: '标注图片不存在' })
        }
        res.writeHead(200, {
          'content-type': ann.imageMime || 'image/png',
          'cache-control': 'private, max-age=3600',
        })
        res.end(readFileSync(ann.imagePath))
        return
      }

      const annDeleteMatch = /^\/api\/sessions\/([^/]+)\/annotations\/([^/]+)$/.exec(path)
      if (method === 'DELETE' && annDeleteMatch) {
        return json(res, 200, orchestrator.deleteAnnotation(annDeleteMatch[1], decodeURIComponent(annDeleteMatch[2])))
      }

      const planMatch = /^\/api\/sessions\/([^/]+)\/adaptation-plan$/.exec(path)
      if (method === 'GET' && planMatch) {
        const snapshot = store.getSessionSnapshot(planMatch[1])
        if (!snapshot) return json(res, 404, { error: '会话不存在' })
        return json(res, 200, {
          markdown: snapshot.activeProposal?.adaptationPlanMd ?? '',
          generatedOutputs: snapshot.activeProposal?.generatedOutputs ?? [],
        })
      }

      if (method === 'GET' && !path.startsWith('/api/')) {
        return serveStatic(res, path)
      }

      return json(res, 404, { error: `未知接口: ${method} ${path}` })
    } catch (error) {
      if (res.headersSent) return res.destroy(error)
      return json(res, error.statusCode === 409 ? 409 : 400, { error: error.message })
    }
  })

  try {
    server.listen(config.port, config.host)
    await once(server, 'listening')
  } catch (error) {
    clearInterval(watchdogTimer)
    mcp.close()
    store.close()
    throw error
  }
  const address = server.address()
  const host = config.host === '0.0.0.0' ? '127.0.0.1' : config.host === '::' ? '::1' : config.host
  const baseUrl = `http://${host.includes(':') ? `[${host}]` : host}:${address.port}`
  // 先成功绑定工作台端口再启动语音，避免两个启动器同时加载同一份模型。
  speech?.ensure().catch(err => console.warn('[koine-fde] 语音服务启动失败', err.message))

  return {
    config,
    store,
    mcp,
    orchestrator,
    server,
    baseUrl,
    async close() {
      if (watchdogTimer) {
        clearInterval(watchdogTimer)
        watchdogTimer = null
      }
      orchestrator.closeSubscriptions()
      for (const client of systemClients) {
        try { client.end() } catch { /* ignore */ }
      }
      systemClients.clear()
      await new Promise(resolveClose => server.close(resolveClose))
      await speech?.close().catch(err => console.warn('[koine-fde] 语音服务停止失败', err.message))
      mcp.close()
      store.close()
    },
  }
}

// 直接作为主入口执行时启动服务
const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
if (isMain) {
  const app = await createApp({ manageLocalAsr: process.env.KOINE_ASR_AUTOSTART !== '0' })
  console.log(`[koine-fde] FDE 实时作战台已启动: ${app.baseUrl}`)
  console.log(`[koine-fde] 已连接 Koine MCP (${app.mcp.tools.length} 个工具) -> ${app.config.koineRoot}`)
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, async () => {
      await app.close()
      process.exit(0)
    })
  }
}
