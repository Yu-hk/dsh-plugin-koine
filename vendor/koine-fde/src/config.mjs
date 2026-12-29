/**
 * 应用配置管理模块。
 *
 * 集中管理服务监听地址、Koine 仓库路径、本地 SQLite 数据目录，
 * 以及运行时可热更新的 LLM 推理配置与 ASR 语音识别配置（默认开启实时会议识别）。
 *
 * @module koine-fde/config
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
export const PROJECT_ROOT = resolve(here, '..')

/** 自动解析 Koine 核心根目录：优先显式参数/环境变量，其次内嵌发行版 vendor/koine、同级 ../koine，最后兼容旧路径。 */
export function resolveKoineRoot(explicitRoot) {
  if (explicitRoot) return resolve(explicitRoot)
  if (process.env.KOINE_ROOT) return resolve(process.env.KOINE_ROOT)
  const candidates = [
    join(PROJECT_ROOT, 'vendor', 'koine'),
    resolve(PROJECT_ROOT, '..', 'koine'),
    'D:\\workspace\\koine',
  ]
  for (const dir of candidates) {
    if (existsSync(join(dir, 'mcp', 'server.mjs'))) return dir
  }
  return candidates[0]
}

/** 默认 Koine 核心项目路径（包含 mcp/server.mjs 与引擎）。 */
export const DEFAULT_KOINE_ROOT = resolveKoineRoot()
const OPENAI_BASE = 'https://api.openai.com/v1'

/** 高频云端与本地推理预设（供首次启动向导与设置弹窗一键填入）。 */
export const CLOUD_LLM_PRESETS = [
  {
    id: 'deepseek',
    label: 'DeepSeek（高性价比推荐）',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    keyHint: 'sk-...',
    note: '中文与 JSON 抽取极稳，1 小时会议成本约 ¥0.1~0.3',
  },
  {
    id: 'siliconflow',
    label: '硅基流动 SiliconFlow',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-32B-Instruct',
    keyHint: 'sk-...',
    note: '国内直连、支持 Qwen 系列开源大模型',
  },
  {
    id: 'dashscope',
    label: '阿里通义千问 DashScope',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    keyHint: 'sk-...',
    note: '阿里云百炼 OpenAI 兼容接口',
  },
  {
    id: 'openai',
    label: 'OpenAI 官方',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    keyHint: 'sk-...',
    note: '原生兼容语音转写与多说话人分离',
  },
]

function originOf(value) {
  const url = URL.parse(value)
  return url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.origin : null
}

export function isLoopback(value) {
  const origin = originOf(value)
  return Boolean(origin && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname))
}

/** 系统采集与声纹管理只适用于本机服务或显式指定的 Sidecar。 */
export function supportsSidecar(asr) {
  return asr?.enabled !== false && asr?.provider !== 'browser'
    && (isLoopback(asr?.baseUrl) || asr?.model === 'funasr-campplus-mossformer2')
}

function loadKey(baseUrl, overrides, saved, envBase, envKey) {
  if (typeof overrides?.apiKey === 'string') return overrides.apiKey
  const origin = originOf(baseUrl)
  if (!origin) return ''
  if (typeof saved.apiKey === 'string' && originOf(saved.baseUrl) === origin) return saved.apiKey
  if (origin === originOf(envBase) && envKey !== undefined) return envKey
  return origin === originOf(OPENAI_BASE) ? process.env.OPENAI_API_KEY ?? '' : ''
}

function maskKey(key) {
  if (!key) return ''
  return key.length <= 8 ? '****' : `${key.slice(0, 4)}****${key.slice(-4)}`
}

