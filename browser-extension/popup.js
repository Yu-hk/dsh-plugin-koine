const $ = id => document.getElementById(id)

let state = { enabled: false, baseUrl: 'http://127.0.0.1:4173', sessionId: '' }

function setStatus(msg, cls = '') {
  const el = $('status')
  el.textContent = msg
  el.className = `status ${cls}`
}

function renderToggle() {
  $('badge').textContent = state.enabled ? '同步中' : '未开启'
  $('badge').style.color = state.enabled ? '#34d399' : '#94a3b8'
  $('btnToggle').textContent = state.enabled ? '停止同步' : '开始同步字幕'
}

async function refreshSessions() {
  const base = $('baseUrl').value.trim().replace(/\/+$/, '') || 'http://127.0.0.1:4173'
  state.baseUrl = base
  setStatus('正在连接本地 Koine-FDE…')
  try {
    const res = await fetch(`${base}/api/sessions`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    const sessions = data.sessions || []
    const sel = $('sessionId')
    sel.innerHTML = sessions.length
      ? sessions.map(s => `<option value="${s.id}">${s.title || s.id}</option>`).join('')
      : '<option value="">暂无会议，请先在工作台新建</option>'
    if (state.sessionId && sessions.some(s => s.id === state.sessionId)) {
      sel.value = state.sessionId
    } else if (sessions[0]) {
      state.sessionId = sessions[0].id
      sel.value = sessions[0].id
    }
    setStatus(`已连接本地工作台（${sessions.length} 场会议）`, 'ok')
  } catch (err) {
    setStatus(`连接失败：请确认本地 Koine-FDE 已启动（${err.message}）`, 'err')
  }
}

async function save() {
  await chrome.storage.local.set(state)
  renderToggle()
}

$('btnRefresh').addEventListener('click', refreshSessions)
$('sessionId').addEventListener('change', async e => {
  state.sessionId = e.target.value
  await save()
})
$('btnToggle').addEventListener('click', async () => {
  state.baseUrl = $('baseUrl').value.trim().replace(/\/+$/, '') || 'http://127.0.0.1:4173'
  state.sessionId = $('sessionId').value
  if (!state.enabled && !state.sessionId) {
    setStatus('请先刷新并选择一场本地会议', 'err')
    return
  }
  state.enabled = !state.enabled
  await save()
  setStatus(state.enabled ? '已开始实时同步本页会议字幕至本地 Koine-FDE' : '已暂停同步', state.enabled ? 'ok' : '')
})

chrome.storage.local.get(['enabled', 'baseUrl', 'sessionId'], async saved => {
  state = { ...state, ...(saved || {}) }
  $('baseUrl').value = state.baseUrl
  renderToggle()
  await refreshSessions()
})
