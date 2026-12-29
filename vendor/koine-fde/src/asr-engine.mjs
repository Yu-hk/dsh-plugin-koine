/**
 * 零依赖实时会议语音识别（ASR）与声纹防记串引擎。
 *
 * 支持：
 * 1. OpenAI `gpt-4o-transcribe-diarize` 原生声纹参考（`known_speaker_names[]` + `known_speaker_references[]`）
 * 2. 本地 Python 声纹与重叠语音分离 Sidecar（`asr-sidecar/server.py`）的 `/v1/voiceprints/enroll` 与 `/health`
 * 3. 标准 Whisper / FunASR 网关兼容与自动格式降级
 *
 * @module koine-fde/asr-engine
 */

import { publicAsrView, supportsSidecar } from './config.mjs'

/** 浏览器 MediaRecorder 产生的 data URL 可含有 codecs 等额外参数。 */
export function stripAudioDataUrl(value) {
  return String(value ?? '').trim().replace(/^data:[^,]*;base64,/i, '')
}

/** 过滤空白噪音文本。 */
function cleanText(raw) {
  return String(raw ?? '').replace(/\s+/g, ' ').trim()
}

/** 合并相邻同一说话人的碎片片段，还原完整发言。 */
function mergeAdjacentUtterances(items) {
  const merged = []
  for (const item of items) {
    const text = cleanText(item.text)
    if (text.length === 0) continue
    const speakerKey = String(item.speakerKey ?? 'Speaker 1').trim() || 'Speaker 1'
    const prev = merged[merged.length - 1]
    if (prev && prev.speakerKey === speakerKey) {
      prev.text = `${prev.text} ${text}`.trim()
      if (typeof item.end === 'number') prev.end = item.end
    } else {
      merged.push({
        speakerKey,
        text,
        ...(typeof item.start === 'number' ? { start: item.start } : {}),
        ...(typeof item.end === 'number' ? { end: item.end } : {}),
      })
    }
  }
  return merged
}

/** 从不同厂商格式的转录响应中统一提取说话人列表。 */
function normalizeTranscriptionResponse(data, fallbackSpeaker) {
  if (typeof data === 'string') {
    return mergeAdjacentUtterances([{ speakerKey: fallbackSpeaker, text: data }])
  }
  if (!data || typeof data !== 'object') return []

  if (Array.isArray(data.utterances) && data.utterances.length > 0) {
    return mergeAdjacentUtterances(data.utterances.map(u => ({
      speakerKey: u.speaker ?? u.speaker_id ?? u.speaker_label ?? fallbackSpeaker,
      text: u.text ?? u.transcript ?? '',
      start: u.start,
      end: u.end,
    })))
  }

  if (Array.isArray(data.segments) && data.segments.length > 0) {
    return mergeAdjacentUtterances(data.segments.map(seg => ({
      speakerKey: seg.speaker ?? seg.speaker_id ?? seg.speaker_label ?? fallbackSpeaker,
      text: seg.text ?? '',
      start: seg.start,
      end: seg.end,
    })))
  }

  if (typeof data.text === 'string' && data.text.trim().length > 0) {
    return mergeAdjacentUtterances([{ speakerKey: fallbackSpeaker, text: data.text }])
  }
  return []
}

/** 执行一次 OpenAI 兼容 `/audio/transcriptions` 调用。 */
async function postTranscription({
  endpoint,
  sessionId,
  headers,
  audioBuffer,
  filename,
  mimeType,
  model,
  language,
  responseFormat,
  knownSpeakers = [],
  includeChunking = false,
}) {
  const form = new FormData()
  const blob = new Blob([audioBuffer], { type: mimeType || 'audio/webm' })
  form.append('file', blob, filename || 'meeting-chunk.webm')
  form.append('model', model || 'gpt-4o-transcribe-diarize')
  if (sessionId) form.append('session_id', sessionId)
  if (language) form.append('language', language)
  if (responseFormat) form.append('response_format', responseFormat)
  if (includeChunking) form.append('chunking_strategy', 'auto')

  // 附带已注册参会人的声纹参考样本，让 diarize 模型跨切片锁定人名而不记串
  for (const sp of knownSpeakers) {
    if (!sp.voiceprintBase64 || !sp.displayName) continue
    const b64 = stripAudioDataUrl(sp.voiceprintBase64)
    const dataUrl = `data:${sp.voiceprintMime || 'audio/webm'};base64,${b64}`
    form.append('known_speaker_names[]', sp.displayName)
    form.append('known_speaker_references[]', dataUrl)
  }

  return fetch(endpoint, {
    method: 'POST',
    headers,
    body: form,
    signal: AbortSignal.timeout(45_000),
  })
}

