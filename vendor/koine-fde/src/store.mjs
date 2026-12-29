/**
 * 基于 Node.js 内置 `node:sqlite` 的会话与决策溯源持久化层。
 *
 * 存储四类核心数据：
 * - sessions：挂接的原系统基线契约、当前候选契约与工作状态
 * - messages：实时讨论流（业务/研发/FDE/Agent 澄清/红牌预警/审批结果）
 * - ontology_items：Agent 从讨论中抽取的业务实体、接口、规则与待澄清问题（含溯源引号）
 * - proposals：演进草案、Koine 校验与漂移分级结果、改造方案与生成物清单
 *
 * @module koine-fde/store
 */

import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { stripAudioDataUrl } from './asr-engine.mjs'
import { buildDeckScopeAudit } from './deck-engine.mjs'
import { buildApprovalEvidence } from './approval-evidence.mjs'

/** 解析 JSON 字符串，为空或异常时返回默认值。 */
function parseJson(text, fallback = null) {
  if (typeof text !== 'string' || text.length === 0) return fallback
  try {
    return JSON.parse(text)
  } catch {
    return fallback
  }
}

export class FdeStore {
  /**
   * @param {string} dbPath SQLite 数据库路径
   */
  constructor(dbPath) {
    mkdirSync(dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec('PRAGMA foreign_keys = ON;')
    this.#migrate()
  }

  #migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        source_path TEXT NOT NULL,
        framework TEXT NOT NULL,
        discover_json TEXT NOT NULL,
        baseline_contract_json TEXT NOT NULL,
        proposed_contract_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        speaker TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'chat',
        meta_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at);

