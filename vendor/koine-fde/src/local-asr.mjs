import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { PROJECT_ROOT } from './config.mjs'
import { probeAsrHealth } from './asr-engine.mjs'

const dir = join(PROJECT_ROOT, 'asr-sidecar')
const python = join(dir, '.venv', ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']))

// 只管理工作台预设的本地实例。外部地址、自建网关、浏览器听写均不启动 Python。
function isBundled(asr) {
  return asr.enabled && ['auto', 'openai-compatible'].includes(asr.provider)
    && asr.model === 'funasr-campplus-mossformer2'
    && /^http:\/\/(?:127\.0\.0\.1|localhost):8001\/v1\/?$/i.test(asr.baseUrl)
}

function launch() {
  const cache = join(dir, 'models-cache')
  return spawn(python, ['-X', 'utf8', '-m', 'uvicorn', 'server:app', '--host', '127.0.0.1', '--port', '8001'], {
    cwd: dir, windowsHide: true, stdio: 'inherit',
    env: { ...process.env, MODELSCOPE_CACHE: cache, HF_HOME: join(cache, 'hf') },
  })
}

async function stop(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
  // Windows 虚拟环境的 python.exe 还会派生实际运行 uvicorn 的解释器。
  if (process.platform === 'win32') {
    await promisify(execFile)('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
  } else child.kill('SIGTERM')
}

/** 主服务持有自己启动的子进程。只读探测不会启动模型或访问麦克风。 */
export function localAsr(config, { probe = probeAsrHealth, installed = () => existsSync(python), start = launch, terminate = stop } = {}) {
  let child, startedAt, failure, closed = false
  async function health({ ensure = false } = {}) {
    const asr = config.asr
    const status = await probe(asr)
    if (closed || asr !== config.asr || !isBundled(asr)) return status
    if (status.code !== 'ECONNREFUSED') {
      if (status.ok) startedAt = null
      return status
    }
    if (!child && !installed()) {
      return { ok: false, reason: '缺少 asr-sidecar/.venv，请先安装本地语音服务。' }
    }
    if (ensure && !child) {
      failure = ''
      try {
        const proc = start()
        child = proc
        startedAt = Date.now()
        const onExit = reason => {
          if (child !== proc) return
          child = null
          failure = reason
          console.warn('[koine-fde]', reason)
        }
        proc.once('error', err => onExit(`本地语音服务启动失败：${err.message}`))
        proc.once('exit', (code, signal) => onExit(`本地语音服务已退出（${signal ?? code}），请检查启动日志。`))
      } catch (err) {
        failure = `本地语音服务启动失败：${err.message}`
      }
    }
    if (child && startedAt && Date.now() - startedAt < 120000) {
      return { ok: false, starting: true, reason: '正在加载本地语音模型，完成后会自动连接。' }
    }
    return { ...status, canStart: !child, reason: failure || status.reason }
  }
  return {
    health,
    async ensure() {
      if (isBundled(config.asr)) return health({ ensure: true })
    },
    async close() {
      closed = true
      const proc = child
      child = null
      if (proc) await terminate(proc)
    },
  }
}