/** 安全读取 JSON 配置文件。 */
function readJsonSafe(file) {
  if (!existsSync(file)) return {}
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** 加载初始运行时配置。 */
export function createConfig(overrides = {}) {
  const dataDir = resolve(overrides.dataDir ?? process.env.DATA_DIR ?? join(PROJECT_ROOT, 'data'))
  mkdirSync(dataDir, { recursive: true })

  const settingsFile = join(dataDir, 'llm-settings.json')
  const asrSettingsFile = join(dataDir, 'asr-settings.json')
  const persistedLlm = readJsonSafe(settingsFile)
  const persistedAsr = readJsonSafe(asrSettingsFile)

  const llmBase = process.env.LLM_BASE_URL ?? OPENAI_BASE
  const llmUrl = overrides.llm?.baseUrl ?? persistedLlm.baseUrl ?? llmBase
  const llm = {
    mode: overrides.llm?.mode ?? persistedLlm.mode ?? process.env.LLM_MODE ?? 'auto',
    baseUrl: llmUrl,
    apiKey: loadKey(llmUrl, overrides.llm, persistedLlm, llmBase, process.env.LLM_API_KEY),
    model: overrides.llm?.model ?? persistedLlm.model ?? process.env.LLM_MODEL ?? 'gpt-4o-mini',
  }

  const asrBase = process.env.ASR_BASE_URL ?? OPENAI_BASE
  const asrUrl = overrides.asr?.baseUrl ?? persistedAsr.baseUrl ?? asrBase
  const asr = {
    enabled: overrides.asr?.enabled ?? persistedAsr.enabled ?? (process.env.ASR_ENABLED !== 'false'),
    provider: overrides.asr?.provider ?? persistedAsr.provider ?? process.env.ASR_PROVIDER ?? 'auto',
    baseUrl: asrUrl,
    apiKey: loadKey(asrUrl, overrides.asr, persistedAsr, asrBase, process.env.ASR_API_KEY),
    model: overrides.asr?.model ?? persistedAsr.model ?? process.env.ASR_MODEL ?? 'gpt-4o-transcribe-diarize',
    language: overrides.asr?.language ?? persistedAsr.language ?? process.env.ASR_LANGUAGE ?? 'zh',
    diarize: overrides.asr?.diarize ?? persistedAsr.diarize ?? (process.env.ASR_DIARIZE !== 'false'),
    chunkSeconds: Number(overrides.asr?.chunkSeconds ?? persistedAsr.chunkSeconds ?? process.env.ASR_CHUNK_SECONDS ?? 6),
  }

  const resolvedKoine = resolveKoineRoot(overrides.koineRoot)
  const bundledKoine = resolvedKoine === resolve(join(PROJECT_ROOT, 'vendor', 'koine'))

  return {
    host: overrides.host ?? process.env.HOST ?? '127.0.0.1',
    port: Number(overrides.port ?? process.env.PORT ?? 4173),
    koineRoot: resolvedKoine,
    bundledKoine,
    dataDir,
    settingsFile,
    asrSettingsFile,
    onboardingFile: join(dataDir, 'onboarding.json'),
    llm,
    asr,
  }
}

/** 读取首次启动模式向导状态（已有旧配置文件或显式保存过引导状态视为已完成）。 */
export function loadOnboardingState(config) {
  const saved = readJsonSafe(config.onboardingFile)
  const hasPersistedSettings = existsSync(config.settingsFile) || existsSync(config.asrSettingsFile)
  const completed = typeof saved.completed === 'boolean' ? saved.completed : hasPersistedSettings
  return {
    completed,
    profile: typeof saved.profile === 'string' ? saved.profile : (hasPersistedSettings ? 'custom' : ''),
    providerId: typeof saved.providerId === 'string' ? saved.providerId : '',
    completedAt: typeof saved.completedAt === 'string' ? saved.completedAt : '',
  }
}

/** 持久化首次启动向导结果。 */
export function saveOnboardingState(config, patch = {}) {
  const current = loadOnboardingState(config)
  const next = {
    completed: patch.completed !== undefined ? Boolean(patch.completed) : true,
    profile: typeof patch.profile === 'string' ? patch.profile : current.profile,
    providerId: typeof patch.providerId === 'string' ? patch.providerId : current.providerId,
    completedAt: new Date().toISOString(),
  }
  mkdirSync(dirname(config.onboardingFile), { recursive: true })
  writeFileSync(config.onboardingFile, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  return next
}

/** 只保存显式提交的密钥，不能把运行环境中的密钥顺带写入配置文件。 */
function saveSettings(file, current, next, patch) {
  const origin = originOf(next.baseUrl)
  if (!origin) throw new Error('服务地址必须是有效的 HTTP 或 HTTPS 地址，且不能包含用户名和密码')
  const saved = readJsonSafe(file)
  const changedOrigin = origin !== originOf(current.baseUrl)
  const explicitKey = typeof patch.apiKey === 'string'
  if (explicitKey) next.apiKey = patch.apiKey.trim()
  else if (changedOrigin) next.apiKey = ''

  const persisted = { ...next }
  if (!explicitKey && !changedOrigin) {
    if (origin === originOf(saved.baseUrl) && typeof saved.apiKey === 'string') persisted.apiKey = saved.apiKey
    else delete persisted.apiKey
  }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(persisted, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
}

/** 更新并持久化 LLM 运行时配置。 */
export function updateLlmConfig(config, patch = {}) {
  const next = { ...config.llm }
  if (typeof patch.mode === 'string' && ['auto', 'openai', 'heuristic'].includes(patch.mode)) {
    next.mode = patch.mode
  }
  if (typeof patch.baseUrl === 'string' && patch.baseUrl.trim().length > 0) {
    next.baseUrl = patch.baseUrl.trim()
  }
  if (typeof patch.model === 'string' && patch.model.trim().length > 0) {
    next.model = patch.model.trim()
  }
  saveSettings(config.settingsFile, config.llm, next, patch)
  config.llm = next
  return publicLlmView(config.llm)
}

/** 更新并持久化 ASR 语音识别运行时配置。 */
export function updateAsrConfig(config, patch = {}) {
  const next = { ...config.asr }
  if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled
  if (typeof patch.provider === 'string' && ['auto', 'openai-compatible', 'browser'].includes(patch.provider)) {
    next.provider = patch.provider
  }
  if (typeof patch.baseUrl === 'string' && patch.baseUrl.trim().length > 0) {
    next.baseUrl = patch.baseUrl.trim()
  }
  if (typeof patch.model === 'string' && patch.model.trim().length > 0) {
    next.model = patch.model.trim()
  }
  if (typeof patch.language === 'string' && patch.language.trim().length > 0) {
    next.language = patch.language.trim()
  }
  if (typeof patch.diarize === 'boolean') next.diarize = patch.diarize
  if (typeof patch.chunkSeconds === 'number' && Number.isFinite(patch.chunkSeconds) && patch.chunkSeconds >= 2 && patch.chunkSeconds <= 60) {
    next.chunkSeconds = Math.round(patch.chunkSeconds)
  }
  saveSettings(config.asrSettingsFile, config.asr, next, patch)
  config.asr = next
  return publicAsrView(config.asr)
}

/** 对前端返回脱敏后的 LLM 推理配置视图。 */
export function publicLlmView(llm) {
  const hasKey = typeof llm.apiKey === 'string' && llm.apiKey.length > 0
  const effectiveEngine = (llm.mode === 'openai' || (llm.mode === 'auto' && hasKey))
    ? 'openai'
    : 'heuristic'
  return {
    mode: llm.mode,
    effectiveEngine,
    baseUrl: llm.baseUrl,
    model: llm.model,
    hasApiKey: hasKey,
    maskedApiKey: maskKey(llm.apiKey),
  }
}

/** 对前端返回脱敏后的 ASR 语音识别配置视图。 */
export function publicAsrView(asr) {
  const hasKey = typeof asr.apiKey === 'string' && asr.apiKey.length > 0
  const isCustomEndpoint = Boolean(originOf(asr.baseUrl) && originOf(asr.baseUrl) !== originOf(OPENAI_BASE))
  const effectiveProvider = !asr.enabled
    ? 'disabled'
    : (asr.provider === 'openai-compatible' || (asr.provider === 'auto' && (hasKey || isCustomEndpoint)))
      ? 'openai-compatible'
      : 'browser'
  return {
    enabled: asr.enabled,
    provider: asr.provider,
    effectiveProvider,
    supportsSidecar: supportsSidecar(asr),
    baseUrl: asr.baseUrl,
    model: asr.model,
    language: asr.language,
    diarize: asr.diarize,
    chunkSeconds: asr.chunkSeconds,
    hasApiKey: hasKey,
    maskedApiKey: maskKey(asr.apiKey),
  }
}
