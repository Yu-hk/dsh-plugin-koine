/**
 * 确定性契约合并（ChangeOps）与原系统改造方案生成器。
 *
 * 将 Agent 从业务讨论中提炼的结构化变更操作（ChangeOp）确定性地应用到基线契约，
 * 并在人工审批通过后生成包含决策溯源与原系统源码改造步骤的 `ADAPTATION-PLAN.md`。
 *
 * @module koine-fde/contract-patch
 */

const VALID_SCALARS = new Set([
  'string', 'int', 'double', 'boolean', 'decimal', 'datetime', 'date', 'time',
  'uuid', 'bytes', 'json', 'any', 'void',
])

/** 规范化单条类型表达式，确保符合 Koine IR v1 规范。 */
export function normalizeOpType(type) {
  if (!type || typeof type !== 'object') return { kind: 'scalar', name: 'string' }
  if (type.kind === 'scalar') {
    const name = VALID_SCALARS.has(type.name) ? type.name : 'string'
    return { kind: 'scalar', name }
  }
  if (type.kind === 'list') return { kind: 'list', of: normalizeOpType(type.of) }
  if (type.kind === 'map') return { kind: 'map', of: normalizeOpType(type.of) }
  if (type.kind === 'ref' && typeof type.name === 'string') return { kind: 'ref', name: type.name }
  if (type.kind === 'enum' && Array.isArray(type.values) && type.values.length > 0) {
    return { kind: 'enum', name: String(type.name ?? 'Enum'), values: type.values.map(String) }
  }
  return { kind: 'scalar', name: 'string' }
}

/** 根据 opType 生成可读的类型描述。 */
function formatType(type) {
  if (!type) return 'any'
  if (type.kind === 'scalar') return type.name
  if (type.kind === 'list') return `list<${formatType(type.of)}>`
  if (type.kind === 'map') return `map<${formatType(type.of)}>`
  if (type.kind === 'ref') return type.name
  if (type.kind === 'enum') return `enum(${(type.values ?? []).join('|')})`
  return 'json'
}

/** 深拷贝对象。 */
function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

/**
 * 将一组 ChangeOps 确定性地合并到基线契约上。
 *
 * @param {object} baselineContract 原系统基线契约
 * @param {Array<object>} changeOps 变更操作列表
 * @returns {{ contract: object, appliedCount: number, notes: string[] }}
 */
