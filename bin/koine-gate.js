#!/usr/bin/env node
/**
 * 独立零依赖 CLI：`koine-gate`（支持 `npx dsh-plugin-koine` 与 `npx -p dsh-plugin-koine koine-gate`）。
 *
 * 用法：
 *   koine-gate [check] [--repo <dir>] [--base <gitRef>] [--sub-path <rel>] [--framework <auto|fastapi|spring|flask|openapi>] [--fail-on <breaking|additive|none>] [--out-md <file>] [--json]
 *   koine-gate sandbox [--target <typescript-client|python-client|go-client|java-client>] [--json]
 *   koine-gate --help | --version
 *
 * 退出码：
 *   0 — ✅ 绿灯通过（未触发门禁阻断）
 *   2 — 🚨 红牌阻断（检测到破坏老客户端的变更或契约校验失败，仍会写出 --out-md 供 CI 评论 PR）
 *   1 — 参数或运行时错误
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = resolve(HERE, '..')

function getPkgVersion() {
  try {
    return JSON.parse(readFileSync(join(PLUGIN_ROOT, 'package.json'), 'utf8')).version || '0.3.1'
  } catch {
    return '0.3.1'
  }
}

function printHelp() {
  const v = getPkgVersion()
  console.log(`🛡️  koine-gate v${v} — 确定性 Git 改动防炸契约门禁 (Koine Contract Gate CLI)

用法 / Usage:
  koine-gate [check] [options]      只读对比 Git 基线与当前工作区，拦截破坏老客户端的 API 改动
  koine-gate sandbox [options]      10 秒零门槛沙盒演示（红牌拦截 → 绿灯兼容 → TS 代码预览）

常用选项 / Options:
  --repo <dir>        Git 仓库目录（默认当前目录 "."）
  --base <ref>        对比基线 Git 引用（默认 "HEAD"，CI 中常用 "origin/main"）
  --sub-path <dir>    可选：Monorepo 子服务相对路径（如 "services/orders"）
  --framework <name>  框架提示：auto | fastapi | spring | flask | openapi（默认 auto）
  --fail-on <level>   阻断阈值：breaking | additive | none（默认 breaking）
  --out-md <file>     将标准 PR Review Markdown 门禁报告写入指定文件
  --target <lang>     仅 sandbox 模式：预览生成语言（默认 typescript-client）
  --json              以纯 JSON 格式输出结果（便于脚本/CI 二次消费）
  -h, --help          显示帮助
  -v, --version       显示版本号

示例 / Examples:
  npx dsh-plugin-koine
  npx dsh-plugin-koine --base origin/main --out-md koine-gate-report.md
  npx dsh-plugin-koine sandbox

退出码 / Exit Codes:
  0 = ✅ 绿灯通过   2 = 🚨 红牌阻断   1 = 参数或运行错误`)
}

function parseCliArgs(argv) {
  const opts = {
    command: 'check',
    repoDir: process.cwd(),
    baseRef: 'HEAD',
    subPath: '',
    framework: 'auto',
    failOn: 'breaking',
    outMd: '',
    target: 'typescript-client',
    json: false,
    help: false,
    version: false,
  }
  const rest = [...argv]
  if (rest[0] === 'check' || rest[0] === 'sandbox') {
    opts.command = rest.shift()
  }
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]
    const next = () => {
      if (i + 1 >= rest.length) throw new Error(`选项 ${arg} 缺少参数值`)
      return rest[++i]
    }
    if (arg === '-h' || arg === '--help') opts.help = true
    else if (arg === '-v' || arg === '--version') opts.version = true
    else if (arg === '--json') opts.json = true
    else if (arg === '--repo' || arg === '--repo-dir') opts.repoDir = next()
    else if (arg === '--base' || arg === '--base-ref') opts.baseRef = next()
    else if (arg === '--sub-path' || arg === '--subpath') opts.subPath = next()
    else if (arg === '--framework') opts.framework = next()
    else if (arg === '--fail-on') opts.failOn = next()
    else if (arg === '--out-md' || arg === '--report') opts.outMd = next()
    else if (arg === '--target') opts.target = next()
    else if (!arg.startsWith('-')) opts.repoDir = arg
    else throw new Error(`未知选项: ${arg}（运行 koine-gate --help 查看用法）`)
  }
  return opts
}

/** 通过插件自身 Cordis apply 挂载工具集，保证 CLI 与 DSH 插件行为 100% 单一事实源一致。 */
async function loadTools() {
  const pluginMod = await import(pathToFileURL(join(PLUGIN_ROOT, 'lib', 'index.mjs')).href)
  const tools = new Map()
  const cleanups = []
  await pluginMod.apply({
    logger: { info() {}, warn() {}, error() {} },
    tools: {
      register(tool) {
        tools.set(tool.name, tool)
        return () => tools.delete(tool.name)
      },
    },
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    },
  }, {})
  return {
    tools,
    dispose: async () => {
      for (const fn of cleanups) {
        try { await fn() } catch {}
      }
    },
  }
}

