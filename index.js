/**
 * dsh-skill-panel — Skill 管理（宿主半侧）
 *
 * 它做这些事：
 *   1. 全局启用 / 停用已安装的 skill（设置页的开关）。
 *   2. 把若干 skill 组合成「模式」，并在会话里按模式切换生效范围。
 *   3. 「常驻」skill：始终可用，不受全局停用与模式过滤影响，但仍由用户显式开关（不是自动加载全文）。
 *   4. 给模型 skill_manager 工具：用户说「用 XX 模式 / 单独用 XX / 本会话别用 XX」时由助手来调。
 *   5. 对话右上角指示器 + 设置页的 HTTP API；外加从链接或本机目录安装 skill。
 *
 * 生效原理（不碰预设、不改用户 patch）：
 *   每个 agent 的作用域里注册一个同名遮蔽 provider（name = skill-panel）。
 *   对「本会话不该可见」的 skill，它返回一个 invocation 全 false 的同名候选；
 *   skill 注册表「最近层同名覆盖」→ @deepseek-ai/dsh-tool-skill 的快照里该 skill
 *   不再是模型可调用，目录和 `skill` 工具都会把它滤掉，用户 /name 也不会注入。
 *   放开时该 provider 不再返回它 → 自动落回原本的 filesystem / bundled 候选。
 *   状态变化后 control.invalidate() 清缓存 → 内置目录在下一次 pre-step 自动发替换目录。
 *
 * 数据只在本机：$DSH_HOME/skill-panel/state.json（默认 ~/.dsh/skill-panel/state.json）
 * 安装的 skill 落在 $DSH_HOME/skills/<name>/SKILL.md（即 user-dsh 根）。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'

export const name = 'skill-panel'
export const inject = ['tools', 'skills']

const NS = 'skill-panel'
const VERSION = '0.3.0'
const SHADOW_PROVIDER = 'skill-panel'
const ROUTE_BASE = '/dsh-skill-panel'
const GUIDE_SECTION = 'skill-panel:guide'
const GUIDE_ORDER = 420

const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const DATA_DIR = path.join(DSH_HOME, 'skill-panel')
const STATE_FILE = path.join(DATA_DIR, 'state.json')
const TRASH_DIR = path.join(DATA_DIR, 'trash')
const SKILLS_DIR = path.join(DSH_HOME, 'skills')

const MAX_BODY_BYTES = 64 * 1024
const MAX_SKILL_BYTES = 2 * 1024 * 1024
const MAX_SKILL_NAME = 80
const MAX_MODES = 100
const MAX_SESSIONS_KEPT = 400
const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const GESTURE_RE = /(^|\s)\/([a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/g

/** 诊断：只在出错时往数据目录的 error.log 追加一行（不记录任何聊天/凭据）。 */
function noteError(ctx, message) {
  try { ctx?.logger?.warn?.('skill-panel: ' + message) } catch { /* ignore */ }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true })
    const file = path.join(DATA_DIR, 'error.log')
    try { if (fs.statSync(file).size > 128 * 1024) fs.writeFileSync(file, '', 'utf8') } catch { /* ignore */ }
    fs.appendFileSync(file, '[' + new Date().toISOString() + '] ' + message + '\n', 'utf8')
  } catch { /* ignore */ }
}

/* ─────────────────────────── 状态 ─────────────────────────── */

class PanelError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

function uniqueStrings(value) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const s = item.trim()
    if (!s || out.includes(s)) continue
    out.push(s)
  }
  return out
}

function emptySession() {
  return { modeId: null, active: null, extras: [], blocked: [], invoked: [], updatedAt: 0 }
}

function normalizeSession(raw) {
  const s = emptySession()
  if (!raw || typeof raw !== 'object') return s
  if (typeof raw.modeId === 'string' && raw.modeId) s.modeId = raw.modeId
  if (Array.isArray(raw.active)) s.active = uniqueStrings(raw.active).filter(n => SKILL_NAME_RE.test(n)).slice(0, 200)
  if (Array.isArray(raw.extras)) s.extras = uniqueStrings(raw.extras).filter(n => SKILL_NAME_RE.test(n)).slice(0, 100)
  if (Array.isArray(raw.blocked)) s.blocked = uniqueStrings(raw.blocked).filter(n => SKILL_NAME_RE.test(n)).slice(0, 300)
  if (Array.isArray(raw.invoked)) s.invoked = uniqueStrings(raw.invoked).filter(n => SKILL_NAME_RE.test(n)).slice(0, 10)
  if (typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)) s.updatedAt = raw.updatedAt
  return s
}

function normalizeState(raw) {
  const out = { version: 2, showHeaderStatus: true, resident: [], disabled: [], modes: [], sessions: {} }
  if (!raw || typeof raw !== 'object') return out
  // 缺省显示（老状态文件升级上来也默认开）；只有显式 false 才隐藏右上角状态。
  out.showHeaderStatus = raw.showHeaderStatus !== false
  // 常驻名单：老状态文件没有这个字段 → 空（全部按原逻辑受控）。
  out.resident = uniqueStrings(raw.resident).filter(n => SKILL_NAME_RE.test(n))
  // 常驻永远启用：即使旧状态里同一个名字也在 disabled，升级时以常驻为准。
  out.disabled = uniqueStrings(raw.disabled).filter(n => SKILL_NAME_RE.test(n) && !out.resident.includes(n))
  if (Array.isArray(raw.modes)) {
    for (const m of raw.modes) {
      if (!m || typeof m !== 'object') continue
      const modeName = typeof m.name === 'string' ? m.name.trim() : ''
      if (!modeName) continue
      const id = typeof m.id === 'string' && m.id ? m.id : newModeId()
      if (out.modes.some(x => x.id === id) || out.modes.length >= MAX_MODES) continue
      out.modes.push({
        id,
        name: modeName.slice(0, 40),
        description: typeof m.description === 'string' ? m.description.slice(0, 300) : '',
        skills: uniqueStrings(m.skills).filter(n => SKILL_NAME_RE.test(n)).slice(0, 60),
      })
    }
  }
  if (raw.sessions && typeof raw.sessions === 'object' && !Array.isArray(raw.sessions)) {
    for (const [id, s] of Object.entries(raw.sessions)) {
      if (typeof id !== 'string' || !id) continue
      out.sessions[id] = normalizeSession(s)
    }
  }
  // 常驻也不受会话级停用影响：清掉旧记录里与常驻冲突的 blocked 项。
  for (const s of Object.values(out.sessions)) s.blocked = s.blocked.filter(n => !out.resident.includes(n))
  return out
}

function newModeId() {
  return 'm-' + randomBytes(4).toString('hex')
}

function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
    return normalizeState(raw)
  } catch {
    return normalizeState(null)
  }
}

let state = loadState()

function saveState() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true })
    const ids = Object.keys(state.sessions)
    if (ids.length > MAX_SESSIONS_KEPT) {
      ids.sort((a, b) => (state.sessions[a].updatedAt || 0) - (state.sessions[b].updatedAt || 0))
      for (const id of ids.slice(0, ids.length - MAX_SESSIONS_KEPT)) delete state.sessions[id]
    }
    const tmp = STATE_FILE + '.tmp-' + process.pid + '-' + Date.now()
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, STATE_FILE)
  } catch (e) {
    try { ctxRef?.logger?.warn?.('skill-panel: save state failed: ' + String(e)) } catch { /* ignore */ }
  }
}

/** 只读视图：不存在时给一份临时默认值，不写盘。 */
function sessionOf(id) {
  const s = id && state.sessions[id]
  return s || emptySession()
}

/** 写视图：确保会话记录存在（保存到 state.sessions）。 */
function ensureSession(id) {
  let s = state.sessions[id]
  if (!s) {
    s = emptySession()
    state.sessions[id] = s
  }
  return s
}

function touchSession(s) {
  s.updatedAt = Date.now()
}

function isAllowed(skillsDisabled, session, skillName, residentNames = []) {
  // 常驻是最高优先级的「始终可用」：无视全局停用、会话停用和当前模式的 active 过滤。
  if (residentNames.includes(skillName)) return true
  if (skillsDisabled.includes(skillName)) return false
  if (session.blocked.includes(skillName)) return false
  if (session.active !== null && !session.active.includes(skillName)) return false
  return true
}

function isResidentSkill(skillName) {
  return state.resident.includes(skillName)
}

/**
 * 当前会话实际能看到的 skill 名单（只用于「过滤生效」的模式/单独使用展示）。
 * 默认状态 active === null 时返回 []（默认不列全部候选，右上角只显示最近实际调用过的）。
 * 常驻 skill 永远追加在名单里，即使它不在模式勾选或会话 active 里。
 */
function effectiveActiveSkills(s, knownSet) {
  if (!s || s.active === null) return []
  const has = (n) => !!(knownSet && typeof knownSet.has === 'function' && knownSet.has(n))
  const out = []
  for (const n of [...s.active, ...state.resident]) {
    if (out.includes(n) || !has(n)) continue
    if (!isResidentSkill(n) && (state.disabled.includes(n) || s.blocked.includes(n))) continue
    out.push(n)
  }
  return out
}