export function applyChangeOps(baselineContract, changeOps = []) {
  const contract = clone(baselineContract)
  contract.operations = Array.isArray(contract.operations) ? contract.operations : []
  contract.models = Array.isArray(contract.models) ? contract.models : []
  contract.security = Array.isArray(contract.security) ? contract.security : []
  contract.warnings = Array.isArray(contract.warnings) ? contract.warnings : []

  const notes = []
  let appliedCount = 0

  const findModel = name => contract.models.find(m => m.name === name)
  const findOperation = (opId, method, path) => contract.operations.find(op =>
    (opId && op.id === opId) || (method && path && op.method === method.toUpperCase() && op.path === path))

  for (const op of changeOps) {
    if (!op || typeof op !== 'object') continue
    switch (op.op) {
      case 'add_model': {
        if (!op.name) break
        const existing = findModel(op.name)
        const model = op.kind === 'enum'
          ? { name: op.name, kind: 'enum', values: (op.values ?? ['default']).map(String), fields: [] }
          : {
              name: op.name,
              origin: 'fde',
              fields: (op.fields ?? []).map(f => ({
                name: f.name,
                type: normalizeOpType(f.type),
                required: f.required !== false,
                ...(f.nullable ? { nullable: true } : {}),
              })),
            }
        if (existing) {
          Object.assign(existing, model)
          notes.push(`更新模型 ${op.name}`)
        } else {
          contract.models.push(model)
          notes.push(`新增模型 ${op.name}`)
        }
        appliedCount++
        break
      }

      case 'add_field': {
        const model = findModel(op.model)
        if (!model || !op.field?.name) break
        model.fields = model.fields ?? []
        const fieldDef = {
          name: op.field.name,
          type: normalizeOpType(op.field.type),
          required: op.field.required === true,
          ...(op.field.nullable ? { nullable: true } : {}),
        }
        const existing = model.fields.find(f => f.name === fieldDef.name)
        if (existing) {
          Object.assign(existing, fieldDef)
        } else {
          model.fields.push(fieldDef)
        }
        notes.push(`${op.model}.${fieldDef.name} (${formatType(fieldDef.type)})`)
        appliedCount++
        break
      }

      case 'modify_field': {
        const model = findModel(op.model)
        const field = model?.fields?.find(f => f.name === op.fieldName)
        if (!field) break
        if (op.type !== undefined) field.type = normalizeOpType(op.type)
        if (op.required !== undefined) field.required = Boolean(op.required)
        if (op.nullable !== undefined) {
          if (op.nullable) field.nullable = true
          else delete field.nullable
        }
        notes.push(`修改 ${op.model}.${op.fieldName}`)
        appliedCount++
        break
      }

      case 'remove_field': {
        const model = findModel(op.model)
        if (!model || !Array.isArray(model.fields)) break
        const before = model.fields.length
        model.fields = model.fields.filter(f => f.name !== op.fieldName)
        if (model.fields.length < before) {
          notes.push(`移除字段 ${op.model}.${op.fieldName}`)
          appliedCount++
        }
        break
      }

      case 'add_operation': {
        const method = String(op.method ?? 'POST').toUpperCase()
        const path = String(op.path ?? '').startsWith('/') ? String(op.path) : `/${String(op.path ?? '')}`
        if (path.length <= 1 || !op.id) break
        const newOp = {
          id: op.id,
          method,
          path,
          summary: String(op.summary ?? ''),
          params: (op.params ?? []).map(p => ({
            in: ['path', 'query', 'header'].includes(p.in) ? p.in : 'query',
            name: String(p.name),
            type: normalizeOpType(p.type),
            required: p.in === 'path' ? true : p.required === true,
            ...(p.nullable ? { nullable: true } : {}),
            ...(p.default !== undefined ? { default: String(p.default) } : {}),
          })),
          ...(op.requestBody ? { requestBody: normalizeOpType(op.requestBody) } : {}),
          responses: Array.isArray(op.responses) && op.responses.length > 0
            ? op.responses.map(r => ({ status: Number(r.status ?? 200), type: normalizeOpType(r.type) }))
            : [{ status: 200, type: { kind: 'scalar', name: 'json' } }],
          ...(Array.isArray(op.errors) && op.errors.length > 0
            ? { errors: op.errors.map(e => ({ status: Number(e.status ?? 400), type: normalizeOpType(e.type) })) }
            : {}),
          source: { file: 'fde-discussion', line: 0 },
        }
        const existing = findOperation(newOp.id, newOp.method, newOp.path)
        if (existing) {
          Object.assign(existing, newOp)
          notes.push(`更新接口 ${method} ${path}`)
        } else {
          contract.operations.push(newOp)
          notes.push(`新增接口 ${method} ${path}`)
        }
        appliedCount++
        break
      }

      case 'add_param': {
        const targets = op.operationId === '*'
          ? contract.operations
          : [findOperation(op.operationId, op.method, op.path)].filter(Boolean)
        if (!op.param?.name || targets.length === 0) break
        for (const target of targets) {
          target.params = target.params ?? []
          const paramDef = {
            in: ['path', 'query', 'header'].includes(op.param.in) ? op.param.in : 'header',
            name: String(op.param.name),
            type: normalizeOpType(op.param.type),
            required: op.param.in === 'path' ? true : op.param.required === true,
            ...(op.param.nullable ? { nullable: true } : {}),
          }
          const existing = target.params.find(p => p.in === paramDef.in && p.name === paramDef.name)
          if (existing) Object.assign(existing, paramDef)
          else target.params.push(paramDef)
        }
        notes.push(`新增参数 ${op.param.in}:${op.param.name}`)
        appliedCount++
        break
      }

      case 'remove_param': {
        const target = findOperation(op.operationId, op.method, op.path)
        if (!target || !Array.isArray(target.params)) break
        const before = target.params.length
        target.params = target.params.filter(p => !(p.name === op.paramName && (!op.in || p.in === op.in)))
        if (target.params.length < before) {
          notes.push(`移除参数 ${op.paramName}`)
          appliedCount++
        }
        break
      }

      case 'add_error': {
        const target = findOperation(op.operationId, op.method, op.path)
        if (!target || !op.error) break
        target.errors = target.errors ?? []
        const errDef = { status: Number(op.error.status ?? 400), type: normalizeOpType(op.error.type) }
        const existing = target.errors.find(e => e.status === errDef.status)
        if (existing) Object.assign(existing, errDef)
        else target.errors.push(errDef)
        notes.push(`声明错误响应 ${errDef.status}`)
        appliedCount++
        break
      }

      case 'set_security': {
        if (!op.scheme?.name) break
        const schemeDef = {
          name: op.scheme.name,
          type: op.scheme.type ?? 'http',
          ...(op.scheme.scheme ? { scheme: op.scheme.scheme } : {}),
          ...(op.scheme.in ? { in: op.scheme.in } : {}),
          ...(op.scheme.param ? { param: op.scheme.param } : {}),
        }
        const existing = contract.security.find(s => s.name === schemeDef.name)
        if (existing) Object.assign(existing, schemeDef)
        else contract.security.push(schemeDef)
        if (op.applyDefault !== false) {
          contract.securityDefault = Array.from(new Set([...(contract.securityDefault ?? []), schemeDef.name]))
        }
        notes.push(`配置鉴权方案 ${schemeDef.name}`)
        appliedCount++
        break
      }

      default:
        break
    }
  }

  return { contract, appliedCount, notes }
}

