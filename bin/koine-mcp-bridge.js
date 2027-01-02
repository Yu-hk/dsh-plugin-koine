#!/usr/bin/env node
/**
 * DeepSeek Harness (`@deepseek-ai/dsh-mcp-client`) 专用 Koine MCP stdio 桥接可执行入口。
 */

import { spawn } from 'node:child_process'
import { resolveKoineMcpServerPath } from '../lib/koine-mcp-bin.mjs'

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