function findMode(ref) {
  const r = String(ref == null ? '' : ref).trim()
  if (!r) return null
  return state.modes.find(m => m.id === r)
    || state.modes.find(m => m.name === r)
    || state.modes.find(m => m.name.toLowerCase() === r.toLowerCase())
    || null
}

/* ─────────────────────────── 运行时 ─────────────────────────── */

let ctxRef = null
/** agentId → { agent, known: Map<name, summary>, hiddenNow: Set, control, dispose, disposeSection, disposed, refreshing, needsRefresh } */
const attached = new Map()
/** 最近一次从任何 agent 看到的原始 skill 摘要（不含遮蔽项）。 */
const globalKnown = new Map()
/** 刚被删掉的用户 skill：watcher 还没发失效通知前，别让旧快照把它塞回 known。 */
const recentlyDeleted = new Map()
let refreshTimer = null

function isRecentlyDeleted(skillName) {
  const until = recentlyDeleted.get(skillName)
  if (!until) return false
  if (Date.now() > until) { recentlyDeleted.delete(skillName); return false }
  return true
}

function summaryToPlain(s) {
  const out = {
    name: s.name,
    description: typeof s.description === 'string' ? s.description : '',
    source: typeof s.source === 'string' ? s.source : 'custom',
    provider: typeof s.provider === 'string' ? s.provider : '',
    invocation: {
      modelInvocable: !!(s.invocation && s.invocation.modelInvocable),
      userInvocable: !!(s.invocation && s.invocation.userInvocable),
    },
  }
  if (typeof s.whenToUse === 'string') out.whenToUse = s.whenToUse
  if (typeof s.path === 'string') out.path = s.path
  if (s.resourceBase && typeof s.resourceBase === 'object') out.resourceBase = s.resourceBase
  return out
}

async function lookupFor(agent) {
  const lookup = { scope: agent }
  try {
    const wd = typeof ctxRef.get === 'function' ? ctxRef.get('workingDirectory') : undefined
    if (wd) {
      const host = typeof wd.host === 'function' ? wd.host(agent.session) : undefined
      if (host && host.cwd) {
        lookup.cwd = host.cwd
        if (host.id !== undefined) lookup.host = host.id
      } else if (typeof wd.ensure === 'function') {
        const cwd = await wd.ensure(agent)
        if (typeof cwd === 'string' && cwd) lookup.cwd = cwd
      }
    }
  } catch { /* 没有工作目录服务也不影响按 scope 过滤 */ }
  return lookup
}

function computeHidden(rec) {
  const s = sessionOf(rec.agent.id)
  const hidden = []
  for (const name of rec.known.keys()) {
    if (!isAllowed(state.disabled, s, name, state.resident)) hidden.push(name)
  }
  return hidden
}

function shadowCandidate(rec, name) {
  const orig = rec.known.get(name)
  if (!orig) return null
  const c = {
    name,
    description: orig.description || '（已停用）',
    invocation: { modelInvocable: false, userInvocable: false },
    source: typeof orig.source === 'string' ? orig.source : 'custom',
    provider: SHADOW_PROVIDER,
    rank: 0,
    locator: { name },
  }
  if (typeof orig.whenToUse === 'string') c.whenToUse = orig.whenToUse
  if (typeof orig.path === 'string') c.path = orig.path
  if (orig.resourceBase && typeof orig.resourceBase === 'object') c.resourceBase = orig.resourceBase
  return c
}

function makeProvider(rec) {
  return {
    name: SHADOW_PROVIDER,
    async list() {
      try {
        const hidden = computeHidden(rec)
        rec.hiddenNow = new Set(hidden)
        const out = []
        for (const n of hidden) {
          const c = shadowCandidate(rec, n)
          if (c) out.push(c)
        }
        return out
      } catch {
        return []
      }
    },
    async get(candidate) {
      try {
        const orig = rec.known.get(candidate.name)
        const def = {
          name: candidate.name,
          description: (orig && orig.description) || '（已停用）',
          invocation: { modelInvocable: false, userInvocable: false },
          source: (orig && typeof orig.source === 'string' && orig.source) || 'custom',
          provider: SHADOW_PROVIDER,
          content: '',
        }
        if (orig && typeof orig.whenToUse === 'string') def.whenToUse = orig.whenToUse
        if (orig && typeof orig.path === 'string') def.path = orig.path
        return def
      } catch {
        return undefined
      }
    },
  }
}

/**
 * 重新读一次该 agent 视角下的原始目录，刷新 known；若「该遮蔽的集合」变了就 invalidate。
 * 注意：provider.list() 内部绝不调用 snapshot，避免递归。
 */
async function refreshCatalog(agentId) {
  const rec = attached.get(agentId)
  if (!rec || rec.disposed) return
  if (rec.refreshing) { rec.needsRefresh = true; return }
  rec.refreshing = true
  try {
    const lookup = await lookupFor(rec.agent)
    const snap = await ctxRef.skills.snapshot(lookup)
    const seenBase = new Set()
    for (const summary of snap.skills || []) {
      if (!summary || typeof summary.name !== 'string') continue
      if (summary.provider === SHADOW_PROVIDER) continue
      const plain = summaryToPlain(summary)
      if (isRecentlyDeleted(plain.name)) continue
      seenBase.add(plain.name)
      rec.known.set(plain.name, plain)
      globalKnown.set(plain.name, plain)
    }
    for (const name of [...rec.known.keys()]) {
      if (seenBase.has(name)) continue
      // 不在原始层里的名字：如果此刻正被遮蔽（provider.list 刚设过 hiddenNow）就留着，
      // 否则说明它真的被卸载 / 移除了。
      const orig = rec.known.get(name)
      let goneFromDisk = false
      try { if (orig && typeof orig.path === 'string' && orig.path && !fs.existsSync(orig.path)) goneFromDisk = true } catch { /* ignore */ }
      if (goneFromDisk || isRecentlyDeleted(name) || !rec.hiddenNow.has(name)) {
        rec.known.delete(name)
        globalKnown.delete(name)
      }
    }
    const hidden = computeHidden(rec)
    const before = rec.hiddenNow
    const changed = hidden.length !== before.size || hidden.some(n => !before.has(n))
    if (changed && rec.control) {
      try { rec.control.invalidate() } catch { /* ignore */ }
    }
  } catch (e) {
    noteError(ctxRef, 'refresh catalog failed: ' + String((e && e.stack) || e))
  } finally {
    rec.refreshing = false
    if (rec.needsRefresh && !rec.disposed) {
      rec.needsRefresh = false
      const again = () => { void refreshCatalog(agentId) }
      if (typeof queueMicrotask === 'function') queueMicrotask(again)
      else setTimeout(again, 0)
    }
  }
}

async function refreshAllCatalogs() {
  await Promise.all([...attached.keys()].map(id => refreshCatalog(id)))
}

function scheduleRefreshAll() {
  if (refreshTimer) return
  refreshTimer = setTimeout(() => {
    refreshTimer = null
    void refreshAllCatalogs()
  }, 200)
  try { if (refreshTimer && typeof refreshTimer.unref === 'function') refreshTimer.unref() } catch { /* ignore */ }
}

function invalidateAll() {
  for (const rec of attached.values()) {
    try { rec.control?.invalidate?.() } catch { /* ignore */ }
  }
}

function invalidateOne(agentId) {
  try { attached.get(agentId)?.control?.invalidate?.() } catch { /* ignore */ }
}

function attach(agent) {
  try {
    if (!agent || typeof agent.id !== 'string' || !agent.id || attached.has(agent.id)) return
    if (!agent.ctx || typeof agent.ctx !== 'object') return
    const rec = {
      agent,
      known: new Map(),
      hiddenNow: new Set(),
      control: null,
      dispose: null,
      disposeSection: null,
      fiberSkills: null,
      fiberPrompt: null,
      disposed: false,
      refreshing: false,
      needsRefresh: false,
    }
    attached.set(agent.id, rec)

    // agent.ctx 自身没有声明 skills / systemPrompt 的 inject，直接取属性会抛
    // cannot get property "skills" without inject。用 agent.ctx.inject([...], cb)
    // 开一个带依赖的子 fiber：它继承 agent.ctx 的 scope 标签，注册落在最近的
    // agent 层里 —— 正是遮蔽需要的层。分两个 fiber，互不拖累。
    //
    // 1) agent 作用域的遮蔽 provider（最近层同名覆盖）
    const provider = makeProvider(rec)
    try {
      rec.fiberSkills = agent.ctx.inject(['skills'], (scopedCtx) => {
        if (rec.disposed) return
        try {
          rec.dispose = scopedCtx.skills.registerProvider((control) => {
            rec.control = control
            return provider
          })
        } catch (e) {
          noteError(ctxRef, 'register provider failed: ' + String((e && e.stack) || e))
        }
      })
      try {
        if (rec.fiberSkills && typeof rec.fiberSkills.then === 'function') {
          rec.fiberSkills.then(() => {}, (e) => noteError(ctxRef, 'skills inject fiber rejected: ' + String((e && e.stack) || e)))
        }
      } catch { /* ignore */ }
    } catch (e) {
      noteError(ctxRef, 'skills inject failed: ' + String((e && e.stack) || e))
    }

    // 2) 给该 agent 的系统提示加一段动态说明（模式列表 + 当前状态）
    try {
      rec.fiberPrompt = agent.ctx.inject(['systemPrompt'], (scopedCtx) => {
        if (rec.disposed) return
        try {
          const sp = scopedCtx.systemPrompt
          if (sp && typeof sp.section === 'function') {
            rec.disposeSection = sp.section({
              name: GUIDE_SECTION,
              order: GUIDE_ORDER,
              interpolate: false,
              text: () => buildGuide(agent.id),
            })
          }
        } catch (e) {
          noteError(ctxRef, 'prompt section failed: ' + String((e && e.stack) || e))
        }
      })
      try {
        if (rec.fiberPrompt && typeof rec.fiberPrompt.then === 'function') {
          rec.fiberPrompt.then(() => {}, (e) => noteError(ctxRef, 'systemPrompt inject fiber rejected: ' + String((e && e.stack) || e)))
        }
      } catch { /* ignore */ }
    } catch (e) {
      noteError(ctxRef, 'systemPrompt inject failed: ' + String((e && e.stack) || e))
    }

    // 3) 首次抓取原始目录（异步，不阻塞创建）
    void refreshCatalog(agent.id)
  } catch (e) {
    noteError(ctxRef, 'attach failed: ' + String((e && e.stack) || e))
  }
}