/**
 * 转写一段会议音频并尽可能通过声纹参考锁定每位说话人。
 *
 * @param {{
 *   audioBuffer: Buffer | Uint8Array,
 *   filename?: string,
 *   mimeType?: string,
 *   asrConfig: object,
 *   sessionId?: string,
 *   speakerHint?: string,
 *   knownSpeakers?: Array<{ speakerKey: string, displayName: string, voiceprintBase64?: string, voiceprintMime?: string }>,
 * }} params
 */
export async function transcribeAudio({
  audioBuffer,
  filename = 'meeting.webm',
  mimeType = 'audio/webm',
  asrConfig,
  sessionId,
  speakerHint = 'Speaker A',
  knownSpeakers = [],
}) {
  if (!audioBuffer || audioBuffer.length === 0) {
    throw new Error('音频数据为空')
  }
  if (asrConfig?.enabled === false) {
    throw new Error('语音识别已关闭，请在设置中启用 ASR')
  }
  if (asrConfig?.provider && publicAsrView(asrConfig).effectiveProvider === 'browser') {
    throw new Error('浏览器听写不支持文件转写，请先配置 ASR 服务')
  }

  const baseUrl = String(asrConfig?.baseUrl ?? '').trim().replace(/\/+$/, '')
  if (baseUrl.length === 0) {
    throw new Error('ASR 服务地址未配置')
  }

  const endpoint = `${baseUrl}/audio/transcriptions`
  const headers = {}
  if (typeof asrConfig?.apiKey === 'string' && asrConfig.apiKey.trim().length > 0) {
    headers.authorization = `Bearer ${asrConfig.apiKey.trim()}`
  }

  const model = String(asrConfig?.model ?? 'gpt-4o-transcribe-diarize')
  const language = String(asrConfig?.language ?? 'zh')
  const isDiarizeModel = /diarize/i.test(model)
  const preferredFormat = asrConfig?.diarize === false
    ? 'json'
    : isDiarizeModel ? 'diarized_json' : 'verbose_json'
  const speakersWithVoice = asrConfig?.diarize === false
    ? []
    : knownSpeakers.filter(s => Boolean(s?.voiceprintBase64))

  // 本地 Sidecar 按 session_id 选择声纹库，通用云接口不接收这个扩展字段。
  const local = new URL(baseUrl)
  const isSidecar = model === 'funasr-campplus-mossformer2'
    || (['127.0.0.1', 'localhost', '[::1]'].includes(local.hostname) && local.port === '8001')
  const request = {
    endpoint, headers, audioBuffer, filename, mimeType, model, language,
    sessionId: isSidecar ? sessionId : undefined,
  }
  let response = await postTranscription({
    ...request,
    responseFormat: preferredFormat,
    knownSpeakers: speakersWithVoice,
    includeChunking: isDiarizeModel && asrConfig?.diarize !== false,
  })

  // 遇到不支持扩展参数的第三方 Whisper 网关时，逐级优雅降级重试
  if ((response.status === 400 || response.status === 422) && (speakersWithVoice.length > 0 || isDiarizeModel)) {
    await response.body?.cancel()
    response = await postTranscription({
      ...request,
      responseFormat: preferredFormat === 'diarized_json' ? 'verbose_json' : preferredFormat,
      knownSpeakers: [],
      includeChunking: false,
    })
  }
  if ((response.status === 400 || response.status === 422) && preferredFormat !== 'json') {
    await response.body?.cancel()
    response = await postTranscription({
      ...request,
      responseFormat: 'json',
      knownSpeakers: [],
      includeChunking: false,
    })
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '')
    throw new Error(`ASR 请求失败 (HTTP ${response.status}): ${errText.slice(0, 240)}`)
  }

  const rawText = await response.text()
  let parsed
  try {
    parsed = JSON.parse(rawText)
  } catch {
    parsed = rawText
  }

  const utterances = normalizeTranscriptionResponse(parsed, speakerHint)
  return {
    provider: 'openai-compatible',
    model,
    utterances,
  }
}