      CREATE TABLE IF NOT EXISTS ontology_items (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        action_json TEXT NOT NULL DEFAULT '{}',
        provenance_message_id TEXT,
        provenance_speaker TEXT NOT NULL DEFAULT '',
        provenance_quote TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_ontology_session ON ontology_items(session_id, created_at);

      CREATE TABLE IF NOT EXISTS proposals (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'draft',
        summary TEXT NOT NULL DEFAULT '',
        change_ops_json TEXT NOT NULL DEFAULT '[]',
        proposed_contract_json TEXT NOT NULL DEFAULT '{}',
        validation_json TEXT NOT NULL DEFAULT '{}',
        drift_json TEXT NOT NULL DEFAULT '{}',
        adaptation_plan_md TEXT NOT NULL DEFAULT '',
        generated_outputs_json TEXT NOT NULL DEFAULT '[]',
        approved_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_proposals_session ON proposals(session_id, updated_at);

      CREATE TABLE IF NOT EXISTS session_speakers (
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        speaker_key TEXT NOT NULL,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'business',
        voiceprint_base64 TEXT NOT NULL DEFAULT '',
        voiceprint_mime TEXT NOT NULL DEFAULT '',
        voiceprint_updated_at TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (session_id, speaker_key)
      );

      CREATE TABLE IF NOT EXISTS session_recordings (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        mime_type TEXT NOT NULL DEFAULT 'audio/webm',
        file_path TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'recording',
        started_at TEXT NOT NULL,
        ended_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_recordings_session ON session_recordings(session_id, created_at);

      CREATE TABLE IF NOT EXISTS intent_feedback (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL,
        text TEXT NOT NULL,
        predicted_intent TEXT NOT NULL DEFAULT '',
        corrected_intent TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'manual',
        created_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_intent_fb_msg ON intent_feedback(session_id, message_id);

      CREATE TABLE IF NOT EXISTS session_reviews (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        engine TEXT NOT NULL DEFAULT 'heuristic',
        summary TEXT NOT NULL DEFAULT '',
        review_json TEXT NOT NULL DEFAULT '{}',
        markdown TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_reviews_session ON session_reviews(session_id, created_at);

      CREATE TABLE IF NOT EXISTS session_glossary (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        term TEXT NOT NULL,
        aliases_json TEXT NOT NULL DEFAULT '[]',
        definition TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'domain',
        source TEXT NOT NULL DEFAULT 'manual',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(session_id, term)
      );

      CREATE INDEX IF NOT EXISTS idx_glossary_session ON session_glossary(session_id, source, term);

      CREATE TABLE IF NOT EXISTS session_decks (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        filename TEXT NOT NULL,
        source_path TEXT NOT NULL DEFAULT '',
        format TEXT NOT NULL DEFAULT 'pptx',
        active_slide INTEGER NOT NULL DEFAULT 1,
        slides_json TEXT NOT NULL DEFAULT '[]',
        systems_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_decks_session ON session_decks(session_id, updated_at);

      CREATE TABLE IF NOT EXISTS session_annotations (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        deck_id TEXT NOT NULL DEFAULT '',
        slide_number INTEGER NOT NULL DEFAULT 1,
        tag TEXT NOT NULL DEFAULT 'note',
        note TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'manual',
        image_path TEXT NOT NULL DEFAULT '',
        image_mime TEXT NOT NULL DEFAULT '',
        related_systems_json TEXT NOT NULL DEFAULT '[]',
        related_message_id TEXT NOT NULL DEFAULT '',
        ai_summary TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_annotations_session ON session_annotations(session_id, created_at);
    `)

    // 幂等迁移旧库：补充声纹参考样本列
    const cols = new Set(this.db.prepare('PRAGMA table_info(session_speakers)').all().map(c => c.name))
    if (!cols.has('voiceprint_base64')) {
      this.db.exec("ALTER TABLE session_speakers ADD COLUMN voiceprint_base64 TEXT NOT NULL DEFAULT '';")
    }
    if (!cols.has('voiceprint_mime')) {
      this.db.exec("ALTER TABLE session_speakers ADD COLUMN voiceprint_mime TEXT NOT NULL DEFAULT '';")
    }
    if (!cols.has('voiceprint_updated_at')) {
      this.db.exec("ALTER TABLE session_speakers ADD COLUMN voiceprint_updated_at TEXT NOT NULL DEFAULT '';")
    }
  }

  /** 创建新会话并写入初始基线契约。 */
  createSession({ id = randomUUID(), title, sourcePath, framework, discover = [], baselineContract }) {
    const now = new Date().toISOString()
    const baselineJson = JSON.stringify(baselineContract)
    this.db.prepare(`
      INSERT INTO sessions (
        id, title, source_path, framework, discover_json,
        baseline_contract_json, proposed_contract_json, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
    `).run(id, title, sourcePath, framework, JSON.stringify(discover), baselineJson, baselineJson, now, now)
    return this.getSession(id)
  }

  /** 列出所有会话摘要（按更新时间倒序，附带消息/录音数与当前提案门禁指标供工作台卡片展示）。 */
  listSessions() {
    const rows = this.db.prepare(`
      SELECT
        s.id, s.title, s.source_path, s.framework, s.status, s.created_at, s.updated_at,
        (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) AS message_count,
        (SELECT COUNT(*) FROM session_recordings r WHERE r.session_id = s.id) AS recording_count,
        (SELECT COUNT(*) FROM ontology_items o WHERE o.session_id = s.id AND o.status != 'superseded') AS ontology_count,
        (SELECT p.status FROM proposals p WHERE p.session_id = s.id AND p.status != 'rejected' ORDER BY p.rowid DESC LIMIT 1) AS proposal_status,
        (SELECT p.drift_json FROM proposals p WHERE p.session_id = s.id AND p.status != 'rejected' ORDER BY p.rowid DESC LIMIT 1) AS proposal_drift_json
      FROM sessions s ORDER BY s.updated_at DESC
    `).all()
    return rows.map(row => {
      const drift = parseJson(row.proposal_drift_json, {})
      const counts = drift?.counts ?? { breaking: 0, additive: 0, cosmetic: 0 }
      const removed = drift?.removed ?? { routes: 0, models: 0 }
      return {
        id: row.id,
        title: row.title,
        sourcePath: row.source_path,
        framework: row.framework,
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        messageCount: Number(row.message_count ?? 0),
        recordingCount: Number(row.recording_count ?? 0),
        ontologyCount: Number(row.ontology_count ?? 0),
        proposalStatus: row.proposal_status ?? 'draft',
        breakingCount: Number((counts.breaking ?? 0) + (removed.routes ?? 0) + (removed.models ?? 0)),
        additiveCount: Number(counts.additive ?? 0),
      }
    })
  }

  /** 读取单个会话基础信息。 */
  getSession(id) {
    const row = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id)
    if (!row) return undefined
    return {
      id: row.id,
      title: row.title,
      sourcePath: row.source_path,
      framework: row.framework,
      discover: parseJson(row.discover_json, []),
      baselineContract: parseJson(row.baseline_contract_json, {}),
      proposedContract: parseJson(row.proposed_contract_json, {}),
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  /** 更新会话候选契约与状态。 */
  updateSessionContract(id, proposedContract, status) {
    const now = new Date().toISOString()
    if (status !== undefined) {
      this.db.prepare(`
        UPDATE sessions SET proposed_contract_json = ?, status = ?, updated_at = ? WHERE id = ?
      `).run(JSON.stringify(proposedContract), status, now, id)
    } else {
      this.db.prepare(`
        UPDATE sessions SET proposed_contract_json = ?, updated_at = ? WHERE id = ?
      `).run(JSON.stringify(proposedContract), now, id)
    }
  }

  /** 切换会议阶段状态（active = 会中讨论锁草案；concluded = 已散会 · 进入 FDE 会后签发台）。 */
  updateSessionStatus(id, status) {
    const clean = status === 'concluded' ? 'concluded' : 'active'
    const now = new Date().toISOString()
    this.db.prepare('UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?').run(clean, now, id)
    return this.getSession(id)
  }

  /** 写入一条讨论/预警/系统消息。 */
  addMessage(sessionId, { id = randomUUID(), speaker, role, content, kind = 'chat', meta = {} }) {
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO messages (id, session_id, speaker, role, content, kind, meta_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, sessionId, speaker, role, content, kind, JSON.stringify(meta), now)
    this.db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(now, sessionId)
    return { id, sessionId, speaker, role, content, kind, meta, createdAt: now }
  }

  /** 获取单条消息记录。 */
  getMessage(sessionId, messageId) {
    const row = this.db.prepare('SELECT * FROM messages WHERE session_id = ? AND id = ?').get(sessionId, messageId)
    if (!row) return undefined
    return {
      id: row.id,
      sessionId: row.session_id,
      speaker: row.speaker,
      role: row.role,
      content: row.content,
      kind: row.kind,
      meta: parseJson(row.meta_json, {}),
      createdAt: row.created_at,
    }
  }

  /** 原地更新单条消息的正文与元数据（用于会中标星重点与快捷回溯纠词）。 */
  updateMessage(sessionId, messageId, { content, meta } = {}) {
    const existing = this.getMessage(sessionId, messageId)
    if (!existing) throw new Error(`消息不存在: ${messageId}`)
    const nextContent = content !== undefined ? String(content) : existing.content
    const nextMeta = meta !== undefined ? { ...existing.meta, ...meta } : existing.meta
    const now = new Date().toISOString()
    this.db.prepare('UPDATE messages SET content = ?, meta_json = ? WHERE id = ? AND session_id = ?')
      .run(nextContent, JSON.stringify(nextMeta), messageId, sessionId)
    this.db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(now, sessionId)
    return { ...existing, content: nextContent, meta: nextMeta }
  }

  /** 将由某条消息人工标星自动生成的重点条目置为 superseded。 */
  supersedePinnedOntologyForMessage(sessionId, messageId) {
    const rows = this.db.prepare(`
      SELECT id, action_json FROM ontology_items
      WHERE session_id = ? AND provenance_message_id = ? AND status = 'active'
    `).all(sessionId, messageId)
    const stmt = this.db.prepare("UPDATE ontology_items SET status = 'superseded' WHERE id = ?")
    let count = 0
    for (const r of rows) {
      if (parseJson(r.action_json, {}).pinnedHighlight === true) {
        stmt.run(r.id)
        count++
      }
    }
    return count
  }

  /** 获取会话消息列表。 */
  listMessages(sessionId) {
    return this.db.prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(sessionId)
      .map(row => ({
        id: row.id,
        sessionId: row.session_id,
        speaker: row.speaker,
        role: row.role,
        content: row.content,
        kind: row.kind,
        meta: parseJson(row.meta_json, {}),
        createdAt: row.created_at,
      }))
  }

  /** 新增业务本体条目（带讨论原话溯源）。 */
  addOntologyItem(sessionId, {
    id = randomUUID(),
    category,
    title,
    detail,
    action = {},
    provenanceMessageId = null,
    provenanceSpeaker = '',
    provenanceQuote = '',
    status = 'active',
  }) {
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO ontology_items (
        id, session_id, category, title, detail, action_json,
        provenance_message_id, provenance_speaker, provenance_quote, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, sessionId, category, title, detail, JSON.stringify(action),
      provenanceMessageId, provenanceSpeaker, provenanceQuote, status, now,
    )
    return {
      id,
      sessionId,
      category,
      title,
      detail,
      action,
      provenanceMessageId,
      provenanceSpeaker,
      provenanceQuote,
      status,
      createdAt: now,
    }
  }

  /** 已指明模型和字段的疑问只在该字段有明确回复时解决。 */
  resolveOpenQuestions(sessionId, changes, dropped = []) {
    const fields = changes.filter(op => op.model && (op.field?.name || op.fieldName))
      .map(op => `${op.model}.${op.field?.name ?? op.fieldName}`)
    const targets = new Set([...fields, ...dropped].map(name => String(name).toLowerCase()))
    const questions = this.db.prepare(`
      SELECT id, title, action_json FROM ontology_items WHERE session_id = ? AND category = 'question' AND status = 'active'
    `).all(sessionId)
    const resolve = this.db.prepare("UPDATE ontology_items SET status = 'resolved' WHERE id = ?")
    for (const question of questions) {
      // 修改或撤回现有字段不能代替对新增字段的确认。
      if (parseJson(question.action_json, {}).requiresAddition && !changes.some(op => op.op === 'add_field')) continue
      const field = /\b[A-Za-z_]\w*\.[A-Za-z_]\w*\b/.exec(question.title)?.[0]
      if (field && !targets.has(field.toLowerCase())) continue
      if (!field && question.title.includes('字段') && !targets.size) continue
      resolve.run(question.id)
    }
  }

  /** 在团队拍板定案或人工审批通过时，统一归档当前会话残余的非阻断历史待澄清条目。 */
  resolveAllOpenQuestions(sessionId) {
    const res = this.db.prepare(`
      UPDATE ontology_items SET status = 'resolved'
      WHERE session_id = ? AND category = 'question' AND status = 'active'
    `).run(sessionId)
    return res.changes ?? 0
  }

  /** 将旧的同标题本体条目标记为已覆盖。 */
  supersedeOntologyByTitle(sessionId, title) {
    this.db.prepare(`
      UPDATE ontology_items SET status = 'superseded'
      WHERE session_id = ? AND title = ? AND status = 'active'
    `).run(sessionId, title)
  }

  /** 获取会话全部本体条目。 */
  listOntologyItems(sessionId) {
    return this.db.prepare('SELECT * FROM ontology_items WHERE session_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(sessionId)
      .map(row => ({
        id: row.id,
        sessionId: row.session_id,
        category: row.category,
        title: row.title,
        detail: row.detail,
        action: parseJson(row.action_json, {}),
        provenanceMessageId: row.provenance_message_id,
        provenanceSpeaker: row.provenance_speaker,
        provenanceQuote: row.provenance_quote,
        status: row.status,
        createdAt: row.created_at,
      }))
  }

  getOpenProposal(sessionId) {
    const existing = this.db.prepare(`
      SELECT * FROM proposals
      WHERE session_id = ? AND status NOT IN ('applied', 'rejected')
      ORDER BY rowid DESC LIMIT 1
    `).get(sessionId)
    return existing ? this.#mapProposal(existing) : undefined
  }

  /** 获取会话当前正在演进或待审批的提案；若不存在则自动创建。 */
  getOrCreateActiveProposal(sessionId) {
    const existing = this.getOpenProposal(sessionId)
    if (existing) return existing

    const session = this.getSession(sessionId)
    const id = randomUUID()
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO proposals (
        id, session_id, status, summary, change_ops_json,
        proposed_contract_json, validation_json, drift_json,
        adaptation_plan_md, generated_outputs_json, approved_by, created_at, updated_at
      ) VALUES (?, ?, 'draft', '', '[]', ?, '{}', '{}', '', '[]', '', ?, ?)
    `).run(id, sessionId, JSON.stringify(session?.baselineContract ?? {}), now, now)
    return this.getProposal(id)
  }

  /** 历史提案保留供复盘，驳回的变更不再进入当前方案。 */
  rejectAndReset(sessionId, proposalId) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.updateProposal(proposalId, { status: 'rejected' })
      this.db.prepare(`
        UPDATE ontology_items SET status = 'superseded'
        WHERE session_id = ? AND status = 'active' AND json_extract(action_json, '$.proposalId') = ?
      `).run(sessionId, proposalId)
      this.updateSessionContract(sessionId, this.getSession(sessionId).baselineContract)
      this.getOrCreateActiveProposal(sessionId)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** 读取指定提案。 */
  getProposal(id) {
    const row = this.db.prepare('SELECT * FROM proposals WHERE id = ?').get(id)
    return row ? this.#mapProposal(row) : undefined
  }

  /** 列出会话的所有提案（最新的在前）。 */
  listProposals(sessionId) {
    return this.db.prepare('SELECT * FROM proposals WHERE session_id = ? ORDER BY rowid DESC')
      .all(sessionId)
      .map(row => this.#mapProposal(row))
  }

  /** 更新提案完整状态。 */
  updateProposal(id, patch) {
    const current = this.getProposal(id)
    if (!current) throw new Error(`proposal not found: ${id}`)
    // updatedAt 也是客户端审批版本，同一毫秒内的连续修改仍需可区分。
    const now = new Date(Math.max(Date.now(), Date.parse(current.updatedAt) + 1)).toISOString()
    const next = {
      status: patch.status ?? current.status,
      summary: patch.summary ?? current.summary,
      changeOps: patch.changeOps ?? current.changeOps,
      proposedContract: patch.proposedContract ?? current.proposedContract,
      validation: patch.validation ?? current.validation,
      drift: patch.drift ?? current.drift,
      adaptationPlanMd: patch.adaptationPlanMd ?? current.adaptationPlanMd,
      generatedOutputs: patch.generatedOutputs ?? current.generatedOutputs,
      approvedBy: patch.approvedBy ?? current.approvedBy,
    }
    this.db.prepare(`
      UPDATE proposals SET
        status = ?, summary = ?, change_ops_json = ?, proposed_contract_json = ?,
        validation_json = ?, drift_json = ?, adaptation_plan_md = ?,
        generated_outputs_json = ?, approved_by = ?, updated_at = ?
      WHERE id = ?
    `).run(
      next.status,
      next.summary,
      JSON.stringify(next.changeOps),
      JSON.stringify(next.proposedContract),
      JSON.stringify(next.validation),
      JSON.stringify(next.drift),
      next.adaptationPlanMd,
      JSON.stringify(next.generatedOutputs),
      next.approvedBy,
      now,
      id,
    )
    return this.getProposal(id)
  }

  /** 列出会话全部参会说话人映射（默认不返回大体积声纹音频 base64）。 */
  listSpeakers(sessionId, { includeVoiceprint = false } = {}) {
    return this.db.prepare(`
      SELECT session_id, speaker_key, display_name, role, voiceprint_base64, voiceprint_mime, voiceprint_updated_at
      FROM session_speakers WHERE session_id = ?
      ORDER BY speaker_key ASC
    `).all(sessionId).map(row => ({
      sessionId: row.session_id,
      speakerKey: row.speaker_key,
      displayName: row.display_name,
      role: row.role,
      hasVoiceprint: Boolean(row.voiceprint_base64),
      voiceprintUpdatedAt: row.voiceprint_updated_at ?? '',
      ...(includeVoiceprint && row.voiceprint_base64
        ? { voiceprintBase64: row.voiceprint_base64, voiceprintMime: row.voiceprint_mime || 'audio/webm' }
        : {}),
    }))
  }

  /** 新增或更新单个说话人映射（含可选的 3~5 秒声纹参考样本）。 */
  upsertSpeaker(sessionId, { speakerKey, displayName, role = 'business', voiceprintBase64, voiceprintMime }) {
    const key = String(speakerKey ?? '').trim()
    const name = String(displayName ?? '').trim()
    const safeRole = ['business', 'engineer', 'fde'].includes(role) ? role : 'business'
    if (key.length === 0 || name.length === 0) {
      throw new Error('speakerKey and displayName must be non-empty')
    }
    const existing = this.db.prepare(`
      SELECT voiceprint_base64, voiceprint_mime, voiceprint_updated_at
      FROM session_speakers WHERE session_id = ? AND speaker_key = ?
    `).get(sessionId, key)

    const cleanedB64 = typeof voiceprintBase64 === 'string' && voiceprintBase64.trim().length > 0
      ? stripAudioDataUrl(voiceprintBase64)
      : (existing?.voiceprint_base64 ?? '')
    const mime = typeof voiceprintBase64 === 'string' && voiceprintBase64.trim().length > 0
      ? String(voiceprintMime || 'audio/webm')
      : (existing?.voiceprint_mime ?? '')
    const updatedAt = typeof voiceprintBase64 === 'string' && voiceprintBase64.trim().length > 0
      ? new Date().toISOString()
      : (existing?.voiceprint_updated_at ?? '')

    this.db.prepare(`
      INSERT INTO session_speakers (
        session_id, speaker_key, display_name, role, voiceprint_base64, voiceprint_mime, voiceprint_updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id, speaker_key) DO UPDATE SET
        display_name = excluded.display_name,
        role = excluded.role,
        voiceprint_base64 = excluded.voiceprint_base64,
        voiceprint_mime = excluded.voiceprint_mime,
        voiceprint_updated_at = excluded.voiceprint_updated_at
    `).run(sessionId, key, name, safeRole, cleanedB64, mime, updatedAt)
    return {
      sessionId,
      speakerKey: key,
      displayName: name,
      role: safeRole,
      hasVoiceprint: Boolean(cleanedB64),
      voiceprintUpdatedAt: updatedAt,
    }
  }

  /** 按声纹说话人键或真实姓名解析参会人；兼容云端/本地直接返回人名的声纹锁定模式。 */
  resolveSpeaker(sessionId, rawSpeakerKey) {
    const key = String(rawSpeakerKey ?? '').trim() || 'Speaker 1'
    const byKey = this.db.prepare(`
      SELECT speaker_key, display_name, role FROM session_speakers WHERE session_id = ? AND speaker_key = ?
    `).get(sessionId, key)
    if (byKey) {
      return { speakerKey: byKey.speaker_key, speaker: byKey.display_name, role: byKey.role }
    }
    const byName = this.db.prepare(`
      SELECT speaker_key, display_name, role FROM session_speakers WHERE session_id = ? AND display_name = ?
    `).get(sessionId, key)
    if (byName) {
      return { speakerKey: byName.speaker_key, speaker: byName.display_name, role: byName.role }
    }
    const autoName = key === '本地参会人' || key === '未知参会人'
      ? key
      : `参会人 ${key.replace(/^Speaker\s+/i, '')}`
    this.upsertSpeaker(sessionId, { speakerKey: key, displayName: autoName, role: 'business' })
    return { speakerKey: key, speaker: autoName, role: 'business' }
  }

  /** 将某个说话人槽位在本场会议中的历史发言与本体溯源一并回溯更新为最新真实姓名与角色。 */
  renameSpeakerHistory(sessionId, { speakerKey = null, oldDisplayNames = [], newDisplayName, newRole }) {
    const names = [...new Set(oldDisplayNames.map(s => String(s ?? '').trim()).filter(Boolean))]
    const targetName = String(newDisplayName ?? '').trim()
    const safeRole = ['business', 'engineer', 'fde'].includes(newRole) ? newRole : null
    if (!targetName || names.length === 0) return { updatedMessages: 0, updatedOntology: 0 }

    // 以声纹键为准。没有键的手输及历史消息仅在姓名没有歧义时回溯。
    const updated = this.db.prepare(`
      UPDATE messages SET speaker = ?, role = COALESCE(?, role)
      WHERE session_id = ? AND role IN ('business', 'engineer', 'fde')
        AND (json_extract(meta_json, '$.speakerKey') = ?
          OR ((? IS NULL OR json_extract(meta_json, '$.speakerKey') IS NULL)
            AND speaker IN (SELECT value FROM json_each(?))
            AND NOT EXISTS (
              SELECT 1 FROM session_speakers s WHERE s.session_id = messages.session_id
                AND s.speaker_key != ? AND s.display_name = messages.speaker
            )))
      RETURNING id
    `).all(targetName, safeRole, sessionId, speakerKey, speakerKey, JSON.stringify(names), speakerKey)
    if (!updated.length) return { updatedMessages: 0, updatedOntology: 0 }
    const result = this.db.prepare(`
      UPDATE ontology_items SET provenance_speaker = ?
      WHERE session_id = ? AND provenance_speaker != ?
        AND provenance_message_id IN (SELECT value FROM json_each(?))
    `).run(targetName, sessionId, targetName, JSON.stringify(updated.map(row => row.id)))
    return { updatedMessages: updated.length, updatedOntology: Number(result.changes) }
  }

  /** 创建完整会议录音归档记录。 */
  createRecording(sessionId, {
    id = randomUUID(),
    filename,
    mimeType = 'audio/webm',
    filePath,
    sizeBytes = 0,
    durationMs = 0,
    status = 'recording',
    startedAt = new Date().toISOString(),
  }) {
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO session_recordings (
        id, session_id, filename, mime_type, file_path, size_bytes, duration_ms, status, started_at, ended_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)
    `).run(id, sessionId, filename, mimeType, filePath, sizeBytes, durationMs, status, startedAt, now)
    return this.getRecording(id)
  }

  /** 读取单条录音记录（内部含磁盘 filePath，对外返回时请用 toPublicRecording）。 */
  getRecording(id) {
    const row = this.db.prepare('SELECT * FROM session_recordings WHERE id = ?').get(id)
    if (!row) return undefined
    return {
      id: row.id,
      sessionId: row.session_id,
      filename: row.filename,
      mimeType: row.mime_type,
      filePath: row.file_path,
      sizeBytes: Number(row.size_bytes ?? 0),
      durationMs: Number(row.duration_ms ?? 0),
      status: row.status,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      createdAt: row.created_at,
    }
  }

  /** 更新录音大小、时长或完成状态。 */
  updateRecording(id, patch = {}) {
    const current = this.getRecording(id)
    if (!current) throw new Error(`录音记录不存在: ${id}`)
    const next = {
      sizeBytes: patch.sizeBytes ?? current.sizeBytes,
      durationMs: patch.durationMs ?? current.durationMs,
      status: patch.status ?? current.status,
      endedAt: patch.endedAt ?? current.endedAt,
    }
    this.db.prepare(`
      UPDATE session_recordings
      SET size_bytes = ?, duration_ms = ?, status = ?, ended_at = ?
      WHERE id = ?
    `).run(next.sizeBytes, next.durationMs, next.status, next.endedAt, id)
    return this.getRecording(id)
  }

  /** 删除指定录音数据库记录。 */
  deleteRecording(id) {
    this.db.prepare('DELETE FROM session_recordings WHERE id = ?').run(id)
  }

  /** 列出会话的所有完整录音（脱敏，不暴露本机绝对磁盘路径）。 */
  listRecordings(sessionId) {
    return this.db.prepare(`
      SELECT * FROM session_recordings WHERE session_id = ? ORDER BY created_at DESC, rowid DESC
    `).all(sessionId).map(row => this.toPublicRecording({
      id: row.id,
      sessionId: row.session_id,
      filename: row.filename,
      mimeType: row.mime_type,
      sizeBytes: Number(row.size_bytes ?? 0),
      durationMs: Number(row.duration_ms ?? 0),
      status: row.status,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      createdAt: row.created_at,
    }))
  }

  /** 构造前端可安全消费的录音元数据（附带流式播放与下载路径）。 */
  toPublicRecording(rec) {
    if (!rec) return undefined
    const base = `/api/sessions/${rec.sessionId}/recordings/${rec.id}/stream`
    return {
      id: rec.id,
      sessionId: rec.sessionId,
      filename: rec.filename,
      mimeType: rec.mimeType,
      sizeBytes: rec.sizeBytes,
      durationMs: rec.durationMs,
      status: rec.status,
      startedAt: rec.startedAt,
      endedAt: rec.endedAt,
      createdAt: rec.createdAt,
      streamUrl: base,
      downloadUrl: `${base}?download=1`,
    }
  }

  /** 记录或更新某条发言的意图人工/教师纠偏，并同步刷新消息上的 intent 元数据。 */
  upsertIntentFeedback(sessionId, { messageId, correctedIntent, label = '', source = 'manual' }) {
    const msg = this.db.prepare('SELECT * FROM messages WHERE id = ? AND session_id = ?').get(messageId, sessionId)
    if (!msg) throw new Error(`消息不存在: ${messageId}`)
    const meta = parseJson(msg.meta_json, {})
    const predicted = String(meta?.intent?.intent ?? '')
    const now = new Date().toISOString()
    const id = randomUUID()

    this.db.prepare(`
      INSERT INTO intent_feedback (
        id, session_id, message_id, text, predicted_intent, corrected_intent, source, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id, message_id) DO UPDATE SET
        corrected_intent = excluded.corrected_intent,
        source = excluded.source,
        created_at = excluded.created_at
    `).run(id, sessionId, messageId, msg.content, predicted, correctedIntent, source, now)

    const nextIntent = {
      ...(meta.intent && typeof meta.intent === 'object' ? meta.intent : {}),
      intent: correctedIntent,
      label: label || correctedIntent,
      previousIntent: predicted && predicted !== correctedIntent ? predicted : meta?.intent?.previousIntent,
      corrected: true,
      correctedAt: now,
      shouldSkipLlm: correctedIntent === 'CHITCHAT_ADMIN' || correctedIntent === 'SPEAKER_INTRO',
    }
    const nextMeta = { ...meta, intent: nextIntent }
    this.db.prepare('UPDATE messages SET meta_json = ? WHERE id = ?').run(JSON.stringify(nextMeta), messageId)

    return {
      sessionId,
      messageId,
      text: msg.content,
      predictedIntent: predicted,
      correctedIntent,
      source,
      createdAt: now,
    }
  }

  /** 查询指定会话积累的意图纠偏样本（用于客户资产包导出）。 */
  listSessionIntentFeedback(sessionId) {
    return this.db.prepare(`
      SELECT text, predicted_intent, corrected_intent, source, created_at
      FROM intent_feedback
      WHERE session_id = ?
      ORDER BY created_at ASC
    `).all(sessionId).map(row => ({
      text: row.text,
      predictedIntent: row.predicted_intent,
      correctedIntent: row.corrected_intent,
      source: row.source,
      createdAt: row.created_at,
    }))
  }

  /** 批量导入客户资产包中的历史意图纠偏样本（按文本去重落入当前会话）。 */
  importIntentFeedbackBatch(sessionId, items = []) {
    let imported = 0
    const now = new Date().toISOString()
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO intent_feedback (
        id, session_id, message_id, text, predicted_intent, corrected_intent, source, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const item of items) {
      const text = String(item?.text ?? '').trim()
      const corrected = String(item?.correctedIntent ?? item?.intent ?? '').trim()
      if (!text || !corrected) continue
      const msgKey = `pack:${Buffer.from(text).toString('base64').slice(0, 32)}`
      const res = stmt.run(
        randomUUID(),
        sessionId,
        msgKey,
        text,
        String(item?.predictedIntent ?? ''),
        corrected,
        'customer_pack',
        now,
      )
      if ((res.changes ?? 0) > 0) imported++
    }
    return imported
  }

  /** 查询全部意图纠偏样本（供离线微调脚本或统计接口使用）。 */
  listIntentFeedback({ limit = 500 } = {}) {
    return this.db.prepare(`
      SELECT id, session_id, message_id, text, predicted_intent, corrected_intent, source, created_at
      FROM intent_feedback
      ORDER BY created_at DESC
      LIMIT ?
    `).all(Math.max(1, Math.min(5000, Number(limit || 500)))).map(row => ({
      id: row.id,
      sessionId: row.session_id,
      messageId: row.message_id,
      text: row.text,
      predictedIntent: row.predicted_intent,
      correctedIntent: row.corrected_intent,
      source: row.source,
      createdAt: row.created_at,
    }))
  }

  /** 汇总各类意图已收集的纠偏样本数量。 */
  getIntentFeedbackStats() {
    const rows = this.db.prepare(`
      SELECT corrected_intent, COUNT(*) AS cnt
      FROM intent_feedback
      GROUP BY corrected_intent
    `).all()
    const byIntent = {}
    let total = 0
    for (const r of rows) {
      byIntent[r.corrected_intent] = Number(r.cnt || 0)
      total += Number(r.cnt || 0)
    }
    return { total, byIntent }
  }

  /** 保存一条会后复盘报告（结构化 JSON + Markdown 全文）。 */
  saveReview(sessionId, { id = randomUUID(), engine = 'heuristic', summary = '', review = {}, markdown = '' }) {
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO session_reviews (id, session_id, engine, summary, review_json, markdown, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, sessionId, engine, summary, JSON.stringify(review), markdown, now)
    return {
      id,
      sessionId,
      engine,
      summary,
      ...review,
      markdown,
      createdAt: now,
    }
  }

  /** 获取本场会议最新一份会后复盘报告。 */
  getLatestReview(sessionId) {
    const row = this.db.prepare(`
      SELECT * FROM session_reviews WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1
    `).get(sessionId)
    if (!row) return null
    const parsed = parseJson(row.review_json, {})
    return {
      id: row.id,
      sessionId: row.session_id,
      engine: row.engine,
      summary: row.summary,
      ...parsed,
      markdown: row.markdown,
      createdAt: row.created_at,
    }
  }

  /** 列出当前会话的专业术语表（手动/预设优先，便于前端与 Prompt 优先呈现）。 */
  listGlossaryTerms(sessionId) {
    return this.db.prepare(`
      SELECT * FROM session_glossary
      WHERE session_id = ?
      ORDER BY CASE source WHEN 'manual' THEN 0 WHEN 'preset' THEN 1 ELSE 2 END, term ASC
    `).all(sessionId).map(row => ({
      id: row.id,
      sessionId: row.session_id,
      term: row.term,
      aliases: parseJson(row.aliases_json, []),
      definition: row.definition,
      category: row.category,
      source: row.source,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }))
  }

  /** 新增或合并更新单条会话专业术语（同术语自动合并别名，不丢失既有谐音词）。 */
  upsertGlossaryTerm(sessionId, { term, aliases = [], definition = '', category = 'domain', source = 'manual' }) {
    const cleanTerm = String(term ?? '').trim()
    if (!cleanTerm) throw new Error('术语名称不能为空')
    const now = new Date().toISOString()
    const existing = this.db.prepare(`
      SELECT * FROM session_glossary WHERE session_id = ? AND lower(term) = lower(?)
    `).get(sessionId, cleanTerm)

    if (existing) {
      const oldAliases = parseJson(existing.aliases_json, [])
      const mergedAliases = [...new Set([...oldAliases, ...(aliases ?? [])])]
        .filter(a => a && a.toLowerCase() !== cleanTerm.toLowerCase())
      const nextDef = String(definition || existing.definition || '').trim()
      const nextCat = category || existing.category || 'domain'
      const nextSrc = source === 'manual' ? 'manual' : (existing.source === 'manual' ? 'manual' : source)
      this.db.prepare(`
        UPDATE session_glossary
        SET term = ?, aliases_json = ?, definition = ?, category = ?, source = ?, updated_at = ?
        WHERE id = ?
      `).run(cleanTerm, JSON.stringify(mergedAliases), nextDef, nextCat, nextSrc, now, existing.id)
      return {
        id: existing.id,
        sessionId,
        term: cleanTerm,
        aliases: mergedAliases,
        definition: nextDef,
        category: nextCat,
        source: nextSrc,
        createdAt: existing.created_at,
        updatedAt: now,
      }
    }

    const id = randomUUID()
    const cleanAliases = [...new Set(aliases ?? [])].filter(a => a && a.toLowerCase() !== cleanTerm.toLowerCase())
    this.db.prepare(`
      INSERT INTO session_glossary (id, session_id, term, aliases_json, definition, category, source, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, sessionId, cleanTerm, JSON.stringify(cleanAliases), String(definition ?? '').trim(), category, source, now, now)
    return {
      id,
      sessionId,
      term: cleanTerm,
      aliases: cleanAliases,
      definition: String(definition ?? '').trim(),
      category,
      source,
      createdAt: now,
      updatedAt: now,
    }
  }

  /** 批量写入会话术语条目。 */
  upsertGlossaryTerms(sessionId, entries = []) {
    const saved = []
    for (const item of entries) {
      if (!item?.term) continue
      saved.push(this.upsertGlossaryTerm(sessionId, item))
    }
    return saved
  }

  /** 删除单条会话专业术语。 */
  deleteGlossaryTerm(sessionId, termId) {
    const res = this.db.prepare('DELETE FROM session_glossary WHERE session_id = ? AND id = ?').run(sessionId, termId)
    return (res.changes ?? 0) > 0
  }

  /** 保存或更新会话的演示资料（PPTX / MD / TXT，每场会话保留最新一份活跃演示文稿）。 */
  upsertDeck(sessionId, { title, filename, sourcePath = '', format = 'pptx', activeSlide = 1, slides = [], systems = [] }) {
    const now = new Date().toISOString()
    const existing = this.db.prepare('SELECT * FROM session_decks WHERE session_id = ? ORDER BY updated_at DESC LIMIT 1').get(sessionId)
    const safeActive = Math.max(1, Math.min(Number(activeSlide) || 1, Math.max(1, slides.length)))
    if (existing) {
      this.db.prepare(`
        UPDATE session_decks
        SET title = ?, filename = ?, source_path = ?, format = ?, active_slide = ?, slides_json = ?, systems_json = ?, updated_at = ?
        WHERE id = ?
      `).run(title, filename, sourcePath, format, safeActive, JSON.stringify(slides), JSON.stringify(systems), now, existing.id)
      return this.getDeck(sessionId)
    }
    const id = randomUUID()
    this.db.prepare(`
      INSERT INTO session_decks (
        id, session_id, title, filename, source_path, format, active_slide, slides_json, systems_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, sessionId, title, filename, sourcePath, format, safeActive, JSON.stringify(slides), JSON.stringify(systems), now, now)
    return this.getDeck(sessionId)
  }

  /** 获取会话当前演示资料。 */
  getDeck(sessionId) {
    const row = this.db.prepare('SELECT * FROM session_decks WHERE session_id = ? ORDER BY updated_at DESC LIMIT 1').get(sessionId)
    if (!row) return null
    return {
      id: row.id,
      sessionId: row.session_id,
      title: row.title,
      filename: row.filename,
      sourcePath: row.source_path,
      format: row.format,
      activeSlide: Number(row.active_slide) || 1,
      slides: parseJson(row.slides_json, []),
      systems: parseJson(row.systems_json, []),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  /** 更新演示资料当前激活页码。 */
  setDeckActiveSlide(sessionId, slideNumber) {
    const deck = this.getDeck(sessionId)
    if (!deck) return null
    const safe = Math.max(1, Math.min(Number(slideNumber) || 1, Math.max(1, deck.slides.length)))
    const now = new Date().toISOString()
    this.db.prepare('UPDATE session_decks SET active_slide = ?, updated_at = ? WHERE id = ?').run(safe, now, deck.id)
    return this.getDeck(sessionId)
  }

  /** 新增一条演示文档/屏幕截图现场标注事件。 */
  addAnnotation(sessionId, {
    id = randomUUID(),
    deckId = '',
    slideNumber = 1,
    tag = 'note',
    note = '',
    source = 'manual',
    imagePath = '',
    imageMime = '',
    relatedSystems = [],
    relatedMessageId = '',
    aiSummary = '',
  }) {
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO session_annotations (
        id, session_id, deck_id, slide_number, tag, note, source,
        image_path, image_mime, related_systems_json, related_message_id, ai_summary, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, sessionId, deckId, Math.max(1, Number(slideNumber) || 1), tag, note, source,
      imagePath, imageMime, JSON.stringify(relatedSystems ?? []), relatedMessageId, aiSummary, now,
    )
    return this.toPublicAnnotation(this.getAnnotation(sessionId, id))
  }

  /** 读取单条标注记录（含内部图片路径）。 */
  getAnnotation(sessionId, annotationId) {
    const row = this.db.prepare('SELECT * FROM session_annotations WHERE session_id = ? AND id = ?').get(sessionId, annotationId)
    if (!row) return undefined
    return {
      id: row.id,
      sessionId: row.session_id,
      deckId: row.deck_id,
      slideNumber: Number(row.slide_number) || 1,
      tag: row.tag,
      note: row.note,
      source: row.source,
      imagePath: row.image_path,
      imageMime: row.image_mime,
      relatedSystems: parseJson(row.related_systems_json, []),
      relatedMessageId: row.related_message_id,
      aiSummary: row.ai_summary,
      createdAt: row.created_at,
    }
  }

  /** 将标注记录转为对外安全视图（不泄漏本机绝对路径，提供受控图片 URL）。 */
  toPublicAnnotation(ann) {
    if (!ann) return null
    const { imagePath, ...rest } = ann
    return {
      ...rest,
      hasImage: Boolean(imagePath),
      imageUrl: imagePath ? `/api/sessions/${ann.sessionId}/annotations/${ann.id}/image` : '',
    }
  }

  /** 列出会话全部现场标注。 */
  listAnnotations(sessionId) {
    return this.db.prepare('SELECT * FROM session_annotations WHERE session_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(sessionId)
      .map(row => this.toPublicAnnotation({
        id: row.id,
        sessionId: row.session_id,
        deckId: row.deck_id,
        slideNumber: Number(row.slide_number) || 1,
        tag: row.tag,
        note: row.note,
        source: row.source,
        imagePath: row.image_path,
        imageMime: row.image_mime,
        relatedSystems: parseJson(row.related_systems_json, []),
        relatedMessageId: row.related_message_id,
        aiSummary: row.ai_summary,
        createdAt: row.created_at,
      }))
  }

  /** 删除单条现场标注。 */
  deleteAnnotation(sessionId, annotationId) {
    const res = this.db.prepare('DELETE FROM session_annotations WHERE session_id = ? AND id = ?').run(sessionId, annotationId)
    return (res.changes ?? 0) > 0
  }

  /** 返回前端渲染和 SSE 推送所需的完整会话快照。 */
  getSessionSnapshot(sessionId) {
    const session = this.getSession(sessionId)
    if (!session) return undefined
    const proposals = this.listProposals(sessionId)
    const activeProposal = proposals.find(p => p.status !== 'rejected')
    const messages = this.listMessages(sessionId)
    const ontologyItems = this.listOntologyItems(sessionId)
    const recordings = this.listRecordings(sessionId)
    const deck = this.getDeck(sessionId)
    const annotations = this.listAnnotations(sessionId)
    const deckAudit = buildDeckScopeAudit({
      deck,
      messages,
      ontologyItems,
      changeOps: activeProposal?.changeOps ?? [],
      annotations,
    })
    const approvalEvidence = buildApprovalEvidence({
      changeOps: activeProposal?.changeOps ?? [],
      messages,
      ontologyItems,
      deck,
      annotations,
      recordings,
    })
    return {
      session,
      messages,
      ontologyItems,
      speakers: this.listSpeakers(sessionId),
      recordings,
      glossary: this.listGlossaryTerms(sessionId),
      deck,
      annotations,
      deckAudit,
      approvalEvidence,
      proposals,
      activeProposal,
      latestReview: this.getLatestReview(sessionId),
    }
  }

  #mapProposal(row) {
    return {
      id: row.id,
      sessionId: row.session_id,
      status: row.status,
      summary: row.summary,
      changeOps: parseJson(row.change_ops_json, []),
      proposedContract: parseJson(row.proposed_contract_json, {}),
      validation: parseJson(row.validation_json, {}),
      drift: parseJson(row.drift_json, {}),
      adaptationPlanMd: row.adaptation_plan_md,
      generatedOutputs: parseJson(row.generated_outputs_json, []),
      approvedBy: row.approved_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  /** 关闭数据库连接。 */
  close() {
    this.db.close()
  }
}

/** 构造默认数据库文件路径。 */
export function defaultDbPath(dataDir) {
  return join(dataDir, 'koine-fde.sqlite3')
}