function detach(agentId) {
  const rec = attached.get(agentId)
  if (!rec) return
  attached.delete(agentId)
  rec.disposed = true
  try { if (typeof rec.dispose === 'function') rec.dispose() } catch { /* ignore */ }
  try { if (typeof rec.disposeSection === 'function') rec.disposeSection() } catch { /* ignore */ }
  try { if (rec.fiberSkills && typeof rec.fiberSkills.dispose === 'function') rec.fiberSkills.dispose() } catch { /* ignore */ }
  try { if (rec.fiberPrompt && typeof rec.fiberPrompt.dispose === 'function') rec.fiberPrompt.dispose() } catch { /* ignore */ }
}

function recordInvocation(agentId, skillName) {
  try {
    if (typeof agentId !== 'string' || !agentId) return
    if (typeof skillName !== 'string' || !SKILL_NAME_RE.test(skillName)) return
    const s = ensureSession(agentId)
    if (s.invoked[0] === skillName) { touchSession(s); return }
    s.invoked = [skillName, ...s.invoked.filter(n => n !== skillName)].slice(0, 10)
    touchSession(s)
    saveState()
  } catch { /* ignore */ }
}

/* ─────────────────────────── 展示 / 状态视图 ─────────────────────────── */

function installedMapFromRuntime() {
  const map = new Map()
  for (const rec of attached.values()) {
    for (const [n, s] of rec.known) if (!map.has(n)) map.set(n, s)
  }
  // globalKnown 只是没有活 agent 时的兜底；有 agent 时以它们的 known 为准，避免卸载残留。
  if (attached.size === 0) for (const [n, s] of globalKnown) if (!map.has(n)) map.set(n, s)
  for (const d of scanDiskSkills()) if (!map.has(d.name)) map.set(d.name, d)
  return map
}

function sessionView(sessionId, knownOverride) {
  const known = knownOverride || new Set(installedMapFromRuntime().keys())
  const s = sessionOf(sessionId)
  const mode = s.modeId ? state.modes.find(m => m.id === s.modeId) || null : null
  // 常驻 skill 无视全局停用和会话级停用；普通 skill 仍按原来的规则过滤。
  const ok = (n) => known.has(n) && (isResidentSkill(n) || (!state.disabled.includes(n) && !s.blocked.includes(n)))
  const activeSkills = effectiveActiveSkills(s, known)
  const invoked = s.invoked.filter(ok).slice(0, 6)
  const shown = s.active !== null ? activeSkills : invoked.slice(0, 4)
  let label = ''
  let kind = 'none'
  if (s.active !== null) { label = mode ? mode.name : '单独使用'; kind = mode ? 'mode' : 'single' }
  else if (shown.length) { label = '最近使用'; kind = 'recent' }
  return {
    session: {
      sessionId,
      modeId: s.modeId,
      modeName: mode ? mode.name : null,
      active: s.active === null ? null : [...s.active],
      extras: [...s.extras],
      blocked: [...s.blocked],
      invoked: [...s.invoked],
    },
    display: {
      label,
      kind,
      skills: shown,
      none: shown.length === 0,
      filtered: s.active !== null,
      modeName: mode ? mode.name : null,
      invoked,
    },
  }
}

async function buildSnapshot(sessionId) {
  try { await refreshAllCatalogs() } catch { /* ignore */ }
  const installed = installedMapFromRuntime()
  const deletableNames = new Set(scanUserSkillEntries().map(e => e.name))
  const skills = [...installed.values()]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map(s => ({
      name: s.name,
      description: s.description || '',
      whenToUse: s.whenToUse || '',
      source: s.source || 'custom',
      provider: s.provider || '',
      enabled: !state.disabled.includes(s.name),
      resident: isResidentSkill(s.name),
      modelInvocable: !!(s.invocation && s.invocation.modelInvocable),
      userInvocable: !!(s.invocation && s.invocation.userInvocable),
      deletable: deletableNames.has(s.name),
    }))
  const known = new Set(skills.map(s => s.name))
  const view = sessionId ? sessionView(sessionId, known) : null
  return {
    ok: true,
    plugin: { name: NS, version: VERSION },
    dataDir: DATA_DIR,
    skillsDir: SKILLS_DIR,
    trashDir: TRASH_DIR,
    ui: { showHeaderStatus: state.showHeaderStatus !== false },
    skills,
    resident: state.resident.filter(n => installed.has(n)),
    modes: state.modes.map(m => ({ id: m.id, name: m.name, description: m.description || '', skills: [...m.skills] })),
    disabled: [...state.disabled],
    session: view ? view.session : null,
    display: view ? view.display : null,
  }
}

/* ─────────────────────────── 给模型的说明段 ─────────────────────────── */

function describeSessionForGuide(sessionId) {
  const s = sessionOf(sessionId)
  const inst = installedMapFromRuntime()
  const ok = (n) => inst.has(n) && (isResidentSkill(n) || (!state.disabled.includes(n) && !s.blocked.includes(n)))
  const activeSkills = effectiveActiveSkills(s, inst)
  const activeMode = s.modeId ? state.modes.find(m => m.id === s.modeId) : null
  const pinned = state.resident.filter(n => inst.has(n))
  const bits = []
  if (s.active !== null) {
    if (activeMode) bits.push('模式「' + activeMode.name + '」生效中，只允许这些 skill：' + (activeSkills.length ? activeSkills.join('、') : '（空：模式里的 skill 都没装或被停用）'))
    else bits.push('单独启用中，只允许这些 skill：' + (activeSkills.length ? activeSkills.join('、') : '（空）'))
  } else {
    bits.push('默认：所有全局启用的 skill 与常驻 skill 都可用（当前 ' + [...inst.keys()].filter(n => isResidentSkill(n) || !state.disabled.includes(n)).length + ' 个）')
  }
  if (pinned.length) bits.push('常驻可用（不受停用和模式过滤影响）：' + pinned.join('、'))
  if (s.blocked.length) bits.push('本会话额外停用：' + s.blocked.join('、'))
  if (s.invoked.length) bits.push('本会话最近加载过：' + s.invoked.slice(0, 5).join('、'))
  return bits.join('；')
}

function buildGuide(sessionId) {
  try {
    const lines = []
    lines.push('## Skill 面板（skill_manager 工具）')
    lines.push('本机装有 Skill 管理插件：它把若干 skill 组合成「模式」，可以按会话切换生效的 skill 集合。用户用自然语言提到用哪个模式、单独用哪个 skill、或在本会话停用/恢复某个 skill 时，主动调用 `skill_manager` 工具去改（不要只口头答应），改完下一轮 skill 目录会自动更新。')
    if (state.modes.length) {
      lines.push('可用模式（格式：名称 — 说明：包含的 skill）：')
      for (const m of state.modes) {
        lines.push('- ' + m.name + (m.description ? ' — ' + m.description : '') + '：' + (m.skills.length ? m.skills.join('、') : '（空）'))
      }
    } else {
      lines.push('目前还没有自定义模式（用户可以在 设置 → Skill 管理 里创建）。')
    }
    if (state.resident.length) {
      lines.push('常驻 skill（任何模式下都可用，不受停用影响；仍然只在需要时按需调用，不会自动加载全文）：' + state.resident.join('、'))
    }
    lines.push('本会话当前状态：' + describeSessionForGuide(sessionId))
    lines.push('调用方式：`skill_manager({action:"use_mode", name:"模式名"})` 切到某模式；`{action:"use_skill", name:"skill名"}` 单独用/加挂某个 skill；`{action:"disable_skill", name:"skill名"}` 本会话停用；`{action:"enable_skill", name:"skill名"}` 恢复/加挂；`{action:"clear"}` 退出模式、恢复默认全部可用；`{action:"status"}` 查看全部。')
    return lines.join('\n')
  } catch {
    return ''
  }
}

/* ─────────────────────────── 工具 skill_manager ─────────────────────────── */