/**
 * 合并增量 ChangeOps，并对同类字段/操作去重覆盖，避免历史操作堆积冲突。
 * 同时兼容大模型在长上下文下偶尔将 `{"op":"dropTargets","targets":[...]}` 误放入 changeOps 数组的情况。
 */
export function mergeChangeOps(existingOps = [], incomingOps = [], dropTargets = []) {
  const dropSet = new Set(dropTargets.map(s => String(s).trim().toLowerCase()).filter(Boolean))

  // 归一化：把误混入 changeOps 的 dropTargets 伪指令提取到 dropSet 并剔除，避免 applyChangeOps 报错
  const normalizedOps = []
  for (const op of [...existingOps, ...incomingOps]) {
    if (!op || typeof op !== 'object') continue
    if (op.op === 'dropTargets' || op.op === 'drop_targets' || op.op === 'revert_field') {
      const list = Array.isArray(op.targets)
        ? op.targets
        : [op.target, op.fieldName, op.model && op.fieldName ? `${op.model}.${op.fieldName}` : '']
      for (const t of list) {
        const clean = String(t ?? '').trim().toLowerCase()
        if (clean) dropSet.add(clean)
      }
      continue
    }
    normalizedOps.push(op)
  }

  // 撤回目标在本轮优先，同一响应里的冲突修改也不能把刚撤回的字段再次删除。
  const filtered = normalizedOps.filter(op => {
    if (!op || dropSet.size === 0) return true
    const fieldName = op.op === 'add_field' ? op.field?.name : op.fieldName
    if (op.model && fieldName) {
      const full = `${op.model}.${fieldName}`.toLowerCase()
      return !dropSet.has(full) && !dropSet.has(String(fieldName).toLowerCase())
    }
    if (op.op === 'remove_param' && op.paramName) {
      return !dropSet.has(String(op.paramName).toLowerCase())
    }
    return true
  })

  const keyOf = op => {
    switch (op.op) {
      case 'add_field': return `field:${op.model}.${op.field?.name}`
      case 'modify_field':
      case 'remove_field': return `field:${op.model}.${op.fieldName}`
      case 'add_model': return `model:${op.name}`
      case 'add_operation': return `op:${String(op.method ?? '').toUpperCase()} ${op.path}`
      case 'add_param': {
        const target = op.operationId || `${String(op.method ?? '').toUpperCase()} ${op.path}`
        return `param:${target}:${op.param?.in}:${op.param?.name}`
      }
      case 'set_security': return `sec:${op.scheme?.name}`
      default: return `${op.op}:${JSON.stringify(op)}`
    }
  }

  const map = new Map()
  for (const op of filtered) {
    if (!op || !op.op) continue
    const key = keyOf(op)
    const prev = map.get(key)
    // 分轮讨论类型、必填性和可空性时，只覆盖本轮明确指定的属性。
    if (prev?.op === 'modify_field' && op.op === 'modify_field') {
      map.set(key, { ...prev, ...op })
    } else if (prev?.op === 'add_field' && op.op === 'modify_field') {
      const field = { ...prev.field }
      for (const attr of ['type', 'required', 'nullable']) {
        if (op[attr] !== undefined) field[attr] = op[attr]
      }
      map.set(key, { ...prev, field })
    } else if (prev?.op === 'add_field' && op.op === 'remove_field') {
      map.delete(key)
    } else {
      map.set(key, op)
    }
  }
  return Array.from(map.values())
}