function writeMarkdownReport(outMd, markdown) {
  if (!outMd || !markdown) return
  const abs = resolve(outMd)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, `${markdown.trimEnd()}\n`, 'utf8')
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2))
  if (opts.help) {
    printHelp()
    process.exit(0)
  }
  if (opts.version) {
    console.log(getPkgVersion())
    process.exit(0)
  }

  const runtime = await loadTools()
  try {
    if (opts.command === 'sandbox') {
      const tool = runtime.tools.get('koine_fde_sandbox_demo')
      const res = await tool.execute({ target: opts.target })
      if (opts.json) {
        console.log(JSON.stringify(res, null, 2))
      } else {
        console.log('\n🧪 Koine Contract Gate — 10 秒零门槛沙盒演示')
        console.log('────────────────────────────────────────────────────────')
        console.log(`📦 内置样本：legacy-orders-fastapi (${res.framework}) + PPTX 关联系统: ${(res.deck?.externalSystems || []).join('、')}`)
        console.log(`\n[Step 1] ${res.step1RedGate?.scenario}`)
        console.log(`         ${res.step1RedGate?.verdict}`)
        for (const d of (res.step1RedGate?.details || []).slice(0, 3)) console.log(`         - ${d}`)
        console.log(`\n[Step 2] ${res.step2GreenGate?.scenario}`)
        console.log(`         ${res.step2GreenGate?.verdict}`)
        console.log(`\n[Step 3] 绿灯生成兼容代码预览（target=${res.step3CodePreview?.target}，共 ${res.step3CodePreview?.fileCount} 个文件）：`)
        console.log(`         文件：${(res.step3CodePreview?.files || []).join(', ')}`)
        console.log(`\n${res.verdict}\n`)
      }
      process.exit(0)
    }

    const tool = runtime.tools.get('koine_fde_check_git_diff')
    const res = await tool.execute({
      repoDir: opts.repoDir,
      baseRef: opts.baseRef,
      subPath: opts.subPath,
      framework: opts.framework,
      failOn: opts.failOn,
    })

    if (opts.outMd && res.prReviewMarkdown) {
      writeMarkdownReport(opts.outMd, res.prReviewMarkdown)
    }

    if (opts.json) {
      console.log(JSON.stringify(res, null, 2))
    } else {
      console.log('\n🛡️  Koine Contract Gate — Git 改动契约防炸检查')
      console.log('────────────────────────────────────────────────────────')
      console.log(`结果：${res.verdict}`)
      console.log(`基线：${res.baseRef}${res.commitSha ? ` (${res.commitSha})` : ''} → working tree | 框架：${res.framework}`)
      if (res.counts) {
        console.log(`统计：breaking=${res.counts.breaking ?? 0}  additive=${res.counts.additive ?? 0}  cosmetic=${res.counts.cosmetic ?? 0}  removedRoutes=${res.removed?.routes ?? 0}  removedModels=${res.removed?.models ?? 0}`)
      }
      if (Array.isArray(res.details) && res.details.length > 0) {
        console.log('\n漂移明细：')
        for (const d of res.details.slice(0, 15)) console.log(`  - ${d}`)
      }
      if (Array.isArray(res.errors) && res.errors.length > 0) {
        console.log('\n契约校验错误：')
        for (const e of res.errors.slice(0, 10)) console.log(`  - ${e}`)
      }
      if (opts.outMd && existsSync(resolve(opts.outMd))) {
        console.log(`\n📝 PR Review Markdown 报告已写入：${resolve(opts.outMd)}`)
      }
      console.log('')
    }

    const blocked = res.tripped === true || res.gatePassed === false
    process.exit(blocked ? 2 : 0)
  } finally {
    await runtime.dispose()
  }
}

main().catch(err => {
  console.error(`[koine-gate] 错误: ${err?.message || err}`)
  process.exit(1)
})