function textBlock(text) {
  return [{ type: 'text', text: String(text == null ? '' : text) }]
}

function formatStatus(agentId) {
  const inst = installedMapFromRuntime()
  const names = [...inst.keys()].sort()
  const enabled = names.filter(n => !state.disabled.includes(n))
  const pinned = state.resident.filter(n => inst.has(n))
  const lines = []
  lines.push('【Skill 面板状态】')
  lines.push('已安装 ' + names.length + ' 个：启用 ' + enabled.length + '（其中常驻 ' + pinned.length + '），停用 ' + (names.length - enabled.length) + (names.length ? '（停用：' + names.filter(n => state.disabled.includes(n)).join('、') + '）' : ''))
  lines.push('已启用：' + (enabled.length ? enabled.join('、') : '（无）'))
  lines.push('常驻 skill（任何模式下都可用，不受停用影响）：' + (pinned.length ? pinned.join('、') : '（暂无）'))
  if (state.modes.length) {
    lines.push('模式：')
    for (const m of state.modes) lines.push('- ' + m.name + '：' + (m.skills.length ? m.skills.join('、') : '（空）') + (m.description ? ' — ' + m.description : ''))
  } else {
    lines.push('模式：（还没有自定义模式，可在 设置 → Skill 管理 创建）')
  }
  if (agentId) {
    const s = sessionOf(agentId)
    const mode = s.modeId ? state.modes.find(m => m.id === s.modeId) : null
    let cur
    if (s.active !== null) {
      const act = effectiveActiveSkills(s, inst)
      cur = (mode ? '模式「' + mode.name + '」' : '单独启用') + '：' + (act.length ? act.join('、') : '（空）')
    } else {
      cur = '默认（所有全局启用的 skill 与常驻 skill 都可用）'
    }
    lines.push('本会话：' + cur + (s.blocked.length ? '；另外停用：' + s.blocked.join('、') : ''))
    lines.push('本会话最近加载的 skill：' + (s.invoked.length ? s.invoked.join('、') : '（暂无）'))
  }
  return lines.join('\n')
}

function runTool(args, exec) {
  const a = args && typeof args === 'object' ? args : {}
  const action = typeof a.action === 'string' && a.action.trim() ? a.action.trim() : 'status'
  const nameArg = typeof a.name === 'string' ? a.name.trim() : ''
  const agentId = exec && exec.agent && typeof exec.agent.id === 'string' ? exec.agent.id : null
  const inst = installedMapFromRuntime()
  const knownEnabled = (n) => inst.has(n) && (isResidentSkill(n) || !state.disabled.includes(n))

  if (action === 'status') return formatStatus(agentId)

  if (!agentId) return 'Error: 当前没有会话上下文，无法修改会话级 skill 选择。'

  if (action === 'use_mode') {
    if (!nameArg) return 'Error: use_mode 需要 name（模式名）。现有模式：' + (state.modes.map(m => m.name).join('、') || '（还没有模式）')
    const mode = findMode(nameArg)
    if (!mode) return 'Error: 没有叫「' + nameArg + '」的模式。现有模式：' + (state.modes.map(m => m.name).join('、') || '（还没有模式）')
    const s = ensureSession(agentId)
    s.modeId = mode.id
    s.active = [...mode.skills]
    s.extras = []
    s.blocked = []
    s.invoked = []
    touchSession(s)
    saveState()
    invalidateOne(agentId)
    const eff = mode.skills.filter(knownEnabled)
    const pinned = state.resident.filter(n => inst.has(n))
    const visible = []
    for (const n of [...eff, ...pinned]) if (!visible.includes(n)) visible.push(n)
    const missing = mode.skills.filter(n => !knownEnabled(n))
    return '已切换到模式「' + mode.name + '」。生效的 skill：' + (visible.length ? visible.join('、') : '（空：该模式里的 skill 尚未安装或已被全局停用）')
      + (missing.length ? '。注意：' + missing.join('、') + ' 未安装或在设置里被停用，不会生效。' : '')
      + (pinned.length ? '\n常驻 skill 始终可用：' + pinned.join('、') : '')
      + '\n下一轮起，skill 目录只列出这些 skill；要恢复默认请调用 skill_manager({action:"clear"})。'
      + '\n\n' + formatStatus(agentId)
  }

  if (action === 'use_skill') {
    if (!nameArg) return 'Error: use_skill 需要 name（skill 名）。'
    if (!inst.has(nameArg)) return 'Error: 没有安装名为「' + nameArg + '」的 skill。已启用：' + ([...inst.keys()].filter(knownEnabled).join('、') || '（无）')
    if (isResidentSkill(nameArg)) return '「' + nameArg + '」是常驻 skill，任何模式下都始终可用，不需要单独启用或加挂。\n\n' + formatStatus(agentId)
    if (state.disabled.includes(nameArg)) return 'Error: 「' + nameArg + '」在设置里被全局停用了，请先在 设置 → Skill 管理 里启用它。'
    const s = ensureSession(agentId)
    let msg
    if (s.active === null) {
      s.modeId = null
      s.active = [nameArg]
      s.extras = []
      s.invoked = []
      msg = '已单独启用「' + nameArg + '」：本会话现在只允许使用这个 skill（skill 目录只列它）。要恢复默认全部可用，调用 skill_manager({action:"clear"})。'
    } else if (s.active.includes(nameArg)) {
      msg = '「' + nameArg + '」已经在当前生效集合里。'
    } else {
      s.active = [...s.active, nameArg]
      if (!s.extras.includes(nameArg)) s.extras = [...s.extras, nameArg]
      msg = '已把「' + nameArg + '」加挂到当前' + (s.modeId ? '模式' : '组合') + '里。'
    }
    s.blocked = s.blocked.filter(n => n !== nameArg)
    touchSession(s)
    saveState()
    invalidateOne(agentId)
    return msg + '\n\n' + formatStatus(agentId)
  }

  if (action === 'enable_skill') {
    if (!nameArg) return 'Error: enable_skill 需要 name（skill 名）。'
    if (!inst.has(nameArg)) return 'Error: 没有安装名为「' + nameArg + '」的 skill。'
    if (isResidentSkill(nameArg)) return '「' + nameArg + '」是常驻 skill，已经在所有模式下可用，无需恢复或加挂。\n\n' + formatStatus(agentId)
    if (state.disabled.includes(nameArg)) return 'Error: 「' + nameArg + '」在设置里被全局停用了，请先在 设置 → Skill 管理 里启用它。'
    const s = ensureSession(agentId)
    let msg
    if (s.blocked.includes(nameArg)) {
      s.blocked = s.blocked.filter(n => n !== nameArg)
      msg = '已在本会话恢复「' + nameArg + '」。'
      if (s.active !== null && !s.active.includes(nameArg)) {
        s.active = [...s.active, nameArg]
        if (!s.extras.includes(nameArg)) s.extras = [...s.extras, nameArg]
        msg = '已在本会话恢复「' + nameArg + '」并加挂到当前' + (s.modeId ? '模式' : '组合') + '里。'
      }
    } else if (s.active !== null && !s.active.includes(nameArg)) {
      s.active = [...s.active, nameArg]
      if (!s.extras.includes(nameArg)) s.extras = [...s.extras, nameArg]
      msg = '已把「' + nameArg + '」加挂到当前' + (s.modeId ? '模式' : '组合') + '里。'
    } else {
      msg = '「' + nameArg + '」在本会话已经是启用状态。'
    }
    touchSession(s)
    saveState()
    invalidateOne(agentId)
    return msg + '\n\n' + formatStatus(agentId)
  }

  if (action === 'disable_skill') {
    if (!nameArg) return 'Error: disable_skill 需要 name（skill 名）。'
    if (!inst.has(nameArg)) return 'Error: 没有安装名为「' + nameArg + '」的 skill。'
    if (isResidentSkill(nameArg)) return 'Error: 「' + nameArg + '」是常驻 skill，不受本会话停用影响；请让用户在 设置 → Skill 管理 里取消常驻。'
    const s = ensureSession(agentId)
    let msg
    if (s.active === null && s.blocked.includes(nameArg)) {
      msg = '「' + nameArg + '」在本会话本来就已停用。'
    } else {
      if (s.active !== null) {
        s.active = s.active.filter(n => n !== nameArg)
        s.extras = s.extras.filter(n => n !== nameArg)
      }
      if (!s.blocked.includes(nameArg)) s.blocked = [...s.blocked, nameArg]
      msg = '已在本会话停用「' + nameArg + '」，它不会再出现在 skill 目录里，模型和 /name 都调不到。'
    }
    touchSession(s)
    saveState()
    invalidateOne(agentId)
    return msg + '\n\n' + formatStatus(agentId)
  }

  if (action === 'clear') {
    const s = ensureSession(agentId)
    s.modeId = null
    s.active = null
    s.extras = []
    s.blocked = []
    s.invoked = []
    touchSession(s)
    saveState()
    invalidateOne(agentId)
    return '已退出模式并清空本会话的 skill 选择，恢复默认：所有全局启用的 skill 与常驻 skill 都可用。\n\n' + formatStatus(agentId)
  }

  return 'Error: 不认识的 action「' + action + '」。可用：status / use_mode / use_skill / enable_skill / disable_skill / clear。'
}