/**
 * 将注册的声纹样本同步推送给本地 ASR Sidecar（云端 OpenAI 无此接口时静默忽略）。
 */
export async function enrollVoiceprintRemote({
  asrConfig,
  sessionId,
  speakerKey,
  displayName,
  role,
  voiceprintBase64,
  voiceprintMime,
}) {
  const baseUrl = String(asrConfig?.baseUrl ?? '').trim().replace(/\/+$/, '')
  if (!supportsSidecar(asrConfig) || !baseUrl || !voiceprintBase64) return { synced: false }
  try {
    const res = await fetch(`${baseUrl}/voiceprints/enroll`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(asrConfig?.apiKey ? { authorization: `Bearer ${asrConfig.apiKey}` } : {}),
      },
      body: JSON.stringify({
        session_id: sessionId,
        speaker_key: speakerKey,
        display_name: displayName,
        role,
        audio_base64: voiceprintBase64,
        mime_type: voiceprintMime || 'audio/webm',
      }),
      signal: AbortSignal.timeout(5000),
    })
    return { synced: res.ok, status: res.status }
  } catch {
    return { synced: false }
  }
}

/**
 * 同步重命名本地 ASR Sidecar 中已聚类或已注册的声纹槽位（用于开场自我介绍自动锁定与人工原地改名）。
 */
export async function renameVoiceprintRemote({
  asrConfig,
  sessionId,
  speakerKey,
  displayName,
  source = 'auto_intro',
}) {
  const baseUrl = String(asrConfig?.baseUrl ?? '').trim().replace(/\/+$/, '')
  if (!supportsSidecar(asrConfig) || !baseUrl || !speakerKey || !displayName) return { synced: false }
  try {
    const res = await fetch(`${baseUrl}/voiceprints/rename`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(asrConfig?.apiKey ? { authorization: `Bearer ${asrConfig.apiKey}` } : {}),
      },
      body: JSON.stringify({
        session_id: sessionId,
        speaker_key: speakerKey,
        display_name: displayName,
        source,
      }),
      signal: AbortSignal.timeout(4000),
    })
    const data = await res.json().catch(() => ({}))
    return { synced: res.ok && data.ok !== false, status: res.status, data }
  } catch {
    return { synced: false }
  }
}

/**
 * 探测当前 ASR 后端（如本地 `asr-sidecar`）的健康状态与已加载声纹/分离引擎信息。
 */
export async function probeAsrHealth(asrConfig) {
  if (!supportsSidecar(asrConfig)) return { ok: false, reason: '当前未配置本地语音 Sidecar' }
  const rawBase = String(asrConfig?.baseUrl ?? '').trim().replace(/\/+$/, '')
  if (!rawBase) return { ok: false, reason: 'empty baseUrl' }
  const rootUrl = rawBase.replace(/\/v1$/, '')
  try {
    const res = await fetch(`${rootUrl}/health`, { signal: AbortSignal.timeout(2500) })
    if (!res.ok) return { ok: false, status: res.status, reason: `语音服务健康检查返回 HTTP ${res.status}` }
    const data = await res.json()
    if (data.engines?.asr === 'none') {
      return { ...data, ok: false, reason: '语音服务已启动，但没有加载转写模型' }
    }
    if (asrConfig.model === 'funasr-campplus-mossformer2' && !data.engines?.asr) {
      return { ok: false, reason: '服务没有返回转写引擎信息，请核对语音服务地址。' }
    }
    return { ok: true, ...data }
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') {
      return { ok: false, code: 'ECONNREFUSED', reason: '语音服务未接受连接，请检查服务是否已启动。' }
    }
    if (error.name === 'TimeoutError') return { ok: false, reason: '语音服务响应超时，请稍后刷新。' }
    if (error instanceof SyntaxError) return { ok: false, reason: '语音服务返回了无效的健康检查结果。' }
    return { ok: false, reason: error.message }
  }
}
