#!/usr/bin/env node
/**
 * DeepSeek Harness (`@deepseek-ai/dsh-mcp-client`) 专用 Koine MCP stdio 桥接启动器。
 *
 * 自动按优先级定位 Koine MCP 入口：
 * 1. 环境变量 `KOINE_ROOT`
 * 2. 插件内置自包含目录 `./vendor/koine/mcp/server.mjs`
 * 3. 上级工作区 `../vendor/koine/mcp/server.mjs` 或 `../../koine/mcp/server.mjs`
 * 4. 默认路径 `D:\workspace\koine\mcp\server.mjs`
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = resolve(HERE, '..')

export function resolveKoineMcpServerPath(overrideRoot = '') {
  const candidates = [
    overrideRoot ? join(resolve(overrideRoot), 'mcp', 'server.mjs') : '',
    process.env.KOINE_ROOT ? join(resolve(process.env.KOINE_ROOT), 'mcp', 'server.mjs') : '',
    join(PLUGIN_ROOT, 'vendor', 'koine', 'mcp', 'server.mjs'),
    join(PLUGIN_ROOT, '..', 'vendor', 'koine', 'mcp', 'server.mjs'),
    join(PLUGIN_ROOT, '..', '..', 'koine', 'mcp', 'server.mjs'),
    'D:\\workspace\\koine\\mcp\\server.mjs',
  ].filter(Boolean)

  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  throw new Error(`未找到 Koine MCP server.mjs。请设置环境变量 KOINE_ROOT 或使用带内置 vendor/koine 的自包含插件包。`)
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
if (isMain) {
  const serverPath = resolveKoineMcpServerPath()
  const child = spawn(process.execPath, [serverPath], {
    stdio: 'inherit',
    env: process.env,
  })
  child.on('exit', code => process.exit(code ?? 0))
  child.on('error', err => {
    console.error('[koine-mcp-bridge] 启动失败:', err.message)
    process.exit(1)
  })
}