const skillManagerTool = {
  name: 'skill_manager',
  description:
    '管理当前会话的 skill 生效方式（配合本机 Skill 管理插件）。'
    + 'action: status=查看已安装 skill / 模式 / 本会话现状；'
    + 'use_mode=切换到某个模式（name=模式名）；'
    + 'use_skill=单独启用某个 skill，或把它额外加挂到当前模式（name=skill 名）；'
    + 'enable_skill=恢复本会话停用的 skill 或加挂（name）；'
    + 'disable_skill=本会话停用某个 skill，模型目录和 /name 都不再提供它（name）；'
    + 'clear=退出模式、清空本会话所有 skill 级选择，恢复默认全部可用。'
    + '标了「常驻」的 skill 在任何模式下都始终可用，不能被本工具停用；常驻开关由用户在设置里管理。'
    + '只影响当前会话的生效范围；全局启用/停用和模式定义由用户在「设置 → Skill 管理」里改。'
    + '用户说「用 XX 模式」「切到 XX 模式」「单独用 XX skill」「本会话别用 XX」「退出模式」时调用本工具，不要只口头答应。',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      action: { type: 'string', description: 'status | use_mode | use_skill | enable_skill | disable_skill | clear（省略时按 status 处理）' },
      name: { type: 'string', description: 'use_mode 时是模式名；其余动作是 skill 名（小写字母数字连字符）' },
    },
  },
  output: {
    schema: { type: 'string' },
    render: (_args, value) => textBlock(typeof value === 'string' ? value : JSON.stringify(value, null, 2)),
  },
  concurrencySafe: () => false,
  execute: async (args, exec) => {
    try {
      return runTool(args, exec)
    } catch (e) {
      return 'Error: skill_manager 出错：' + String((e && e.message) || e)
    }
  },
}

/* ─────────────────────────── 安装 skill ─────────────────────────── */

function stripBom(t) {
  return t.charCodeAt(0) === 0xFEFF ? t.slice(1) : t
}

/** 极简 YAML frontmatter 读取：只取 name / description 等标量键，够安装校验用。 */
function parseFrontmatter(raw) {
  const text = stripBom(String(raw == null ? '' : raw)).replace(/\r\n/g, '\n')
  const m = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)
  if (!m) throw new PanelError('不是带 YAML frontmatter 的 SKILL.md（文件开头需要由 --- 包围的 name 和 description）')
  const lines = m[1].split('\n')
  const fields = {}
  for (let i = 0; i < lines.length; i++) {
    const fm = /^([A-Za-z0-9_-]+):(?:[ \t]+(.*))?$/.exec(lines[i])
    if (!fm) continue
    const key = fm[1]
    let val = (fm[2] || '').trim()
    if (val === '' || val === '|' || val === '>' || val === '|-' || val === '>-' || val === '|+' || val === '>+') {
      const folded = val.startsWith('>')
      const parts = []
      let j = i + 1
      while (j < lines.length && (/^[ \t]+/.test(lines[j]) || lines[j].trim() === '')) {
        parts.push(lines[j].replace(/^[ \t]+/, ''))
        j++
      }
      if (parts.some(p => p !== '')) {
        val = folded ? parts.join(' ').replace(/\s+/g, ' ').trim() : parts.join('\n').trim()
        i = j - 1
      } else if (val.startsWith('|') || val.startsWith('>')) {
        val = ''
      }
    } else if ((val.startsWith('"') && val.endsWith('"') && val.length >= 2) || (val.startsWith("'") && val.endsWith("'") && val.length >= 2)) {
      val = val.slice(1, -1)
    }
    fields[key] = val
  }
  return fields
}

function validateSkillText(text) {
  const fields = parseFrontmatter(text)
  const skillName = String(fields.name || '').trim()
  const description = String(fields.description || '').replace(/\s+/g, ' ').trim()
  if (!SKILL_NAME_RE.test(skillName) || skillName.length > MAX_SKILL_NAME) {
    throw new PanelError('SKILL.md 的 frontmatter 里缺少合法的 name（只能是小写字母、数字和连字符，最长 ' + MAX_SKILL_NAME + ' 个字符）')
  }
  if (!description) throw new PanelError('SKILL.md 的 frontmatter 里缺少 description')
  return { name: skillName, description: description.slice(0, 500) }
}

function installSkillText(text, origin) {
  const info = validateSkillText(text)
  const target = path.join(SKILLS_DIR, info.name)
  if (path.dirname(path.resolve(target)) !== path.resolve(SKILLS_DIR)) throw new PanelError('skill 名称不合法')
  if (fs.existsSync(target)) throw new PanelError('已存在同名 skill「' + info.name + '」，不会覆盖已有文件。要更新请先手动移除 ' + target)
  fs.mkdirSync(SKILLS_DIR, { recursive: true })
  try {
    fs.mkdirSync(target)
    fs.writeFileSync(path.join(target, 'SKILL.md'), String(text).replace(/^\uFEFF/, ''), 'utf8')
  } catch (e) {
    try { fs.rmSync(target, { recursive: true, force: true }) } catch { /* ignore */ }
    throw e
  }
  recentlyDeleted.delete(info.name)
  return { name: info.name, description: info.description, path: target, origin: origin || '' }
}

async function httpGetBuffer(rawUrl, opts = {}) {
  let u
  try { u = new URL(rawUrl) } catch { throw new PanelError('链接格式不对：' + rawUrl) }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new PanelError('只支持 http / https 链接')
  const maxBytes = opts.maxBytes || MAX_SKILL_BYTES
  const ctrl = new AbortController()
  const timer = setTimeout(() => { try { ctrl.abort() } catch { /* ignore */ } }, opts.timeoutMs || 25000)
  try {
    const res = await fetch(u, {
      method: 'GET',
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'User-Agent': 'dsh-skill-panel/' + VERSION, Accept: opts.accept || '*/*' },
    })
    const len = Number(res.headers.get('content-length') || 0)
    if (Number.isFinite(len) && len > maxBytes) throw new PanelError('内容太大（超过 ' + Math.round(maxBytes / 1024) + ' KB）')
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length > maxBytes) throw new PanelError('内容太大（超过 ' + Math.round(maxBytes / 1024) + ' KB）')
    if (!res.ok) {
      const hint = (res.status === 403 || res.status === 429) ? '（GitHub API 可能限流，稍后再试；单仓库可改为直接填 SKILL.md 的 raw 链接）' : ''
      throw new PanelError('下载失败：HTTP ' + res.status + (opts.what ? '（' + opts.what + '）' : '') + hint)
    }
    return { buf, text: buf.toString('utf8'), status: res.status }
  } catch (e) {
    if (e && e.name === 'AbortError') throw new PanelError('下载超时（' + Math.round((opts.timeoutMs || 25000) / 1000) + ' 秒）')
    if (e instanceof PanelError) throw e
    throw new PanelError('下载失败：' + String((e && e.message) || e))
  } finally {
    clearTimeout(timer)
  }
}

async function ghJson(apiUrl) {
  const { text } = await httpGetBuffer(apiUrl, { accept: 'application/vnd.github+json', maxBytes: 2 * 1024 * 1024, what: 'GitHub API' })
  try { return JSON.parse(text) } catch { throw new PanelError('GitHub API 返回的不是 JSON') }
}

function parseGitHubUrl(u) {
  if (u.hostname !== 'github.com' && u.hostname !== 'www.github.com') return null
  const seg = u.pathname.split('/').filter(Boolean)
  if (seg.length < 2) return null
  const owner = seg[0]
  const repo = seg[1].replace(/\.git$/, '')
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null
  let kind = null
  let rest = seg.slice(2)
  if (rest[0] === 'tree' || rest[0] === 'blob') { kind = rest[0]; rest = rest.slice(1) }
  return { owner, repo, kind, rest }
}

async function installFromGitHubDir(gh, ref, sub) {
  const base = 'https://api.github.com/repos/' + gh.owner + '/' + gh.repo + '/contents'
  const at = sub.length ? '/' + sub.map(encodeURIComponent).join('/') : ''
  const listing = await ghJson(base + at + '?ref=' + encodeURIComponent(ref))
  const fromFileEntry = async (entry) => {
    if (!entry || !entry.download_url) throw new PanelError('这个文件没有可下载的地址')
    const { text } = await httpGetBuffer(entry.download_url, { what: 'raw' })
    return installSkillText(text, 'github:' + gh.owner + '/' + gh.repo)
  }
  if (Array.isArray(listing)) {
    const direct = listing.find(e => e && e.type === 'file' && e.name === 'SKILL.md')
    if (direct) return [await fromFileEntry(direct)]
    const dirs = listing.filter(e => e && e.type === 'dir').slice(0, 12)
    const installed = []
    for (const d of dirs) {
      let inner
      try { inner = await ghJson(base + at + '/' + encodeURIComponent(d.name) + '?ref=' + encodeURIComponent(ref)) } catch { continue }
      if (!Array.isArray(inner)) continue
      const f = inner.find(e => e && e.type === 'file' && e.name === 'SKILL.md')
      if (!f) continue
      try { installed.push(await fromFileEntry(f)) } catch (e) {
        if (/已存在同名/.test(String((e && e.message) || ''))) continue
        // 单个 skill frontmatter 不合法时跳过其余继续找；但如果一个都没装上，下面会把错误说清楚
        continue
      }
    }
    if (!installed.length) throw new PanelError('这个 GitHub 目录里没找到可安装的 SKILL.md。请把链接指到包含 SKILL.md 的 skill 文件夹，或直接填 SKILL.md 的 raw 链接。')
    return installed
  }
  if (listing && listing.type === 'file') {
    if (listing.name !== 'SKILL.md') throw new PanelError('链接指到的不是 SKILL.md')
    return [await fromFileEntry(listing)]
  }
  if (listing && listing.type === 'dir') return installFromGitHubDir(gh, ref, sub.concat([listing.name]))
  throw new PanelError('GitHub API 返回了看不懂的内容')
}

