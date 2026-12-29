/**
 * 真实 Koine stdio MCP 客户端。
 *
 * 通过子进程启动 `D:\workspace\koine\mcp\server.mjs`，按 JSON-RPC 2.0 换行协议
 * 进行握手、工具发现和工具调用。响应严格按 `message.id` 路由，避免被 MCP 服务端
 * 主动推送的通知（如 `notifications/resources/list_changed`）打乱队列。
 *
 * @module koine-fde/koine-mcp-client
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

export class KoineMcpClient {
  /**
   * @param {{ koineRoot: string, timeoutMs?: number }} options
   */
  constructor(options) {
    this.koineRoot = options.koineRoot
    this.timeoutMs = options.timeoutMs ?? 60_000
    this.child = undefined
    this.nextId = 1
    this.pending = new Map()
    this.notifications = []
    this.serverInfo = undefined
    this.protocolVersion = undefined
    this.tools = []
    this.stderrLogs = []
    this.connected = false
  }

  /** 启动 Koine MCP 子进程并完成 MCP 2025 握手与工具发现。 */
  async connect() {
    if (this.connected) return this.status()
    const serverEntry = join(this.koineRoot, 'mcp', 'server.mjs')
    if (!existsSync(serverEntry)) {
      throw new Error(`Koine MCP server entry not found: ${serverEntry}`)
    }

    this.child = spawn(process.execPath, [serverEntry], {
      cwd: this.koineRoot,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, BRIDGE_MCP_ROOT: this.koineRoot },
    })

    this.child.stderr.on('data', chunk => {
      const lines = String(chunk).split(/\r?\n/).filter(Boolean)
      this.stderrLogs.push(...lines)
      if (this.stderrLogs.length > 200) {
        this.stderrLogs.splice(0, this.stderrLogs.length - 200)
      }
    })

    this.child.on('exit', code => {
      this.connected = false
      for (const [, waiter] of this.pending) {
        waiter.reject(new Error(`Koine MCP server exited unexpectedly with code ${code}`))
      }
      this.pending.clear()
    })

    const rl = createInterface({ input: this.child.stdout })
    rl.on('line', line => {
      let msg
      try {
        msg = JSON.parse(line)
      } catch {
        return
      }
      // 服务端主动推送的通知没有 id，不能消费等待中的请求队列
      if (msg.method !== undefined && msg.id === undefined) {
        this.notifications.push({ method: msg.method, params: msg.params, at: new Date().toISOString() })
        if (this.notifications.length > 100) this.notifications.shift()
        return
      }
      const waiter = this.pending.get(msg.id)
      if (!waiter) return
      this.pending.delete(msg.id)
      if (msg.error !== undefined) {
        waiter.reject(new Error(`MCP error (${msg.error.code}): ${msg.error.message}`))
      } else {
        waiter.resolve(msg.result)
      }
    })

    const init = await this.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'koine-fde', version: '0.1.0' },
    })
    this.protocolVersion = init.protocolVersion
    this.serverInfo = init.serverInfo
    this.notify('notifications/initialized')

    const toolList = await this.request('tools/list')
    this.tools = toolList.tools ?? []
    this.connected = true
    return this.status()
  }

  /** 发送 JSON-RPC 请求并按 id 等待响应。 */
  request(method, params) {
    if (!this.child || this.child.exitCode !== null) {
      return Promise.reject(new Error('Koine MCP process is not running'))
    }
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`MCP request ${method} timed out after ${this.timeoutMs}ms`))
      }, this.timeoutMs)
      this.pending.set(id, {
        resolve: val => { clearTimeout(timer); resolve(val) },
        reject: err => { clearTimeout(timer); reject(err) },
      })
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })}\n`)
    })
  }

  /** 发送无返回值的 JSON-RPC 通知。 */
  notify(method, params) {
    if (!this.child || this.child.exitCode !== null) return
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) })}\n`)
  }

  /**
   * 调用 MCP 工具并保留 `structuredContent` 与 `isError`。
   *
   * 注意：`bridge_check` 门禁触发或 `bridge_validate` 发现非法契约时会返回 `isError: true`，
   * 这属于业务诊断结果而非通信故障，调用方需读取 `result.structuredContent`。
   */
  async callTool(name, args = {}) {
    const result = await this.request('tools/call', { name, arguments: args })
    return {
      text: result?.content?.[0]?.text ?? '',
      structuredContent: result?.structuredContent ?? {},
      isError: result?.isError === true,
    }
  }

  discover(args) {
    return this.callTool('bridge_discover', args)
  }

  extract(args) {
    return this.callTool('bridge_extract', args)
  }

  validate(args) {
    return this.callTool('bridge_validate', args)
  }

  check(args) {
    return this.callTool('bridge_check', args)
  }

  generate(args) {
    return this.callTool('bridge_generate', args)
  }

  sync(args) {
    return this.callTool('bridge_sync', args)
  }

  /** 读取 Koine 契约 Schema 模板资源。 */
  async readSchema() {
    const res = await this.request('resources/read', { uri: 'bridge://schema/contract' })
    return res?.contents?.[0]?.text ?? ''
  }

  /** 返回连接状态与工具清单供前端监控展示。 */
  status() {
    return {
      connected: this.connected,
      koineRoot: this.koineRoot,
      protocolVersion: this.protocolVersion ?? '',
      serverInfo: this.serverInfo ?? null,
      tools: this.tools.map(t => ({
        name: t.name,
        readOnly: t.annotations?.readOnlyHint === true,
        description: t.description,
      })),
      recentNotifications: this.notifications.slice(-5),
    }
  }

  /** 优雅关闭 MCP 子进程。 */
  close() {
    this.connected = false
    if (this.child && this.child.exitCode === null) {
      this.child.kill()
    }
  }
}