/** 按框架生成原系统源码层面的改造指导步骤。 */
function frameworkAdaptationSteps(framework, changeOps, session) {
  const fw = String(framework ?? '').toLowerCase()
  const modelTouches = changeOps.filter(op => ['add_field', 'modify_field', 'remove_field', 'add_model'].includes(op.op))
  const routeTouches = changeOps.filter(op => ['add_operation', 'add_param', 'remove_param', 'add_error'].includes(op.op))

  const steps = []
  if (fw === 'fastapi') {
    if (modelTouches.length > 0) {
      steps.push('1. **更新 Pydantic 数据模型**：打开原 FastAPI 项目中的模型定义（如 `app.py` / `schemas.py`），按下方契约变更添加或更新字段与默认值（可选字段请设置 `= None` 以保持向后兼容）。')
    }
    if (routeTouches.length > 0) {
      steps.push('2. **实现新路由与请求头校验**：可直接引入生成的 `python-server` FastAPI `APIRouter` 骨架（`router.py`）并挂载到 `app.include_router(...)`，逐一替换 `NotImplementedError` 为真实业务逻辑，并使用 `Header(..., alias=...)` 绑定新增请求头。')
    }
    steps.push(`3. **运行服务端契约回归**：启动更新后的 FastAPI 服务，执行生成的 \`python-contract-tests\` 套件（\`BRIDGE_BASE_URL=http://127.0.0.1:8000 python -m unittest discover -s tests\`）。`)
  } else if (fw === 'spring') {
    if (modelTouches.length > 0) {
      steps.push('1. **更新 Java Record / DTO**：对照生成的 `java-server` 模型记录更新原 Spring Boot 项目的请求/响应 DTO，并保留兼容旧版本的默认值或构造器。')
    }
    if (routeTouches.length > 0) {
      steps.push('2. **实现 Spring MVC 接口骨架**：让现有 `@RestController` 实现生成的 `java-server` 接口，借助编译器强类型检查确保 `@RequestHeader` 与路径参数完全对齐。')
    }
    steps.push('3. **编译与契约校验**：运行 `mvn -B test-compile` 确认控制器签名无误后，使用 `koine check` 对比线上 `/v3/api-docs` 与预期契约。')
  } else {
    steps.push(`1. **对齐原系统模型与接口**（原项目目录：\`${session.sourcePath}\`）：按契约变更表更新后端序列化结构与路由处理函数。`)
    steps.push('2. **运行生成的 `python-contract-tests`**：针对原系统真实进程验证所有 HTTP 状态码、请求头与响应体形状。')
  }
  return steps
}

/**
 * 构建 `ADAPTATION-PLAN.md` 原系统改造方案文档（含决策溯源与生成产物索引）。
 */
export function buildAdaptationPlan({
  session,
  proposal,
  drift = {},
  ontologyItems = [],
  changeOps = [],
  generatedOutputs = [],
}) {
  const counts = drift.counts ?? { breaking: 0, additive: 0, cosmetic: 0 }
  const removed = drift.removed ?? { routes: 0, models: 0 }
  const lines = [
    `# 原系统适配改造方案 — ${session.title}`,
    '',
    `- **会话 ID**：\`${session.id}\``,
    `- **原系统路径**：\`${session.sourcePath}\`（识别框架：\`${session.framework}\`）`,
    `- **审批人**：${proposal.approvedBy || '待审批'}`,
    `- **Koine 漂移评级**：breaking=${counts.breaking}，additive=${counts.additive}，cosmetic=${counts.cosmetic}，移除路由=${removed.routes}，移除模型=${removed.models}`,
    '',
    '## 一、变更摘要与业务决策溯源',
    '',
  ]

  const activeItems = ontologyItems.filter(item => item.status === 'active' && item.category !== 'question')
  if (activeItems.length === 0) {
    lines.push('暂无记录在案的变更条目。', '')
  } else {
    lines.push('| 类别 | 变更项 | 详细说明 | 发言人 | 讨论原话溯源 |')
    lines.push('| --- | --- | --- | --- | --- |')
    for (const item of activeItems) {
      const quote = String(item.provenanceQuote ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
      const detail = String(item.detail ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
      lines.push(`| \`${item.category}\` | ${item.title} | ${detail} | ${item.provenanceSpeaker || '-'} | ${quote || '-'} |`)
    }
    lines.push('')
  }

  lines.push('## 二、结构化契约变更指令（ChangeOps）', '', '```json', JSON.stringify(changeOps, null, 2), '```', '')

  lines.push('## 三、原系统源码改造执行清单', '')
  for (const step of frameworkAdaptationSteps(session.framework, changeOps, session)) {
    lines.push(`- ${step}`)
  }
  lines.push('')

  lines.push('## 四、Koine 已生成的跨语言适配产物', '')
  if (generatedOutputs.length === 0) {
    lines.push('尚未触发代码生成。', '')
  } else {
    lines.push('| 生成目标 | 输出目录 | 文件数 | 清单文件 |')
    lines.push('| --- | --- | --- | --- |')
    for (const out of generatedOutputs) {
      lines.push(`| \`${out.target}\` | \`${out.outDir}\` | ${out.files?.length ?? 0} | \`${out.manifestPath ?? '-'}\` |`)
    }
    lines.push('')
  }

  return lines.join('\n')
}