async function installFromUrl(rawUrl) {
  const text = String(rawUrl == null ? '' : rawUrl).trim()
  if (!text) throw new PanelError('请填写 skill 的下载链接')
  if (text.length > 2048) throw new PanelError('链接太长了')
  let u
  try { u = new URL(text) } catch { throw new PanelError('链接格式不对，示例：https://github.com/owner/repo/tree/main/skills/my-skill') }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new PanelError('只支持 http / https 链接')

  const gh = parseGitHubUrl(u)
  if (gh) {
    if (gh.rest.length === 0) {
      const info = await ghJson('https://api.github.com/repos/' + gh.owner + '/' + gh.repo)
      return installFromGitHubDir(gh, info.default_branch || 'main', [])
    }
    if (gh.kind === 'blob') {
      const raw = 'https://raw.githubusercontent.com/' + gh.owner + '/' + gh.repo + '/' + gh.rest.map(encodeURIComponent).join('/')
      const { text: md } = await httpGetBuffer(raw, { what: 'raw' })
      return [installSkillText(md, 'github:' + gh.owner + '/' + gh.repo)]
    }
    if (gh.kind === 'tree') {
      const ref = gh.rest[0]
      if (!ref) throw new PanelError('GitHub tree 链接缺少分支名')
      return installFromGitHubDir(gh, ref, gh.rest.slice(1))
    }
    throw new PanelError('看不懂这个 GitHub 链接')
  }
  const { text: md } = await httpGetBuffer(text, { what: 'skill' })
  return [installSkillText(md, text)]
}

function installFromLocalDir(rawPath) {
  let p = String(rawPath == null ? '' : rawPath).trim()
  if (!p) throw new PanelError('请填写本机文件夹或 SKILL.md 的路径')
  if (p.length >= 2 && ((p.startsWith('"') && p.endsWith('"')) || (p.startsWith("'") && p.endsWith("'")))) p = p.slice(1, -1)
  const abs = path.resolve(p)
  let st
  try { st = fs.statSync(abs) } catch { throw new PanelError('找不到这个路径：' + abs) }
  if (st.isFile()) {
    if (st.size > MAX_SKILL_BYTES) throw new PanelError('文件太大（超过 ' + Math.round(MAX_SKILL_BYTES / 1024) + ' KB）')
    return [installSkillText(fs.readFileSync(abs, 'utf8'), 'local:' + abs)]
  }
  if (!st.isDirectory()) throw new PanelError('只支持文件夹或 SKILL.md 文件')
  const mdPath = path.join(abs, 'SKILL.md')
  if (!fs.existsSync(mdPath)) throw new PanelError('这个文件夹里没有 SKILL.md：' + abs)
  const md = fs.readFileSync(mdPath, 'utf8')
  const info = validateSkillText(md)
  const target = path.join(SKILLS_DIR, info.name)
  if (fs.existsSync(target)) throw new PanelError('已存在同名 skill「' + info.name + '」，不会覆盖已有文件。要更新请先手动移除 ' + target)
  fs.mkdirSync(SKILLS_DIR, { recursive: true })
  let count = 0
  let total = 0
  const copyDir = (src, dst) => {
    fs.mkdirSync(dst, { recursive: true })
    for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
      if (ent.name === '.git' || ent.name === 'node_modules') continue
      if (++count > 300) throw new PanelError('文件夹太大：文件数超过 300 个')
      const sp = path.join(src, ent.name)
      const dp = path.join(dst, ent.name)
      if (ent.isSymbolicLink()) continue
      if (ent.isDirectory()) { copyDir(sp, dp); continue }
      if (!ent.isFile()) continue
      const sz = fs.statSync(sp).size
      total += sz
      if (total > 5 * 1024 * 1024) throw new PanelError('文件夹太大：总大小超过 5 MB')
      fs.copyFileSync(sp, dp)
    }
  }
  try {
    fs.mkdirSync(target)
    copyDir(abs, target)
  } catch (e) {
    try { fs.rmSync(target, { recursive: true, force: true }) } catch { /* ignore */ }
    if (e instanceof PanelError) throw e
    throw new PanelError('复制失败：' + String((e && e.message) || e))
  }
  recentlyDeleted.delete(info.name)
  return [{ name: info.name, description: info.description, path: target, origin: 'local:' + abs }]
}

/**
 * 直接扫用户 skill 根目录（~/.dsh/skills）。每条带上真正可删除的目标路径：
 * 目录 bundle → 整个 <entry>/ 目录；扁平文件 → 那个 .md 文件。符号链接条目跳过，
 * 不跟随到根目录外面去。
 */
function scanUserSkillEntries() {
  const out = []
  try {
    if (!fs.existsSync(SKILLS_DIR)) return out
    for (const ent of fs.readdirSync(SKILLS_DIR, { withFileTypes: true })) {
      if (ent.name.startsWith('.')) continue
      let md = null
      let target = null
      let kind = null
      try {
        if (ent.isDirectory()) {
          const p = path.join(SKILLS_DIR, ent.name, 'SKILL.md')
          if (fs.existsSync(p)) {
            md = fs.readFileSync(p, 'utf8')
            target = path.join(SKILLS_DIR, ent.name)
            kind = 'dir'
          }
        } else if (ent.isFile() && ent.name.endsWith('.md')) {
          target = path.join(SKILLS_DIR, ent.name)
          md = fs.readFileSync(target, 'utf8')
          kind = 'file'
        }
      } catch { continue }
      if (md == null || !target) continue
      try {
        const f = parseFrontmatter(md)
        const n = String(f.name || '').trim()
        if (!SKILL_NAME_RE.test(n)) continue
        out.push({
          name: n,
          description: String(f.description || '').replace(/\s+/g, ' ').trim().slice(0, 500),
          source: 'user-dsh',
          provider: 'filesystem',
          invocation: { modelInvocable: true, userInvocable: true },
          path: kind === 'dir' ? path.join(target, 'SKILL.md') : target,
          target: path.resolve(target),
          kind,
        })
      } catch { /* 不合法的 skill 跳过 */ }
    }
  } catch { /* ignore */ }
  return out
}

/** 兜底：直接扫 ~/.dsh/skills（注册表没返回时的安装列表 + 状态显示）。 */
function scanDiskSkills() {
  return scanUserSkillEntries().map(e => ({
    name: e.name,
    description: e.description,
    source: e.source,
    provider: e.provider,
    invocation: e.invocation,
    path: e.path,
  }))
}

function trashStamp() {
  const d = new Date()
  const p = (n, w = 2) => String(n).padStart(w, '0')
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '-' + p(d.getMilliseconds(), 3)
}

/** 把用户 skill 的目标（目录 bundle 或扁平 .md）移到插件回收站，返回回收站里这一项的目录。 */
function moveUserSkillToTrash(target, skillName) {
  fs.mkdirSync(TRASH_DIR, { recursive: true })
  const stamp = trashStamp()
  let box = path.join(TRASH_DIR, stamp + '-' + skillName)
  for (let n = 2; fs.existsSync(box) && n < 1000; n++) box = path.join(TRASH_DIR, stamp + '-' + skillName + '-' + n)
  fs.mkdirSync(box)
  const dest = path.join(box, path.basename(target))
  try {
    fs.renameSync(target, dest)
  } catch (e) {
    if (!e || e.code !== 'EXDEV') {
      try { fs.rmSync(box, { recursive: true, force: true }) } catch { /* ignore */ }
      throw e
    }
    // 跨卷：复制后删原目录/文件
    fs.cpSync(target, dest, { recursive: true, force: false, errorOnExist: true })
    fs.rmSync(target, { recursive: true, force: true })
  }
  try {
    fs.writeFileSync(path.join(box, 'where.json'), JSON.stringify({
      name: skillName,
      originalPath: target,
      deletedAt: new Date().toISOString(),
      restore: '把这里的 ' + path.basename(target) + ' 移回 originalPath 即可恢复',
    }, null, 2) + '\n', 'utf8')
  } catch { /* 说明文件写不了不影响删除（东西已在回收站里） */ }
  return box
}

/**
 * 删除一个「用户安装」的 skill：只动 $DSH_HOME/skills 下的直属目录 bundle 或扁平 .md；
 * 内置 / 其他目录提供的 skill 一律拒绝。文件不直接销毁，先移到 TRASH_DIR。
 */
function deleteUserSkill(skillName) {
  if (!SKILL_NAME_RE.test(skillName)) throw new PanelError('skill 名称不合法')
  if (isResidentSkill(skillName)) throw new PanelError('「' + skillName + '」正在常驻，请先在设置里取消常驻，再删除。', 409)
  const entry = scanUserSkillEntries().find(e => e.name === skillName)
  if (!entry) {
    if (installedMapFromRuntime().has(skillName)) {
      throw new PanelError('「' + skillName + '」是内置或由其他目录提供的 skill，不能在这里删除。', 403)
    }
    throw new PanelError('没有找到名为「' + skillName + '」的用户安装 skill。', 404)
  }
  const root = path.resolve(SKILLS_DIR)
  const target = path.resolve(entry.target)
  if (path.dirname(target) !== root) throw new PanelError('拒绝删除 skill 目录以外的路径。', 403)
  let box
  try {
    box = moveUserSkillToTrash(target, skillName)
  } catch (e) {
    throw new PanelError('删除失败：' + String((e && e.message) || e), 500)
  }
  // 清掉所有引用：全局停用名单、模式、各会话的生效/加挂/停用/最近使用
  state.disabled = state.disabled.filter(n => n !== skillName)
  state.resident = state.resident.filter(n => n !== skillName)
  for (const m of state.modes) m.skills = m.skills.filter(n => n !== skillName)
  for (const s of Object.values(state.sessions)) {
    if (Array.isArray(s.active)) s.active = s.active.filter(n => n !== skillName)
    if (Array.isArray(s.extras)) s.extras = s.extras.filter(n => n !== skillName)
    if (Array.isArray(s.blocked)) s.blocked = s.blocked.filter(n => n !== skillName)
    if (Array.isArray(s.invoked)) s.invoked = s.invoked.filter(n => n !== skillName)
  }
  recentlyDeleted.set(skillName, Date.now() + 15000)
  saveState()
  for (const rec of attached.values()) {
    try { rec.known.delete(skillName) } catch { /* ignore */ }
  }
  globalKnown.delete(skillName)
  invalidateAll()
  scheduleRefreshAll()
  return { name: skillName, trashBox: box }
}

/* ─────────────────────────── HTTP API ─────────────────────────── */

function sendJson(res, status, payload) {
  try {
    const body = JSON.stringify(payload)
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': String(Buffer.byteLength(body, 'utf8')),
    })
    res.end(body)
  } catch {
    try { res.statusCode = 500; res.end() } catch { /* ignore */ }
  }
}

function sendApiError(res, status, code, message) {
  sendJson(res, status, { ok: false, error: { code, message } })
}

function isSameOriginRequest(req) {
  try {
    const headers = (req && req.headers) || {}
    const site = headers['sec-fetch-site']
    if (typeof site === 'string' && site.toLowerCase() === 'cross-site') return false
    const origin = headers.origin
    if (origin === undefined) return true
    const host = headers.host
    if (typeof origin !== 'string' || typeof host !== 'string' || host.length === 0) return false
    return new URL(origin).host === host
  } catch { return false }
}

function readJsonRequestBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0
    let done = false
    const chunks = []
    const finish = (err, value) => {
      if (done) return
      done = true
      if (err) reject(err)
      else resolve(value)
    }
    try {
      req.on('data', (chunk) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        size += buf.length
        if (size > limit) { finish(new PanelError('请求体太大', 413)); return }
        chunks.push(buf)
      })
      req.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8').trim()
        if (!text) return finish(undefined, {})
        try { finish(undefined, JSON.parse(text)) } catch { finish(new PanelError('JSON 格式不对')) }
      })
      req.on('error', (err) => finish(err))
    } catch (e) { finish(e) }
  })
}

/**
 * 本机 API 的准入：只接受同源请求（浏览器发起的跨站 fetch 会被 Origin /
 * Sec-Fetch-Site 挡掉）。有意不做登录令牌校验：和 dsh-whale-self 的设置页
 * API 一样只服务 127.0.0.1 上的本机设置/指示器；webServer 本身只绑定回环地址。
 */
function rejectRequest(req) {
  return !isSameOriginRequest(req)
}

async function handleApi(req, res) {
  try {
    if (rejectRequest(req)) { sendApiError(res, 403, 'forbidden', '请求来源不可信'); return }
    let url
    try { url = new URL(req.url || '/', 'http://localhost') } catch { sendApiError(res, 400, 'bad-url', '地址无效'); return }
    const pathname = url.pathname
    if (!pathname.startsWith(ROUTE_BASE)) { sendApiError(res, 404, 'not-found', '没有这个接口'); return }
    const route = pathname.slice(ROUTE_BASE.length) || '/'
    const method = String(req.method || 'GET').toUpperCase()
    const sessionId = url.searchParams.get('sessionId') || ''

    if ((route === '/' || route === '/state') && method === 'GET') {
      sendJson(res, 200, await buildSnapshot(sessionId))
      return
    }

    if (route === '/session' && method === 'GET') {
      const showHeaderStatus = state.showHeaderStatus !== false
      if (!sessionId) { sendJson(res, 200, { ok: true, sessionId: '', showHeaderStatus, display: { label: '', kind: 'none', skills: [], none: true, filtered: false, modeName: null, invoked: [] } }); return }
      sendJson(res, 200, { ok: true, sessionId, showHeaderStatus, display: sessionView(sessionId).display })
      return
    }

    if (method !== 'POST') { sendApiError(res, 404, 'not-found', '没有这个接口'); return }
    const body = await readJsonRequestBody(req)
    const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {}

    if (route === '/skill') {
      const skillName = typeof b.name === 'string' ? b.name.trim() : ''
      if (!SKILL_NAME_RE.test(skillName)) throw new PanelError('skill 名称不合法')
      if (typeof b.enabled !== 'boolean') throw new PanelError('enabled 必须是 true 或 false')
      const inst = installedMapFromRuntime()
      if (!inst.has(skillName)) throw new PanelError('没有安装名为「' + skillName + '」的 skill', 404)
      if (!b.enabled && isResidentSkill(skillName)) {
        throw new PanelError('「' + skillName + '」正在常驻，始终启用；请先取消常驻，再关闭全局开关。', 409)
      }
      if (b.enabled) state.disabled = state.disabled.filter(n => n !== skillName)
      else if (!state.disabled.includes(skillName)) state.disabled = [...state.disabled, skillName]
      saveState()
      invalidateAll()
      scheduleRefreshAll()
      sendJson(res, 200, Object.assign(await buildSnapshot(typeof b.sessionId === 'string' ? b.sessionId : ''), { saved: 'skill', name: skillName, enabled: b.enabled }))
      return
    }

    if (route === '/skill/resident') {
      const skillName = typeof b.name === 'string' ? b.name.trim() : ''
      if (!SKILL_NAME_RE.test(skillName)) throw new PanelError('skill 名称不合法')
      if (typeof b.resident !== 'boolean') throw new PanelError('resident 必须是 true 或 false')
      const inst = installedMapFromRuntime()
      if (!inst.has(skillName)) throw new PanelError('没有安装名为「' + skillName + '」的 skill', 404)
      if (b.resident) {
        if (!state.resident.includes(skillName)) state.resident = [...state.resident, skillName]
        // 常驻始终启用：同步清掉全局停用与会话级停用，避免状态里留下互相矛盾的记录。
        state.disabled = state.disabled.filter(n => n !== skillName)
        for (const s of Object.values(state.sessions)) s.blocked = s.blocked.filter(n => n !== skillName)
      } else {
        state.resident = state.resident.filter(n => n !== skillName)
      }
      saveState()
      invalidateAll()
      scheduleRefreshAll()
      sendJson(res, 200, Object.assign(await buildSnapshot(typeof b.sessionId === 'string' ? b.sessionId : ''), { saved: 'resident', name: skillName, pinned: b.resident }))
      return
    }

    if (route === '/skill/delete') {
      const skillName = typeof b.name === 'string' ? b.name.trim() : ''
      if (!SKILL_NAME_RE.test(skillName)) throw new PanelError('skill 名称不合法')
      const removed = deleteUserSkill(skillName)
      // 给文件 watcher 一点时间把失效通知送到；期间 recentlyDeleted 会挡住旧快照回流。
      await new Promise(resolve => setTimeout(resolve, 220))
      const snap = await buildSnapshot(typeof b.sessionId === 'string' ? b.sessionId : '')
      sendJson(res, 200, Object.assign(snap, { saved: 'skill-deleted', deleted: { name: removed.name, trashBox: removed.trashBox } }))
      return
    }

    if (route === '/preferences') {
      if (typeof b.showHeaderStatus !== 'boolean') throw new PanelError('showHeaderStatus 必须是 true 或 false')
      state.showHeaderStatus = b.showHeaderStatus
      saveState()
      sendJson(res, 200, Object.assign(await buildSnapshot(typeof b.sessionId === 'string' ? b.sessionId : ''), { saved: 'preferences' }))
      return
    }

    if (route === '/session/action') {
      const sid = typeof b.sessionId === 'string' ? b.sessionId.trim() : ''
      if (!sid) throw new PanelError('sessionId 不能为空')
      if (!attached.has(sid)) throw new PanelError('当前会话不在线，请刷新页面后再试。', 409)
      const action = typeof b.action === 'string' ? b.action.trim() : ''
      if (!['use_mode', 'use_skill', 'enable_skill', 'disable_skill', 'clear', 'status'].includes(action)) {
        throw new PanelError('不支持的面板操作：' + action)
      }
      const result = runTool({ action, name: typeof b.name === 'string' ? b.name : '' }, { agent: { id: sid } })
      if (typeof result === 'string' && result.startsWith('Error:')) throw new PanelError(result.replace(/^Error:\s*/, ''))
      const snap = await buildSnapshot(sid)
      sendJson(res, 200, Object.assign(snap, { saved: 'session-action', action, result }))
      return
    }

    if (route === '/modes/save') {
      const modeName = typeof b.name === 'string' ? b.name.trim() : ''
      if (!modeName) throw new PanelError('模式名称不能为空')
      if (modeName.length > 40) throw new PanelError('模式名称最多 40 个字')
      const description = typeof b.description === 'string' ? b.description.trim().slice(0, 300) : ''
      const picked = uniqueStrings(b.skills).filter(n => SKILL_NAME_RE.test(n)).slice(0, 60)
      if (!picked.length) throw new PanelError('模式至少要先选一个 skill')
      const editId = typeof b.id === 'string' && b.id ? b.id : null
      const dup = state.modes.find(m => m.id !== editId && m.name.toLowerCase() === modeName.toLowerCase())
      if (dup) throw new PanelError('已经有同名模式「' + dup.name + '」了，换个名字吧')
      let savedMode
      if (editId) {
        const m = state.modes.find(x => x.id === editId)
        if (!m) throw new PanelError('要编辑的模式不存在（可能已被删除）', 404)
        m.name = modeName
        m.description = description
        m.skills = picked
        savedMode = m
        for (const s of Object.values(state.sessions)) {
          if (s.modeId !== editId) continue
          const merged = []
          for (const n of [...picked, ...(s.extras || [])]) if (!merged.includes(n)) merged.push(n)
          s.active = merged
          s.updatedAt = Date.now()
        }
      } else {
        if (state.modes.length >= MAX_MODES) throw new PanelError('模式太多了（最多 ' + MAX_MODES + ' 个）')
        savedMode = { id: newModeId(), name: modeName, description, skills: picked }
        state.modes.push(savedMode)
      }
      saveState()
      invalidateAll()
      sendJson(res, 200, Object.assign(await buildSnapshot(typeof b.sessionId === 'string' ? b.sessionId : ''), { saved: 'mode', mode: { id: savedMode.id, name: savedMode.name } }))
      return
    }

    if (route === '/modes/delete') {
      const id = typeof b.id === 'string' ? b.id : ''
      const idx = state.modes.findIndex(m => m.id === id)
      if (idx < 0) throw new PanelError('要删除的模式不存在（可能已被删除）', 404)
      const [removed] = state.modes.splice(idx, 1)
      for (const [sid, s] of Object.entries(state.sessions)) {
        if (s.modeId === id) state.sessions[sid] = emptySession()
      }
      saveState()
      invalidateAll()
      sendJson(res, 200, Object.assign(await buildSnapshot(typeof b.sessionId === 'string' ? b.sessionId : ''), { saved: 'mode-deleted', removed: removed.name }))
      return
    }

    if (route === '/install') {
      const installed = await installFromUrl(b.url)
      scheduleRefreshAll()
      const snap = await buildSnapshot(typeof b.sessionId === 'string' ? b.sessionId : '')
      sendJson(res, 200, Object.assign(snap, { installed }))
      return
    }

    if (route === '/import') {
      const installed = installFromLocalDir(b.path)
      scheduleRefreshAll()
      const snap = await buildSnapshot(typeof b.sessionId === 'string' ? b.sessionId : '')
      sendJson(res, 200, Object.assign(snap, { installed }))
      return
    }

    sendApiError(res, 404, 'not-found', '没有这个接口')
  } catch (e) {
    const status = e instanceof PanelError ? e.status : 500
    const code = e instanceof PanelError ? 'bad-request' : 'internal'
    try { sendApiError(res, status, code, String((e && e.message) || e)) } catch { /* ignore */ }
  }
}

/* ─────────────────────────── 插件入口 ─────────────────────────── */

export function apply(ctx) {
  ctxRef = ctx
  try { fs.mkdirSync(DATA_DIR, { recursive: true }) } catch { /* 权限问题也别拦加载 */ }

  const logWarn = (msg) => { try { ctx.logger?.warn?.(msg) } catch { /* ignore */ } }

  // 1) 工具
  try { ctx.tools.register(skillManagerTool) } catch (e) { logWarn('skill-panel: tool register failed: ' + String(e)) }

  // 2) agent 生命周期
  try {
    ctx.on('agent/created', (payload) => {
      const agent = payload && payload.agent ? payload.agent : payload
      if (agent) attach(agent)
    })
    ctx.on('agent/disposed', (payload) => {
      const agent = payload && payload.agent ? payload.agent : payload
      if (agent && agent.id) detach(agent.id)
    })
  } catch (e) { logWarn('skill-panel: lifecycle hooks failed: ' + String(e)) }

  // 已经活着的 agent
  try {
    const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    if (agents && typeof agents.list === 'function') {
      for (const agent of agents.list()) attach(agent)
    }
  } catch (e) { logWarn('skill-panel: attach existing agents failed: ' + String(e)) }

  // 3) 观察 skill 的实际调用：模型走 skill 工具成功返回 / 用户 /name 注入
  try {
    ctx.on('tools/result', (exec, result) => {
      try {
        if (!exec || exec.name !== 'skill' || !result || result.isError) return
        const agent = exec.agent
        if (!agent || typeof agent.id !== 'string') return
        let invoked = result.value && typeof result.value === 'object' ? result.value.name : undefined
        if (!invoked && exec.arguments && typeof exec.arguments === 'object') invoked = exec.arguments.name
        if (typeof invoked === 'string') recordInvocation(agent.id, invoked)
      } catch { /* ignore */ }
    })
    ctx.on('agent/pre-step', async (payload, next) => {
      const decision = await next()
      try {
        const agent = payload && payload.agent
        if (!agent || typeof agent.id !== 'string') return decision
        if (!decision || decision.kind !== 'enter') return decision
        const names = []
        // 用户手打的 /name（在已认领的用户消息里）
        for (const m of payload.messages || []) {
          if (!m || !m.source || m.source.kind !== 'user' || !Array.isArray(m.content)) continue
          for (const block of m.content) {
            if (!block || block.type !== 'text' || typeof block.text !== 'string') continue
            for (const match of block.text.matchAll(GESTURE_RE)) {
              const n = match[2]
              if (typeof n === 'string' && !names.includes(n)) names.push(n)
            }
          }
        }
        // 若内置监听器已把注入放进决策消息，也认一遍（registration 顺序不同时的兜底）
        for (const m of decision.messages || []) {
          if (m && m.source && m.source.kind === 'skill-invocation' && typeof m.source.name === 'string' && !names.includes(m.source.name)) names.push(m.source.name)
        }
        if (!names.length) return decision
        const rec = attached.get(agent.id)
        const s = sessionOf(agent.id)
        for (const n of names) {
          const orig = rec ? rec.known.get(n) : undefined
          if (orig && orig.invocation && orig.invocation.userInvocable === false) continue
          if (rec && !rec.known.has(n)) continue
          if (!isAllowed(state.disabled, s, n, state.resident)) continue
          recordInvocation(agent.id, n)
        }
      } catch { /* ignore */ }
      return decision
    })
    ctx.on('skills/change', scheduleRefreshAll)
  } catch (e) { logWarn('skill-panel: observers failed: ' + String(e)) }

  // 4) HTTP API（可选：没有 webServer 也不影响工具和目录过滤）
  try {
    const registerOn = (server) => {
      if (!server || typeof server.register !== 'function') return undefined
      try {
        return server.register({ kind: 'prefix', path: ROUTE_BASE, handler: handleApi })
      } catch (e) { logWarn('skill-panel: api register failed: ' + String(e)); return undefined }
    }
    let server
    try { server = typeof ctx.get === 'function' ? ctx.get('webServer') : undefined } catch { server = undefined }
    if (server) {
      if (typeof ctx.effect === 'function') ctx.effect(() => registerOn(server), 'skill-panel: api')
      else registerOn(server)
    } else if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (webCtx) => {
        let late
        try { late = typeof webCtx.get === 'function' ? webCtx.get('webServer') : webCtx.webServer } catch { late = undefined }
        if (!late) return
        if (typeof webCtx.effect === 'function') webCtx.effect(() => registerOn(late), 'skill-panel: api (late)')
        else registerOn(late)
      })
    }
  } catch (e) { logWarn('skill-panel: api setup failed: ' + String(e)) }

  // 5) 卸载清理
  try {
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => () => {
        if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null }
        for (const id of [...attached.keys()]) detach(id)
        globalKnown.clear()
        ctxRef = null
      }, 'skill-panel: runtime')
    }
  } catch { /* ignore */ }
}
